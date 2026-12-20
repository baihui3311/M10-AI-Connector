# dsh-ai-connector@0.1.0 真机验收证据记录 · 2026-12-19

- 验收人：测试验收（只验证，未修改任何代码；实验限 m10test profile，结束后完整还原）
- 对象：`plugin/dsh-ai-connector-0.1.0.tgz`（16:37，与工作区 build 产物逐哈希一致）+ `plugin/` 源工作区
- 基准：功能设计稿 v2.2 §1.7/§14、宿主对接确认报告（§11/§12/§13）、code-review-r1.md（R1/R2/R3）
- 工具：dsh CLI `node D:/deepseek-harness/apps/cli/lib/bin.js`（0.2.1-rc.2）；Node v26.13.1；MCP SDK @modelcontextprotocol/sdk（plugin/node_modules）

## A1 包完整性与 build 幂等（标准 3）

- tgz 21 文件：dist/ 12 + client.js + preset.md + README.md + package.json + cordis.patch.yml（files 白名单内，无多余/无缺失）。
- 8 关键文件（dist/server.mjs、dist/glue/web.js、dist/tools.js、dist/execute.js、dist/glue/index.js、client.js、package.json、cordis.patch.yml）sha256 与 tgz 内**逐一相同**。
- 复跑 `node scripts/build.mjs`（10 segments 组装）后再次对比：server.mjs/web.js/tools.js/client.js 哈希**不变**（build 幂等，dist 与源码同步）。
- metadata：name/version 0.1.0；engines `node ^22.19.0 || >=24.0.0`（本机 26.13.1 满足）、`dsh >=0.2.0`（宿主 0.2.1-rc.2 满足，add 预检通过）；exports（. / ./server / ./client）、dsh.bundle.patch、dsh.client.inject=[slots,locale,remote]、platform web——与范式/宿主对接报告 §8/§10 约定一致。

## A2 R3 必修三项与低成本项抽查（标准 3/5）

| 项 | 证据 | 结论 |
|---|---|---|
| N6 tz 白名单 | dist/glue/web.js:33-35 `list_logs/log_info/export_logs` 均含 `'tz'`；client-src/42-views-logs.js:24/:91 传 `tz: CTX().tz` | 修复生效 |
| T1 mount-test | scripts/client-mount-test.mjs:68/:73/:170 `panel-main` 桩接通、:187-200 `renderCalls` 真实计数断言、恒真式移除 | 修复生效 |
| README 必修 | :82 徽标自绘、:109 滚动 24h（R1/M17）、:111 L11 token 延后声明、:112 L13 window 命名延后声明、:113 glue 命令卡时区延后声明 | 3 项延后声明已补；**但 :100 断言数仍写「45 项断言 + 面板挂载冒烟 15 项断言」，实际 mount-test 21 项——数字再次失真**（问题 #2，低） |
| 低成本批 | 词典 p4.range.24h/.custom（zh:212/en:478）、p6.about.demo 改写为 SQLite 持久化语义（zh:299/en:563） | 完成 |

## A3 smoke / mount-test 独立复跑（标准 1）

- `node scripts/smoke.mjs` → **smoke：45 通过 / 0 失败**（MCP SDK stdio 直连 dist/server.mjs + 假 WebAPI 三认证；H2/H3/H4/H5/M1/M3-M7/M11/M13 + N1/N2/N4/N5 全绿）。
- `node scripts/client-mount-test.mjs` → **mount-test：21 通过 / 0 失败**；六视图逐一「T1：视图 X goto 真实到达 render（renderCalls=1）」+ 主区容器存在——T1 断言不再空转（实现方声明 21/0 复核属实）。
- smoke 临时目录自清理：dist/ 下无 smoke-home-* 残留（复跑后核对为 0）。

## A4 独立契约探针（标准 2，docs/acceptance-evidence/contract-probe.mjs，自写不复用包内代码）

MCP SDK stdio 直连 dist/server.mjs（AI_CONNECTOR_HOME=独立临时目录，StdioClientTransport 显式 env 透传）+ 本地假上游（Bearer 认证）：**20 通过 / 0 失败**。

1. tools/list 恰 31 ✓
2. schedule 三契约：`task_create(time_zone='China Standard Time')` → 出参 host_schedule_request `daily.time_zone='Asia/Shanghai'`（Windows 名→IANA 归一）✓；长任务名（200 字符）→ title「M10 AI Connector · …」**截断 ≤120**（功能稿 §1.7 明文「server 生成并截断到 120」，验收标准原文「拒绝」按设计稿口径判合规）✓；`every seconds=30` → `frequency_too_high` 拒绝、`=300` 放行对照 ✓
3. org_mismatch：org_default 建连接器 → org_subsidiary `api_info` → `org_mismatch`（不存在 id 返 not_found 区分正确）✓
4. call_start 秒回 call_id（status=running）→ call_status 300ms 轮询至终态 completed + duration_ms ✓
5. 脱敏：错误密钥（Bearer supersecret-abc-123）调用 401 → 终态 rejected + fail/rejected 日志落库 → `log_info` 全文无明文密钥、请求快照认证头脱敏/省略 ✓；api_info 读回 auth_cfg.token 显示 `••••`（H3 读侧哨兵）✓；api_update 经 `auth_cfg:{token:…}` 换密钥后调用成功（H4 不摧毁旧值路径）✓

探针调试备注：初版两处判据按实现语义修正——认证失败终态码为 `rejected`（401 语义）；api_create 认证参数为 `auth + auth_cfg.token`（顶层 token 被白名单剥除）。诊断输出行 `[diag] api_info after update` 为核对读侧脱敏所用，不影响判定。

**过程发现与清理（重要）**：SDK StdioClientTransport 默认仅继承白名单 env（DEFAULT_INHERITED_ENV_VARS 含 LOCALAPPDATA，不含 AI_CONNECTOR_HOME）——探针初版未显式透传 env，导致 server 落到默认目录 `%LOCALAPPDATA%\dsh-ai-connector` 产生实验残留（1 个「验收探针连接器」、0 工单、无日志；该目录 15:42 即由实现方实验期创建）。已核实内容后**整目录删除**还原。包内 smoke.mjs:86 有 `env:{...process.env}` 显式透传，无此问题。

## A5 m10test 安装三关（标准 1；全程 desktop/m10-web/m10-headless 未触碰）

- **add**：`dsh plugin --profile m10test add <tgz>` → pnpm +93 包、`dependencies.dsh-ai-connector=file:<tgz>`、bundles 追加 `dsh-ai-connector`；`--dump-config` 组合树出现 `# == dsh-ai-connector`（id: ai-connector）层 ✓。
- **启动**：直接 boot 撞 m10-web 生产实例占用的 3080（EADDRINUSE，m10-web 未触碰）；给 m10test patch 层加 `webserver { host:127.0.0.1, port:0 }`（OS 分配端口，实验性覆盖，结束后还原 patch.yml）→ **启动成功 http://127.0.0.1:58050/?token=…，启动输出零插件报错**（仅 1 行 boot URL + 打开浏览器提示）。
- **MCP 桥正向证据**：进程树实证宿主 spawn `C:\Users\admin\.dsh\profiles\m10test\node_modules\dsh-ai-connector\dist\server.mjs`（PID 4004 存活；与 m10-web 范式 dsh-sqlite-backup 的 server.mjs 子进程同构对照）——「宿主 mcp-client 桥」一段在 m10test 真机闭环 ✓。
- **api_list 无 token 401 语义**：带同源 Origin 头 POST `/ai-connector/api/api_list` → 无 token/错 token 均 **401 `unauthorized`「capability token 缺失或不符（请刷新页面）」**（86B JSON，无泄漏无 500）；跨源（无 Origin）→ 403 `cross_origin`（同源校验防线 M12 生效）；H5 对照：`plugin_settings{action:'reset'}` 亦被 401 拦在门外（工具面 reset 已删除）。路由经宿主 webserver `register({kind:'prefix',path:'/ai-connector'})` 真实挂载 ✓。
- **面板静态资源可及性**：宿主 Web UI 受 browser-auth trust 保护（无凭据会话对 `/` 直接 401「reopen the URL printed by dsh web」），capability token 经 `webserver/index-inject` 随登录态首页注入（web.js:151）——**本环境（无显示器/无登录态）无法取得 token 与首页 200**，client.js 经宿主分发路径的端到端可及性判「无法验证（需有显示器宿主会话）」；替代证据：client.js 产物存在（313,922B，node --check 通过）、mount-test 21/21（Fake DOM 真实执行 factory→`__AUI_MOUNT__`→buildNav→六视图 render）、加载器契约断言（factory 返回 apply/inject/name 交 `__ModuleLoader__.load`）全绿。
- **remove 还原**：`dsh plugin --profile m10test remove dsh-ai-connector` → dependencies/bundles 自动回滚（package.json 恢复 base+web-app、lock grep 0 命中）；移除实验性 patch 段（恢复原 patch.yml）；删除 add 产生的 node_modules 目录（remove 后残留 bundles 传递依赖，按 §13 基线「add 前不存在」移除）；最终 profile 文件清单 = cordis.yml / cordis.patch.yml / package.json / pnpm-lock.yaml / pnpm-workspace.yaml，与实验前完全一致 ✓。
- 附带：验收早期探针曾因 SDK env 白名单向默认目录写入残留（见 A4），已核实并整目录删除；desktop/m10-web/m10-headless 全程零接触（3080 占用仅观察，未杀进程）。

## A6 README 断言数问题（问题 #2）

README.md:100 「…45 项断言 + 面板挂载冒烟 **15** 项断言…」与实际 mount-test 21 项不符（R3 时为 15，T1 修复扩展至 21 后 README 未同步）。R3 必修 3 的其余子项已完成。修复建议：改为「45 项 + 面板挂载 21 项」。
