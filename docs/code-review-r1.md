# 代码评审报告 R1 · dsh-ai-connector@0.1.0

- 日期：2026-12-19
- 评审人：代码评审（Code Reviewer，只评审不修改）
- 评审对象：`plugin/`（client.js 与 client-src/ 10 段、glue-src/ 5 件、src/ 9 个 TS、scripts/、package.json、cordis.patch.yml、preset.md、README.md）；忽略 node_modules/、dist/ 产物与 tgz
- 基准：`docs/功能设计稿.md` v2.2、`docs/界面设计稿.md` v2.2、`docs/宿主对接确认报告.md`、README「与设计稿差异」6 项声明
- 方法：全量读 server/glue 源码与 client-src 各段；在组装产物 client.js 中复核关键缺陷；只读 node 脚本校验 i18n 键集（zh/en 各 646 键，完全一致）与视图用键存在性；核对 smoke.mjs 断言覆盖面。未运行真机宿主（环境限制与 README 真机记录一致）。

---

## 一、总体结论

**需修改后合入。** 存在 6 项高危问题，其中 H1 使 Web 面板整体不可用、H2 使默认配置的 API Key 认证完全失效、H4 会在任意编辑保存时静默摧毁已存密钥、H5/H6 为安全红线（契约外破坏性操作、SQL 注入面）。schedule 契约核心（tz.ts）与同源路由防线（token/同源/白名单）实现正确，server 主链路经 smoke 19 断言验证可用；但面板层与若干契约细节未达 v2.2 基线。

**问题分级统计：高 6 · 中 19 · 低 14（共 39 项）。**

---

## 二、高危问题（合入阻断）

### H1 面板整体渲染失败：factory 作用域 `h` 语义冲突
- 位置：`client-src/00-head.js:6`（`var h = React.createElement;`）→ `client-src/50-app.js:70-75`（`__AUI_MOUNT__` 内 `var nav = h('header',…)` 后 `container.appendChild(nav)`）；组装产物 `client.js:7` 与 `client.js:3606` 已复核，factory 作用域无任何 `h = AUI.h` 重赋值（各视图 IIFE 内的 `var h = AUI.h` 是局部变量，不影响 50-app 段）。
- 触发：宿主打开面板，`PanelRoot` useEffect 调 `__AUI_MOUNT__`。
- 影响：`React.createElement` 返回 React 元素（非 DOM 节点），`appendChild` 抛 TypeError，被 `00-head.js:128` catch 后仅显示「面板初始化失败…」——**六视图全部不可用**。smoke 不覆盖面板，真机记录亦承认未完成可视化验证，故此缺陷未被任何现有验证捕获。
- 最小修复：`__AUI_MOUNT__` 函数体首行局部 `var h = AUI.h;`（或 50-app 段内统一改用 `AUI.h`），并补一条面板挂载冒烟（jsdom/真机目测）。

### H2 API Key「请求头注入」完全缺失
- 位置：`src/http.ts:41-47`（`authHeaders` 仅 bearer/basic/oauth2 三分支）；`src/execute.ts:223`（apikey 仅处理 `inject === 'query'`）。
- 触发：创建 apikey 连接器且 `inject='header'`（**面板默认值**，`41-views-connectors.js:555`）。
- 影响：密钥既不注入请求头也不进查询串，请求恒无认证 → 401 → 自动开单。smoke 恰只用 `inject:'query'`（`scripts/smoke.mjs:62`），故此路径零覆盖。
- 最小修复：`authHeaders` 增加 apikey 分支（`inject!=='query'` 时 `headers[cfg.keyName]=cfg.keyValue`），smoke 增补 header 注入断言。

### H3 认证头/密钥 URL 明文写入调用日志并展示
- 位置：`src/execute.ts:231`（`reqDetail.headers = Object.entries(built.headers)`，含 `authorization`/apikey 头；`built.url` 含 apikey query 明文）→ 存 `call_logs.request`；`src/tools.ts:63`（log_info 原样返回）；`client-src/42-views-logs.js:23,47`（抽屉直接渲染请求头表与 URL）。`util.ts:27 maskHeaders` 已实现但被 `void maskHeaders` 弃用。
- 触发：任何带认证的成功/失败调用。
- 影响：违反功能稿 §11「请求头密钥脱敏」、界面稿 §6「请求头表密钥 ••••」、preset「不回显密钥明文」；密钥随日志保留 30 天、可随 export/详情扩散。
- 最小修复：入库前对 reqDetail 做脱敏（headers 经 maskHeaders；URL 查询串按 keyName/token/secret 等掩码），log_info 出参兜底再脱敏一次。

### H4 编辑连接器保存即摧毁已存密钥（API 与 MCP 两路）
- 位置：
  - API：`src/tools.ts:166`（merge 仅 `v !== ''` 才覆盖，即「留空=不修改」）× `client-src/41-views-connectors.js:549-565`（编辑表单用 `maskCfg` 出参预填，密钥输入框初值为字面量 `'••••'`，`util.ts:18`）。
  - MCP env：`41-views-connectors.js:657-664`（客户端把空密钥回填为镜像旧值，而镜像旧值已是 `'••••'`，`tools.ts:32`）× `src/tools.ts:312`（server 仅 `v===''` 保留旧值）。
- 触发：编辑任一已配密钥的连接器，哪怕只改描述后保存。
- 影响：真实 token/password/clientSecret/env 密钥被覆写为字面量 `'••••'`，后续调用全部认证失败且**不可恢复**（旧值已丢失）。UI 提示「留空=不修改」与预填行为自相矛盾。
- 最小修复：编辑态密钥输入框初值置空、以 placeholder 显示 `••••`；MCP env 客户端合并逻辑删除（交给 server 的空值合并）；或 server 端把 `'••••'` 视同留空（双保险）。

### H5 契约外破坏性操作 `plugin_settings(action='reset')`
- 位置：`src/tools.ts:696`（schema enum 含 `'reset'`，**对模型可见**）、`718-728`（清空全部组织的 connectors/endpoints/tool_maps/tasks/call_logs/tickets/alert_rules/alert_events/oauth_tokens/ops，并 `DROP TABLE orders/customers/approvals` 硬编码原型表）；`client-src/44-views-settings.js:204-213`（「关于」卡重置按钮 + `location.reload()` 重载整个宿主页面）。
- 触发：模型直接调用（preset 未对 reset 设确认纪律，描述文案还写着「action=get|set」）；或面板一键确认。
- 影响：跨组织全量业务数据不可逆清除，远超设计契约（功能稿 §9 plugin_settings 仅 get/set）；DROP 硬编码表名是原型残留，可能误删用户真实业务表。
- 最小修复：移除 reset 分支与 UI 按钮（一期无此需求）；若保留演示重置，须限定演示模式、逐组织范围、宿主 ask_user_question/面板强确认，且不得 DROP 非插件自建表。

### H6 data.db 列名/匹配键 SQL 注入面
- 位置：`src/store.ts:180-187`（`ensureDataTable`：列名/matchKey 直接插值进 `this.data.exec`，exec 支持多语句）、`194-204`（`writeRows` 列名插值进 prepare）。表名有正则校验（178），列名与 matchKey 无任何校验。
- 触发：endpoint_save/mcp_tool_map 的 mappings.target 或 match_key 含 `"` 与 SQL 片段（如 `x"); DROP TABLE orders; --`），首次写入建表时执行。
- 影响：配置面（面板/模型）可注入任意 SQL 到 data.db（多语句 exec），破坏或篡改已采集数据；即便非恶意，含引号/空格的列名也会产生损坏的 DDL。
- 最小修复：列名与 matchKey 套用与表名相同的标识符正则（或双引号转义 `"`→`""` 并拒绝控制字符），在 endpoint_save/mcp_tool_map 入参校验与 store 层双重把关。

---

## 三、中危问题

### M1 异常聚合契约未实现（30 分钟窗口 / 重开 / 默认级别）
- 位置：`src/execute.ts:116`（`const win = 30*60*1000` 声明后未使用，聚合无时间窗判断）、`147`（新工单 level 恒 `'high'`，注释自认 v1 语义）；resolved/ignored 同类再发不重开。preset.md:28 却向模型宣称「30 分钟窗口同类聚合」。
- 影响：数月前的旧工单仍吸收新失败（掩盖新故障）；已解决故障复发不重开（漏报）；超时/数据校验类默认应为「中」（功能稿 §7.1）却全为高，级别失真。
- 修复：按窗口判定聚合/新开；resolved/ignored 命中同类再发时 reopen；按分类默认级别表初始化。

### M2 告警评估忽略规则配置
- 位置：`src/execute.ts:147-160`：`isHigh=true` 常量、忽略 `rule.scope`、silence 硬编码 15 分钟、`calls>=10` 硬编码门槛；指标「超时数」（面板可选，`43-views-exceptions.js:177`）不评估。
- 影响：用户配置的适用范围/静默期/阈值语义不生效，告警事件与规则卡描述不符。
- 修复：逐规则按 metric/scope/window/threshold/silence 评估；面板指标选项与 server 支持集对齐（设计为 异常数/失败率/连续失败次数）。

### M3 task_update 绕过 schedule 校验
- 位置：`src/tools.ts:440-463`：schedule 直接 JSON 入库，无 every≥60/单选择器/时间格式校验；host_schedule_request 构建失败时静默省略仍返回 ok。
- 影响：`every_seconds=30` 可经 update 路径落库（创建路径的 frequency_too_high 阻断被绕过），绑定引导拿到残缺请求。
- 修复：update 复用 task_create 的 normalize+校验管线，失败即报错。

### M4 调用参数通道缺失：runtime 参数发字面量 `'<runtime>'`
- 位置：`src/execute.ts:241`（`p.source==='runtime' ? '<runtime>'`）；call_start schema 无参数入参（tools.ts:475-478）；面板试调用无入参表单（41:414-452，界面稿 §4 要求「按参数映射生成入参表单（可改）」）。
- 影响：凡映射含「调用时传入」参数的 MCP 工具/含必填参数的端点，试调用与任务调用必失败或向上游发送垃圾值。
- 修复：call_start 增加可选 params 入参并透传 runtime；缺失必填 runtime 参数时显式报错；面板补入参表单。

### M5 停用端点 / 未勾选 / 失效工具仍可被调用
- 位置：`src/execute.ts:198-200`（ifaceRow 命中即执行，不查 `ep.enabled`、`checked`、`mapping==='invalid'`）。面板侧有过滤，但模型/命令路径无闸门。
- 修复：engineRun 对停用端点返回 rejected，对未勾选/失效工具返回明确错误。

### M6 mcp_tools_refresh 不标记失效工具与 Schema 变化
- 位置：`src/execute.ts:463-477`（`void changed`；上游消失的工具不标 invalid，Schema 变化不提示）。界面稿 §5「已失效=danger、失效行 opacity .55」无数据支撑。
- 修复：刷新时对账上游清单，消失者标 invalid，Schema 变化保留映射并出参提示。

### M7 连接测试判定失真（API 不带认证；MCP 超时算通过）
- 位置：`src/execute.ts` runTest：`httpOnce(base+'/', 'GET', {}, null, timeout)` 不带 authHeaders；404/500 视为通过。MCP probe 仅 `connect_failed` 算失败，listTools 超时也算通过。
- 影响：需认证的 API 恒 401 无法通过测试（启用前确认流程被卡死或诱导「仍要启用」）；根路径 404 的服务假通过；MCP 握手超时假通过。smoke 的假 API 根路径恰好 200，掩盖此问题。
- 修复：测试请求带认证头；非 2xx/3xx 至少给出警示分类；MCP 以 initialize 握手成功为通过判据（README 差异 #4 的声明需以此为前提）。

### M8 MCP 重试次数口径错误
- 位置：`src/execute.ts` MCP 路径用 `c.retries`（connectors 表默认 2），而非设置 `mcpRetries`（默认 1，面板设置卡可改）。
- 影响：设置卡「MCP 默认重试」不生效。修复：MCP 路径读 settings.mcpRetries。

### M9 dispatch 全工具串行队列队头阻塞
- 位置：`src/tools.ts` dispatch 以单一 promise 链串行化所有工具。
- 影响：一次 api_test/mcp_test（≤30s）阻塞 call_status 轮询与全部面板请求，面板进度条假死、命令卡超时。
- 修复：仅写操作串行（保单写入者语义），有界同步测试与只读查询并行。

### M10 上游 stdio `env` 恒传导致 PATH 丢失
- 位置：`src/upstream.ts`：stdio transport 恒传 `env`（用户未配时为 `{}`），SDK 传 env 即不继承父环境。
- 影响：Windows 下 `npx`/`uvx`/`node` 解析失败，stdio 连接器普遍 spawn 失败。
- 修复：env 为空时省略该字段，或合并 `process.env` 后叠加用户变量。

### M11 进程/会话生命周期缺口
- 位置：`src/server.ts`（无 stdio 断开退出处理器，仅 2s ppid 轮询；上游子进程句柄撑住事件循环时可能残留）；`src/upstream.ts`（死会话缓存不驱逐，仅 mcp_update 关闭）。
- 影响：宿主快速重启窗口内可能出现双 server 进程（双写入者风险）；上游崩溃后后续调用持续复用死会话。
- 修复：stdin 'end'/'close' 即退出；会话错误/超时即驱逐。

### M12 web.js 生命周期与请求体防线缺口
- 位置：`plugin/glue-src/web.js:150-155`（`dispose` 从未赋值：index-inject 监听与 webServer.register 的 disposer 均被丢弃，卸载后监听器泄漏）；handle 不检查 `disposed`；`failures` 计数器未用（README 称「连续 3 次失败停止重试」，实为 100×3s 挂载重试，语义不符）；`readBody` 413/408 后不 destroy 继续缓冲；`web.js:134` 未把请求中止级联为真实 AbortSignal（功能稿 §11 要求每请求真实信号）。
- 修复：捕获并持有 disposer、handle 入口检查 disposed、溢出即 `req.destroy()`、以 req 'close' 触发 AbortController 传入 callTool。

### M13 call_status 无 org 校验（31 工具中唯一缺口）
- 位置：`src/tools.ts:511-527`：仅凭 call_id 返回连接器名/target/行数/错误摘要，无 org_id 参数与归属校验。
- 影响：跨组织可探测他组织调用状态（信息泄露）；org_mismatch 逐工具核对 30/31 通过，此为其一。
- 修复：增加 org_id 入参并校验 ops 记录归属。

### M14 面板宿主联动全部失效（`__AUI_CTX__` 从未赋值）
- 位置：`client-src/50-app.js:32,119` 读 `window.__AUI_CTX__`，但全代码无任何赋值；`watchHostTheme`（50-app:54）定义后从未调用；无 `locale/change` 订阅；`00-head.js:106-119` 头像仅一次性 getProfile，无 `remote.account.watch`。
- 影响：「跟随宿主」主题实际回落 matchMedia（与宿主 ui-theme 可背离）；语言切换不写回宿主（README/界面稿 v2.2 定案宣称联动）；宿主全局切语言/主题面板不跟随；账号变更不刷新。
- 修复：apply(ctx) 中 `window.__AUI_CTX__ = ctx` 并调用 watchHostTheme；补 locale/change 与 account.watch 订阅。

### M15 任务绑定：对账警示未实现 + 「模拟绑定」伪造数据 + 缺 org_id
- 位置：`client-src/41-views-connectors.js:215-221`（guideModal「模拟绑定」写入随机 `SCH-xxxx` 假 host_schedule_id——原型残留）；`41:198,217`（task_update 未带 org_id，非默认组织任务必 org_mismatch，引导卡永卡「加载中」）；全代码无宿主 schedule_list 对账，界面稿 §4「⚠ 绑定丢失」badge 未实现（README 差异 #6 宣称「绑定丢失（对账）」与事实不符）。
- 影响：用户可把任务标成已绑定而实际无宿主定时（静默漏采集）；跨组织引导不可用。
- 修复：删除模拟绑定按钮；补 org_id；实现对账或如实降级声明并移除 README 对账表述。

### M16 面板轮询/监听器清理缺口
- 位置：`client-src/50-app.js:173`（window error 监听每次 mount 累加不移除）；`00-head.js:131`（PanelRoot 卸载仅复位 mounted，不调 APP.clearTracked/停轮询）；`client-src/30-ui.js` AUI.poll 300ms 间隔无次数上限（界面稿 §10-6 定案 1000ms×600）。
- 影响：视图切换/面板卸载后轮询与监听器泄漏，长时间运行请求放大。
- 修复：卸载钩子统一 clearTracked+stop；poll 对齐 1s×600 并返回取消函数。

### M17 趋势与时间范围语义偏差
- 位置：`src/tz.ts` hourlyBuckets 自当日 00:00 起分桶（「近 24 小时」实为「今日已过小时」，凌晨时段柱数骤减）；`client-src/42-views-logs.js:10-15,127` P4 快捷范围为 今日/3天/7天，缺「近 24h」与「自定义起止」（界面稿 §6）。
- 修复：滚动 24h 分桶；补齐范围选项。

### M18 异常徽标口径与位置不符定案
- 位置：`client-src/50-app.js:230`（计 pending+processing，功能稿 §2.1 口径仅 pending）；徽标画在面板 tab（`50-app:159`），界面稿 §2.1 v2.2 定案为**侧栏 PanelIcon 自绘数字角标**（`00-head.js:135-141` 无角标）。
- 修复：口径改 pending；角标移入 PanelIcon（共享状态驱动 React 重渲染）。

### M19 命令面停用重试死循环
- 位置：`plugin/glue-src/index.js` retryCmd：停用连接器时提示「确认后重跑同命令」，但命令无 allow_disabled 通道，重跑仍被拒。
- 影响：`/connector retry` 对停用连接器永远无法完成（preset 承诺的 allow_disabled 确认流在命令面断链）。
- 修复：增加确认子命令（如 `/connector retry <id> --allow-disabled`）或二次交互通道。

---

## 四、低危问题

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| L1 | 41-views-connectors.js:404 | 用键 `test.cat` 不在词典（脚本核验唯一缺失），测试失败对话框标题显示原始键名 | 补键或改用现有键 |
| L2 | 43-views-exceptions.js:303-304 | 统计卡「今日已解决」恒 0（status 无 'resolved_today'，计数键永不命中）；卡片亦未按设计可点击筛选 | 改用 list_exceptions 出参 counts |
| L3 | 43-views-exceptions.js:219 | channels 持久化本地化文案 `[t('p5.chPanel')]`，英文界面保存即写入英文标签（数据随语言漂移）；指标选项含「超时数」与设计/server 不一致 | 存稳定枚举值，显示层翻译 |
| L4 | src/tools.ts export_logs | CSV 时间列为原始 ms UTC，未按所选时区格式化（功能稿 §14.3；结果卡有注明时区，部分缓解） | 导出按 tz 格式化或增列 |
| L5 | src/tools.ts list_logs/log_info/dashboard_stats；glue-src/cards.js | ts_display/resolvedToday 硬编码 Asia/Shanghai；命令卡 fmtDate 用宿主本地时区——与面板所选时区三套口径 | 统一传入所选 tz |
| L6 | src/tz.ts | 日界/桶用固定 86400000/3600000 算术，DST 日偏差（界面稿 §11 禁止自算 DST 偏移） | 用 Intl 逐日求界 |
| L7 | src/store.ts pruneExpired | ops 表永不清理，异步操作记录无限增长 | 纳入保留策略 |
| L8 | tools.ts/util.ts/execute.ts | 死代码：gate/orgCurrent、`void pickPath/maskHeaders/changed`、rowsToMcp 死条件、camelCase 别名双份出参 | 清理（maskHeaders 应启用而非删除，见 H3） |
| L9 | tools.ts org_admin/exception_update | update 未传 name_en 时抹空；exception_update 无状态机校验（如 resolved 仍可 claim） | 缺省保留旧值；补状态迁移表 |
| L10 | 42-views-logs.js:134、41:840 | 关键字搜索每键触发查询，无防抖 | 200-300ms 防抖 |
| L11 | client-src/10-css.js、50-app.js:40-52 | 视觉用 --aui-* 自有 token + 面板级 .dark/data-theme 主题分支，界面稿 §1.1/§11 要求 --dsw-alias-* 变量解析、不写主题分支；README 差异未声明此项 | 真机两主题回归；必要时映射到宿主变量 |
| L12 | tools.ts api_update | update 路径不校验 name 长度/base_url scheme（create 有校验） | 复用 create 校验 |
| L13 | client-src 各段 | window 全局污染（DB/DASH/CTX/RUN/VIEWS/APP/__LOG_CACHE__ 等），与宿主/他插件潜在冲突 | 收敛到单命名空间 |
| L14 | 43-views-exceptions.js:161 | reopen 的 then 不检查 r.ok，失败也弹「已重新打开」 | 补 ok 分支 |

---

## 五、安全专项结论

**通过项（已核验）：**
- capability token：每次启动 randomBytes(24)、index-inject 下发、timingSafeEqual 恒时比较、401 fail-closed（web.js:77-82,117-119）；token 仅经请求头传输，不落任何日志/console。
- 同源校验：Sec-Fetch-Site 非 same-origin 即拒；Origin/Referer 缺失即拒（fail-closed）；回环别名限定同协议同端口（web.js:60-75）。
- op 白名单：33 op（31 工具+2 内部 op）逐参数键过滤透传，未列 op 404（web.js:10-44,120-132）；内部 op 不进 tools/list，smoke 断言恰 31。
- meta.db 全参数化；密钥只存本机 meta.db，env 仅 AI_CONNECTOR_HOME（密钥禁走环境变量纪律遵守）；auth_cfg/env 出参脱敏（但见 H3/H4 例外）。
- 请求体 64KB/15s 上限存在（但溢出后处理不完整，M12）；502 显式故障。
- org_mismatch：31 工具逐一核对，30 个齐全（缺口 call_status，M13）；跨组织引用统一 notFoundOrMismatch 不泄露存在性。
- 面板 XSS 面：AUI.h 以 textContent 落文本，'html' 属性仅接 esc()/highlightJSON 转义后内容；PanelIcon dangerouslySetInnerHTML 为静态 SVG。未发现可注入路径。
- 删除/停用类操作面板均有确认对话框；单写入者（仅 server.mjs 开 SQLite）。

**不通过项：** H2（认证失效）、H3（密钥明文入日志/展示）、H4（编辑摧毁密钥）、H5（契约外全量重置对模型暴露）、H6（data.db SQL 注入）、M13（call_status 跨 org）。**安全章结论：现状不可合入，H3/H5/H6 为安全红线，须修复后复审。**

---

## 六、评审清单逐项结论

1. **schedule 契约**：核心通过。tz.ts 的 IANA 归一（TZMAP+Intl 校验+Etc/UTC 兜底）、title≤120 截断、every≥60→frequency_too_high、单选择器键、HH:mm:ss 归一、weekdays 去重、cron 5 段校验均正确，smoke 实测透传。**但 task_update 路径绕过校验（M3）**，契约阻断在更新面失守。
2. **安全**：见第五章，不通过（H2-H6、M13）。
3. **健壮性**：重试/退避（1+retries 次尝试、1s→2s→4s cap 30s、固定 1/3/5s）、WAL、recover() interrupted 登记、pruneExpired 实现正确；风险集中在 M7-M12、M16（测试判定、串行阻塞、进程/会话/监听器生命周期）。
4. **数据一致性**：org 过滤在列表/统计/导出/写入路径全覆盖（call_status 除外）；统计口径偏差见 M1/M2/M17、L2/L4/L5（聚合窗口、告警、趋势桶、今日已解决、CSV 时区、硬编码上海时区）。
5. **client.js**：XSS 面通过；i18n zh/en 键集 646×2 完全一致（脚本核验），视图用键仅缺 `test.cat`（L1）；token 不落日志通过；**但 H1 致命渲染缺陷 + M14/M16/M18 联动与清理缺口**，面板面整体不达标。
6. **README 6 项差异逐条判定**：
   - #1 命令卡一期中文：**接受**（已如实声明）。
   - #2 React 壳+命令式混合：**形态可接受，实现需修正**——混合本身是合理工程取舍，但当前实现含 H1 致命 bug；另 L11 主题 token 偏差未声明。
   - #3 dashboard_stats/org_admin 内部 op：**接受**（范式 LOCAL_OPS 先例，白名单防线完整）。
   - #4 MCP 测试以连接+握手判定：**有条件接受**——须先修 M7（listTools 超时误判通过），否则「连接成功即通过」不成立。
   - #5 趋势桶按所选时区：**接受但需补声明**——「今日小时桶≠近 24h」语义偏差（M17）未如实标注。
   - #6 宿主 schedule 固有限制告知：**部分不成立**——preset 告知属实，但「面板绑定丢失对账警示」未实现且存在伪造绑定的模拟按钮（M15），须修正实现或修正声明。
7. **工程质量**：包结构/exports/engines/cordis.patch.yml/smoke 组织良好，README 真机记录诚实。显著问题：死代码成规模（L8）；smoke 覆盖面偏窄（仅 apikey-query 认证路径，无 bearer/basic/oauth2/header 注入、无面板挂载断言——H1/H2/H4 均因此漏网）；界面稿 §11 要求的 i18n 键集开发期校验脚本未随包交付（本次评审以临时脚本代验）。

---

## 七、修复优先级建议（供实现者参考，不代为实现）

1. 立即阻断项：H1（面板可用性）→ H4（密钥保全）→ H2（认证功能）→ H3/H5/H6（安全红线）。
2. 合入前建议同批：M3/M4/M5/M7/M13/M15（契约与安全语义）、M9/M10/M11（可用性基础）。
3. 其余中/低项可列二期清单，但 M1/M2（异常聚合与告警语义）建议一期收尾，因 preset 已向模型承诺该行为。
4. 复审验收建议：smoke 增补 header 注入/bearer 路径、编辑保密钥回归、task_update every=30 阻断、call_status 跨 org 拒绝、面板挂载冒烟（jsdom 或真机目测）。

*报告完。本次评审未修改任何代码。*

---
---

# R2 复审 · 对 R1 修复的核验（只验证，不修改代码）

- 日期：2026-12-19
- 复审人：代码评审（Code Reviewer）
- 复审对象：R1 全部 39 项问题的修复声明（高 6 全修 / 中 19 全修 / 低修 8 延 6 / smoke 扩至 37 断言 / 三关复验通过）
- 方法：逐项读修复后源码（src/ 全部 9 件、glue-src/ 全部 5 件、client-src/ 关键段全文），在组装产物 `client.js` 与 `dist/glue/web.js` 复核关键结论；复跑 `npm run build`、`npm run smoke`（37/37 通过）、`node --check`（全部独立 JS 通过；00-head/50-app 为 factory 分段片段，单独检查不闭合属预期，以组装产物 client.js 通过为准）、i18n 键集沙箱脚本（zh/en 各 **647 键完全一致**，`test.cat` 双语已补）。
- 局限：与 R1 相同，未运行真机宿主可视化验证；面板结论基于源码语义推演（React 元素 ≠ DOM Node 为确定性行为，非概率判断）。

## R2-一、总体结论

**仍需修改后合入。** 修复整体质量较高：6 高危中 5 项（H2/H3/H4/H6 及 H5 的 server 面）已真实修复并经读码+smoke 双重确认；19 中危绝大多数修复到位。但存在 **1 项高危级新缺陷（N3：H1 修复不彻底，面板挂载仍会整体失败）**、**4 项修复引入的中危缺陷（N1/N2/N4/N5）**、**1 项 H5 客户端残留**。smoke 37/37 属实，但「面板挂载冒烟」仅以静态正则断言替代真实挂载执行，恰好漏掉 N3——五类回归要求中第五类未实质满足。

**遗留统计：高危 1（N3）· 中危 5（N1/N2/N4/N5 + H5 客户端残留）· 低危残留约 7 项 · 延后 3 项（判定合理，但 README 声明缺失）。**

## R2-二、6 项高危逐项核验

| # | 判定 | 证据与说明 |
|---|---|---|
| H1 | **未修彻底（→N3，高危）** | `__AUI_MOUNT__` 首行已加 `var h = AUI.h;`（50-app.js:65，client.js:3696 复核）。但 **factory 作用域的 `applyTheme`（50-app.js:40-53 / client.js:3671-3684）仍用 factory 的 `h = React.createElement`（00-head.js:7 / client.js:7）做 DOM 操作**：`themeBtn.appendChild(h('span',…))` 中 `themeBtn` 是 AUI.button 返回的真实 DOM 按钮（30-ui.js:170-186），而 `h(...)` 返回 React 元素（非 Node）→ `appendChild` 抛 TypeError。`buildNav` 末尾必调 `applyTheme()`（50-app.js:164），`__AUI_MOUNT__` 初始化段调用 `buildNav()`（:172）→ 异常被 PanelRoot catch（00-head.js:133-135）→ 面板仍显示「面板初始化失败」，**六视图整体不可用，与 R1/H1 同等后果**。另 `applyTheme` 内 `t(...)` 与 window error 监听内 `t(...)`（50-app.js:197）在 factory 作用域无绑定（`t` 仅存在于各视图 IIFE 与 `window.t`），即使修好 h 也会 ReferenceError。smoke 的 H1 断言是静态正则（smoke.mjs:96），无法捕获。最小修复：`applyTheme` 内改用 `AUI.h` 与 `window.t`（或将主题助手移入 mount 作用域）；error 监听同理；并补一条**真实执行挂载**的冒烟（jsdom 级即可）。 |
| H2 | **已修，真实** | http.ts:43-46：`auth==='apikey' && inject!=='query'` 时 `headers[cfg.keyName??'X-API-Key']=cfg.keyValue`；execute.ts:263-268 query 注入保留且删除同名头。smoke 用假 API 三认证（header key / bearer / query key）实测 header 路径调用 completed（smoke.mjs:114-121）。 |
| H3 | **已修（主路径），留一边界** | execute.ts:270-273：`safeUrl` 对查询串按 `/key|token|secret|passwd|password/i` 掩码；`reqDetail.headers = maskHeaders(...)`；util.ts:21 SECRET_KEY 扩为 `/token|key|secret|password|authorization|cookie/i`，maskHeaders 已启用（不再 void）。smoke 断言日志无明文 Bearer（:143）。**残留（低）**：自定义 apikey `keyName`（如 `X-Auth`、`sig`）不匹配两处正则时，头值/查询值仍明文入日志——建议按「该连接器 auth_cfg.keyName 实际值」动态掩码，而非仅固定词表。 |
| H4 | **已修，双保险成立** | server：tools.ts:170 `if (v !== '' && v !== '••••') merged[k]=v`（API）；:323 MCP env `secret && (v===''||v==null||v==='••••')` 保留旧值。client：41-views-connectors.js:566 编辑态密钥输入一律置空（placeholder 显示 ••••），:653 MCP env secret 值留空、不再回填镜像旧值。smoke 实测「只改描述保存→哨兵提交→调用仍成功→出参仍脱敏」全链（:127-138）。 |
| H5 | **server 已修；客户端残留（中危）** | server：plugin_settings schema 仅 `get|set`（tools.ts:727），handler 无 reset 分支、无 DROP；全仓 grep `orders|customers|approvals|DROP TABLE` 在 src/glue/preset 无残留（仅占位文案）。smoke 实测 reset 回落 get、数据完好（:105-108）。**但 `44-views-settings.js:204-213`「关于」卡的重置按钮仍在**（client.js:3593-3613 复核）：danger 样式 + 确认框文案仍承诺「清空全部改动、恢复种子数据」，点击后调用已被移除的 `action:'reset'`（server 回落 get）→ `location.reload()` 重载宿主页面。无数据损失，但属 R1/H5 明确要求移除的 UI 残留，且文案欺骗用户。i18n `p6.about.reset*` 三键双语仍在（20-i18n.js:300-301,564-565）。最小修复：删除 resetBtn 与 aboutCard foot，删或留键均可。 |
| H6 | **已修，双层把关** | store.ts:181-184（ensureDataTable 表/列/matchKey 全过 `/^[A-Za-z_][A-Za-z0-9_]*$/`，违规 throw）与 :200-204（writeRows 同样校验 rows[0] 全部列名）；工具入参层 endpoint_save（tools.ts:223-228）、mcp_tool_map（:383-387）先行校验。所有 `"${…}"` 插值点均被白名单覆盖，exec 多语句注入面关闭。 |

## R2-三、中危抽验（10+ 项读码核验）

| # | 判定 | 证据 |
|---|---|---|
| M1 | **修复但有新缺陷 N1** | 窗口聚合 ✓（execute.ts:117-121 `last >= ts-win` 且仅 pending/processing）；分类默认级别 ✓（:137 超时/数据校验=mid 其余 high）；resolved/ignored 重开已实现（:123-134）但重开分支产生重复开单（见 N1）。smoke 覆盖窗口聚合 count=2 与级别=高，未覆盖重开路径。 |
| M3 | 已修 | tools.ts:464-470 task_update 复用 buildHostScheduleRequest，失败即 err；smoke 实测 every=30 → frequency_too_high、合法 update 出参完整（:182-185）。 |
| M4 | **server 已修；N2/N4 两处断链** | CallSpec.params ✓（execute.ts:11）；call_start schema 带 params ✓（tools.ts:497,521）；MCP runtime 缺失显式报错 ✓（execute.ts:284-287）；直传合并 ✓（:292）；面板入参表单已生成（41:434-467）。但必填校验误拒（N2）与 glue 白名单剥参（N4）使两条调用路径实际不可用，见下节。 |
| M7 | 已修 | runTest 带 authHeaders + apikey query 注入（execute.ts:458-511）；401/403→认证失败、≥400→连接失败（404 不再假通过）；MCP probe 超时判失败。smoke 双断言 404 警示分类（:132,147）。 |
| M9 | 已修 | tools.ts:877-888：仅 WRITE_OPS（17 个写 op）串行，只读与有界测试并行；`queue=run.catch(()=>{})` 防断链。注：alert_rules/org_admin 的 list 动作也入写队列，轻微保守但无正确性问题。 |
| M11 | 已修 | upstream.ts:51-53 onclose 驱逐（比对 entry 防误删新会话）、:99-101 调用失败驱逐+close；server.ts:33-34 stdin end/close 即 shutdown。smoke 用 `__die__` 上游实测不悬挂、死会话不复用 + 产物白盒断言（:206-215）。 |
| M13 | **server 已修；glue 白名单断链（N5）** | tools.ts:532-536 call_status 增 org_id 并校验 ops.spec.org；smoke 实测跨 org 拒绝（:175-176）。但 glue 白名单未同步（见 N5）。 |
| M14 | 已修 | 00-head.js:171 `window.__AUI_CTX__ = ctx`；:172 watchHostTheme(ctx)；:174-185 locale/change 订阅回写；:118-121 account.watch（$stream）；50-app.js:120 setLocale 写回宿主。 |
| M15 | 已修 | 模拟绑定按钮已删（全仓无 `t('guide.simulate')` 调用，词典键保留无害）；guideModal 经 task_update 取真实 host_schedule_request 且带 org_id（41:198）；README 差异 #6 已改为如实声明「对账一期未实现」。 |
| M16 | 已修 | window error 监听移至 factory 一次性挂载（50-app.js:192-198，但见 N3 的 t 未定义问题）；PanelRoot 卸载 clearTracked+closeAllLayers（00-head.js:136-141）；AUI.poll 1000ms×600 上限、stop 入 APP.track（30-ui.js:683-701）。 |
| M17 | 已修 | tz.ts:83-95 滚动 24h 桶（当前整点回溯 24 桶）；42-views-logs.js:10-21,133-147 补「近 24h」「自定义起止」。 |
| M18 | 已修 | 口径仅 pending（50-app.js:231）；tab 内徽标移除（smoke 断言 `id:'tab-ex-count'` 不存在）；PanelIcon 自绘角标 + `__AUI_SET_BADGE__` 共享状态驱动 React 重渲染（00-head.js:146-167）。 |
| M2 | 大部修复，有残留 | scope 过滤 ✓（execute.ts:167-168）、按规则 silence ✓（:190-193）、超时数指标已评估 ✓（:176-179）、面板指标选项与 server 对齐（43:178 三项）。**残留**：失败率 `calls >= 10` 硬编码门槛仍在（:184，R1 已点名）；「异常数」指标忽略 window/threshold（高危即时语义，:172-175）——若为有意设计应在规则卡/文档注明，否则阈值字段对该指标形同虚设。 |
| M5 | 已修 | execute.ts:227-231：停用端点 rejected、未勾选 tool_unchecked、失效 tool_invalid；smoke 实测停用端点拒绝（:166-169）。 |
| M6 | 大部修复，有残留 | refreshTools 对账消失工具标 invalid=1 + vanished 出参 ✓（execute.ts:550-563）；**Schema 变化提示仍未实现**（:541 算出 changed 后 :544 `void changed`，R1 要求「出参提示」未兑现）。 |
| M8 | 已修 | execute.ts:235-237 MCP 读 settings.mcpRetries。 |
| M10 | 已修 | upstream.ts:22-26：用户 env 为空省略字段（继承父环境），非空 `{...process.env, ...userEnv}` 叠加；smoke 实测 stdio 握手（Windows PATH 可用）。 |
| M12 | 已修 | web.js:150-151 disposer 捕获、:155-179 effect 卸载注销、:112 disposed 检查、:88-95 溢出/超时 `req.destroy()`、:136-139 每请求 AbortController 级联。小瑕疵：:104 注释仍写「连续 3 次失败停止重试」，实为 100×3s 挂载重试（与 R1 指出的语义不符仅改了实现未改注释）。 |
| M19 | 已修 | index.js:138-152 `/connector retry <id> --allow-disabled` 通道 + 提示文案闭环。 |

其余低危抽验：L1 ✓（test.cat 双语补齐，647×2 键集一致）、L2 ✓（43:309-331 用服务端 counts）、L3 ✓（43:221 channels 存 `['panel']` 稳定枚举）、L4 ✓（export_logs 增 ts_display 按 tz 渲染，tools.ts:595-599）、L5 部分 ✓（list_logs/log_info/dashboard_stats 均带 tz 入参；glue 命令卡仍宿主本地时区——属延后项）、L6 ✓（dailyBuckets 逐日 zonedDayStart 求界；末桶 `to=from+86400000` 在 DST 日有 1h 理论偏差，仅影响「今日」桶且未来无日志，可忽略）、L7 ✓（store.ts:171 ops 24h 保留）、L9 ✓（exception_update 状态机 :637-642；org_admin name_en 缺省保留 :850。小边界：update 仅传 name_en 不传 name 时整段跳过不生效，面板恒传 name 故实际无影响）、L10 ✓（41:858-863、42:154-159 300ms 防抖）、L12 ✓（api_update 校验 name/base_url/timeout）、L14 ✓（43:161-164 reopen 检查 r.ok）。

## R2-四、修复引入的新缺陷（本次复审核心产出）

### N3（高）H1 修复不彻底：applyTheme 仍用 React h 做 DOM 操作，面板挂载整体失败
- 位置：`client-src/50-app.js:40-53`（factory 作用域）；组装产物 `client.js:3671-3684` 已复核（`h` 绑定 `client.js:7` 的 React.createElement；`themeBtn` 为 30-ui.js:170-186 返回的 DOM 按钮）。
- 触发：宿主打开面板 → `__AUI_MOUNT__` → `buildNav()`（50-app.js:172）→ 末尾 `applyTheme()`（:164）→ `themeBtn.appendChild(React元素)` 抛 TypeError。主题按钮点击与宿主 theme/change 回调同样抛。
- 影响：与 R1/H1 完全同等——PanelRoot catch 后仅显示「面板初始化失败」，六视图全部不可用。smoke 静态断言（smoke.mjs:96）通过但真实挂载必失败。
- 最小修复：applyTheme 内局部 `var hh = AUI.h;` 并改 `t` 为 `window.t`（error 监听 :197 的 `t` 同理）；补真实挂载冒烟。

### N1（中）M1 重开逻辑产生重复开单 + 孤儿 pending 工单
- 位置：`src/execute.ts:123-151`。closed 工单被 UPDATE 为 pending 并置 `reopened=true`（:128-133）后，:139 `if (tk && !reopened)` 为假 → 走 else **另 INSERT 一张新工单**（:146-151）。
- 触发：任一 resolved/ignored 工单的同类失败再次发生（30 分钟窗口外或窗口内均触发，因活动工单查询不命中 closed）。
- 影响：一次失败产生两张 pending 工单——被重开的旧工单 `last/count/related_logs` 均未更新（重开 UPDATE 只改 status/assignee），且后续失败会聚合到更新的新工单，旧工单成为永不更新的孤儿 pending，徽标/统计双计；:153-156 还把旧工单 retries 数组写入新工单 id。
- 最小修复：重开分支复用 `tk.id` 走更新分支（`if (tk)` 即可），重开时同步 `last=ts, count=count+1, related_logs+=logId`；或对重开工单单独执行同一 UPDATE。

### N2（中）M4 必填校验误拒：非 Body 必填参数配有默认值仍报「必填参数缺失」
- 位置：`src/execute.ts:253-258`。runtime 仅对 `pos==='Body'` 预填 `def`（:254）；:255 `if (p.required && runtime[p.name]==null && spec.params?.[p.name]==null) throw`——Query/Path/Header 必填参数即使配了 `def` 也被拒。而 `buildApiRequest`（:81）本会 `runtime[prm.name] ?? prm.def ?? ''` 正确兜底。
- 触发：端点含必填 Query/Path/Header 参数且已配默认值，call_start 不带 params（任务定时投递的常态）。
- 影响：修复前可用的「必填+默认值」端点现在恒 validation_failed 并自动开单——M4 修复引入的行为回归；面板试调用表单以 def 为 placeholder、留空不提交（41:452,466），同样命中。
- 最小修复：必填判定改为 `runtime[p.name] == null && spec.params?.[p.name] == null && (p.def == null || p.def === '')`，或对所有 pos 统一预填 def。

### N4（中）glue 白名单未同步 M4：面板入参表单的 params 被剥掉
- 位置：`glue-src/web.js:31` `call_start: ['org_id','task_id','connector_id','target','dry_run']`（dist/glue/web.js:31 已复核）——无 `params` 键；:134 逐键过滤将其剥除。而面板试调用已按 M4 提交 params（41-views-connectors.js:467）。
- 触发：面板试调用含 runtime 参数的 MCP 工具（或必填参数端点）。
- 影响：server 收不到 params → 显式报「参数 X 需调用时提供（call_start.params）」，面板入参表单形同虚设；M4 的面板路径整体断链。smoke 直连 server 不经 glue 白名单，故 37/37 仍通过。
- 最小修复：白名单 call_start 增加 `'params'`。

### N5（中）glue 白名单未同步 M13：非默认组织的面板轮询恒 org_mismatch
- 位置：`glue-src/web.js:32` `call_status: ['call_id']`——无 `org_id`；server 端 org 缺省回落 org_default（tools.ts:83），而 M13 修复后 call_status 校验 `spec.org !== o` 即拒（:536）。面板 AUI.poll 明明传了 org_id（30-ui.js:688）却被剥掉。
- 触发：切到任一非默认组织后发起任何异步调用（试调用/任务立即执行/异常重试）。
- 影响：调用实际在跑，但进度对话框轮询恒报 org_mismatch → 显示「轮询失败」，结果/工单链接全部丢失；多组织为核心能力，该路径整体不可用。
- 最小修复：白名单 call_status 增加 `'org_id'`。

### H5 客户端残留（中）：见 R2-二 H5 行——设置「关于」卡重置按钮与误导文案未移除。

## R2-五、其余残留（低危，不阻断）

1. H3 边界：safeUrl/maskHeaders 固定词表不覆盖自定义 keyName（如 X-Auth/sig），此类密钥仍明文入日志（execute.ts:270、util.ts:21）。
2. M2 残留：失败率 `calls>=10` 硬编码（execute.ts:184）；「异常数」忽略 window/threshold 未声明。
3. M6 残留：Schema 变化提示 `void changed`（execute.ts:544）。
4. L8 部分残留：`orgCurrent` 仍无用（tools.ts:84-85）、rowsToMcp `store == null ? '' : …` 死条件与 camelCase 别名双份（tools.ts:35-38）、pickPath `void segs` 死代码（util.ts:44-52）、重试计数怪式 `plan.retries ? plan.retries+1-(plan.retries+1-attempt) : 0`（=attempt，execute.ts:317；成功/失败主路径用 attempt-1 口径正确，仅此异常分支多计 1）。
5. 文档失真三处（README.md）：:100 仍写「19/19 断言」（实为 37）；:82 仍写「异常计数徽标自绘于 tab」（M18 已移至侧栏 PanelIcon）；:84 视觉描述未声明 L11 偏差（见下节）。
6. web.js:104 注释「连续 3 次失败停止重试」与实现（100×3s）不符。
7. org_admin update 仅传 name_en 时不生效（tools.ts:849-852，面板恒传 name，实际无影响）。

## R2-六、延后项判定与 README 声明核对

- **L11（--aui-* 自有 token + 面板级主题分支）**：延后**合理**——需真机双主题回归，一期以自有 token 保证面板自洽可接受。
- **L13（window 全局污染 DB/DASH/CTX/RUN/VIEWS/APP 等）**：延后**合理**——命名较特异、冲突概率低，收敛属重构量级。
- **glue 时区（命令卡 fmtDate 用宿主本地时区，glue-src/util.js:2-9）**：延后**合理**——与「命令卡一期中文」同属 glue 无面板偏好通道的既有限制。
- **但声明核对不通过**：plugin/README.md「与设计稿的差异/已知限制」6 项中**均未显式声明上述三项延后**（#1 仅声明中文、#5 仅声明面板趋势桶、#2 未提主题 token 偏差）。修复声明「已在 README 声明」与事实不符，须补写（含 L11 的 --dsw-alias 映射偏差、L13 全局命名、命令卡时区口径）。

## R2-七、37 断言与五类回归覆盖判定

- 数量属实：逐条清点 37 条，复跑 **37 通过 / 0 失败**。
- 五类要求对照：① header 注入/bearer 路径 ✓（真实 HTTP 假 API 三认证）；② 编辑保密钥回归 ✓（哨兵提交→调用成功→出参脱敏全链）；③ task_update every=30 阻断 ✓；④ call_status 跨 org 拒绝 ✓；⑤ **面板挂载冒烟 ✗**——以 5 条静态正则/字符串断言（smoke.mjs:96-100）替代真实挂载执行，未构造 DOM 环境运行 `__AUI_MOUNT__`，N3 因此漏网。**第五类未实质满足**。
- 额外盲区（与本次新缺陷一一对应）：重开路径（N1）、必填+默认值参数（N2）、glue 白名单层（N4/N5——smoke 直连 server，glue 转发层零覆盖）。建议补：jsdom 级挂载冒烟、resolve→再失败→断言仅 1 张 pending、必填 Query 带 def 的 call_start、以及对 dist/glue/web.js API_OPS 与 server schema 键集的一致性断言（可静态比对，成本低）。

## R2-八、复跑记录

- `npm run build`：通过（tsc + client.js 10 段拼接 + glue 拷贝）。
- `npm run smoke`：**37/37 通过**（临时 AI_CONNECTOR_HOME，跑毕清理）。
- `node --check`：client.js、glue-src/*.js、scripts/*.mjs 及其余独立分段全部通过；00-head.js/50-app.js 为跨段 factory 片段，单独不闭合属预期（以组装产物为准）。
- i18n 沙箱键集：zh/en 各 **647 键，双向零缺键**；`test.cat` 双语存在。
- H5 残留 grep：src/glue/preset 无 reset/DROP/种子表残留；client-src 与 client.js 存在重置按钮（见 R2-二）。

## R2-九、结论与修复清单（供实现者，不代为修改）

**仍需修改后合入。** 合入阻断与同批必修项（按优先级）：

1. **N3（高）**：applyTheme/error 监听改 AUI.h + window.t；补真实面板挂载冒烟（jsdom 级）。
2. **N5（中）**：web.js call_status 白名单补 `org_id`（非默认组织面板异步调用全断）。
3. **N4（中）**：web.js call_start 白名单补 `params`（面板入参表单断链）。
4. **N2（中）**：必填判定纳入 def 兜底（「必填+默认值」端点回归）。
5. **N1（中）**：重开分支复用原工单 id 并更新 last/count/related_logs（重复开单+孤儿 pending）。
6. **H5 残留（中）**：删除设置「关于」卡重置按钮与误导文案。
7. 文档同批：README 补三项延后声明、修正 19/19 与 tab 徽标两处失真描述。

低危残留（R2-五）可列二期；延后三项（L11/L13/glue 时区）判定合理，补声明即可。修复后建议按 R2-七盲区补 4 条回归断言再复审（R3）。

*R2 复审完。本次复审未修改任何代码。*

---

# R3 复审（第二轮修复验证，2026-12-19）

复审范围：R2 必修 7 项（N3/H5 残留/N1/N2/N4/N5/README）的修复真实性、第三层 factory 契约补齐、CTX 函数式改造调用方一致性、改动密集区（50-app.js / 44-views-settings.js / execute.ts / web.js）新引入问题、新增回归断言覆盖质量、README 修正与延后声明。方式：读码 + 复跑 build/smoke/mount-test + 只读探针（临时目录，已清理）。**本次复审未修改任何插件代码。**

## R3-一、总体结论

**仍需修改后合入。** R2 必修 7 项中 6 项（N3/N1/N2/N4/N5/H5 残留）读码确认真实修复，factory 契约与 CTX 函数式改造核验通过；但：① 白名单逐键过滤同族缺陷仍有漏网（**N6，中**：日志三 op 的 `tz` 被剥，多时区能力在日志视图/导出整体失效）；② README 必修项**未完成**（断言数仍失真、三项延后声明仍缺失）；③ 新增面板挂载冒烟的「六视图逐一渲染」断言**空转**（探针证实 `VIEWS.render` 零调用），第五类回归覆盖只实质完成一半。

## R3-二、必修 7 项逐项核验

| 项 | 核验证据（修复后行号） | 结论 |
|---|---|---|
| **N3（高）** | `client-src/50-app.js:42-65` applyTheme 全部改真实 DOM API（`document.createElement`/`className`/`appendChild`），不再触碰 factory 作用域的 React `h`；文案取词 `window.t`（:61/:63，带存在性守卫）；error 兜底监听同样走 `window.t`（:206-211）。`__AUI_MOUNT__` 内局部 `var h = AUI.h`（:77）保持。mount-test 真实执行 factory→`__AUI_MOUNT__`→buildNav→applyTheme 全链不抛，主题按钮为 DOM Node 且取词成功 | **修复真实** |
| **factory 契约（第三层）** | `00-head.js:6-7` factory 体内自建 `var module = { exports: {} }; var exports = module.exports;`；`50-app.js:253-258` `module.exports.apply/inject/name` 赋值后 `return module.exports;` 闭合 factory 与 `__ModuleLoader__.load`。与范式 `C:\Users\admin\.dsh\profiles\m10-web\node_modules\dsh-sqlite-backup\client.js:929-934`（`exports.apply/inject/name` + `return module.exports`）逐行对齐（范式另有 `Symbol.toStringTag`/`__test` 导出，非契约必需）。组装产物 client.js `node --check` 通过；mount-test 断言 factory 返回含 apply/name 的 exports 通过 | **补齐属实** |
| **H5 残留（中）** | `44-views-settings.js:203-214` 关于卡 resetBtn 与确认框已删除，foot 无重置入口；`src/tools.ts` 全文无 reset 动作；smoke「reset 回落 get + 数据完好」通过。词典 `p6.about.reset*` 键保留无害（同 guide.simulate 先例）。**但**关于卡 body 仍渲染 `p6.about.demo`（20-i18n.js:299/563）——「本页面为离线静态原型…操作仅写入会话存储（sessionStorage）」为原型移植文案，与真实插件（SQLite 持久化）不符，见 R3-四遗留 | **按钮已删；文案残留（低）** |
| **N1（中）** | `execute.ts:119-158`：活动工单未命中→查 closed→重开 UPDATE status/assignee + history（:130-133）；**统一 `if (tk)` 复用原 id** 走 `count=count+1, last=?, related_logs=?` UPDATE（:140-145），不再另 INSERT；retries 写入同一 ticketId（:154-157）。smoke 4 断言（resolve→再失败→同 id→pending 且 count≥3→list 仅 1 张）全过。边界观察：重开不重算 level（沿用旧值）、closed 选取不限时间窗——与声明语义一致，可接受 | **修复真实** |
| **N2（中）** | `execute.ts:254-263`：所有 pos 统一预填 def（:259），params 覆盖（:260），必填判定仅在 `runtime[p.name]==null` 时拒绝（:261）；Body 无 def 的必填仍由 buildApiRequest:82-83 兜底拒绝，行为闭合。smoke 正反两断言（必填 Query 带 def 成功 / 必填无默认无 params 显式报错）通过 | **修复真实** |
| **N4/N5（中）** | `glue-src/web.js:31` call_start 含 `'params'`、:32 call_status 含 `'org_id'`；dist/glue/web.js:31-32 同步复核。smoke 两条静态断言通过。**但同族排查发现日志三 op 漏网，见 R3-四 N6** | **本项修复真实；同族有漏网** |
| **README（文档）** | :82 徽标描述已改「自绘于侧栏 PanelIcon 角标」✓；**:100 仍写「37 项断言」**（实际 smoke 45 + mount-test 15）✗；「构建/冒烟」与包结构（:23/:31-33）未提 client-mount-test.mjs ✗；「与设计稿的差异/已知限制」仍为原 6 项，**L11（--aui-* token/主题分支偏差）、L13（window 全局命名）、glue 命令卡时区口径三项延后声明仍缺失** ✗（:109 仅声明面板趋势桶时区，非 glue 口径） | **未完成（1/3 处修正 + 声明缺失）** |

## R3-三、CTX 函数式改造调用方一致性

- 定义：`50-app.js:5-11` `window.CTX = function () { return window.__CTX__; };`（状态对象收敛到 `window.__CTX__`，仅 50-app 内部引用）；`CTX_SET`（:12-15）经 `CTX()[k]` 写入。
- 调用点全量 grep（client-src 10 段）：00-head（4 处）、20-i18n:40、30-ui（4 处）、40/41/42/43/44 各视图与 50-app 全部为 `CTX()` 函数调用语义，**无一残留对象式 `CTX.org` 直读**；带守卫的 `(window.CTX && CTX().x)` 形态（20-i18n:40、30-ui:88/134/137）语义正确。
- 00-head 的 applyMirror/refreshMirror 在 factory 执行期不调用 CTX（运行期才触发），无加载顺序问题。mount-test 真实执行佐证。**一致性通过。**
- 附带发现：`applyMirror`（00-head.js:48-58）定义后无任何调用点，属死代码（L8 族，低）。

## R3-四、新发现问题（本轮排查）

### N6（中）glue 白名单剥掉日志链路 `tz`：日志视图/详情/CSV 时间恒 UTC，导出成功提示误报时区
- 位置：`glue-src/web.js:33-35`——`list_logs`/`log_info`/`export_logs` 白名单均无 `'tz'` 键（dist/glue 同步缺失）；:134 逐键过滤剥除。而 server 三 op 均支持 tz 且缺省 UTC（tools.ts:552/:570、:575/:579、:584/:595）。
- 触发与影响（三层）：
  1. 面板日志列表明确传 `tz: CTX().tz`（42-views-logs.js:91）→ 被剥 → `ts_display` 恒 UTC；
  2. 详情抽屉与异常视图关联日志同样传 tz（42:24、43:98）→ 被剥 → 恒 UTC；
  3. 导出更双重断链：面板 `query()` 本就不含 tz（42:86/:162），白名单也无 tz → CSV 时间列恒 UTC，**而导出成功对话框却以 `AUI.tzName()`（顶栏所选时区）文案告知用户**（42:168 `p4.exportNote`）——主动误报。
- 可观测后果：顶栏时区切换对日志视图整体无效（多时区为核心平台能力）；非 UTC 用户看到的日志时间与总览/趋势（dashboard_stats 白名单含 tz，正常）互相矛盾；导出 CSV 时间列与提示不符。
- 与 N4/N5 同族（白名单未同步 server 入参），R2 修复只补了 call_start/call_status 两键。smoke 新增的白名单断言仅静态检查这两个键，故漏网。
- 最小修复：白名单三 op 各增 `'tz'`；42-views-logs.js `query()` 增 `tz: CTX().tz`（或 export 调用处补传）。建议同批把「API_OPS 键集 ⊇ tools/list schema properties」做成运行时一致性断言（本轮探针已验证做法可行，见 R3-七）。

### T1（中，测试有效性）mount-test「六视图逐一渲染」断言空转，第五类回归覆盖未实质闭环
- 位置：`scripts/client-mount-test.mjs:71` documentStub.getElementById 仅映射 `'main-ai-connector'`，`'panel-main'` 恒返回 null；而 `APP.goto`（50-app.js:230-231）`getElementById('panel-main')` 为 null 即提前 return——`VIEWS[view].render` 根本不会执行。
- 证据（只读探针，不改代码）：在 mount-test 沙箱内包装全部 `VIEWS.*.render` 计数后复跑，`renderCalls = {}`（零调用），15/15 仍全绿；:184 断言 `main.children.length > 0 || main.children.length === 0` 为恒真式，仅验证 goto 不抛。
- 影响：背景声明「六视图逐一渲染」不成立；视图级回归（含本轮 44-views-settings 改动）无实质保护。把 panel-main 接通后探针实测：overview/api/mcp/settings 的 render 可进入（随后死于桩缺 `document.querySelectorAll`，属桩局限），logs/exceptions 则暴露真实守卫缺失（见下 L-新2）。N3 核心路径（factory 契约/挂载/buildNav/applyTheme）覆盖真实有效，应予肯定。
- 最小修复：getElementById 桩接通 panel-main（返回 mount 创建的 main 元素）；补 `document.querySelectorAll` 等最小桩；断言改为「render 被调用且产出子节点」；对 DASH 未就绪分支单独设断言。

### 低危（不阻断，列遗留）
1. **L-新1 i18n 缺键**：`p4.range.24h`、`p4.range.custom` 在 42-views-logs.js:133/:137 使用，zh/en 词典均无（全量用法×词典交叉核对仅此 2 键）——`window.t` 缺键回落返回键名本身（20-i18n.js:44），日志视图时间范围选择器两项**裸键名示人**。系 R1/M17 修复时未补键，R2 键集沙箱只验 zh/en 互一致、未验「用法⊆词典」故漏网。修复：词典补 2 键×2 语言。
2. **L-新2 DASH 空值守卫缺失**：42-views-logs.js:192 `window.DASH.settings`、43-views-exceptions.js:301 `window.DASH.stats` 无 null 守卫。触发：dashboard_stats 未返回前或失败后（50-app.js:198-201 catch 仅渲染错误段落，顶栏 tabs 仍可点）点击「调用日志/异常」→ render 抛 TypeError → 视图空白 + 全局 error toast。修复：`(window.DASH || {})` 兜底（44-views-settings.js:134 已是正确写法）。
3. **L-新3 关于卡原型文案**：`p6.about.demo`（20-i18n.js:299/563）宣称「离线静态原型 / sessionStorage / 关闭标签页还原」，与真实插件 SQLite 持久化语义相反（44-views-settings.js:213 渲染）。属原型移植残留（非本轮引入），与 README 失真同类的文档性误导，建议改写为真实数据落位说明。
4. R2 低危残留现状见 R3-六。

## R3-五、回归断言覆盖判定（45 + 15）

- 数量属实：smoke 逐条清点 **45**，复跑 45/45；mount-test **15**，复跑 15/15。
- 新增 8 条对照 R2-七建议：重开单 pending/无孤儿（4 条）✓、必填 Query 带 def 正反（2 条）✓、glue 白名单一致性（2 条静态）△——仅覆盖 call_start.params / call_status.org_id 两键，未做键集全量比对，N6（tz×3）因此漏网；真实挂载 ✓（mount-test，N3 核心路径实质覆盖）但六视图部分空转（T1）。
- 结论：五类回归中前四类实质满足；第五类「面板挂载」核心路径满足、视图级未满足。

## R3-六、R2 低危残留现状核对

| R2-五 项 | 现状 |
|---|---|
| 1. H3 固定词表不覆盖自定义 keyName | 未变（execute.ts:275、util.ts maskHeaders），遗留 |
| 2. M2 calls>=10 / 异常数语义 | 部分改善：常量化 `MIN_CALLS_FOR_RATE`（execute.ts:186）+「异常数」即时语义已注释声明（:175）；阈值仍不可配，遗留 |
| 3. M6 void changed | `schema_changed` 出参提示已实现（execute.ts:559-579）；`void changed`（:549）死变量仍在，遗留 |
| 4. L8 死代码 | 重试计数怪式已消失（finishFailure 统一 attempt-1 口径）✓；orgCurrent 只写不读（tools.ts:84-85）、rowsToMcp `store == null` 死条件 + camelCase 双份（tools.ts:35-38）、`void segs`（util.ts:52）仍在；新增 applyMirror 死函数（R3-三） |
| 5. README 三处 | 见 R3-二：1/3 修正，延后声明缺失 |
| 6. web.js:104 注释与实现不符 | **已修**（:104「100 次 × 3s ≈ 5 分钟窗口」与 :168-172 一致） |
| 7. org_admin 仅传 name_en 不生效 | 未变（tools.ts update 分支仍以 `payload.name !== undefined` 为闸门），面板恒传 name 无实际影响，遗留 |

## R3-七、复跑与探针记录

- `npm run build`：通过（tsc + dist/server.mjs + glue 拷贝 + client.js 10 段拼接）。
- `npm run smoke`（= smoke.mjs && client-mount-test.mjs，package.json 已串联）：**45/45 + 15/15 全绿**。
- `node --check`：client.js、dist/glue/*.js、scripts/*.mjs 全过；client-src 除 00-head/50-app（跨段 factory 片段，不闭合属预期）外 8 段全过。
- 只读探针（临时目录，跑毕已删）：① mount-test 沙箱 render 计数 → `renderCalls={}`、panel-main 查找 null（T1 证据）；② 接通 panel-main 后六视图 render 全部进入，logs/exceptions 暴露 DASH 空值抛错（L-新2 证据）；③ MCP SDK 直连 dist/server.mjs 取 tools/list 31 工具 schema 键集 × dist/glue API_OPS 全量比对 → 仅 list_logs/log_info/export_logs 缺 `tz`（N6 证据），内部 op dashboard_stats/org_admin 键集一致；④ i18n 用法×词典交叉核对 → 缺键仅 p4.range.24h/custom。
- 局限：m10test 宿主安装/启动第三关未在本轮复跑（无授权改动宿主 profile），采信修复方声明与 README 真机记录；宿主浏览器内真实 DOM 行为仍以 mount-test 桩为近似（T1 修复后近似度才完整）。

## R3-八、结论与必修清单（供实现者，不代为修改）

**仍需修改后合入。** 同批必修：

1. **N6（中）**：web.js 白名单 list_logs/log_info/export_logs 补 `'tz'`；42-views-logs.js query() 补传 tz；建议同批加「白名单键集 ⊇ schema 键集」运行时断言（防同族再漏）。
2. **T1（中）**：mount-test 接通 panel-main 与 document.querySelectorAll 桩，六视图断言改为「render 实调 + 产出子节点」，恒真式断言移除。
3. **README 完成必修**：:100 断言数改「smoke 45 + 面板挂载 15」；构建/冒烟与包结构补 client-mount-test.mjs；差异章补 L11/L13/glue 命令卡时区三项延后声明。
4. **低成本同批**：词典补 `p4.range.24h`/`p4.range.custom`（zh/en）；42:192/43:301 补 DASH 空值兜底；`p6.about.demo` 文案改写为真实持久化语义。

其余低危残留（R3-六）可列二期。上述 1-3 完成并复跑绿后可合入，无需再轮全量复审（抽查 N6 断言与 mount-test render 计数即可）。

*R3 复审完。本次复审未修改任何代码。*