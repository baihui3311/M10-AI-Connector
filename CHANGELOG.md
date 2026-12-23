# 更新日志 / Changelog

本文件遵循 Keep a Changelog 与语义化版本（SemVer）。

## v0.5.1 - 2026-12-23（真实桌面实证修复：桌面壳会话凭据通道）

### Fixed（本机桌面版实证彻查 0.5.0 后仍 403：地面真相与源码推演的差距）
- **实证方法**：不再依赖源码推演 + curl 模拟——诊断版插件装入本机 desktop profile（0.3.0-rc.4 打包宿主）→ 启动真实桌面应用 → CDP 从面板同栈 webview 发起请求 + 临时请求形态日志（只记存在性与形态）逐轮取证。
- **地面真相**（三处与推演不同）：① 桌面壳转发链（forwardWebRequest）附加的是**固定名 `dsh-desktop-session=<secret>`** 会话凭据（壳经 IPC 私下交付宿主），并非 `dsh-auth-<hash>`——0.5.0 通道 a（精确名派生）在桌面链路永远匹配不上；② 桌面态页面注入走 **IPC boot 通道**，`webserver/index-inject` 的 capability token 行到不了页面（面板恒无 token）——`ctx.inject(['webServer'])` 订阅须带 `{global:true}` 才能在打包宿主建立（0.5.0 已带，订阅在位但桌面收集路径不 emit 该事件）；③ 桌面请求形态为「无 Origin + 无 sec-fetch-site + dsh-desktop-session cookie + 无 token」→ 0.5.0 判定 403。
- **修复（glue-src/web.js）**：cookie 凭证扩展为**双通道**——通道 a（0.5.0 精确名 `dsh-auth-<sha256(authority)>`，HTTP 形态宿主）不变；新增**通道 b** `desktopSessionAdmitted(ctx, req)`：请求携带 `dsh-desktop-session` cookie 且 Origin ∈ 信任集合时，交宿主 `ctx.get('connection.authentication').authenticate({ headers })` **亲验凭据值**（实证：认证通过返回 `{ peer }`）——值的真伪由宿主裁定，伪造 cookie 种植即便过了名字关也过不了值验证（比不验签更强）。服务缺席（monorepo 宿主）/异常一律保守拒绝。
- **临时诊断埋点已全部移除**（REQ/AUTHPROBE/INJ-SUB 日志不进发布版）。

### Tests（R14-E 通道 b 防回归 6 断言，mount-test 总 111→117）
- 行为级：宿主 authenticate 通过（{peer}）→ 放行；拒绝（falsy）→ 不放行；异常 → 保守拒绝；无 cookie → 不调宿主；宿主服务缺席 → 保守拒绝。
- 源级：handle 判定接入通道 b（`desktopSessionAdmitted(ctx, req)` + `dsh-desktop-session`）。

## v0.5.0 - 2026-12-23（加固版双凭证，安全评审 Option A）

### Fixed（Mac 桌面版实测：token 缺失时数据接口 403「跨源请求被拒绝」）
- **根因**：桌面 webview 缓存旧 index → capability token 缺失；桌面壳 `forwardWebRequest`（apps/desktop/src/web-document.ts）转发 `dsh-app://app/*` 请求到宿主 webServer 时**删除 origin 与 sec-fetch-site** 后携带宿主 cookie——glue 收到「无 token + 无 Origin」请求，0.4.x 判定一律 403（宿主侧对账显示 cookie 明明在场）。
- **修复（glue-src/web.js）**：
  - `deriveHostCookieName(origin)`：宿主精确 cookie 名派生（`packages/client/connection/src/browser-auth.ts` 的 `cookieName` 同款）——`dsh-auth-` + base64url(sha256(authority))，authority 按 `requestAudience` 语义（HTTP = host:port，HTTPS = origin）；
  - `exactCookieValue(req, name)`：精确名全等 cookie 提取（browser-auth.ts `cookieValue` 同款，空值视为不存在）；
  - `cookieOriginTrusted(req, webOrigin)`：cookie 路径 Origin 信任集合——`dsh-app://` 桌面形态白名单 / glue 同源（含 loopback 别名）/ 无 Origin（桌面转发删除 Origin 的信任路径；浏览器跨源必带 Origin）；
  - handle() 判定顺序：① 有效 capability token → 放行（Origin 不限）；② 无 token + 精确名 cookie + Origin ∈ 信任集合 → 放行；③ 同源无有效凭证 → 401；④ 其余（跨源无凭证、cookie 名不符、任意跨源 Origin 持精确名 cookie）→ 403。
- **安全边界（与 0.3.7 被否决形态的区别）**：精确名全等匹配（非 `dsh-auth-*` 宽松前缀）+ cookie 路径仍查 Origin 信任集合——本机其他端口页面种的任意名/伪造名 cookie 因 Origin 非白名单被拒，CSRF 向量保持关闭。残余风险（cookie 值不验签，无 Origin 本机进程持精确名 cookie 可调用）与宿主 webServer 既有暴露面一致，已记入 README 安全要点。

### Tests（R14 双凭证防回归，mount-test 新增 18 断言，总 93→111）
- R14-A 精确名派生对拍（独立 node:crypto 计算 sha256 期望值；HTTP host:port 与 HTTPS origin 两形态；非法 origin 不抛）；
- R14-B exactCookieValue（精确名提取 / 伪造名不匹配 / 空值不存在 / 无 cookie null）；
- R14-C Origin 信任集合（dsh-app:// 白名单 ×2 / 无 Origin 转发路径 / 同源 / loopback 别名 / 任意跨源拒绝 / 跨源 site 无 Origin 拒绝）；
- R14-D 源级固化（cookie 凭证两条件与、token 先行判定顺序、401 文案双凭证化、宽松 `dsh-auth-*` 前缀匹配不回归）。

## v0.4.9 - 2026-12-23（数据目录平台惯例化）

### Fixed（macOS/Linux 数据目录回退为 Windows 风格路径）
- **平台分支解析**：`src/store.ts` 新增 `resolveDataHome(platform?, env?)`——win32 → `%LOCALAPPDATA%\dsh-ai-connector`（与 0.4.8 及之前逐字符一致，**已有 Windows 用户数据目录完全不受影响**）；darwin → `~/Library/Application Support/dsh-ai-connector`；linux → `$XDG_DATA_HOME/dsh-ai-connector`（回退 `~/.local/share/dsh-ai-connector`）。旧版在 macOS/Linux 会创建 `$HOME/AppData/Local/dsh-ai-connector`（Windows 风格，能工作但非平台惯例）。`AI_CONNECTOR_HOME` 显式指定仍跨平台优先（整体迁移入口，现状保留）。
- **错误提示去硬编码**：`src/server.ts` 数据目录初始化失败的提示改为按实际解析出的目录输出（不再硬编码 `%LOCALAPPDATA%` 文案；解析异常时兜底占位不抛）。

### Tests
- smoke 新增 9 断言：win32（LOCALAPPDATA 正常/缺失回退）、darwin（标准路径/无 HOME 兜底）、linux（默认/XDG_DATA_HOME 优先）、AI_CONNECTOR_HOME 跨平台优先、本机 win32 实跑解析 = 现有生产数据目录——darwin/linux 分支本机无法实跑，以平台值注入单测验证输出形状。

## v0.4.8 - 2026-12-23（宿主 tools.execute 形态自适应）

### Fixed（P1：打包版宿主面板全部接口报「Tool batch execution failed」）
- **根因**：glue（命令面 callTool / 面板面 createPanelCallTool）用旧版单调用形态 `{callId,name,arguments:对象}` 调 `ctx.tools.execute`；打包版宿主（dsh-tools 0.3.0-rc.x）为 batch 形态 `{calls:[{id,name,arguments:JSON字符串}],signal,agent?}→{results:[{callId,result}]}`——单调用在打包宿主被 `executeToolBatch` 解构 `input.calls=undefined` 抛 `ToolBatchExecutionError`。仅面板前端受影响（命令族/模型侧 MCP 调用走宿主管线不同路径）。出处：《M10 AI Connector面板故障修复报告_20261223.md》（另一台电脑桌面版宿主真机复现）。
- **修复**（范式对齐 dsh-sqlite-backup v0.3.3 `glue/host-tool.ts`，与该机已验证临时补丁设计一致）：
  - `result.js` 新增 `detectExecuteShape(tools)`（打包版 ToolsService 独有 `selectRoot` 存在即 batch；读取失败保守回退 single）与 `executeHostToolCall(tools, call)`（single 原样透传；batch 转换入参并从 `results[0].result` 还原旧形状 `{isError,value,content}`，对上层透明，无结果时兜底 isError 形状）；
  - `index.js` 命令面 `callTool()` 改走 `executeHostToolCall(ctx.tools,…)`，`setupWebPanel` 传 `ctx.tools`；
  - `web.js` `createPanelCallTool` 首参由 execute 包装函数改为 `tools`，`send()` 内部走执行器。
- **兼容性**：开发 monorepo 宿主 0.2.x（single）与打包版宿主 0.3.0-rc.x（batch）双形态均可工作。

### Tests（R13 形态自适应防回归，mount-test 新增 14 断言，总 79→93）
- batch 形态桩（tools 带 `selectRoot`、execute 校验 `{calls:[…]}` 且 arguments 为 JSON 字符串、返回 `results` 包装）→ 面板全链路调用成功、出参还原正确、入参序列化保真；
- single 形态桩 → 原样透传不回退（arguments 保持对象、callId 保留）；
- 探测健壮性：`selectRoot` 函数/对象 → batch，缺失/null/undefined → single，getter 抛异常 → 保守回退 single 且调用成功；batch 无结果 → isError 兜底形状；
- 源级固化：命令面/面板面/dist 产物三处接线断言；R11 marker 降级桩同步适配新签名（`{execute}` 桩）。

## v0.4.7 - 2026-12-23（测试卫生清理轮 2）

### Tests（P3 评审反馈三条）
- **R12-spawn-a 版本断言去硬编码**：`initVersion === "0.4.6"` 改为 `initVersion === PKG_VERSION`（文件顶部已有从 package.json 读取的单一来源），断言文案同步为「package.json 版本」并输出 expect 值——0.3.5 版本漂移 P1 的同款模式长在测试里，修掉后发版不再必红。红/绿双向验证：临时改错值断言必红（got/expect 清晰），还原后全绿。
- **spawn 就绪等待改事件驱动**：去掉固定 `sleep 1200ms`（慢机器 flaky）——initialize 请求自带 15s 超时上限（stdio 管道缓冲，就绪即响应）；监听子进程 `exit`/`error` 事件，进程提前退出立即短路并在断言 extra 中输出清晰原因（含 stderr 前 160 字符）；stdin EPIPE 已吞掉（子进程退出后写管道不再裸崩）。
- **`.diag-home` 清理兜底加固**：spawn 测试数据目录改 try/finally 清理（断言红绿/中途异常都不残留）；顺带修复 Windows 句柄竞态——`kill()` 异步生效，改为先等子进程 `exit` 事件（上限 3s）释放 SQLite 文件句柄后再 `rmSync`，实测绿跑后目录零残留。

## v0.4.6 - 2026-12-23（测试卫生清理轮）

### Fixed（P3）
- **R11-C 重复断言清理**：0.4.4 引入时贴了两遍的 R11-C 断言删除重复份（保留「唯一保留」标记版），mount-test 断言去重。

### Tests（R12 形态核验与补强）
- **R12 形态核验结论**：0.4.5 报告中 R12 实为**源码级断言**（thinSrc includes），非 0.4.4 报告声称的 spawn 行为测试——本轮补齐**真 spawn 行为测试** ×4（spawn 构建产物 dist/server.mjs：DSH_FAKE_OLD_NODE=1 模拟旧 Node → 友好中文提示 + 非零退出 + 无裸堆栈；正常 stdio initialize serverInfo.version=0.4.5 + tools/list=39）。
- ExperimentalWarning 登记见 docs/troubleshoot-backend-unavailable.md（Node 22 正常启动时 require(node:sqlite) 的 stderr 噪音，不抑制）。

## v0.4.5 - 2026-12-23

### Fixed（P0：Node 22.x 实验性内置模块误判）
- **薄入口判定改 try-require 实测**：0.4.4 用 `module.builtinModules` 清单判定 node:sqlite——实验性内置模块（Node 22.x 的 node:sqlite）**不在清单里**，engines 支持的 ^22.19 全部被误判缺失 → server 起不来。改为 `try { require("node:sqlite"); … }` 实际加载探测（对所有 22.x/24+ 准确），失败才提示并 exit(1)；DSH_FAKE_OLD_NODE 测试钩子保留。
- **防回归断言**：mount-test 源级固化「薄入口判定必须 try-require 实测、不得用 builtinModules 清单判断 node:sqlite」。

## v0.4.4 - 2026-12-23

### Fixed（P1/P2：fail-fast banner 在 ESM 链接阶段实际不可达）
- **入口薄封装**：`dist/server.mjs` 改为薄入口——`builtinModules` 清单判定 node:sqlite 可用性（不触发内置模块解析；`DSH_FAKE_OLD_NODE=1` 为测试钩子），缺失时输出友好中文提示（含当前 Node 版本与升级指引）并 exit(1)；可用时 `await import("./server.main.mjs")` 动态加载主体（主体 bundle 保持 SDK 内联现状）。0.4.3 的 banner 方案在 ESM 静态 import 链接阶段不可达（评审对照实验实证），本版真正可达；glue 的 stdio 挂载路径（dist/server.mjs）不变。

### Added（P3-a）
- `scripts/diagnose-backend.mjs` 加入 npm files 白名单（零依赖可安全随包发）——目标机拷出即跑：Node/node:sqlite/已装版本与路径/安装副本 stdio 探针（含与不含 __m10_audit）/数据目录可写性/人读结论；README 快速开始补排障指引。

### Process（P3-b）
- 补打 tag `v0.4.3 → fbe312ca`（历史补齐，不影响已发布 npm 包）。
## v0.4.3 - 2026-12-22

### Fixed（另一台电脑 Tool batch execution failed）
- **__m10_audit marker 宿主兼容降级**（glue createPanelCallTool）：部分宿主/mcp-client 版本按入参 schema 校验时拒绝带 marker 的调用 → 面板全部数据接口失败。首次带 marker 调用若报参数类错误 → 自动去 marker 重试一次，并在连接生命周期内记忆降级（后续调用不再带）——两种宿主版本都能工作。注意：当前宿主 mcp-client 源码确认**无入参校验路径**（argsObj 原样透传），本防御针对未来宿主版本。
- **server.mjs 入口 fail-fast**：esbuild banner 注入 Node/node:sqlite 探针（在任何 import 之前）——Node < 22.5 无内置 node:sqlite 时输出「本插件需要 Node ≥ 22.5」并退出（不再裸 ERR_UNKNOWN_BUILTIN_MODULE）；数据目录初始化失败同样输出可读错误（权限/杀毒指引）。
- **现场诊断包**：scripts/diagnose-backend.mjs（零依赖，拷到目标机 node 直跑）——Node/node:sqlite/宿主与插件版本/安装副本 stdio 探针（含/不含 __m10_audit）/数据目录可写性/人读结论。

### Tests
- mount-test R11：严格校验桩降级重试 + marker 记忆 + fail-fast 源断言。

## v0.4.2 - 2026-12-22

### Fixed（0.4.1 R9 改动引入的三缺陷）
- **P1/P2 功能回归**：401 重载窗口判定移入 `if (x.http === 401)` 分支内——0.4.1 判定位于 .then 顶层，频繁轮询的成功响应不断刷新 m10-401-reloaded-at 时间戳，真 401 到来时窗口被占满 → 永不重载却提示「已自动刷新过」。现成功/非 401 响应不触碰时间戳。
- **P2 storage 异常方向**：catch 分支 canReload 修正为 false（sessionStorage 不可用时 401 不重载，杜绝无限重载循环；0.4.0 行为同款）。
- **P3 inject 竞态**：ctx.inject 异步回调开头加 disposed 守卫——dispose 后回调触发不注册监听、不泄漏。

### Tests
- mount-test 新增 R10 时序断言 ×4（A 成功响应不触时间戳 / B 401 窗口内只重载一次且文案一致 / C storage 异常不重载 / D inject dispose 守卫——旧代码下 A 必红）。

## v0.4.1 - 2026-12-22

### Fixed（复审 P3a/P3b）
- index-inject 订阅双路径收敛（P3a）：只走 webCtx 单路径（inject 回调内注册）——消除异步触发时插件 ctx.on 兜底并存导致的同一 token 重复 push 与兜底 disposer 覆盖；inject 服务不可用时面板面随路由缺席（与既有降级语义一致）。
- 401 自动重载标记改时间戳窗口（P3b）：60s 窗口期内只重载一次，超窗口允许再次自动重载；错误文案与行为一致（窗口内提示手动强刷，窗口外提示即将自动刷新）。

### Process（P2 流程固化）
- 发布顺序固化：**先 build、提交构建产物（client.js/dist），再打版本 tag**（避免 tag 指向旧产物；v0.4.0 tag 已修正指向含产物的 4c08115）。README 开发约定已补。

## v0.4.0 - 2026-12-22（安全版本）

### Security（撤销 0.3.7 cookie 凭证，关闭 CSRF/本地越权向量）
- **撤销 0.3.7 双凭证中的 cookie 分支**：`dsh-auth-*` cookie 按主机共享不看端口、由浏览器自动携带（SameSite=Strict 下同站其他端口页面同样携带），且值可被本机其他端口页面种下——「存在 cookie 即身份」使 Origin 防线在凭 cookie 路径上失效（CSRF/本地越权风险）。回到 **capability token 为唯一凭证**：有效 token 放行（Origin 不限，含桌面 `dsh-app://` 形态与无 Origin）；无/错 token 同源 → 401；跨源 → 403。
- **token 交付加固（处理 0.3.6 缺口）**：index-inject 监听改为在 webServer 上下文内订阅（`ctx.inject(['webServer'], webCtx => webCtx.on(...))`，范式 remote-access 同款）并加 Cordis `{ global: true }` 全局监听选项兜底（跨 scope 收听）；事件每次 emit fresh 收集、订阅者 push 当前 live token，index 渲染不依赖 HTML 缓存。
- **client 401 自动绕缓存重载**：收到 401 且本会话未重载过 → 自动 `location.reload()` 一次（sessionStorage 标记防循环），桌面缓存旧 index 不再需要手动强刷。

## v0.3.9 - 2026-12-22

### Added（数据安全硬保证）
- **schema 版本管理固化（R9）**：meta.db 采用 PRAGMA user_version 显式版本管理，历次增量迁移整理为有序步骤数组（v1 增量列 / v2 配额列），启动时按版本顺序逐级执行、每步幂等、步骤级落盘（中断可续迁）、失败即启动失败并输出清晰错误（不允许半迁移静默继续）。开发约定：未来结构变更必须走迁移数组。
- **升级模拟防回归测试**（scripts/upgrade-test.mjs，随 npm run smoke 链执行）：以 v0.3.3 形状旧库（无 quota/claimed_at/audit_log/总部改名）+ 样本数据 → 当前 store 打开 → 断言数据全保留、新列默认值正确、新结构就位、user_version 落位、重复打开幂等（13 断言）。

### Docs
- README 新增「升级与数据安全」节（数据目录位置 / 只迁移不清空保证 / 降级边界说明）。

## v0.3.8 - 2026-12-22

### Changed
- 默认组织默认显示名改为「总部」（name_en=HQ）：新装 bootstrap 直建「总部」；升级实例仅在现有 org_default 名称仍为旧默认占位（总部默认组织/HQ Default/默认组织/Default Org/空）时迁移改名，**用户自定义名不动**。面板组织切换器在 orgs 为空/接口失败时兜底显示「总部」。

## v0.3.7 - 2026-12-22

### Fixed
- 桌面宿主（另一台电脑）0.3.6 仍报「跨源请求被拒绝」：请求未携有效 capability token（旧缓存页/注入缺失形态）且 Origin 被判跨源。鉴权升级为**双凭证**：有效 capability token（现状）或任意 `dsh-auth-*` 宿主会话 cookie（HttpOnly + SameSite=Strict，宿主签发，存在即证明来自经鉴权流程加载的客户端）二选一放行；同源无两者 → 401；跨源无两者 → 403。判定顺序经 mount-test 静态断言固化。
- client 侧确认 token 为空仍照常发请求（服务端凭证判定兜底），无本地拦截分支。

## v0.3.6 - 2026-12-22

### Fixed
- 桌面宿主（Electron 自定义协议 `dsh-app://` 渲染器）面板请求被同源防线误判跨源 403，导致所有数据接口不可用。安全模型修正：capability token 即身份（仅经宿主 index 流程加载的面板才能拿到）——**携有效 token 无条件放行**；Origin 检查降级为无 token 时的辅助风险信号（同源无 token → 401；跨源无 token → 403）。三情形探针回归覆盖。
- 桌面态首屏接口失败时 `window.DB` 未初始化，切视图抛 `Uncaught TypeError (reading 'api')`。修复：`client-src/00-head.js` 提早置空 DB 镜像兜底（applyMirror 后续覆盖），视图读点不再抛 Uncaught。

## v0.3.5 - 2026-12-21

### Fixed（P1 阻断级）
- 版本回显修复：`initialize` serverInfo 与 `plugin_settings` / `dashboard_stats` 出参的 `version` 此前硬编码为上一版（0.3.4 包对外报 0.3.3）。新增 `src/version.ts` 运行时读取包内 package.json 作为单一来源，`src/server.ts` / `src/tools.ts` ×2 / `src/upstream.ts`（0.1.0 装饰性标识）全部改引 `VERSION`；`npm run smoke` 与 client-mount-test 均改为断言 `version === package.json.version`，焊死漂移。

### Changed（P2）
- npm `files` 收窄为 `["dist/server.mjs","dist/glue","cordis.patch.yml","preset.md","README.md","client.js","CHANGELOG.md"]`：tsc 中间产物（tools.js/execute.js/store.js 等，携带无解 `@modelcontextprotocol/sdk` 裸依赖且正常路径不可达）不再随包发出；运行入口 `./server`（esbuild 内联 SDK）与 `.`（glue）不受影响。新增 `scripts/strict-pkg-check.mjs` 发布闸门（files 白名单/中间产物泄漏/重复键/CHANGELOG 条目核验）。

### Docs（P3）
- `docs/plugin-README.md` 安装示例版本号同步（0.3.3.tgz → 0.3.5.tgz）；本 CHANGELOG 随包发出（加入 files）。

## v0.3.4 - 2026-12-21

### Changed
- 仓库布局：插件包由 `plugin/` 子目录平铺至仓库根，满足 DSH 市场「仓库根 = 插件包」硬条件，支持贴 GitHub 地址安装。
- 构建：`scripts/build.mjs` 新增 esbuild 打包步骤，将运行时依赖 `@modelcontextprotocol/sdk` 内联进 `dist/server.mjs`（`@deepseek-ai/*` 与 Node 内置保持 external，并注入 `createRequire` banner 兼容 CJS 动态 require）；`dependencies` 清空，`@modelcontextprotocol/sdk` 移至 `devDependencies`。
- 固化 `repository` 字段与 `private: false`（v0.3.3 已加，本版随平铺保留）。

### Tests
- `npm run smoke` 全绿：336 通过 / 0 失败（含 client-mount-test）。
