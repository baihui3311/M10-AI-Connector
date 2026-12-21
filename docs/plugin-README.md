# dsh-ai-connector · M10 AI Connector

第三方系统统一接入与数据汇聚中枢（DSH 插件）。以配置化方式接入第三方 WebAPI 与 MCP Server，把返回数据经字段映射、校验后写入本机 SQLite（data.db），统一留痕（调用日志 + 6 节点处理链路）与统一排障（异常工单 + 告警 + 重试）。基于 DeepSeek Harness 构建。

- 显示名：**M10 AI Connector**（侧栏 order 56）
- MCP server：`ai_connector`，工具前缀 `mcp__ai_connector__`，恰 **39 个工具**（v0.3.0-R5 = v0.2.0 的 36 + audit_list + dashboard_stats/org_admin 转正）
- 命令族：`/connector`（9 条子命令，v0.3.0 新增 `audit`）
- 三交互面：MCP 工具（模型面）+ `/connector` 命令卡（会话面）+ Web 面板六视图（`sidebar.panellist` + `main` slot）
- 平台能力：多组织（org_id 三级降级）、中英双语（面板全键 zh/en）、多时区（存 UTC 显示按 IANA）、明暗主题（浅/深/跟随宿主）、**调用配额限流（连接器级 + 组织级）**、**操作审计（配置变更类留痕）**
- 数据落位：`%LOCALAPPDATA%\dsh-ai-connector\{meta.db, data.db, exports\}`（`AI_CONNECTOR_HOME` 可整体迁移）；卸载不删数据

## 包结构

```
dsh-ai-connector/
├─ package.json         # exports：. = glue / ./server = stdio / ./client = 面板；engines dsh>=0.2.0
├─ cordis.patch.yml     # bundle patch：单条目 insert 挂载 glue（stdio 条目由 glue 程序化挂载）
├─ preset.md            # MCP instructions 文档（build 从 src/preset.ts 自动生成，勿手改；运行期经 initialize 注入）
├─ client.js            # 浏览器面板（宿主共享 React require + 手写 h()；零 JSX 零构建链）
├─ client-src/          # 面板源分段（build 时拼接为 client.js；非运行时依赖）
├─ glue-src/            # glue 源（纯 JS，无宿主类型依赖；build 时拷入 dist/glue）
├─ src/                 # server TypeScript 源（node:sqlite / WebAPI 引擎 / 上游 MCP 客户端 / 37 工具）
└─ scripts/{build,smoke,client-mount-test}.mjs
```

## 构建 / 冒烟

```bash
npm install
npm run build     # tsc 编译 src→dist；dist/server.mjs；glue-src→dist/glue；拼接 client.js
npm run smoke     # MCP SDK stdio 冒烟：initialize / tools/list=37 / 真实 HTTP 测试+调用 / dry_run /
                  # data.db 写入 / 失败自动开单 / exception_retry 异步 / task 契约（time_zone IANA、
                  # every_seconds=30→frequency_too_high）/ org 隔离与 org_mismatch / dashboard_stats
```

smoke 内置本地假 WebAPI（GET /api/orders，401 探针），数据写入临时 `AI_CONNECTOR_HOME`，跑完自动清理。

## 安装 / 升级（DSH profile）

```bash
npm pack                                        # 出 dsh-ai-connector-0.3.3.tgz
dsh plugin --profile <p> add <tgz 或本地目录>      # 安装（engines.dsh 安装前预检）
dsh --profile <p> --dump-config                 # 校验 bundle 组合树
dsh plugin --profile <p> remove dsh-ai-connector # 卸载（数据保留于 %LOCALAPPDATA%）
```

## `/connector` 命令族

| 命令 | 行为 |
|---|---|
| `/connector` | 总览卡：接入数 / 今日调用与成功率 / 待处理异常 / 未绑定任务警示 / 最近告警 |
| `/connector api [list [关键词] \| new \| test <名称或id> \| on\|off <名称或id>]` | API 连接器 |
| `/connector mcp [list [关键词] \| new \| test <名称或id> \| tools <名称或id> \| on\|off <名称或id>]` | MCP Server |
| `/connector call <连接器> <端点或工具> [--dry]` | 立即调用/试调用（call_start + 短轮询 8×800ms） |
| `/connector logs [关键词]` | 最近调用日志卡（默认 20 条） |
| `/connector audit [关键词]` | 操作审计卡（配置变更类事件：时间/操作者/对象/动作/摘要，默认 20 条） |
| `/connector exceptions [all]` | 工单列表卡（all 含已解决/忽略） |
| `/connector retry <工单号>` | 手动重试 + 短轮询结果卡（停用连接器提示临时放行确认） |
| `/connector settings` | 设置卡（默认值/保留策略/meta.db 路径/版本） |

命令实现纪律（范式同款）：glue 直接 `ctx.tools.execute` 调工具并返回文本卡，不向模型注入消息；取数读程序化 `value`；post-execute 钩子跳过 glue 自有 callId。

## MCP 工具（37）

| 组 | 工具 |
|---|---|
| API 连接器（6） | `api_create` `api_list` `api_info` `api_update` `api_delete` `api_test` |
| 端点（2） | `endpoint_save` `endpoint_delete` |
| MCP 连接器（6） | `mcp_create` `mcp_list` `mcp_info` `mcp_update` `mcp_delete` `mcp_test` |
| MCP 工具（2） | `mcp_tools_refresh` `mcp_tool_map` |
| 采集任务（4） | `task_create` `task_list` `task_update` `task_delete` |
| 调用执行（2，异步） | `call_start` `call_status` |
| 日志（3） | `list_logs` `log_info` `export_logs` |
| 异常（4） | `list_exceptions` `exception_info` `exception_update` `exception_retry` |
| 设置告警（2） | `alert_rules` `plugin_settings` |
| 目标表（3，v0.2.0） | `target_table_list` `target_table_save` `target_table_delete` |
| 告警渠道（1，v0.2.0） | `alert_channels` |
| 宿主对账（1，v0.2.0） | `schedule_reconcile` |
| 操作审计（1，v0.3.0，只读） | `audit_list` |

`task_create` 出参 `host_schedule_request` 已对齐宿主 `schedule_create` 校验（v2.2 契约）：平铺 `title`/`prompt` + 恰一个选择器键；`daily/weekly/cron` 均带 `time_zone`（IANA，Windows 名经内置 tzmap 归一）；`title` ≤120；`every_seconds` ≥60；宿主校验错误码（`invalid_time_zone`/`invalid_rule`/`frequency_too_high`）原样透传。

**内部 op 转正说明（R5）**：宿主 0.3.0 按 tools/list 网关校验工具可达性——internal op（不进清单）在真实宿主不可达，面板 P1/P6 数据源瘫痪。故 `dashboard_stats`（只读聚合：统计/趋势/健康/最近异常/告警/时区/组织/**配额用量**）与 `org_admin`（组织管理；破坏性动作沿用确认纪律）已转为正式工具进 tools/list（恰 39），面板路由白名单仍为 39 op 全覆盖。

## 三期能力（v0.3.0）

- **调用配额限流**：`connectors` 表 `quota_enabled/quota_limit/quota_window`（day/hour，幂等迁移）+ `plugin_settings` 组织级三键（`org_quota_enabled/org_quota_limit` + API/MCP 覆盖开关，默认关）。`call_start` 受理时同步判定——超限秒回 `rejected` + `quota_exceeded`（附 `limit/window/used/reset_at`），记「已拒绝」日志（category=quota_exceeded）；**不生成工单、不进失败告警聚合；rejected 不计入配额用量与成功率分母**。计数口径=每次实际请求计入用量：`used = 日志行数 + SUM(retries)`（日志行按 retries 列累计实际请求增量，R3/M2 对齐 §15.1「含重试，每次实际请求计 1 次」）；受理即原子占用在途并发不可超限（R3/M1）；日界/整点按宿主 OS 时区，存储 UTC。呈现：dashboard_stats `quota` 字段、P1 健康行尾用量徽标（>80% warn / 100% danger）、P2/P3 编辑 Modal「配额」分组、P6 组织级配额卡。
- **操作审计**：meta.db 新表 `audit_log`（`AUD-YYYYMMDD-NNNNNN` 发号；字段 id/ts/org_id/source/actor/object_type/object_id/action/summary/diff）。埋点位于 server 写操作串行队列（WRITE_OPS，含 plugin_settings）**成功后**写入；来源经 glue 注入 `__m10_audit` marker：面板=`panel`（actor 取 `ctx.remote.account.getProfile` 账号 name）、命令=`command`（actor=model）、外部工具无 marker=`tool`（actor=model，不臆造）。**密钥类字段 diff 只记「已修改」，永不落明文**。事件范围：连接器/端点/工具映射/任务/渠道/规则/组织增删改与启停、目标表删除、设置修改、force 类（allow_disabled 重试=force_retry、outbox redeliver、对账 reconcile）；`call_start` 不审计（调用流由 call_logs 承载）。检索：`audit_list`（org/时间/来源/对象类型/动作/关键词 + 分页 ≤50）、CSV 经 `export_logs kind=audit`；命令 `/connector audit [关键词]`；保留 `audit_retention_days` 默认 90（30/90/180/365），随启动清理通道执行。面板：P4「审计」子 tab（复用筛选/表格/分页/抽屉/导出体系）、P6 审计保留天数 + 最近 5 条预览。
- **遗留收尾（§15.3 六项全落地）**：渠道删除确认 Modal（警示未投递 n 条，删除后 outbox 未终态行标 `failed`）；P2 端点/工具映射 Modal「Schema 不匹配策略」Select（auto_add_column/error）；SMTP 加密 Select（无/STARTTLS 587 显式升级/TLS 465 隐式）+ 认证方式 Select（AUTH PLAIN/AUTH LOGIN/匿名）；Webhook 4xx 不重试（408/429 除外）+ `webhook_max_retries`(0–5)/`webhook_backoff`(fixed/exp) 可配置；outbox 保留 `outbox_sent_days`(7)/`outbox_failed_days`(30，0=不清理)；面板 i18n zh/en 同步。

## 告警渠道 · 遗留与计划（§15.3-6）

- **outbox 状态机**：`pending`（待投递）→ `delivering`（投递中，`claimed_at` 记抢占时刻，**超 2 分钟视为中断自动恢复重投**）→ `sent`（成功终态）→ `failed`（失败，可 redeliver 重投，attempts 累计口径）。sent 行按 `outbox_sent_days`、pending/failed 行按 `outbox_failed_days` 保留（0=不清理，启动时清理）。
- **渠道删除标记**：删除渠道后其未终态 outbox 行保留并标 `failed`（error=`渠道已删除`），不可再投（§15.3-1）。
- **遗留节更新（R3 评估结论）**：SMTP 证书校验开关——评估结论为**短期维持固定宽松校验**（`rejectUnauthorized:false`，自签/内网 SMTP 常态），严格校验需引入可配置 CA/指纹机制，列入后续版本评估；宽松校验下链路理论上可被中间人，敏感环境建议内网可信链路或前置 TLS 终结。AUTH 扩展（CRAM-MD5 等）未实现；Webhook 签名头（HMAC）未实现；渠道级独立静默/模板配置未实现。
- **配额窗口时区口径**：日界/整点按宿主 OS 本地时钟（服务端确定性）；DST 切换日存在 ±1h 固有偏差，属本地时钟口径的已知近似，不做夏令时补偿。
- **审计来源标注非安全边界**：`__m10_audit` 标注参数（source/actor）可被外部调用方自带，仅作运营归因，不构成信任锚——安全审计不得以 source/actor 为凭，破坏性操作确认纪律不受其影响（preset 已同步告知）。

## Web 面板（client.js）

- 顶栏两行（界面稿 §2.2）：品牌 + 组织/语言/时区切换器 + 主题三态（浅/深/跟随宿主 `ui-theme`）+ 头像（`ctx.remote.account.getProfile`，无账号回落首字母）+ 数据时间与时区偏移；第 2 行六视图胶囊 tabs；异常徽标（仅待处理口径）自绘于侧栏 PanelIcon 角标。
- 六视图：运行总览（dashboard_stats 单点聚合 + 手写 SVG 趋势/占比 + **健康行配额用量徽标**）/ API 配置 / MCP 配置（连接器+采集任务子页，编辑 Modal 含**配额分组**）/ 调用日志（**调用日志 / 审计双子 tab**，筛选分页+详情抽屉链路+导出 CSV，审计复用同套组件体系）/ 异常与告警（工单流转+重试+规则+渠道管理）/ 设置（组织管理卡+默认值+保留策略+**组织级配额卡**+**操作审计卡**+元数据位置+关于）。
- 视觉：affectUI token/class/CSS 移植；
- 宿主对接确认报告 §15 遗留项已落地：v0.2.0 新增目标表管理（target_table_list/save/delete）、告警渠道（alert_channels list/save/delete/test/redeliver，Webhook 真实 POST + SMTP 自研零依赖客户端）、宿主定时对账（schedule_reconcile + generate_ticket + bind_lost 标记）；v0.3.0 新增调用配额限流、操作审计与渠道收尾（见「三期能力」节）；
- tools/list 数量变化：v0.1.0 恰 31 → v0.2.0 恰 36 → v0.3.0 恰 37 → v0.3.0-R5 恰 39（dashboard_stats/org_admin 转正）（新增工具均已并入白名单路由与 README 工具清单）（radius 7/10、ink .88、托盘卡片、one-shot 动画、`prefers-reduced-motion` 降级、自绘滚动条）；React 仅从宿主平台模块表 `require("react")`（web/seed.ts 白名单），手写 `h()` 零 JSX。
- 安全：同源校验（Sec-Fetch-Site/Origin 回环别名）+ capability token（每次启动随机、index-inject 下发、恒时比较、401）+ op 白名单（逐参数键透传）+ 请求体 64KB/15s 上限 + 502 显式故障。
- i18n：面板 zh/en 全键词典内联（键名 `p1.*…toast.*`，缺键回落 zh）；语言切换联动宿主 `ctx.locale.setLocale`；时区自管 localStorage（宿主无该偏好字段，宿主对接确认报告 §3）。

## 安全与权限声明

- 业务即对外调用：仅向用户显式配置的第三方 Base URL / MCP Server URL / OAuth Token URL 发起请求；密钥只存本机 meta.db（出参脱敏、编辑留空=不修改）；**密钥禁走环境变量**（宿主 spawn 对 `/KEY|PASSWORD|SECRET|TOKEN/i` 名 scrub，确认报告 §9）。
- OAuth2 代理继承宿主净化后环境（HTTP(S)_PROXY/ALL_PROXY/NO_PROXY 保留 + `NODE_USE_ENV_PROXY=1`）。
- 删除连接器/任务、停用重试等破坏操作：面板显式确认对话框 + 会话路径 `ask_user_question`。
- 单写入者：只有 `server.mjs` 打开 SQLite；glue 与面板零直连。

## 真机验证记录（m10test profile）

- 安装：`dsh plugin --profile m10test add <tgz>` → pnpm 安装 + bundles 自动追加 + engines.dsh >=0.2.0 预检通过。
- 启动：`dsh --profile m10test --no-open --port <p>` → **宿主启动零插件报错**（glue 导入/挂载、stdio server 子进程连接成功；`failOnStartupError: true` 下无任何告警输出）。
- 同源路由：`POST /ai-connector/api/api_list` 无凭据 → 宿主 web 鉴权层可能前置拦截（宿主版本行为有差异，不在此描述具体表现）；携宿主会话态穿透至插件路由时 → 返回 glue 自身的 401 JSON `{ok:false,error:{code:"unauthorized",message:"capability token 缺失或不符（请刷新页面）"}}`——路由注册与 capability token 防线已实证。
- 面板 UI 与 /connector 命令面：宿主 Web UI 根路径在本环境返回 400（browser-auth trust，疑似 curl/无头环境绕过正常打开方式所致），未完成可视化验证；模型面走通需 LLM 凭据（本机 headless 无 API key / 账号未登录，报 MISSING_CREDENTIAL / ACCOUNT_SIGN_IN_REQUIRED），同样未闭环。**server 端 api_list 等 37 工具协议链路由 smoke（MCP SDK stdio 直连同一 server.mjs）116 项断言 + 面板挂载冒烟 35 项断言（Fake DOM 真实执行 __AUI_MOUNT__、六视图渲染计数、目标表卡初始渲染链、i18n 键集一致、P1 配额徽标、P4 审计子 tab、P6 配额/审计卡）覆盖**；宿主内差异仅剩「宿主 mcp-client 桥」一段，其挂载成功已由启动日志与 failOnStartupError 语义证明。
- 实验产物清理：插件已 remove、bundles 还原（base+web-app，remove 后宿主复启正常）、pnpm 剪枝后无插件内容残留；desktop / m10-web / m10-headless 未触碰。

## 与设计稿的差异 / 已知限制

1. **命令卡一期中文**（glue 无面板 locale 通道）；面板双语全键已实现（功能稿 §14.2 命令卡双语在一期降级，README 标注）。
2. 面板 React 采用「React 壳（slots/生命周期）+ 视图容器命令式渲染」混合形态：slots/main 的根组件为宿主 React 组件，六视图内部复用 affectUI 命令式渲染器（`h()` 手写 createElement 语义不变），换取原型资产最大化移植。
3. `dashboard_stats`/`org_admin` 为路由白名单内部 op（server 端实现、`tools/list` 不列出）——先例为范式 `browse_dirs` 本地辅助 op。
4. 上游 MCP 连接测试以「connect + initialize 握手成功」为通过判据（探测工具 `__probe__` 不存在属预期）；连接失败与超时均判失败（R1/M7）；根路径探测带认证，非 2xx 给出分类警示（HTTP 404 等不再假通过）；SSE/HTTP 走 SDK 对应 transport。
5. P1 趋势为**滚动 24 小时桶**（非「今日已过小时」），日界/桶边界经 Intl 按所选时区求取（宿主无时区偏好字段，面板自管；R1/M17）。
6. 定时采集义务由宿主 `schedule_create` 承载：投递回到创建会话、会话归档删除任务、周期任务停机只补最近一次——preset 已如实告知；**「绑定丢失」对账由 schedule_reconcile 工具实现**（模型传入宿主 schedule_list 出参 ScheduleId 清单 → 标记 bind_lost + 可选生成工单）（R1/M15：模拟回填按钮已移除，host_schedule_id 只能来自真实 schedule_create）。
7. **面板视觉用自有 affectUI token（--aui-\*）而非宿主 --dsw-alias-\* 变量解析**，主题分支在面板容器 class 上（L11 延后：需真机双主题回归，必要时做变量映射）。
8. **面板层 window 全局保留旧名（DB/DASH/CTX/RUN/VIEWS/APP 等）作为工厂闭包所需别名；唯一命名空间入口为 `window.__M10_AIC__`（L13 快照别名模式已收敛；详见差异节 #7）。**
9. **命令卡时间戳用宿主本地时区渲染**（glue 无面板 locale/偏好通道；与「命令卡一期中文」同属既有限制，延后统一）。

## 生命周期

- glue 全部注册经 `ctx.effect` 持有（命令、post-execute、webServer 路由、index-inject、轮询定时器），先 drain in-flight 再释放。
- server：stdio 断开即退出 + 父进程存活轮询（2s）；启动 `recover()` 把 running 操作登记 interrupted；按保留策略清理过期日志/报文；上游 MCP stdio 子进程随动清理。
