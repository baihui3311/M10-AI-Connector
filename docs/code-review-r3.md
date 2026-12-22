# dsh-ai-connector@0.3.0 代码评审报告（R3 · 三期）

- 日期：2026-12-19　评审人：代码评审（只评审，未修改任何代码；探针用临时 `AI_CONNECTOR_HOME`，跑毕清理）
- 评审对象：`plugin/` 0.3.0 相对二期验收基线（`docs/acceptance-r2.md`，0.2.0 真机验收通过时点）的增量
- 基准：`docs/功能设计稿.md` v2.3（§15.1/§15.2/§15.3、§2.1）、`plugin/README.md`、二期评审 `docs/code-review-r2.md`（含 R4 复审）
- 方法：全量读码（execute.ts / tools.ts / store.ts / smtp.ts / glue-src / client-src 三期触点）+ 独立复跑 build / `node --check` / smoke / mount-test + 自写 stdio 功能探针（26 项观察，含并发/竞态/注入/口径对照）
- 一期/二期报告（code-review-r1.md、code-review-r2.md）保留不动。

## 总体结论：**需修改后合入**

三期核心逻辑（配额判定主链路、审计埋点与掩码、SMTP TLS/STARTTLS、Webhook 4xx/429 策略、outbox 保留、R4-N1 修复保持）实现质量总体良好，116+35 断言独立复跑全绿。但存在 **1 项高危集成断裂**（glue 面板路由白名单未随三期扩键，面板侧全部三期配置**静默失效**且假成功提示）与 **4 项中危**（配额并发可超限、自动重试计数口径偏离 §15.1、rejected 稀释失败率告警分母、plugin_settings 字符串值绕过归一/白名单）。高危项使 README/设计稿声明的「P2/P3 配额分组、P6 组织级配额卡、审计保留、Webhook 重试可配置」等面板能力实际不可用，必须修复后合入；中危项建议本期一并修复或如实降级声明。

分级统计：**高危 1 · 中危 4 · 低危 6 · 观察项 5**（观察项不计入问题分级）。

---

## 一、分级问题清单

### H1（高）glue 面板白名单未随三期扩键——面板侧三期配置全部静默失效，审计导出筛选丢失

- 位置：`plugin/glue-src/web.js` `API_OPS`（dist/glue/web.js 同）；对照 `plugin/src/tools.ts` 各 schema 与 `client-src/41-views-connectors.js:651,718`、`44-views-settings.js:197,224,417-419,447`、`42-views-logs.js:267`。
- 实证（探针 A1，server inputSchema 键 vs glue 白名单全量比对）：
  ```
  api_create / api_update / mcp_create / mcp_update 缺: quota_enabled, quota_limit, quota_window
  mcp_tool_map 缺: on_schema_mismatch
  plugin_settings 缺: org_quota_enabled, org_quota_limit, quota_scope_api, quota_scope_mcp,
                      webhook_max_retries, webhook_backoff, outbox_sent_days, outbox_failed_days, audit_retention_days
  ```
  另 `export_logs` 白名单缺 `source/object_type/action`（server schema 亦未声明，见 L6），而 P4 审计导出（42-views-logs.js:267）显式发送这三键。
- 触发与影响：面板经 `POST /ai-connector/api/<op>` → glue `for (const k of allowed)` 逐键过滤，未列入键**直接丢弃**。后果：
  1. P2/P3 编辑 Modal「配额」分组保存 → server 收不到 quota 三键 → 返回 ok → 面板 toast「已保存」，**配额实际未设置**（假成功）；
  2. P6 组织级配额卡 / 审计保留天数 / Webhook 重试 / outbox 保留四卡保存 → `plugin_settings` 仅收到 `{action:'set'}` → 返回 ok + 未变更 settings → 假成功，且 `window.DASH.settings = r.settings` 使界面回显旧值；
  3. P3 工具映射 Modal「Schema 不匹配策略」保存被丢弃（端点侧经 `endpoint` 对象整体透传不受影响）；
  4. P4 审计导出带来源/对象/动作筛选时导出**未过滤全集**（组织+时间+关键词仍生效），导出范围大于用户所见。
- 为何测试未捕获：smoke 走 stdio 直连 server（绕过 glue 过滤）；mount-test 桩掉 execTool。两面均不覆盖「面板键 → glue → server」集成链。
- 最小修复：`API_OPS` 对应 op 补齐上述键（纯白名单扩列，无逻辑改动）；补一条「client 发送键集 ⊆ API_OPS」的构建期/冒烟断言防再犯。

### M1（中）配额受理时判定但计数依赖终态日志——在途并发可任意超限

- 位置：`plugin/src/execute.ts` `quotaExceeded`（计数 `SELECT COUNT(*) FROM call_logs … status!='rejected'`）+ `engineRun` 受理序；日志仅在调用终态写入（addLog）。
- 实证（探针 B1）：`quota_limit=2/day`，5 个并发 `call_start` 打 800ms 慢端点 → **completed=5、rejected=0、上游实收 5 次**（超限 250%）。
- 影响：限流在并发/快速连发场景失效；超限幅度无上限（取决于在途数量）。§15.1 规定「受理时同步检查」，但计数口径落在终态日志上，受理时看不到在途调用——实现符合条文、违背功能意图。
- 最小修复：`quotaExceeded` 的 used 追加在途计数（`ops` 表 `done=0` 且 spec 匹配 org/connector 的行数），或受理时预占计数、终态核销。dashboard_stats 的 quota 聚合同步口径。

### M2（中）自动重试计数口径偏离 §15.1/§2.1；README 与代码注释声明不实

- 位置：`plugin/src/execute.ts:306-307` 注释「自动/手动重试各成日志行均计入」、`quotaExceeded` COUNT(*)；`plugin/README.md` 三期能力节「重试各成日志行均计入」。
- 事实：自动重试在单次 `engineRun` 的 while 循环内完成，**仅落 1 条 call_logs**（retries 列记次数）；只有手动 `exception_retry` 另成新行。
- 实证（探针 D1）：connB `retries=2/fixed`，1 次调用实际发起 3 次请求 → 配额 **used=1**（§15.1「沿用 §2.1 口径『含重试，每次实际请求计 1 次』」应=3）。
- 影响：配额实际约束的是「调用次数」而非声明的「实际请求次数」，重试放大效应（最多 6 倍）绕过限额；注释/README 与实现不符。
- 最小修复：计数改 `SUM(retries+1)`（rejected 行 retries=0 且已被排除），quotaExceeded 与 dashboard_stats 两处聚合同改；或如实修订 §15.1/README/注释口径为「按调用行计」。二选一，不可维持现状声明。

### M3（中）rejected 计入失败率告警分母——违反 §15.1「不进失败率告警聚合」

- 位置：`plugin/src/execute.ts` `evaluateAlerts` 失败率分支：`SELECT COUNT(*) AS n, SUM(CASE WHEN status='fail' …) FROM call_logs WHERE org_id=? AND ts>=?`（无 status 过滤）。
- 实证（探针 E1/E2 对照）：10 成功+6 失败（失败率 37.5%≥30）→ R1 告警触发 ✓；注入 10 条 quota rejected 后，实际失败率 7/17=41.2%≥30，但新规则 R2 **未触发**（分母被 rejected 稀释为 7/27=25.9%）。
- 影响：配额拒绝越多，失败率告警越难触发——恰在配额吃紧（运营异常高发）时掩盖故障信号。全局 stats.rate 已正确排除 rejected（tools.ts:1016-1019），此处口径不一致。
- 最小修复：该查询加 `AND status!='rejected'`。

### M4（中）plugin_settings 字符串值绕过归一/白名单——审计保留可被设 1 天；非法重试值致「未投递却标 sent」

- 位置：`plugin/src/tools.ts` plugin_settings set 分支：`store.setSetting(k, String(typeof v === 'number' ? norm(v) : v))`——**字符串原样落库，不经 norm/白名单**。
- 实证（探针 F1/F2/F3）：
  - `audit_retention_days:'1'` → 落库 1（白名单 30/90/180/365 应回落 90）；pruneExpired 随即按 1 天清理审计——合规留痕保留期可被模型面一个字符串参数击穿；
  - `webhook_max_retries:'abc'` → 落库 'abc' → deliverOutbox `Number('abc')=NaN` → `for(i<=NaN)` 零次循环、lastError='' → **outbox 标 sent、attempts=0、上游实收 0**（假投递成功，告警丢失且不可 redeliver）。
- 触发：MCP 入参 schema（sNum）不做运行期强校验，模型/外部工具传字符串即达。
- 最小修复：数值键统一 `const n=Number(v); if(!Number.isFinite(n)) continue/err`，再走 norm；布尔键已有 '1'/'0' 归一不受影响。deliverOutbox 对 NaN retriesMax 兜底为默认 3（防御纵深）。

### L1（低）P1 健康行成功率分母含 rejected——与 README「rejected 不计成功率分母」不一致

- 位置：`plugin/src/tools.ts` dashboard_stats health 行：`n += r.n`（全状态）→ `rate=okN/n`。
- 实证（探针 C3）：connA 实际调用全成功（5 success + 1 quota rejected）→ 健康行 rate=**83.3**（应 100）；全局 stats.rate=100 口径正确。配额吃得越满，健康行越「不健康」，与配额徽标语义叠加误导。
- 最小修复：health 分母改 ok+fail（与全局一致），today 总数可保留全状态。

### L2（低）quota reset_at 在 DST 日偏差 ±1 小时

- 位置：`plugin/src/execute.ts` `quotaWindowBounds`：`resetAt = from + 86400000/3600000` 固定毫秒。
- 证据：`from` 用 setHours/setMinutes 按 OS 时区求界本身正确；但 DST 日长度非 24h——经 `tz.ts zonedDayStart`（Intl 法）实测 America/New_York 2026-03-08 日长 **23h**（00:00 EST=05:00Z → 次日 00:00 EDT=04:00Z），resetAt 将比真实次日零点晚 1h（秋令时反向）。影响仅 reset_at 出参/文案/徽标 title，不影响窗口判定与计数。
- 环境限制：本机 OS 时区 Asia/Shanghai 无 DST，未能端到端复现，以上为 Intl 日界对照实证 + 代码推导。
- 最小修复：day 窗口 resetAt 用 `zonedDayStart(now+2*86400000, osTz)` 求真实次日零点（tz.ts 已有 DST 安全函数）；hour 窗口同理可容忍。

### L3（低）审计 org 归属依赖可变闭包 orgCurrent；before 快照在串行队列外取——结构性竞态（未复现）

- 位置：`plugin/src/tools.ts:90-91`（`orgCurrent` 被每个 withOrg 含并行只读 op 改写）、`:1233`（writeAudit `spec.org_id || orgCurrent`，全部 AUDIT_BUILD spec.org_id=''）、`:1278`（before 快照在 dispatch 入口同步取，先于队列执行）。
- 风险：① 审计落库时 orgCurrent 可能已被其他组织的并行 op 改写 → 审计行误归属他组织（org 隔离在审计面破口）；② 两个更新 op 先后入队时，第二个的 before 快照取于第一个执行前 → diff「前值」失真。
- 实证限制：30 轮「org_default 写 + 组织B 并行读×6」探针**未复现**误归属（现实现中被审计 op 的 handler 均为同步体，withOrg→writeAudit 间仅微任务间隙，其他消息在后续宏任务才处理）。属结构性隐患：未来任何被审计 op 引入真实 await（I/O）即打开窗口。
- 最小修复：dispatch 入口捕获 `orgAtDispatch=org(args)` 传入 writeAudit；before 快照移入 `queue.then` 内、dispatchInner 之前。

### L4（低）__m10_audit marker 可被外部调用方伪造——审计来源/操作者不可作信任边界

- 位置：`plugin/src/tools.ts` `readAuditMarker`（无条件采信 args.__m10_audit）；glue 注入点 index.js:20 / web.js:60。
- 实证（探针 G4）：外部 stdio 直连传 `__m10_audit:{source:'panel',actor:'伪造管理员'}` → 审计行如实记 panel/伪造管理员。
- 影响：任何能连到本 server 的调用方（含被提示注入的模型）可伪造审计归属，削弱合规查证价值；无权限提升。详见安全专项结论。
- 最小修复（可选）：glue 启动时经 env 传一次性 nonce，server 仅采信携带正确 nonce 的 marker；或至少在 README/preset 明示「source/actor 为提示性标注，非安全边界」。

### L5（低）preset 双副本三期内容失同步/过时

- 位置：`plugin/src/preset.ts` 末段「SMTP 告警渠道使用明文端口（25/587），凭据经网络明文传输」——v0.3.0 已支持 STARTTLS/TLS，声明过时（且未提示证书校验关闭这一真实风险）；`plugin/preset.md`（文档副本，52 行）无任何 quota/audit/TLS 内容，命令族清单未含 `/connector audit` 的三期语义（运行期以 preset.ts 为准，preset.md 自述非逐字副本，但 README 称其为「文档副本」）。
- 影响：模型面引导与实际能力不符；preset 未告知 quota_exceeded 语义，模型可能把配额拒绝误读为故障。
- 最小修复：preset.ts 更新 SMTP 段（TLS 支持 + 证书校验关闭警示）并补一句配额拒绝语义；preset.md 同步三期段。

### L6（低）export_logs server schema 未声明审计筛选键

- 位置：`plugin/src/tools.ts` export_logs sObj 仅列 keyword/type/connector_id/status/from/to/tz/kind；handler 却读取 `a.source/a.object_type/a.action`（audit 分支）。
- 实证（探针 G5）：直连 MCP 传 source=panel 生效（count=1）——功能可用但模型面不可发现（schema 不列）；面板面则被 glue 丢弃（H1）。
- 最小修复：schema 补三键声明（与 H1 白名单扩列配套）。

---

## 二、评审清单逐项结论（9 项）

| # | 项 | 结论 |
|---|---|---|
| 1 | 配额正确性 | 主链路通过：连接器级优先/组织级兜底、scope api/mcp、rejected 出参四字段完整（C1 PASS）、rejected 不计用量 ✓、不生成工单 ✓、手动重试遇超限工单保持原状态（代码核）。**偏离**：并发超限（M1）、自动重试口径（M2）、失败率聚合（M3）、健康行分母（L1）、reset_at DST（L2）。日界按 OS 时区 ✓（H1 探针：Asia/Shanghai from=16:00Z 正确）。dry_run 计用量：dry_run 发起真实请求，按 §2.1「每次实际请求计 1 次」计入合理，无问题。 |
| 2 | 审计完整性 | WRITE_OPS 22 op 覆盖 §15.2 声明全集（含 plugin_settings/force 类；call_start 不审计 ✓；exception_update 工单流转不在声明范围 ✓）；AUD 发号在串行队列内+同步计数器，单写入者下并发安全（G2 格式 PASS）；掩码全集 `^(token|password|keyValue|clientSecret|secret_header_value|secret)$/i` + auth_cfg/env/headers 整对象兜底，对照真实密钥字段名无遗漏，明文扫描无泄露（G1 PASS）；audit_list 分页 ≤50 ✓、org IN(?, '*') 为 §15.2 明示设计（插件级设置全组织可见，diff 已掩码，可接受）；保留清理边界 ts<now-days ✓ 但白名单可被字符串绕过（M4）。**隐患**：orgCurrent/快照时机（L3）、mcp_tools_refresh 写路径在队列/审计外（观察项）。 |
| 3 | __m10_audit 假设 | **接受（附条件）**。MCP tools/call arguments 按协议透传，宿主不加 schema 校验为当前事实；若宿主未来过滤未知键，marker 丢失仅致 source 降级 tool/model——优雅降级不破坏业务。脆弱性真实存在但后果有限。伪造风险见 L4/安全专项。真机宿主桥转发未闭环（沿一期限制），smoke 仅证直连缺省口径。 |
| 4 | SMTP 加密 | STARTTLS 显式升级（清缓冲+TLSSocket 包裹+重 EHLO）与 465 隐式 TLS 实现正确，smoke v3 真实 TLS 升级/465/AUTH LOGIN/匿名四断言独立复跑通过；AUTH PLAIN `\0user\0pass`/LOGIN 三段 base64 编码正确；IP 主机不传 servername ✓；凭据 transcript 隐去 ✓；CRLF 双层防护保持 ✓。rejectUnauthorized:false 风险评级见安全专项。 |
| 5 | Webhook 策略 | 4xx（除 408/429）一次即 failed（F4：failed/1/1 ✓）；429 例外重试（F5：failed/4/4 ✓）；0–5 钳制与 fixed/exp 退避 ✓；每次投递现读 settings 即刻生效 ✓。**例外**：非法字符串值致零次投递假 sent（M4）。 |
| 6 | 白名单一致性 | tools/list=37 ✓、API_OPS=39 ✓、键集全量比对发现 H1 缺键清单（含 export_logs 三键）；其余 op 键集一致。 |
| 7 | client | P4 子 tab 切换重建筛选/导出按钮 ✓、无轮询定时器（仅 300ms 防抖，视图切换后单次空触发无害）；P1 徽标 >80% warn/100% danger ✓（mount 断言+代码）；i18n zh/en 键集一致 ✓（mount 独立复跑）；XSS：审计 summary/diff/actor 全经 `text`→textContent 渲染，innerHTML 仅清空/静态 SVG，无注入面 ✓。P4 初始 drawTable+drawBody 双取数（轻微冗余，不计问题）。 |
| 8 | 回归 | build/--check/smoke **116/0** + mount-test **35/0** 独立复跑全绿（含一期任务契约/org 隔离/异常重试关键路径与二期渠道/对账断言）；R4-N1 claimed_at 修复保持——failed 行并发 redeliver×2 实收恰 1（F6 PASS）；mount 六视图 renderCalls=1 真实计数非空转 ✓。 |
| 9 | README/声明 | 工具 37 ✓、命令族 9 ✓（/connector audit 实现核对）、白名单 39 ✓、遗留登记四项（证书校验/AUTH 扩展/Webhook 签名/渠道级配置）与代码一致 ✓、outbox 状态机描述与实现一致 ✓。**不实/失同步**：「重试各成日志行均计入」（M2）、「rejected 不计成功率分母」健康行例外（L1）、P2/P3/P6 配额等面板能力声明因 H1 实际不可用、preset 双副本（L5）。 |

## 三、安全专项

1. **__m10_audit 转发假设与伪造（结论：接受，建议文档明示+可选加固）**：假设本身脆弱性有限（降级安全）；真正弱点是 marker 无通道鉴别、可伪造（L4 实证）。本地单用户威胁模型下评为低危；审计 source/actor 应定位为「提示性标注」而非抗抵赖证据。若审计要承担合规查证职责，建议 nonce 加固（glue 经 env 传随机值，server 校验）——成本低、不依赖宿主行为。
2. **SMTP 证书校验固定关闭（中危，已声明遗留）**：`rejectUnauthorized:false` 使 TLS 退化为「加密但不鉴身份」，中间人可截获 AUTH PLAIN/LOGIN 凭据（base64 可逆）。README 已如实登记为计划内遗留，不判隐瞒；但 preset 仍称「明文端口」（L5）致风险告知错位。建议：渠道 Modal 增「校验证书」开关（默认开、自签场景显式关）或 CA 指定；短期至少在面板 SMTP 组与 preset 明示「TLS 不校验证书，凭据有被中间人截获风险」。
3. **密钥掩码**：审计 diff 掩码全集核验通过（G1），密钥永不落明文声明属实；观察项：param_map 固定值（可能含用户填入的密钥类参数）未掩码入 diff（60 字符截断），建议后续按值特征或字段声明扩展。
4. **XSS/注入**：审计渲染 textContent 安全；CRLF 注入双层防护保持（二期 N2 修复无回退）；SQL 全程参数绑定+标识符白名单保持。
5. **保留策略合规**：audit_retention_days 白名单可被字符串击穿至 1 天（M4），合规留痕场景应优先修复。

## 四、观察项（不计分级，供实现方参考）

1. `mcp_tools_refresh`/`api_test`/`mcp_test` 的 DB 写（tool_maps/last_test）在 WRITE_OPS 串行队列外——node:sqlite 单进程同步写下无损坏风险，且不在 §15.2 审计范围（自动发现非用户配置变更），与声明一致；仅提示「仅写操作串行」注释的例外。
2. outbox sent 行保留按创建 ts 而非投递完成时间（§15.3-5 措辞「投递完成时间」）——代码注释已自declared「≈」；晚期 redeliver 成功的旧行会提前进入清理窗口，影响极小。
3. 渠道删除确认 Modal 的未投递 n 计数来源 `alert_channels list` 的 outbox LIMIT 20——未投递行 >20 时警示数低估。
4. param_map 固定值入审计 diff 未掩码（见安全专项 3）。
5. P4 render 初始 drawTable() 与 drawBody()→drawAll() 双取数（audit tab 初始还会多打一次 list_logs）——轻微冗余请求。

## 五、验证证据摘要

- 独立复跑：`npm run build`（10 段拼接）+ `node --check client.js dist/server.mjs` + smoke **116/0** + mount-test **35/0**（后台任务 b0ej0n46p，输出含 v3 全部三期断言与六视图 renderCalls 计数）。
- 功能探针（临时 HOME，stdio 直连 dist/server.mjs，26 项观察）关键输出：
  ```
  PASS [A0] tools/list=37；API_OPS=39
  FIND [A1-*] glue 白名单缺键（H1 清单）
  FIND [B1] quota_limit=2，5 并发 → completed=5 rejected=0 slowHits=5
  PASS [C1] rejected quota={limit:2,window:'day',used:5,reset_at:…} code=quota_exceeded
  FIND [C3] connA 全成功但健康行 rate=83.3（含 rejected 分母）
  FIND [D1] 1 调用 retries=2（3 次请求）→ used=1
  PASS [E1] / FIND [E2] 失败率告警对照：无 rejected 触发；10 rejected 后 41.2% 实际失败率不触发
  FIND [F1] audit_retention_days:'1' 落库 1
  FIND [F3] webhook_max_retries:'abc' → outbox sent/attempts=0/实收 0
  PASS [F4] 400→failed/1/1；PASS [F5] 429→failed/4/4；PASS [F6] 并发 redeliver 实收恰 1（R4-N1 保持）
  PASS [G1] token diff=已修改，全量明文扫描无泄露；PASS [G2] AUD-20261219-000028；PASS [G3] 缺省 tool/model
  FIND [G4] 伪造 marker source=panel/actor=伪造管理员 被采信
  PASS [G5] export_logs kind=audit source 筛选直连生效
  ```
- DST 对照：`tz.zonedDayStart` America/New_York 2026-03-08 日长 23h（Intl 实测）vs quotaWindowBounds resetAt-from 恒 24h。
- org 竞态探针：30 轮跨组织写读并发未复现误归属（L3 定级为结构性隐患的依据）。
- 探针脚本与临时库已清理；未触碰 plugin 源码与 m10test/desktop 等 profile。

## 六、限制与不确定性

- 宿主内面板/命令面真机闭环延续一期限制（browser-auth trust / 无 LLM 凭据）未完成；H1 的「面板静默失效」由 glue 过滤代码 + client 发送键 + 白名单比对三方证据链确证，未做宿主内点击复现。
- L2 DST 偏差为 Intl 日界对照+代码推导（本机 OS 无 DST）；L3 竞态未复现，定级已反映不确定性。
- __m10_audit 经宿主 mcp-client 桥的转发兼容性仅证「直连缺省口径」与协议透传推理，宿主内 marker 到达未实证（与 README 真机验证记录的遗留边界一致）。

## 七、合入建议

1. **必须**：H1 白名单扩键（+L6 schema 补键），并补「client 发送键 ⊆ 白名单」集成断言。
2. **强烈建议本期**：M3（一行 SQL 过滤）、M4（数值归一前置）、M2（SUM(retries+1) 或如实改声明）、M1（在途计数）。
3. 低危项可随下版：L1/L2/L3/L5；L4 与安全专项 2 按合规要求决策。
4. 修复后复跑 smoke/mount + 针对 H1/M1–M4 的定向探针即可收口，无需全量重审。

---

# 复审（R3 修复定向复审 · 2026-12-19）

- 性质：只验证，未修改任何代码；原评审内容保留不动。
- 方法：读码核验全部修复触点 + **独立复算/独立探针**（不信包内断言）：自写 stdio 探针 18 项 + 真实 glue 面板同源路径 harness（`setupWebPanel` + `createPanelCallTool` + token/同源/sec-fetch-site 头 + PassThrough 请求体，桥接真实 MCP client）+ 全新组织组织级配额补测 2 项 + 独立复跑 build / `node --check` / smoke / mount-test。探针用临时 `AI_CONNECTOR_HOME`，跑毕清理。

## 复审总体结论：**可合入（附遗留清单）**

H1 与 M1–M4 全部修复经读码 + 独立探针实证通过；低危五项中 L1/L6 实证通过，L2/L3（org 部分）/L4/L5 以文档告知或部分修复收口（见遗留清单）；新引入机制（inflight、两阶段校验、scope 收窄）未发现回归。遗留均为低危文档/结构性小项，不阻塞合入。

## 一、逐项核验

### H1 白名单补键 —— ✅ 通过（独立复算 + 面板真实路径实证）

- 读码：`glue-src/web.js` 16 键全部补齐——api_create/api_update/mcp_create/mcp_update 各 +`quota_enabled/quota_limit/quota_window`（:12/:16/:22/:26）、mcp_tool_map +`on_schema_mismatch`（:30）、export_logs +`source/object_type/action`（:40）、plugin_settings +9 键（:53-54）。
- **独立双向比对**（探针 W0，listTools 全量 37 工具 schema 键 vs `API_OPS`，不依赖包内断言）：schema→白名单缺键 op 数=0，白名单→schema 缺键 op 数=0；API_OPS=39。
- **面板同源路径独立 harness**（非 stdio 直连）6 项全过：
  ```
  PASS [P1] 面板 plugin_settings set → 直连 get 回读：audit_retention=180 org_quota=1/50 wh_retries=2（真实落库，非假成功）
  PASS [P2] 面板 api_create 配额三键 → dashboard quota 行 limit=7 window=hour
  PASS [P3] 面板写审计 source=panel actor=admin（marker 注入全链路，≥2 条）
  PASS [P4] 面板 export_logs kind=audit 筛选透传：source=panel count=2（=audit_list total）；source=command count=0
  PASS [P5] 面板非法设置值 → ok=false code=invalid_args
  ```
- 包内防再犯断言核验真实存在非空转：`scripts/smoke.mjs:583-592`（H1a 白名单⊆schema 全 op 一致性）、`:657+`（H1b 面板同源路径探针，独立 panel-home 存储）；复跑输出含 6 条 H1 探针断言全 ✓。

### M1 在途原子占用 —— ✅ 通过

- 读码（`src/execute.ts:300-470`）：`inflight` 为**进程内存 `Map<string,number>`**（键 `org|connectorId` / `org|*`；修复声明称「inflight 表」，实非 DB 表——语义等价，措辞差异不构成问题）。`quotaAcquire` 同步「判定+占用」，node 单线程受理段无 await 窗口；`engineRun` 外层 `try { engineRunInner } finally { quotaRelease(acq.key) }` 覆盖成功/失败/异常全终态；rejected 路径未占用无需释放；`quotaRelease` 计数归零即 `delete`，键空间有界。崩溃丢失方向=「少计不误拒」，代码注释已如实声明。
- 独立并发探针：
  ```
  PASS [M1a] limit=2 三并发（800ms 慢响应）：completed=2 rejected=1 slowHits=2（修前 5 并发全过）
  PASS [M1b] 终态后再调用：rejected used=2（在途已释放不叠加）
  PASS [M1c] 失败终态释放：1 次 failed 后 4 并发 completed=4/4（limit=5，失败在途不残留）
  PASS [ORG-fresh] 全新组织 org_quota_limit=3 跨连接器 4 并发：completed=3 rejected=1
  PASS [ORG-release] 组织级终态后再调用：rejected used=3（在途零残留）
  ```
  （ORG 首跑 FIND 系探针设计缺陷——默认组织日窗已含主探针 30+ 条日志 + `call_status` 未带 org_id；换全新组织并修正后全过，非代码缺陷。）

### M2 重试计数口径 —— ✅ 通过

- 读码：`quotaUsed = COUNT(*) + IFNULL(SUM(retries),0)`（`status!='rejected'`），对齐 §15.1「每次实际请求计 1 次」。
- 探针：`PASS [M2] retries=2（3 次实际请求）→ used=3`（修前 used=1）。

### M3 告警分母与 scope —— ✅ 通过，无回归

- 读码（`execute.ts:187-192`）：失败率查询加 `AND status!='rejected'`；scope 非空时 `AND connector_id IN (?,?,…)` **参数化**收窄（无注入面）。
- 探针：`PASS [M3]` 10 条 rejected 注入后实际失败率 7/17=41.2%≥30 → 新规则 R2 正确告警（修前不触发）。
- 回归：smoke 既有告警断言（含 scope 场景）复跑全绿，收窄未破坏既有口径。

### M4 两阶段校验 —— ✅ 通过

- 读码（`tools.ts:780-825`）：validators 表（numV 数字化 / bool01 归一 / 非法抛 `invalid_args`），**先全量校验 updates 再统一写入**，杜绝部分写入。布尔非法值静默归 '0'（可接受）。
- 探针：
  ```
  PASS [M4a] audit_retention_days:'1' → invalid_args，原值 180 保持
  PASS [M4b] 混合合法+非法（logDays:7 + audit:'1'）→ 拒绝且 logDays 保持 30（不部分写入）
  PASS [M4c] 合法值全生效：数字字符串 '90'→90、布尔 true→1、枚举 'fixed'、logDays:30（既有合法设置无破坏）
  PASS [M4d] webhook_max_retries:'abc' → invalid_args（修前落库致假 sent）
  ```

### 低危五项

- **L1 健康行分母** ✅：`tools.ts:1053-1059` `realN = n - rejN`；探针 `PASS [L1] connA 全成功+多次 rejected → rate=100`（修前 83.3）。
- **L2 DST** ✅（文档化收口）：README:96 已标注 ±1h 近似；代码注释同步。原建议「修复或如实声明」取后者，可接受。
- **L3 审计 org 快照** ⚠️ 部分修复：`tools.ts:1294-1306` dispatch 入口 `orgSnap` 捕获传入 writeAudit，org 归属竞态已修；**before 快照仍在串行队列外**（:1298），并发排队更新的 diff 前值失真隐患残留（见遗留 R-3）。
- **L4 marker 伪造** ✅（文档化接受）：README:97 + preset.ts:32 均已告知「来源标注非安全边界」。
- **L6 export_logs schema** ✅：`tools.ts:612-613` +source(sEnum)/object_type/action；P4 实证筛选透传。
- L5（preset 配额语义提示）未做，原即为可选项（见遗留 R-4）。

## 二、新引入排查

- **inflight 泄漏**：四重验证无残留——M1b（成功终态）、M1c（失败终态）、`PASS [LEAK] 2 成功后第 3 次 used 恰 2`、ORG-release（组织级）；Map 归零即 delete，键空间有界。
- **quotaRelease 异常路径必达**：try/finally 包裹 engineRunInner 全体；acquire 失败路径未占用；quotaAcquire 自身抛错时无占用可漏。
- **scope 收窄回归**：smoke 既有告警断言全绿（见 M3）。
- **两阶段校验回归**：M4c 合法值（数字字符串/布尔/枚举）全生效 + smoke 既有设置断言全绿。

## 三、三关独立复跑

```
[build] client.js assembled: 10 segments / [build] done
node --check client.js && node --check dist/server.mjs → --check OK
smoke：135 通过 / 0 失败（含 H1a 一致性 + H1b 面板路径 6 断言，较修前 +19）
mount-test：35 通过 / 0 失败
```
与修复声明一致。m10test 宿主内通过为修复方声明，本轮未独立复跑（延续真机限制，见下）。

## 四、遗留清单（均低危，不阻塞合入）

| # | 项 | 位置 | 说明 |
|---|---|---|---|
| R-1 | 计数口径机制措辞未更新 | `plugin/README.md:87` | 仍写「重试各成日志行均计入」；实际实现为 `COUNT(*)+SUM(retries)`（结果正确，机制描述失实），建议改为「日志行 + 行内 retries 累计」 |
| R-2 | preset.md 文档副本未同步三期 | `plugin/preset.md` | grep TLS/marker/配额/audit 零匹配；preset.ts 已更新而 md 副本滞后 |
| R-3 | before 快照仍在串行队列外 | `plugin/src/tools.ts:1298` | L3 部分修复残留：并发排队更新的审计 diff 前值可能失真（org 归属已修）；30 轮竞态探针未复现，结构性隐患 |
| R-4 | preset 无 quota_exceeded 语义提示 | `plugin/src/preset.ts` | 原 L5 可选项，未做 |
| R-5 | 已声明接受的边界 | README:95/97 | SMTP 证书宽松校验（评估结论：短期维持、列入后续评估）；marker 可伪造已文档化为非安全边界 |

## 五、限制与不确定性

- 面板路径经真实 glue handler harness 实证（token/同源/过滤/marker 全链路），但宿主内浏览器点击闭环仍未做（延续一期 browser-auth 限制）；m10test 通过为修复方声明。
- L2 DST 维持代码推导 + 文档标注收口（本机 OS 无 DST）；R-3 竞态未复现，定级反映不确定性。
- 探针脚本（m10-r3-review.mjs）与临时 HOME 已清理；未触碰 plugin 源码与 m10test/desktop 等 profile。

---

# v0.4.0 安全复审（R8-sec · 2026-12-22）

- 性质：只验证，未修改任何代码；原评审与 R3 复审章节保留不动。
- 复审对象：v0.4.0 安全修复 **commit `5e7976b`（源）+ `4c08115`（产物）**，针对外部安全评审指出的 0.3.7 缺陷（cookie 前缀即身份 / cookie 按主机共享跨端口 / 忽略 Origin → CSRF/本地越权）。
- **锚定与边界**：HEAD=`4c08115`（0.4.0）；实装 `C:\Users\admin\.dsh\profiles\m10-web\node_modules\dsh-ai-connector`（package version 0.4.0）的 `dist/glue/web.js`/`client.js` 与 HEAD 产物 **sha256 逐字节一致**（`a9c138…`/`16f605…`），运行实例（PID 15336，2026-12-22 21:17 启动）即 0.4.0。**工作区另有未提交 0.4.1-dev 改动**（R9-a 订阅单路径 / R9-b 重载时间窗 / preset.md 单一来源生成），不在本次 0.4.0 复审范围内，仅在「新引入排查」中作为对照提及。
- 方法：读码（glue-src/dist web.js + 宿主 `packages/host/webserver/src/index.ts`、`injections.ts` + `vendor/cordis` 4.0.5 事件/inject/fiber 语义）+ **真实 cordis 4.0.5 root ctx + 真实 http server** 包裹 HEAD 0.4.0 glue handler 的独立探针（14 断言）+ **live m10-web 0.4.0 HTTP 探针**（7 案）+ 0.4.0 重载守卫 vm 实证 + 补充三关复跑。

## 复审总体结论：**评审向量全部关闭，可合入（附 1 项低危新发现 + 观察项）**

0.3.7 的三条攻击向量（cookie 前缀即身份、跨端口 cookie 共享 + SameSite 同站携带、忽略 Origin）经读码 + live 实例 + 真实 cordis/http 探针三重实证**全部关闭**；0.3.6 的 index-inject 缺口经 webServer 上下文订阅修复，token 可靠下发。新发现 **1 项低危**（0.4.0 inject 回调微任务延迟与同步 fallback 检查并存导致 index-inject **双注册**，token 每次渲染 push 两行——功能无害、dispose 无永久泄漏；工作区未提交的 0.4.1 R9-a 已修），不阻塞 0.4.0 合入。

## 一、评审向量逐条关闭确认（要求 5）

| 向量 | 0.3.7 缺陷 | 0.4.0 修复 | 实证 | 状态 |
|---|---|---|---|---|
| V-1 cookie 前缀即身份 | `dsh-auth-*` 存在即放行，不校验值 | cookie 凭证分支整体移除，token 唯一凭证 | live「仅 cookie 同源」401；harness V4/V7 | ✅ 关闭 |
| V-2 跨端口 cookie 共享 + SameSite 同站携带 | 本机他端口种 `dsh-auth-x=1` → 浏览器自动携带 → POST 放行 | 无 token 即拒，cookie 不参与判定 | live「仅 cookie 跨源(本机他端口)」403；harness V5 | ✅ 关闭 |
| V-3 忽略 Origin | cookie 分支不看 Origin | 无/错 token 跨源 403（同源 401） | live「无 token 跨源」「错 token 跨源」403；harness V6/V8 | ✅ 关闭 |
| 0.3.6 index-inject 缺口 | 插件 ctx 直订阅 token 注入不可靠 | `ctx.inject(['webServer'], webCtx => webCtx.on(…, {global:true}))` | harness INJ/GLOBAL（token 32 字符下发、监听 global=true） | ✅ 关闭 |

## 二、要求 1：cookie 分支移除彻底性 + 判定顺序

- **grep 残留**：`glue-src/web.js` 与 `dist/glue/web.js` 中 `dsh-auth` 仅出现在**注释**（:121 历史说明、:139-141 修复理由），**无判定代码**；`hasHostSession`、`startsWith('dsh-auth-')` 零匹配。src/dist 内容一致（diff 空）。
- **判定顺序**（web.js:144-149）：`if (!checkToken(req, token)) { if (!checkSameOrigin(...)) → 403 cross_origin; else → 401 unauthorized }`。即「有效 token → 放行（Origin 不限，含 `dsh-app://` 与无 Origin）→ 200；无/错 token 同源 → 401；无/错 token 跨源 → 403」，与要求完全一致。`checkToken` 用 `timingSafeEqual` 定长比较（:97-102）。
- mount-test R8-sec 源断言固化（`token 判定先行` / `cookie 分支已撤销不残留` / `webServer 上下文订阅 + {global:true}`），补充复跑全 ✓。

## 三、要求 2：{global:true} 修复正确性（含宿主语义如实核验）

- **订阅位**：web.js:187-190 `ctx.inject?.(['webServer'], (webCtx) => { … disposeInject = webCtx.on('webserver/index-inject', …, { global: true }); })`，与范式 `packages/api/remote-access/src/index.ts:138`、`packages/client/connection/src/index.ts:141` 的 `ctx.inject(['webServer'], webCtx => webCtx.on(…))` 同构。
- **宿主 fresh 收集**：`packages/host/webserver/src/index.ts:571-575` `collectIndexInjections()` 每次 `this.ctx.emit('webserver/index-inject', table)` 新建 table，`renderIndex` 每次渲染都调用 → 订阅者 push 当次 live token，不依赖 HTML 缓存。✓ 桌面/缓存场景 token 全局可靠。
- **cordis global 语义**（`vendor/cordis` 4.0.5，运行时经 `apps/cli/node_modules/@deepseek-ai/cordis → vendor/cordis` 符号链接确认）：`EventOptions.global`＝「Receive the event regardless of context filter checks」（events.ts:116）；dispatch 过滤 `.filter(hook => hook.global || !filter || filter.call(thisArg, hook.ctx))`（events.ts:173，编译产物 lib/index.js 同文）。语义＝跨 scope 绕过过滤，**与注释声明一致**。
- **如实指出的 nuance**：宿主 `collectIndexInjections` 的 emit **不带 thisArg**（首参为事件名字符串）→ dispatch 的 `filter=undefined` → 该路径**所有监听均收事件，与 global 无关**。故在此 emit 路径上 `{global:true}` 是**冗余但无害**的防御项；范式 remote-access/connection 均**不带 global** 亦正常工作。真正起作用的是「在 webServer 上下文内订阅」保证注册时机。注释「事件按 scope/bundle 隔离，插件 ctx 直订阅可能收不到宿主侧 emit」的隔离理由**在 cordis 4.0.5 此路径上不精确**——探针实证插件 ctx 直订阅（fallback）同样收到了 emit（见 DUP 第二行）。此为文档/理由层观察项，非功能缺陷；修复本身正确有效。

## 四、要求 3：探针矩阵独立复跑

**live m10-web 0.4.0（真实运行实例，产物哈希与 HEAD 一致；只读 op `dashboard_stats`）：**
```
同源+仅cookie(dsh-auth-x=1)        → 401 unauthorized
跨源+仅cookie(本机他端口 :9999)     → 403 cross_origin
跨源无token(evil.example)          → 403 cross_origin
同源无token无cookie                → 401 unauthorized
错token+cookie同源                 → 401 unauthorized
错token跨源                        → 403 cross_origin
localhost别名同源+cookie           → 401 unauthorized
```
**真实 cordis 4.0.5 + 真实 http（HEAD 0.4.0 handler，token 经 index-inject 实取）：**
```
PASS [V1] 有效token + Origin dsh-app://renderer + sec-fetch-site cross-site → 200 ok=true（桌面正路径）
PASS [V2] 有效token 无Origin无sec-fetch-site → 200
PASS [V3] 有效token + 跨源 evil.example → 200（token 优先于 Origin）
PASS [V4] 仅cookie无token同源 → 401 unauthorized
PASS [V5] 仅cookie跨源(本机他端口) → 403 cross_origin
PASS [V6] 无token无cookie跨源 → 403
PASS [V7] 错token+cookie同源 → 401
PASS [V8] 错token跨源 → 403
PASS [MARKER] 面板写 op marker source/actor=panel/admin
PASS [WL] 白名单过滤仍生效（api_list keyword 在/evil_key 不在）
```
要求 3 四案（有效 token+dsh-app://renderer→200 / 仅 cookie 同源→401 / 仅 cookie 跨源→403 / 无 token 跨源→403）全部命中。

## 五、要求 4：新引入排查

### F-1（低）index-inject 双注册——inject 微任务延迟 vs 同步 fallback 检查（0.4.0）

- 位置：`glue-src/web.js:185-194`（0.4.0）。`disposeInject=null; try{ ctx.inject(['webServer'], cb) }catch{}; if(!disposeInject && ctx.on) { disposeInject = ctx.on(…) }`。
- 根因：cordis `ctx.inject` → `plugin` → Fiber `_reload()` 顶部 `await Promise.resolve()`（fiber.ts:646+）→ **回调微任务延迟**执行；而 `if(!disposeInject)` 是**同步**检查，此刻 inject 回调尚未跑、`disposeInject` 仍 null → **fallback `ctx.on` 必然先注册**；微任务后 inject 回调再注册 `webCtx.on` 并**覆盖** `disposeInject` → fallback 的显式 disposer 丢失。
- 实证（真实 cordis）：`PASS [DUP] 监听数 同步后=1 → 微任务后=2 → 稳定=2；emit 一次 token 行数=2（值一致=true）`。
- 影响评估：**功能无害**——两行 token 值相同，宿主 `injections.ts:49-56` 对 global 行逐行渲染 `<script>globalThis[name]=value</script>`（**无去重、无重复报错**），幂等赋值；不会重演 R5 的 assertNever 炸渲染。
- 泄漏评估：**无永久泄漏**——`PASS [DISPOSE] dispose 后路由注销=true 监听数 2→0`；丢失显式 disposer 的 fallback 监听由 cordis「监听随 owning fiber 自动卸载」兜底清理（events.ts register/fiber 卸载）。webServer 重启时 inject fiber 重载旧监听自动清理、fallback 常驻，稳态恒 2 监听，**有界不增长**。
- 最小修复方向：fallback 仅在 `ctx.inject` 不存在时注册，或延迟到 microtask 后再判定，或同时持有两个 disposer。**工作区未提交的 0.4.1 R9-a 已采「单路径」修复**（移除 fallback，注释明言「旧实现 inject 回调 + 插件 ctx.on 兜底并存时同一 token push 两次、兜底 disposer 被覆盖」）——与本独立发现一致，但属 0.4.1 范围、尚未提交。

### 401 自动重载防循环（0.4.0）—— ✅ 可靠

- 位置：`client-src/00-head.js`（0.4.0）：401 时经 sessionStorage 永久标记 `m10-401-reloaded` 守卫，置标记后 `location.reload()`，每会话仅一次。
- vm 实证：`PASS [RELOAD] 首次401重载=1 二次401累计=1（防循环）403后=1 502后=1 sessionStorage禁用时重载=0 标记=1`。标记先于重载置位、同源 sessionStorage 跨重载存活 → 二次 401 不再重载；sessionStorage 不可用（抛错）→ catch 返回 false 不重载（受限环境安全）；仅 401 触发（403/502 不重载）。**防循环可靠**。
- 观察项（0.4.0）：永久标记下，首次重载后若 token 仍失效，后续 401 不再重载但文案仍称「已自动刷新，请重试」——文案与行为矛盾。工作区未提交 0.4.1 R9-b 改为 60s 时间窗 + 诚实文案（「即将自动刷新」/「已自动刷新过，请手动强刷」）已处理，属 0.4.1 范围。

## 六、遗留与观察项清单

| # | 级别 | 项 | 位置 | 说明 |
|---|---|---|---|---|
| S-1 | 低 | index-inject 双注册 | glue-src/web.js:185-194（0.4.0） | 功能无害、无永久泄漏（F-1）；工作区 0.4.1 R9-a 已修（未提交） |
| S-2 | 观察 | global 理由不精确 | web.js:179-184 注释 | cordis 4.0.5 此 emit 无 thisArg 过滤，global 冗余但无害；隔离 rationale 与版本语义不符（§三 nuance） |
| S-3 | 观察 | 0.4.0 重载文案矛盾 | client-src/00-head.js（0.4.0） | 永久标记后文案仍称已刷新；工作区 0.4.1 R9-b 已修（未提交） |
| S-4 | 观察 | 多 webServer 理论面 | global:true 监听 | 若宿主存在多 webServer 实例，global 监听会向各自 index 注入本插件 token；单 profile 单 webServer 下不构成实际向量 |

## 七、补充三关复跑（工作区，含未提交 0.4.1-dev，非 0.4.0 锚定）

```
[build] preset.md generated from dist/preset.js (single source) / [build] done
node --check client.js && node --check dist/server.mjs → --check OK
smoke：139 通过 / 0 失败
mount-test：65 通过 / 0 失败（含 R8-sec 三断言全 ✓）
upgrade-test：13 通过 / 0 失败
```
注：此组数字反映**工作区 0.4.1-dev**（mount 35→65、smoke 135→139 系 0.4.1 新增断言），仅作仓库整体健康补充佐证；0.4.0 的权威证据为 §四真实 cordis/http 探针（HEAD 产物）与 live m10-web 探针。build 后 git status 仍为既有 8 个 0.4.1-dev 改动文件，无新增产物漂移。

## 八、限制与不确定性

- live m10-web 的「有效 token→200」正路径需宿主 launch token（进程内存态、GET / 需宿主会话鉴权，不可得且不应提取凭据密钥）→ 以**真实 cordis + 真实 http 包裹 HEAD 0.4.0 产物**的 harness 补全正路径（V1/V2/V3），产物哈希与实装一致，证据等价。
- 宿主内浏览器点击闭环延续一期 browser-auth 限制未做；{global:true} 的跨 scope 必要性以宿主源码 + cordis 语义读码判定（§三），非真机多 scope 复现。
- 工作区处于 0.4.1-dev 活跃改动中（复审期间 glue-src/client-src 由 0.4.0 演进至 R9-a/R9-b）；本复审严格锚定 HEAD 0.4.0 commit 与哈希一致的实装产物，0.4.1 改动仅作对照。
- 探针临时目录（`…/Temp/m10r8`）跑毕清理；live 探针仅只读 op、未触碰 m10-web profile 文件与 desktop/m10-headless。