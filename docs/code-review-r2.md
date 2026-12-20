# 代码评审报告 R2 · dsh-ai-connector 0.2.0（二期变更）

- 评审日期：2026-12-19
- 评审对象：`plugin/` 相对一期验收基线（`docs/acceptance-r1.md` 时点）的增量
- 评审方式：只评审、不修改代码。全量读码 + 独立复跑（build / smoke / mount-test）+ 临时探针实证（MCP SDK stdio 直连 `dist/server.mjs`、dist 模块单元探针、Fake DOM 渲染计数探针；探针均置临时目录、跑毕已清理）
- 一期报告 `docs/code-review-r1.md`（R1/R2/R3 三轮）保留不动，本报告为二期独立报告

## 总体结论：**需修改后合入**（存在 3 项阻断级缺陷）

二期新增的告警渠道链路在真实触发路径上会**崩溃整个 server 进程**（C1）；对账开单与自动开单存在**工单 ID 计数器冲突**（C2）；Web 面板因 `applyMirror` 调用丢失而**运行时全瘫**（C3），且退化后的 mount-test 对此全绿（H3，T1 教训重演）。白名单一致性（清单 5）与一期 server 侧回归（清单 6 的 smoke 部分）通过。

### 分级统计

| 级别 | 数量 | 编号 |
|---|---|---|
| 严重（Critical，阻断合入） | 3 | C1 C2 C3 |
| 高（High） | 3 | H1 H2 H3 |
| 中（Medium） | 9 | M1–M9 |
| 低（Low） | 11 | L1–L11 |
| 合计 | 26 | |

---

## 一、严重（Critical）

### C1 · channel_outbox INSERT 列数/值数不匹配 → 首次渠道告警即崩溃整个 server 进程
- 位置：`src/execute.ts:206-207`（`dispatchAlertChannels`）
- 代码：`INSERT INTO channel_outbox(id,org_id,ts,channel_id,rule,payload,ticket,status,attempts,error) VALUES(?,?,?,?,?,?,'pending',0,'')` —— **10 列对 9 值**（6 占位符 + 3 字面量），`ticket` 缺占位符；`.run(...)` 传 7 参对 6 占位符。
- 触发：任一启用告警规则绑定渠道（`rule.channels` 含渠道 id）后，第一次命中指标的失败调用。`prepare` 同步抛 `ERR_SQLITE_ERROR: 9 values for 10 columns`；`dispatchAlertChannels` 为 async 且以 `void` 调用（`execute.ts:178/183/191`），异常成为 unhandled rejection；`src/` 无 `unhandledRejection`/`uncaughtException` 防护（grep 证实）→ **进程退出**。
- 实证：两个独立最小探针（临时 AI_CONNECTOR_HOME + 本地假 WebAPI 401 + webhook 接收器）均复现，崩溃栈 `dispatchAlertChannels → evaluateAlerts → recordFailure → finishFailure → engineRun`，随后客户端 `Not connected`。
- 影响：36 工具全部不可用、in-flight 调用丢失、运行中操作登记 interrupted；**渠道分发功能整体不可用（DOA）**，outbox 永远无法产生记录。smoke 未覆盖此路径故全绿。
- 最小修复：`VALUES(?,?,?,?,?,?,?,'pending',0,'')`（补 ticket 占位符）；建议同时给 `void dispatchAlertChannels(...)` 加 `.catch` 兜底，杜绝告警旁路拖垮主进程。

### C2 · 工单 ID 计数器冲突：对账开单后，自动失败开单 UNIQUE 约束失败
- 位置：`src/tools.ts:894`（`schedule_reconcile` 用 `store.nextCounter('tk_recon')`，全局计数）vs `src/execute.ts:30-33`（`newTicketId` 用 `store.nextCounter('tk_' + dayKey(ts))`，按日计数）；两者生成**同格式** `EX-YYYYMMDD-NNN`。
- 触发：`schedule_reconcile(generate_ticket=true)` 开出 `EX-<今日>-001` 后，当日第一次自动失败开单也生成 `EX-<今日>-001` → `UNIQUE constraint failed: tickets.id`。
- 实证：探针中两次对账开单后，401 失败调用终态为 `{"status":"failed","error":{"code":"internal","message":"UNIQUE constraint failed: tickets.id"}}`——**无工单、无告警评估**，失败留痕链路断裂。
- 影响：对账与自动开单互相破坏；且 `tk_recon` 全局计数跨日不归零，与按日格式进一步错位（另 `dayKey` 与 `toISOString().slice(0,10)` 的时区基准可能不同日）。
- 最小修复：对账开单复用 `tk_<day>` 计数器（或改用独立前缀如 `EX-RECON-`），并统一日期基准。

### C3 · Web 面板运行时全瘫：applyMirror 从未被调用，window.DB 未初始化
- 位置：`client-src/00-head.js:48-58`（`applyMirror` 定义，`window.DB` 唯一赋值点在 :56）；全仓 grep 证实 **applyMirror 无任何调用点**；`client-src/50-app.js:185-201` 初始化链 `dashboard_stats → window.DASH=dash → refreshMirror()`，而 `refreshMirror`（00-head:59-77）第一行 `var db = window.DB` 为 undefined → `db.api=...` 抛 TypeError → 初始化 `.catch` 把主区渲染为一行错误文本。
- 实证（Fake DOM 渲染计数探针，吸取 T1 教训）：六视图 `APP.goto` 全部抛 `Cannot read properties of undefined (reading 'tickets'/'api'/'mcp'/'rules')`；settings 主区 DOM 中「目标数据表/通知渠道/宿主定时对账」三卡文本均不存在。
- 影响：**真实宿主中面板六视图全部不可达**，主区恒显错误。一期验收基线 mount-test 曾以 renderCalls=1 真实计数验证六视图渲染——本项为二期引入的一期功能回归。
- 最小修复：初始化链在 `refreshMirror()` 前调用 `applyMirror(dash)`（组织切换路径同查）；并恢复 mount-test 的渲染计数断言（见 H3）。

## 二、高（High）

### H1 · Webhook 密钥头永远存不进：merge 键名 camelCase 与 schema/面板 snake_case 不匹配
- 位置：`src/tools.ts:839` `merge('secretHeaderName'); merge('secretHeaderValue', true)`；schema 键为 `secret_header_name/secret_header_value`（:801），面板亦发 snake_case（`client-src/44-views-settings.js:286/299`）。无任何归一化步骤。
- 实证：save 后 `config` 键仅 `["url"]`；`action=test` 真实发送，接收端 `X-Secret` 头为 undefined。
- 影响：渠道认证断链——用户配置密钥后静默丢弃，面板编辑态预填读 `cfg.secretHeaderName/Value`（44:251-252）恒空；`deliverOutbox`（execute.ts:225）与 `maskCh`（tools.ts:810）同读 camelCase，全链路一致地失效。
- 最小修复：merge 改读 `secret_header_name/secret_header_value`，并统一 cfg 存储键名（maskCh/deliverOutbox/面板预填同步）。

### H2 · 面板「通知渠道」「宿主定时对账」两卡未挂载
- 位置：`client-src/44-views-settings.js:312-356`（channelsWrap 构建并由 drawCh 填充）、:358-379（reconCard 构建）；但 :393-398 `shell.body` 仅含 `[tablesWrap, orgCard, grid(defaults/retention/paths/about)]`——**两卡均未 append**。
- 实证：settings 渲染后 DOM 无「通知渠道」「宿主定时对账」文本（独立于 C3 的构建期缺陷）。
- 影响：即使修复 C3，v0.2.0 渠道管理/对账指引在面板仍不可见，README:83/85 声称的设置视图能力缺失。
- 最小修复：将 channelsWrap 与 reconCard 纳入 shell body。

### H3 · 测试覆盖回归 + 声称失真：mount-test 21→15 断言、六视图真实渲染被删；smoke 零二期功能断言
- 位置：`scripts/client-mount-test.mjs`（现 15 断言，全为结构/NS 存在性；基线 `docs/acceptance-r1.md` 记录 21 断言含六视图 renderCalls=1 真实计数，渲染循环已被移除）；`scripts/smoke.mjs`（46 断言，新工具仅 :93 存在性断言，grep 证实无 target_table/channels/reconcile/SMTP/outbox 功能断言）。
- 后果实证：C3 面板全瘫、C1 进程崩溃、H1 密钥断链、H2 卡片缺失——**四项重大缺陷下两套测试全绿**（T1「断言空转」教训重演）。
- 声称失真：README:102 称 mount-test「Fake DOM 真实执行 __AUI_MOUNT__ 与六视图渲染」——渲染覆盖已不存在；任务口径「67 断言」实测为 **46+15=61**。
- 最小修复：恢复六视图 goto+render 计数断言（含 DB 初始化断言）；为二期补功能断言（渠道 save/list 键、test 真实发送、reconcile 幂等、outbox 投递/重试、force 流、schema 策略）。

## 三、中（Medium）

### M1 · schedule_reconcile 重复对账重复开单（幂等缺失）
- 位置：`src/tools.ts:892-902`：每次调用对每个 lost 任务无条件 INSERT 新工单。实证：两次对账后同一任务「绑定丢失」工单 2 张。
- 修复：按 `task_id + category='绑定丢失' + status IN ('pending','processing')` 去重（命中则 count+1/last 更新，复用一期聚合语义）。

### M2 · deliverOutbox/redeliver 无状态与并发守卫：sent 可重发、并发双发
- 位置：`src/execute.ts:213-259`（不查 status、无 in-flight 锁）；`src/tools.ts:873` `void import().then(deliverOutbox)` fire-and-forget。
- 实证（单元探针，server 未启动直连 dist）：对 `status='sent'` 的 outbox 行投递 1 次后再并发 2 次 → 接收端共收 3 次。
- 影响：外部渠道重复告警轰炸；redeliver 连点双发。当前被 C1 掩盖（outbox 无法产生），修复 C1 后即暴露。
- 修复：投递前条件 UPDATE 抢占（`WHERE status IN ('pending','failed')`）+ 进程内 in-flight 集合；sent 行拒绝 redeliver。

### M3 · 静默期只约束面板事件，外部渠道绕过静默照发
- 位置：`src/execute.ts:177-178/182-183/190-191`：`pushAlert`（silence 去重，:261-265）之后**无条件** `dispatchAlertChannels`。
- 影响：静默期内每次命中失败都向外发 webhook/邮件，与规则 silence 语义不符（代码证据；实证被 C1 阻断）。
- 修复：pushAlert 返回是否静默，仅非静默时分发。

### M4 · on_schema_mismatch=error 策略不可达
- 位置：`src/tools.ts:207-246` endpoint_save schema 无该键、INSERT/UPDATE 不写该列（mcp_tool_map 同）；`src/execute.ts:456-458` 读列恒回落 `auto_add_column`；面板无策略选择器（client-src grep 零命中）。
- 实证：endpoint_save 传 `on_schema_mismatch:'error'` 被静默丢弃（出参无该键）；缺列调用仍自动建列成功。
- 影响：store 迁移列（store.ts:122  vicinity）与 execute 的 error 分支（:470）为死代码；「两策略」需求只落地一半。
- 修复：schema 增键 + 持久化 + 面板选择器；或删 error 分支并在 README 如实声明单策略。

### M5 · bind_lost 标记无消费者（写后不可见）
- 位置：写 `src/tools.ts:889-890`；`rowToTask`（:51-53）与 task_list 出参无 bind_lost（实证出参键集证实）；client-src grep 零命中；dashboard_stats.unboundTasks 仍仅按 `host_schedule_id=''` 计。
- 影响：与一期「未绑定警示」口径不一致——对账标记的丢失任务在任务列表/总览均无警示，用户无从感知。
- 修复：rowToTask 出参 bind_lost + 41 视图徽标 + stats 口径并入。

### M6 · target_table_delete：force 可被模型面直传绕过确认；面板确认流反向不闭环
- 位置：`src/tools.ts:782-794`（force 为普通 schema 布尔，无调用方判别）；`src/preset.ts` 确认纪律仅列「删除连接器/任务、覆盖写入、停用重试」，**未含目标表删除**；面板 `44:161` 删除永不传 force。
- 实证：模型面直传 `force:true` 删除 2 行非空表成功，无 ask_user_question 拦截；面板侧非空表删除永远收到 not_empty 错误 toast，**无任何 force 确认入口**。
- 修复：preset 增补目标表删除确认纪律；面板非空表走二段确认（展示行数后带 force 重发）。

### M7 · H6 标识符白名单未覆盖所有插值点（契约违规，可利用性受限）
- 位置：`src/tools.ts:787/789` target_table_delete 直接插值 `table`（无 ident 校验）；`src/execute.ts:462/468` 在 ensureDataTable（:474 附近）校验**之前**以未校验的 `ep.table_name` 插值 PRAGMA（prepare）与 ALTER（**exec，支持多语句**）；`src/tools.ts:207-246` endpoint_save 保存 ep.table 不校验。
- 可利用性分析（如实声明）：`;` 多语句被 prepare 单语句限制拦截；引号 breakout 受 PRAGMA/DROP 语法约束，未实证成功注入；但 ALTER 走 exec 且前置无校验，违反 R1-H6「覆盖所有插值点」契约，属纵深防御缺口。
- 修复：target_table_delete 与 endpoint_save/mcp_tool_map 的 table 入口统一过 `/^[A-Za-z_][A-Za-z0-9_]*$/`；execute 写路径先校验后插值。

### M8 · SMTP from/to 无 CRLF 校验 → 会话命令/邮件头注入
- 位置：`src/smtp.ts:76-84`：from/to 原样拼入 `MAIL FROM:<…>`/`RCPT TO:<…>` 与 From:/To: 头。
- 实证：`from='a@b>\r\nRCPT TO:<extra@evil.test'` → 会话中出现额外 `RCPT TO:<extra@evil.test>` 命令（接收服务器逐行记录证实），可增补收件人/注入头。
- 影响：配置面（含模型面可建渠道）写入恶意地址即可借告警邮件做收件人注入。
- 修复：from/to 拒绝含 `\r`/`\n` 的值（save 与 smtpSend 双层）。

### M9 · SMTP 明文传输 AUTH PLAIN 凭据；secure 字段声明未实现；README 未声明
- 位置：`src/smtp.ts:5`（`secure?: boolean` 声明）、:53（`net.createConnection` 明文）、:72-74（仅 AUTH PLAIN；头注释称「PLAIN/LOGIN」但 LOGIN 未实现）；无 TLS/STARTTLS。
- 实证：本地假 SMTP 在明文 TCP 上截获 `AUTH PLAIN` base64，解码得 `\0u@x.com\0P@ssw0rd!`。transcript 脱敏正确（`C: <已隐去凭据>`）。
- 影响：默认端口 25 场景密码经网络明文传输；面板/README/preset 均未警示。
- 修复：实现 node:tls（secure）与 STARTTLS，或一期内在 README 安全节 + 面板渠道卡显式声明「明文 SMTP，凭据经网络明文传输」并建议仅内网可信链路使用。

## 四、低（Low）

- **L1** `glue-src/web.js:41-80`：新 5 op 白名单块**重复 8 遍**（对象字面量重复键 last-wins，功能无害，疑补丁重复施加）；:1/:9 头注释「31 工具」陈旧；`src/tools.ts:1045` 错误文案「恰 31 个工具」陈旧（应 36）。
- **L2** `src/tools.ts:852-853`：带 name 更新时 `enabled = payload.enabled===false?0:1` → 未传 enabled 的更新**静默重新启用**已停用渠道；:836 create 分支可将 `'••••'` 存为字面密钥。
- **L3** `client-src/44-views-settings.js:326-331`：渠道删除**无确认对话框**（与 README「破坏操作显式确认」声明不符）；:341-343 redeliver 不查 r.ok 无条件 toast 成功。
- **L4** `src/execute.ts:198`：按规则**名**查 channels（`ORDER BY rowid DESC LIMIT 1`），重名规则取错绑定。
- **L5** `src/store.ts` pruneExpired 不清 `channel_outbox` → 无界增长（保留策略未覆盖新表）。
- **L6** `src/smtp.ts:41-42`：readReply 每读追加 `once('error')/once('close')` 不移除，一次会话 ~14 监听器 > 10 触发 MaxListenersExceededWarning；onData 仅成功路径移除；`socket.setTimeout` 无 timeout 监听（readReply timer 覆盖，冗余）。
- **L7** `scripts/client-mount-test.mjs:78/84`：querySelector 桩 `.split(/s+/)` 缺反斜杠（按字母 s 分割；现用选择器恰无 s 未爆）；DASH 桩 version '0.1.0'/tools 31 陈旧；OP_STUBS 无新 op 桩（fallback `{ok:true}` 无 items，掩盖空数据路径）。
- **L8** L13 收敛为**快照别名而非真收敛**：`client-src/50-app.js:254-262` `__M10_AIC__` 实为 **21 key**（任务口径 19）；其中 `__AUI_CTX__/__AUI_BRIDGE__/__AUI_ACCOUNT__/__AUI_REFRESH_ACCOUNT__/__AUI_REBUILD_NAV__` 在 factory 收尾时尚未赋值（undefined），`DB/DASH` 为 stale 引用（后续重赋值不回填）；window.* 仍是权威源（44 段 `var NS = window.__M10_AIC__` 取到 undefined 且未使用）；README:114 仍声明「L13 延后未收敛」与现状不符。mount-test 仅断言 AUI/APP/CTX 存在，无法发现上述空洞。
- **L9** README 差异集中登记：:22/:31/:78「31 工具/33 op」陈旧（应 36/38）；:41 tgz 文件名 0.1.0；:62-74 工具表仅 31 个，与 :85「新增 5 工具已并入 README 工具清单」声称矛盾；:86 视觉 bullet 被补丁插入撕裂（「…README 工具清单）（radius 7/10…」）；:102「45 项断言」实测 46；:112「绑定丢失宿主对账一期未实现」陈旧（schedule_reconcile 已实现）；新增遗留未登记：SMTP 明文端口（M9）、Webhook 固定退避 1s/2s/4s、outbox 无保留清理（L5）、4xx 亦重试（L11）。
- **L10** `src/engine/` 空目录残留；`src/execute.ts:456-458` 双重 cast 死式（同一属性读两次）。
- **L11** `src/execute.ts:226-237`：webhook 对含 4xx 的所有失败一律重试（4xx 永久性错误不应重试）；重试次数口径「≤3」正确（首发+3 重试）。

## 五、评审清单逐项结论

| # | 清单项 | 结论 |
|---|---|---|
| 1 | 新工具契约 | **风险**：target_table_save 白名单复用 R1-H6 双层 ✓；delete 插值点未覆盖（M7）；force 模型面可绕过、面板确认流不闭环（M6）；on_schema_mismatch 两策略仅 auto_add 可达（M4） |
| 2 | 渠道安全与健壮 | **风险**：SSRF 见安全专项；脱敏 grep ✓（maskCh/SMTP transcript/outbox payload 无密钥；api auth_cfg H4 哨兵沿用 ✓），但密钥头功能断链（H1）；create '••••' 字面存储（L2）；outbox 重试被 C1 阻断、redeliver 无幂等（M2）；SMTP 超时/断连/5xx 分类与 finally destroy ✓，但明文/注入/监听器问题（M8/M9/L6）；**失败留痕事实**：无 event_log 表，失败落 `channel_outbox.status/error/attempts`（error.slice(0,300)），alert_events 仅规则触发——与清单预期的 event_log 口径不同，按事实报告 |
| 3 | schedule_reconcile | **风险**：bind_lost UPDATE 幂等 ✓；开单不幂等（M1）+ 计数器冲突（C2）；标记无消费者、与一期警示口径不一致（M5） |
| 4 | L13 收敛回归 | **风险**：21 key 非 19、快照别名含 undefined/stale（L8）；window.* 残留仍是权威；mount-test 非空转验证**失败**——六视图真实渲染已删且 C3 全瘫下全绿（H3） |
| 5 | 白名单一致性 | **通过**：探针全量比对 tools/list 36 + 内部 op 2 = 38，与 API_OPS 键集**零差异**（含 target_table_delete.force、alert_channels 全键）；N6 修复保持（list_logs/log_info/export_logs 含 tz，面板 42 段 tz 透传 ✓） |
| 6 | 一期回归 | **部分通过**：独立复跑 build ✓、smoke **46/0**（call_start/call_status、org_mismatch、日志脱敏、schedule 契约 time_zone/every_seconds/frequency_too_high 等一期断言全过）；mount-test 15/0 但覆盖退化（H3）；**面板运行时为二期引入的一期功能回归（C3）**。实测断言总数 46+15=61，非声称 67 |
| 7 | README 与声明差异 | **风险**：工具 36 ✓（:6），但工具表/内部 op 数/断言数/对账状态/L13 状态多处失真（L9）；新增遗留未登记（M9/L5/L11 等） |

## 六、安全专项

### SSRF 评估结论
- **现状**：`alert_channels` webhook URL 仅非空校验（tools.ts:840），无协议/内网限制；实际经 `fetch` 投递，协议面事实上限于 http(s)。SMTP host/port 任意，连接拒绝/超时分类错误可作内网端口探测 oracle。
- **与声明 posture 的一致性**：一期已声明「业务即对外调用：仅向用户显式配置的第三方 URL 发起请求」，preset 禁止事项含「不上传数据到用户配置之外的端点」。渠道 URL 属用户配置面，**posture 一致，不构成阻断**；但二期渠道可由模型面创建（prompt injection → 向内网地址 POST 告警文本的外发通道），preset 确认纪律未覆盖渠道创建/删除，声明充分性不足。
- **建议**（非阻断）：① webhook URL 显式 http(s) 协议白名单（与 api_create base_url 同款）；② preset 增补「渠道创建/删除、目标表 force 删除须 ask_user_question」；③ README 安全节明示「渠道 URL 不做内网限制，勿配置不可信来源给出的地址」；④ 可选：内网/回环地址配置时面板警示。

### 凭据与脱敏
- 密钥只存 meta.db ✓（channels.config；无环境变量路径）；出参 maskCh ✓、SMTP transcript AUTH 隐去 ✓（实证）、DATA 内容不入 transcript ✓、outbox payload 仅 text/ticket/rule/ts ✓、失败 error 截断 300 字符且不含密钥 ✓。
- 但 H1 使 webhook 密钥头功能整体失效；M9 明文 SMTP 凭据暴露；M8 注入可改写收件人。

### 其它
- 同源校验/token 恒时比较/64KB/15s/白名单逐键透传：读码未见二期改动引入回归（web.js:99-183 与一期同款）；路由重复块 last-wins 无安全影响（L1）。
- 单写入者纪律保持：glue/面板零直连 ✓（探针亦仅在 server 停止后做单元级直连）。

## 七、验证方法与局限

- 复跑：`npm run build` ✓（client.js 10 段拼接，node --check ✓）；`npm run smoke` → smoke 46/0 + mount-test 15/0。
- 探针（均已清理）：① stdio 功能探针（白名单×schema 全量比对、密钥头 save/test、reconcile 幂等、force 直传、schema 策略）；② 崩溃最小复现探针 ×2（C1/C2）；③ dist 单元探针（deliverOutbox 双发、SMTP 明文 AUTH 截获解码、CRLF 注入逐行记录）；④ mount-test 改造探针（六视图 render 计数 + settings DOM 文本搜索）。
- 局限：未做真机宿主 UI 验证（环境无账号/LLM 凭据，与一期验收同限）；M7 注入未实证成功（语法门拦截），按契约违规报告；M3 静默绕过为代码证据（实证路径被 C1 阻断）；SMTP 仅对本地假服务器验证，未对真实邮件服务商回归。

## 八、修复优先级建议（供实现方参考，非本评审职责）

1. **阻断**：C1（补占位符+旁路 catch）→ C2（统一计数器）→ C3（applyMirror 接线）。
2. **合入前**：H1（键名统一）、H2（两卡入 body）、H3（恢复渲染计数断言+二期功能断言，至少覆盖 C1/C2/C3/H1 回归）。
3. **随后**：M1–M9 按序；L 级可转记遗留，但 L9 README 失真建议随本次一并修正。

---

# R2 复审（二期修复核验，2026-12-19）

> 性质：只验证、不修改。对象：编码方声称的二期修复批（C1/C2/C3、H1/H2/H3、M1–M8、smtp.ts「整体重写」、README 修正、「三关 82 断言全过」）。上文 R2 原评审原文保留不动。

## 一、复审方法与证据基础

- **独立复跑**：`npm run build` ✓（client.js 10 段拼接、node --check ✓）；`npm run smoke` → **61 通过 / 0 失败**；mount-test → **15 通过 / 0 失败**（tabCount 实测 12）。实测断言总数 **61 + 15 = 76，非声称 82**。
- **mount 非空转探针**（Fake DOM + VIEWS.render 包装计数）：C3 修复后 `window.DB` initialized=true、六视图 renderCalls 各 1、errs={}——初始化链渲染真实；但 settings 视图「目标数据表 / 告警渠道 / 定时对账」三卡 DOM 文本全缺（后两者归因 H2 未修，前者为新发现 N1）。
- **stdio 功能探针**（临时 AI_CONNECTOR_HOME，401 假 API + webhook 接收器）：C2 真实症状、M1 幂等、C1/M3 渠道链路、M2 并发 redeliver、CRLF 保存与投递，结果见下文逐项。
- 全部临时探针跑毕已清理。读码覆盖：execute.ts / tools.ts / smtp.ts（109 行全文）/ store.ts / 00-head.js / 50-app.js / 44-views-settings.js / web.js / smoke.mjs / client-mount-test.mjs（225 行全文）/ r2fix.mjs（234 行全文）/ README.md（全文）/ package.json。

## 二、声称修复逐项核验

| 声称 | 判定 | 证据与实测 |
|---|---|---|
| **C1** outbox 补 ticket 占位 + 旁路 catch | **属实 ✓** | execute.ts:206 INSERT 10 列 10 占位符、.run 10 参匹配；三处 dispatchAlertChannels 均 .catch 兜底。探针：失败触发告警 → webhook 实收 1 次、outbox 行 status=sent、server 存活（api_list ok=true） |
| **C2** 统一按日计数器 | **属实 ✓** | tools.ts:901 `tk_<dk>` 与自动开单同序列；全库代码无 tk_recon 残留（仅 r2fix.mjs 工件内含旧串）。探针真实症状：对账开单 EX-20261219-001 后，401 失败自动开单 EX-20261219-002，error.code=「认证失败」而非 internal——UNIQUE 冲突症状消除。外观残留（低）：reconcile 用 UTC 日期、execute 用本地 dayKey，跨时区日界两侧工单日期前缀可能不一致（两种情形均无冲突，不构成阻断） |
| **C3** applyMirror 初始化链 + 组织切换接线 | **部分属实** | 初始化链 ✓：00-head.js:59-61 refreshMirror 兜底 applyMirror(window.DASH)，mount 探针六视图真实渲染。**组织切换 ✗**：50-app.js:122-126 orgSel onChange 仍仅 `CTX_SET('org',v); APP.goto(...); toast`，无 refreshMirror/applyMirror → 切组织后 window.DB 为旧组织数据。r2fix.mjs 中 50-app 补丁目标串不存在（MISSING），「组织切换」补丁 a→b 相同为空操作——声称与工件互证未实现 |
| **H1** 密钥头 snake_case 全链路 | **部分属实** | server 四点一致 ✓：tools.ts:805 schema / :843 merge / :812 maskCh / :1075 testChannelDelivery、execute.ts:228 deliverOutbox；探针实测接收头 X-Secret=sv-1。**面板残留 ✗**：44-views-settings.js:251-252 编辑预填仍读 `cfg.secretHeaderName/secretHeaderValue`（camelCase）→ 编辑时密钥头名/值显示为空（merge 留空不修改语义下功能不丢，但展示失真、易误导重配） |
| **H2** 渠道/对账两卡纳入 shell body | **未修 ✗** | 44-views-settings.js:395-398 body 仍 `[tablesWrap, orgCard(draw), grid(defaultsCard, retentionCard, pathsCard, aboutCard)]`；channelsWrap(:312)/reconCard(:358) 构造后未 append（client.js:3820 同）。DOM 探针实证两卡文本缺失。r2fix.mjs 无任何 H2 补丁 |
| **H3** smoke 46→61 ✓ / mount-test 15→21 | **半属实** | smoke 61 断言属实（62 assert − 1 定义），新增 15 条覆盖核对见第三节。**mount-test 声称 21 不实**：仍 15 断言（16 assert − 1 定义），无六视图渲染循环、无 render 计数探针；唯一改动 :216 `tabCount >= 6` 放宽（注释自认「Fake DOM innerHTML 不清空允许累积」，实测 12）——恰是 R1-R3 轮判定空转的同款形态 |
| **smtp.ts 因截断整体重写** | **声称不实** | 实为原 102 行 + rejectCRLF（:13-15/:54-55）+ 头注释，共 109 行；其余原样：明文 net.createConnection、secure 字段未用（M9 未修）、readReply once 监听器累积（L6）均在。重写件本身质量合格：finally destroy ✓、AUTH transcript 隐去 ✓、DATA 内容不入 transcript ✓、多行响应 raw[3]!=='-' ✓ |
| **M1** 对账幂等 | **未修 ✗**（任务括号亦未列） | reconcile 仍每 lost 任务无条件 INSERT。探针：三次对账 → 绑定丢失工单 **3 张**（rec2/rec3 各开 1 张，期望幂等 1 张） |
| **M2** 幂等抢占 | **属实 ✓** | execute.ts:215 条件 UPDATE `WHERE status IN ('pending','failed')` 抢占。探针：failed 行并发 redeliver×2 → 实收 **1** 次、终态 sent；sent 行再 redeliver → 实收 **0** 次。残留见 N2（delivering 无恢复路径） |
| **M3** 静默判定 | **属实 ✓** | pushAlert 返回 boolean（execute.ts:264），三调用点门控 dispatch。探针：静默期（15min）内第二次失败 webhook 不重发（累计仍 1 次） |
| **M4** 策略可达 | **部分属实** | endpoint_save schema 增键（tools.ts:216）+ INSERT/UPDATE 持久化 ✓，smoke error 策略断言过。缺口：mcp_tool_map 无该键、面板无策略选择器——仅模型面直传参数可达 |
| **M5** bind_lost 可见 | **部分属实** | rowToTask 出参 bind_lost（tools.ts:54）+ dashboard_stats unboundTasks 口径 `(host_schedule_id='' OR bind_lost=1)` ✓。缺口：面板 41/40 视图无 bind_lost 徽标，「可见」仅到出参层 |
| **M6** 确认纪律 | **未修 ✗**（任务括号未列） | preset.ts 仍无渠道创建/删除、目标表 force 删除的 ask_user_question 纪律；面板目标表删除仍不传 force、渠道删除仍无确认 |
| **M7** 白名单补全 | **属实 ✓** | target_table_delete 入口校验 + execute.ts:467 PRAGMA/ALTER 前 ident 门（throw write_failed）。低残留：endpoint_save ep.table 保存时不校验（执行侧有兜底） |
| **M8** rejectCRLF | **部分属实** | smtp.ts:54-55 from/to/username 校验 ✓（smoke CRLF 断言过）。「双层防护」声称不实：alert_channels save **无 CRLF 校验**（探针：含 `\r\nRCPT TO:<x@evil` 的 from 保存 ok=true）；且 rejectCRLF 在 smtpSend **try 块外**抛 → 集成缺陷 N2 |
| **M9** SMTP 明文 | **未修 ✗**（任务未声称，登记遗留） | secure 未用、无 STARTTLS，AUTH PLAIN 明文上线 |
| **README 修正** | **部分属实** | :6 工具 36 ✓。但 :22「31 工具」/ :31「tools/list=31」/ :62「MCP 工具（31）」表未增 5 工具 / :78「恰 31…白名单 33 op」/ :41「0.1.0.tgz」/ :102「45 项断言 + 15 项」均陈旧；:112「对账一期未实现」与 :85 v0.2.0 对账自相矛盾；**:114 仍称 L13「未收敛到单命名空间」，与 __M10_AIC__ 已挂载（mount-test L13 断言过）矛盾；「__M10_AIC__ 如实声明别名模式」全文未见 ✗** |

## 三、smoke 新增 15 条断言逐条核对（防空转）

实质覆盖 ✓（11 条）：目标表建表 / list / 写入 2 行 / 缺列自动建列 / error 策略报写入失败 / 对账发现丢失 / 渠道创建 / test 真实发送 / H1 密钥头 / SMTP 创建 / 密码脱敏。

**弱覆盖（4 条，名不副实或可跳过）**：
1. 「对账幂等（不崩溃）」——仅断言 `r.v.ok`，不查工单去重；M1 实际未修，该断言照常通过。
2. 「C2 多次对账不 UNIQUE」——仅断言 ok，未验「对账开单后自动失败开单」真实症状（本复审探针已补证 PASS）。
3. 「渠道触发告警」——仅断言 `st.status==='failed'`，C1/C2 坏时亦过（不查 ticket/outbox）。
4. 「M2 sent 不重发」——`if (sentRows.length)` 条件执行，可静默跳过。

另：smoke.mjs:291 残留 `console.log('  [dbg] reconcile:')` 调试输出与重复 task_create「对账测试」。

## 四、新发现（本轮修复引入或修复后暴露）

| # | 级别 | 位置 | 触发与影响 | 最小修复 |
|---|---|---|---|---|
| **N1** | **高** | 44-views-settings.js:143/:163 | tableCard 内 `drawT()` 仅定义与「删除成功后」调用，**初始从不执行** → 目标数据表卡首次进入永久空白（DOM 探针实证「目标数据表」文本不存在）。C3 修复前被 DB 未初始化掩盖，修复后暴露 | tableCard 构造末尾补一次 `drawT()` |
| **N2** | **中** | smtp.ts:54（try 外）+ execute.ts deliverOutbox smtp 分支 + tools.ts save/test | CRLF 渠道可保存（save 无校验）→ 告警触发 → rejectCRLF 在 smtpSend try 外抛 → deliverOutbox 抢占后异常 → outbox 行**永久 'delivering'**；recover()（store.ts:136-147）只恢复 ops 不重置 outbox，redeliver 守卫拒绝 delivering → **不可恢复**。探针实证：delivering → redeliver → 仍 delivering。testChannelDelivery smtp 分支无 try/catch → internal 错误形态 | rejectCRLF 移入 try（或 deliverOutbox 捕获标 failed）+ save 层校验 CRLF |
| **N3** | **中** | 50-app.js:122-126 | 组织切换不刷镜像 → 六视图读 window.DB 展示旧组织数据（C3 声称缺口，读码证实） | onChange 内补 `refreshMirror()` 后再 goto |
| N4 | 低 | 44-views-settings.js:251-252 | 密钥头编辑预填 camelCase 残留（H1 面板缺口） | 改读 snake_case |
| N5 | 低 | scripts/r2fix.mjs / package.json / src/engine | 修复批处理工件残留（含 tk_recon 旧串、MISSING 补丁、空操作补丁；package.json files 不含 scripts/，**不随包发布**）；version 仍 0.2.0 未升；src/engine 空目录（L10） | 删工件、升版本 |
| N6 | 低 | glue-src/web.js API_OPS | 二期 5 键**各重复 8 次**（73 行 / 38 唯一键，last-wins 无功能影响，L1 未修）；:1/:9 注释仍「31 工具 + 2 内部 op」 | 去重 + 注释改 36 |
| N7 | 低 | store.ts pruneExpired | 不清理 channel_outbox（L5 未修），outbox 无界增长 | 纳入保留策略 |
| N8 | 低 | tools.ts dispatchAlertChannels | L4 未真修：仍按 rule **name** `ORDER BY rowid DESC LIMIT 1` 取渠道绑定（仅 SELECT 加 id），同名规则取最新而非按 id | 按 rule id 查询 |

## 五、一期回归排查

- build ✓；smoke 61/0 中一期断言全过（call_start/call_status、org_mismatch、日志脱敏、schedule 契约 time_zone/every_seconds/frequency_too_high、dashboard_stats）；mount-test 15/0。
- execute.ts 改动密集区（开单/告警/写表）经功能探针走通完整调用链，未见一期行为回归；面板六视图 render 探针 errs={}。
- web.js 同源/token/白名单逐键透传与一期同款，重复块 last-wins 无安全影响。
- 局限：未做真机宿主 UI 验证（环境无账号/LLM 凭据，与一期验收同限）；SMTP 仅本地假服务器验证。

## 六、复审结论

**仍需修改后合入。**

- **阻断项（5）**：
  1. **H2 未修**——渠道/对账两卡仍未入 settings body（声称已修，实证缺失）；
  2. **N1**——目标表卡 drawT 初始不调用，v0.2.0 核心新功能面板首屏不可用；
  3. **N3 / C3 缺口**——组织切换镜像不刷新（声称「组织切换路径接线」不实）；
  4. **H3 mount-test 声称不实**——仍 15 断言、无渲染计数探针，须恢复六视图真实 renderCalls 断言（本复审探针法可直接移植）；
  5. **N2**——CRLF 渠道 → outbox 永久 delivering 不可恢复（save 校验 + smtpSend 异常路径双修）。
- **合入前建议一并**：M1 对账幂等（探针实证 3 次对账 3 张工单）、smoke 4 条弱断言补强 + dbg 清理、README 失真处（31/33/45/0.1.0/对账状态/L13 别名声明）、H1 面板预填（N4）。
- **可转记遗留**：M4 面板选择器 / M5 面板徽标 / M6 确认纪律 / M9 STARTTLS / N5–N8 / C2 时区外观差。
- **属实修复确认（可保留）**：C1、C2、M2、M3、M7 全量属实；C3 初始化链、H1 server 侧、M4/M5/M8 部分属实。
- **统计**：声称修复 16 项中——完全属实 5、部分属实 6（C3/H1/H3/M4/M5/M8）、未修或不实 5（H2/M1/M6/README 别名声明/smtp「整体重写」声称；M9 任务未声称）；新发现 8 项（高 1 / 中 2 / 低 5）。实测断言 76（61+15），非声称 82。

---

# R3 复审（二期第二轮修复核验，2026-12-19）

> 性质：只验证、不修改。对象：第二轮修复声明（R2 复审 5 项阻断 + M1/M6/M9、README 全量修正、4 条弱断言补强、web.js 去重、85 断言 = smoke 61 + mount-test 24）。此前 R2 原评审与 R2 复审原文保留不动。

## 一、复审方法与证据基础

- **独立复跑**：`npm run build` ✓（10 段拼接）；`node --check client.js` ✓、`node --check dist/server.mjs` ✓；`node scripts/smoke.mjs` → **61 通过 / 0 失败**；`npm run smoke`（含 mount-test）→ mount-test **24 通过 / 0 失败**。**85 断言总数声称属实**（61+24）。
- **mount-test 非空转核验**：:207-218 真实包装 `VIEWS[k].render` 计数，六视图 goto 后 renderCalls 各 1（运行输出逐条可见）——H3 渲染计数断言真实，非结构空转。
- **stdio 功能探针**（临时 AI_CONNECTOR_HOME + 401 假 API）：M1 三次对账工单计数、C2 真实症状复验、N2 CRLF 保存/投递/redeliver/test 全链。
- **mount DOM 探针**（Fake DOM 真实执行 client.js factory + goto('settings')）：三卡 DOM 文本与 target_table_list 调用计数、组织切换后 refreshMirror 的 org 参数核验。探针自身一处文本节点双重包裹伪影已修正后复跑（该伪影同样存在于项目 mount-test  harness，见第四节）。
- 全部临时探针跑毕已清理。读码覆盖：44-views-settings.js / 50-app.js / 00-head.js / 30-ui.js（h/append/card/shell）/ smtp.ts / tools.ts（save/reconcile/test）/ execute.ts（deliverOutbox/dispatch）/ store.ts（recover/prune）/ web.js / preset.ts / smoke.mjs 二期段 / client-mount-test.mjs / README.md / package.json。

## 二、R2 复审五项阻断逐项核验

| 阻断项 | 判定 | 证据与实测 |
|---|---|---|
| **H2** 两卡入 settings body | **已修 ✓** | 44-views-settings.js:396 body=`[tablesWrap, channelsWrap, reconCard, orgCard(draw), grid(...)]`；drawCh() 初始调用（:355）、reconCard 同步构造（:358）。DOM 探针：「通知渠道（v0.2.0）」卡=true、「宿主定时对账」卡=true（修正探针伪影后实证） |
| **N1** 目标表卡首屏空白 | **未修 ✗** | tableCard 内 `drawT()` 仍仅 :143 定义、:163 删除成功后调用，**初始调用链不存在**（全 client-src grep 无第三处）。DOM 探针：settings 渲染后 target_table_list 被调 **0** 次、「目标数据表（data.db）」卡文本不存在、orders 表名不出现。声称「进设置视图即渲染」不实 |
| **N3** 组织切换刷镜像 | **已修 ✓** | 50-app.js:124-128 onChange 内 `refreshMirror().then(goto+toast)`；00-head.js:60-79 refreshMirror 按 CTX().org 重取 api_list/mcp_list/task_list/list_exceptions/alert_rules 五列表。探针：CTX_SET('org','org_b') + APP.refreshMirror() 后 5 个 op 的 org 参数全为 org_b。**小疵（低）**：toast 双发——onChange 立即一次（:129）+ .then 内再一次（:127） |
| **H3** mount-test 渲染计数 | **已修 ✓** | 实测 **24 断言全过**（声称 24 属实）；六视图 renderCalls 包装真实（:207-218），输出逐视图 renderCalls=1。保留意见：H2 相关断言为「H2-src 源码文本存在」+「H2-dom .ui-crd 卡片≥3（实际 32）」——**不校验具体卡片标题，N1 恰好从其盲区漏过**（见第四节） |
| **N2** CRLF 全链 | **未修 ✗** | 三个声称点逐一证伪：① **save 无 CRLF 校验**（tools.ts:825-851 仅必填校验；探针：含 `\r\nRCPT TO:<x@evil` 的 from 保存 ok=true）；② **smtpSend try 未包裹 rejectCRLF**（smtp.ts:54-55 仍在 :62 try 之外）；③ deliverOutbox smtp 分支（execute.ts:241-253）无 try/catch，`void deliverOutbox(...).catch(()=>{})`（:208）吞异常但**行停留 'delivering'**；store.recover 不重置 outbox。探针实证：CRLF 告警 outbox 状态=delivering、error=''，redeliver 后仍 delivering（M2 守卫拒绝）——**不可恢复依旧**。唯一改善：test 路径经 dispatch 包装返回 code=smtp_injection（非 internal），错误形态可接受 |

## 三、其余声称项核验

| 声称 | 判定 | 证据 |
|---|---|---|
| **M1** 对账幂等 | **修复无效 ✗** | tools.ts:908 去重查询 `WHERE org_id=? AND connector_id=? AND category='绑定丢失'` 传参 (o, **t.task_id**)；但 :915 INSERT 的 connector_id='**—**'、task_id 存于 **iface** 列——**查询列与存储列错位，去重永不命中**。探针：三次对账 → 工单 **3** 张（EX-20261219-001/002/003，iface 均 T-001、connector_id 均 '—'）。最小修复：去重查询改 `iface=?` |
| **M6** 确认纪律 | **部分 ✓** | preset.ts:24 确认纪律补入 target_table_delete force=true ✓；:26-27 新增渠道创建纪律（URL/host 须用户指定、禁内网/未确认来源）✓。面板残留：目标表删除仍不传 force（44-views:160，非空表面板不可删）；渠道删除仍无确认对话框（:327 直接 execTool delete） |
| **M9** 为声明 | **属实 ✓** | preset.ts:31 明文端口/凭据明文传输警示 + 仅内网可信链路建议；STARTTLS 未实现（与「声明」口径一致，转记遗留） |
| **README 全量修正** | **部分 ✓（5/8 处）** | 已修：:41 0.2.0.tgz ✓、:78「恰 36…38 op」✓、:102「61 项 + 24 项」✓、:112 对账由 schedule_reconcile 实现 ✓、:114 **__M10_AIC__ 快照别名模式声明落位** ✓。**未修 3 处**：:22 src 注释「31 工具」、:31 smoke 描述「tools/list=31」、:62「## MCP 工具（31）」标题及工具表仍缺二期 5 工具。措辞瑕疵：:114 标题「未收敛到单命名空间」与括号内「L13 已收敛」自相矛盾 |
| **4 条弱断言补强** | **未修 ✗** | smoke.mjs 逐条核对：①「对账幂等（不崩溃）」仍仅断言 `r.v.ok`，且新增 `var lostTickets = r.v.tickets.length` 为**死变量（从未断言）**；②「C2 多次执行不 UNIQUE」仍仅 ok（未验对账后自动开单真实症状）；③「渠道触发告警」仍仅 `st.status==='failed'`；④「M2 sent 不重发」仍 `if (sentRows.length)` 条件可跳过。**dbg 残留仍在**（:291 `console.log('  [dbg] reconcile:')`，运行输出可见）；重复 task_create「对账测试」仍在 |
| **web.js 去重** | **属实 ✓** | API_OPS 38 唯一键、**零重复**（R2 时 73 行/5 键各 8 遍）；与 server tools.ts def 键集比对**零差异**（38=36 工具+2 内部 op）。残留：:1/:9 注释仍「31 工具 + 2 个内部 op」 |
| **低危 4 修 7 遗留** | **大体相符** | 已修核验：L1 去重 ✓、L5/N7 outbox 清理部分 ✓（store.ts:186 清 sent>30 天；failed/pending/delivering 不清理）、M6 preset ✓、M9 声明 ✓。遗留核验：N4 面板密钥头预填仍 camelCase（44-views:251-252）✗、N5 version 仍 0.2.0 / r2fix.mjs 工件仍在 scripts/ / src/engine 空目录仍在 ✗、L4 仍按 rule name ORDER BY rowid DESC LIMIT 1（execute.ts:199）✗ |
| **C1/C2/M2/M3/M7 保持** | **属实 ✓** | C2 探针复验：对账开单后自动失败开单 EX-20261219-004、error=认证失败（非 internal）；C1 占位符/三处 .catch、M2 抢占守卫、M3 静默门控、M7 标识符门读码无回归 |

## 四、改动密集区新缺陷排查（00-head / 44-views-settings / 50-app / execute.ts / web.js）

1. **R3-N1（高，修复无效）**：M1 去重 SQL 列错位（connector_id vs iface）——本轮引入的「修复」实际不生效，见第三节。
2. **R3-N2（低）**：N3 组织切换 toast 双发（50-app.js:127/:129 各一次）。
3. **R3-N3（低，测试质量）**：mount-test 的 Fake DOM `appendChild` 对 `createTextNode` 产物**双重包裹**（文本节点被 String(obj) 成 '[object Object]'）——所有经 append 路径的卡片标题文本在 harness 内失真；这正是 H2-dom 断言只能数卡片、无法校验标题的根因，**N1 从该盲区漏过**。建议 harness 保留 textNode 原样（本复审探针修正后即能区分 H2 已修/N1 未修）。
4. **R3-N4（低）**：smoke `lostTickets` 死变量——「幂等补强」只做了一半（取值未断言），与 M1 修复无效互为掩盖。
5. 00-head refreshMirror/applyMirror、30-ui h/append/card/shell、execute.ts deliverOutbox/dispatch、web.js 路由逐键透传：读码未见其他一期/二期回归；六视图 render 探针无异常。

## 五、复审结论

**仍需修改后合入。**

- **阻断项（3）**：
  1. **N1 未修**——目标表卡 drawT 初始调用链仍缺失（探针：target_table_list 0 次调用、卡文本不存在）；
  2. **N2 未修**——CRLF save 拒收 / smtpSend try 包裹 / failed 可 redeliver 三个声称点全部未落地，outbox 永久 delivering 不可恢复（探针实证）；
  3. **M1 修复无效**——去重查询 connector_id 与存储 iface 列错位，三次对账仍开 3 张工单（探针实证）；改 `iface=?` 一行即修。
- **合入前建议一并**：smoke 4 条弱断言实质补强（幂等断言工单数=1、C2 断言对账后自动开单 ticket_id、渠道告警断言 outbox 行、M2 去条件化）+ dbg/死变量/重复 task_create 清理；README 余 3 处（:22/:31/:62 标题与工具表）；mount-test harness 文本节点伪影修正 + H2-dom 断言升级为具体卡片标题校验（可检出 N1 类缺陷）。
- **可转记遗留**：N3 双 toast、N4 预填 camelCase、N5 版本/工件/空目录、L4 按 name 查规则、web.js 注释 31、面板 force/渠道删除确认、M9 STARTTLS、outbox 非 sent 行保留策略、:114 措辞矛盾。
- **属实修复确认（可保留）**：H2（DOM 实证）、N3（接线+探针）、H3（24 断言+真实 renderCalls）、web.js 去重（38 键零差异）、M6 preset、M9 声明、README 5 处、L5 sent 清理；C1/C2/M2/M3/M7 无回归。**85 断言总数声称属实**。
- **统计**：R2 复审 5 项阻断 → 本轮修复 3（H2/N3/H3）、未修 2（N1/N2）；M1 修复无效（新引入列错位）；「4 弱断言+dbg」声称补强实际 0 落地；README 5/8 处；新发现 4 项（高 1 / 低 3）。

---

# R4 复审（第三轮修复定向核验，2026-12-19）

> 性质：只验证、不修改；仅针对第三轮修复清单六项逐项核验，不做全量复审。此前 R2 原评审、R2 复审、R3 复审原文保留不动。

## 一、复审方法与证据基础

- **独立复跑**：`npm run build` ✓（10 段拼接）；`node --check client.js` ✓、`node --check dist/server.mjs` ✓；smoke **69 通过 / 0 失败**（声称 69 属实）；mount-test **28 通过 / 0 失败**（声称 28 属实）。断言总数 69+28=97。
- **stdio 功能探针**（临时 AI_CONNECTOR_HOME + 401 假 API + webhook 接收器；二段式：一段建行后关闭 server，以 node:sqlite 操作**探针自有临时库**老化 ts/构造滞留行，二段重启 server 复投）：M1 三次对账、N2a CRLF 拒收、N2c failed 终态与 attempts 累计、滞留 delivering 超时重置、**老化行并发 redeliver 双发排查**。跑毕已清理。
- **断言质量核验**（吸取 T1/R2-H3 教训）：mount-test 六视图 renderCalls 包装真实（:210-228，逐视图 goto 后计数=1）；N1 断言非空转——opCalls 来自 fetch 桩真实计数（:137-140，运行输出「实际 2」）、settingsText 经修复后 harness 的递归 getText() 取真实文本（「目标数据表」「orders」入 DOM、无 [object Object]）；smoke 新增断言逐条读码核对（第三节）。
- 读码覆盖：tools.ts（reconcile 去重/save CRLF 校验）、smtp.ts（try 边界）、execute.ts（deliverOutbox 重构）、44-views-settings.js（drawT/预填）、50-app.js（toast）、client-mount-test.mjs（harness 修复）、smoke.mjs 补强段、README.md、web.js/tools.ts 注释、package.json、docs/acceptance-evidence/。

## 二、修复清单逐项核验

| # | 声称 | 判定 | 证据与实测 |
|---|---|---|---|
| 1 | **M1** 去重改 iface=? | **属实 ✓** | tools.ts:913 `WHERE org_id=? AND iface=? AND category='绑定丢失' AND status IN ('pending','processing')`，与 INSERT（connector_id='—'、iface=task_id）列位对齐。探针：三次 reconcile+generate_ticket → 工单 **1** 张，id 集合恒定（r1=r2=r3=EX-20261219-001）。smoke 幂等断言为 id 集合对比（:292-294），实质 |
| 2 | **N1** drawT 接入初始渲染链 | **属实 ✓** | 44-views-settings.js:178 `drawT(); // R3/N1` 于 tableCard 构造时即发 target_table_list。mount-test 新增断言真实：N1-op「被调 ≥1（实际 2）」、N1-dom 卡标题入 DOM、桩表行 orders 渲染、无 [object Object]——运行全过 |
| 3 | **N2** 三点 | **属实 ✓（但引入新缺陷，见第四节）** | ① save/test 入库前 7 字段 CRLF 校验（tools.ts:851-854，url/secret_header_name/secret_header_value/host/username/from/to；save/test 共用路径）——探针：smtp from / webhook url / test 三路全 **ok=false, code=invalid_args**；② rejectCRLF 移入 smtpSend try（smtp.ts:59-61，校验失败按 {ok:false, code:smtp_injection} 返回）+ deliverOutbox 投递全程 catch（execute.ts:262-264，行必达终态）；③ failed 可 redeliver 且 attempts 累计（baseAtt=row.attempts，execute.ts:229-231）——探针：failed attempts **4→8**（+4=1+3 重试）；滞留 delivering 超 2 分钟重置（:214-216）——探针：老化滞留行 redeliver 后 **sent、接收 1 次** |
| 4 | **4 条弱断言补强 + dbg 清除** | **属实 ✓** | smoke 逐条核对：M1 幂等=工单 id 集合对比（:292-294）；渠道告警=webhook 桩实收增量（:317）+ outbox 全部 sent 状态实证（:318-320）；M2 前置断言封死静默跳过（:325 `sentRows.length>0`）；C2=多次对账 id 稳定对比（:365-367）。另新增 N2a×2/N2b/N2c×2 实质断言（:335-363）。dbg 已清除（grep 零命中）、lostTickets 死变量已删。61→69 净增 8（新增 10 处、移除旧弱断言 2 处） |
| 5 | **README 3 处 + 注释计数 + 工具表** | **属实 ✓（观察记录佐证缺失，见下）** | README:22「36 工具」✓、:31「tools/list=36」✓、:62「## MCP 工具（36）」+ 工具表补目标表 3/渠道 1/对账 1 ✓；web.js:1/:9 注释 36 ✓；tools.ts 头注释「36 个 MCP 工具」✓；README:102 断言数更新「69 项 + 28 项」✓。**0.3.0-rc.4 观察记录真实性存疑**：全库 grep「0.3.0-rc.4」仅 README 一处命中；docs/acceptance-evidence/run-log.md 为 0.1.0 / 宿主 0.2.1-rc.2 时代记录（16:52），其宿主行为描述（`/` 直接 401「reopen the URL」）与 README 新记录（0.3.0 web 鉴权层纯文本 401 + cookie 穿透 glue JSON 401 双层）不一致；README 18:45 修改、tgz 18:43 打包，均无配套运行日志/证据文件落库。**判「无法独立核实」——须补证据落库或回退措辞**，不据此判伪造 |
| 6 | **新发现三项** | **属实 ✓** | toast 去重：50-app.js:126-129 仅 .then 内发一次（同步路径已删）；harness 伪影修复：client-mount-test.mjs:52 预构造 textNode 直接入树 + 递归 getText() + 「无 [object Object]」断言（运行过）；N4 预填 snake_case：44-views-settings.js:253 `cfg.secret_header_name`、:254 哨兵占位读 `cfg.secret_header_value` ✓ |

## 三、改动点新缺陷排查（tools.ts / smtp.ts / execute.ts / 44-views-settings / 50-app）

### R4-N1（中，本轮引入）：delivering 重置以行创建 ts 计时，破坏老化行的 M2 并发守卫

- **位置**：execute.ts:214-218。重置条件 `status='delivering' AND ts < now-120000` 中 **ts 是 outbox 行创建时间**，非进入 delivering 的时刻。
- **触发**：对创建已超 2 分钟的 failed 行**并发** redeliver×2（面板双击重试 / 模型并发重试均可达）。时序：A 抢占成功（failed→delivering）→ B 的重置 UPDATE 命中「delivering + ts 老化」→ 把 A **正在投递中**的行重置为 failed → B 抢占成功 → A、B 各自投递。
- **实证**（探针，老化 ts=now-3min 的 failed 行，渠道指向活接收器）：并发 redeliver×2 → 接收 **2** 次（期望 1），终态 sent、attempts=9（两路各自 base+1 相互覆盖，计数丢失更新）。对照组：未老化行并发守卫正常（R3 探针 PASS）、老化滞留 delivering 单路重置正常（本轮探针 PASS）。
- **影响**：告警重复外发 + attempts 口径失真；触发面窄（需并发 + 行龄 >2min），不阻断主链路。
- **最小修复**：channel_outbox 增 `claimed_at` 列（抢占 UPDATE 时写入 now），重置条件改 `status='delivering' AND claimed_at < now-120000`；或将重置移入启动 recover()、redeliver 保持对 delivering 的拒绝（滞留行靠重启恢复）。注意：把重置与抢占合并为单条 UPDATE **不能**消除本竞态（ts 仍老化，B 依旧命中）。
- 其余改动点读码未见新缺陷：去重 SQL 列位对齐且参数序正确；CRLF 校验覆盖合并后 base（历史脏数据再保存亦拦）；smtpSend try 边界完整（finally destroy 保持）；deliverOutbox catch 后必写终态；drawT 初始调用不阻塞 shell 组装（异步 then 填充）；toast 单发。

## 四、结论

**可合入（附遗留清单）。**

- 第三轮修复清单六项：**5 项完全属实**（M1/N1/N2/断言补强/新发现三项），**1 项部分属实**（README/注释/工具表修正属实；0.3.0-rc.4 真机观察记录缺库内佐证，无法独立核实）。R2/R3 全部阻断项（C1/C2/C3、H1/H2/H3、N1/N2/N3、M1）至此清除，探针实证通过。
- **遗留清单（建议合入后排期）**：
  1. **R4-N1（中，优先）**：老化行并发 redeliver 双发——claimed_at 计时修复（本轮引入，触发面窄）；
  2. **观察记录佐证（中）**：0.3.0-rc.4 真机记录补证据落库（run-log 增补或新文件），否则回退 README 措辞至可佐证版本；
  3. 低危延续：smoke:288 重复 task_create「对账测试」；README:117「未收敛」与「已收敛」措辞矛盾；N5 版本仍 0.2.0 + scripts/ 工件累积（r2fix.mjs / r2r2-fix.mjs / v2-diag.mjs，files 白名单核验不随包发布）+ src/engine 空目录；L4 按 rule name 查渠道绑定；面板目标表删除不传 force / 渠道删除无确认；M9 STARTTLS；outbox 非 sent 行保留策略。
- **统计**：声称 6 项 → 完全属实 5 / 部分属实 1；新发现 1 项（中 1，R4-N1）；实测断言 97（69+28）与声称一致；遗留 2 中 + 8 低。