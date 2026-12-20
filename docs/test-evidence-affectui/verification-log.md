# affectUI 版验收证据记录 · M10 AI Connector · affectUI 原型

- 日期：2026-12-19　验收人：测试验收（独立验证，只验证未修改任何实现与文档）
- 对象：`prototype-affectui/index.html`（mtime 14:00）+ `assets/` 9 文件（13:48–14:04，其中 aui.css 14:04）。与 DSH 版 `prototype/` 并存、互不影响。
- 基准：风格 `affectui-ref/components/ui/` 23 个 .tsx（13:43）；功能 `docs/功能设计稿.md` v2 六视图 + DSH 版种子口径。
- 手段：`node --check` + CSS/TSX 源码逐项对照 + vm 沙箱种子实算 + 内置浏览器 file:// 真实点击/输入 + AX/verbose 快照 + 计算样式 + callStatus 计数探针。**未做视觉截图复核**（面板不可见，以 AX/计算样式/脚本断言替代）；**≤640px 仅核验 CSS 结构，未实测真机宽度**。
- 环境现象（非缺陷）：后台标签页样式重算节流——class 翻转（如切暗色）后**既有节点**的 computed style 偶发返回旧值（custom property 已更新但普通属性未重算；新建元素与视图重渲染节点均正确）。以 `display:none` 强制 reflow、探针 div、前台重渲染三种方式交叉证实暗色 token 实际生效。沿 DSH v2「后台动画冻结」同类现象，未据此判不通过。

## S0 静态检查

- `node --check`：assets/ 8 个 JS 全部通过（aui.css 为样式不适用）。文件数与「index.html + assets/ 9 文件」一致。
- 死链核对：index.html 引用 = aui.css + 8 JS + data-URI favicon，逐一存在，无失效引用；无外链资源（离线可开）。
- diff 范围（mtime 佐证，无 git）：affectui 交付窗口 13:48–14:04 内，`prototype/`（最后 mtime 13:15）、`docs/` 两稿（13:14）、`affectui-ref/`（13:43）均未再变化 ✓。另观察：13:14–13:15 docs/ 与 prototype/ 存在一轮早于本交付的外部修订（在我上一轮 DSH 复测交付之后、affectui 工作开始之前），非本验收过程所为。

## S1 风格忠实度（对照 affectui-ref 源码）

- **token 值**：aui.css `:root` 与 ref 逐项一致——radius-sm 5 / radius 7 / radius-lg 10px；surface #ffffff；border rgba(0,0,0,.08)（暗 rgba(255,255,255,.12)）；ink rgba(0,0,0,.88)（暗 .9）；muted rgba(0,0,0,.45)（暗 .48）；info #0070d6/#8ab4ff、success #1e8a4f/#5fc88a、warning #b25e00/#ffb35c、danger #c4320a/#ff8a7a、red #f04438/#ff6b5f、focus/backdrop/ease（cubic-bezier(.22,1,.36,1)）均与 ref grep 结果吻合。
- **暗色 surface #1c1c1e**：aui.css:47 `[data-theme="dark"]` 块；运行时 `documentElement` 变量读取 `--aui-surface=#1c1c1e`、`--app-bg=#111113`；kshell 计算样式 rgb(28,28,30)（强制 reflow 与重渲染节点双证实）。
- **kshell 四段式**（移植 kevinui-screen-shell.tsx）：运行时实测 title 15px/600、subtitle 12px rgba(0,0,0,.45)、footer 12px + `font-variant-numeric: tabular-nums`、padding 14px/gap 12px、`animation: kshell-in .22s var(--aui-ease)`。类名结构 `__head/__head-main/__title/__subtitle/__actions/__filters/__body/__footer` 与 ref 同名同序。
- **data-look**：`:where(.kshell)[data-look="classic"]{radius-lg}` / `[data-look="clean"]{radius}` 与 ref 同款选择器；运行时真实点击顶栏 seg：classic→10px、clean→7px，`data-look` 落在 kshell 与 kdrawer 根，localStorage `m10-affectui-look` 持久化 ✓。
- **明暗主题**：`html.dark` + `[data-theme]` 双挂；顶栏按钮真实点击往返验证，浅色（surface rgb(255,255,255)/ink rgba(0,0,0,.88)）与暗色（surface rgb(28,28,30)/ink rgba(255,255,255,.9)/border rgba(255,255,255,.12)/body rgb(17,17,19)）均命中；暗色下趋势柱/环图 fill 解析 rgb(138,180,255)=#8ab4ff ✓。localStorage `m10-affectui-theme` 持久化 ✓。
- **动效**：kshell-in .22s var(--aui-ease)、kfilter-in .2s；`@media (prefers-reduced-motion: reduce)` 全局块（.01ms 豁免 spinner/skeleton，ref 同款手法）✓。
- **≤640px**：@media (max-width:640px) 多处（app 纵排、side 转横排+底部边框、kshell/kfilter 收敛、分页页码隐藏）、520/560/900px 辅助断点、(hover:none)/(pointer:coarse)/(forced-colors) 均在——**仅 CSS 结构核验，未实测真机**。
- 观察项 A1（低）：ref `kshell-in` 为纯 opacity 渐显，移植版增加 `translateY(4px)` 起始位移；时长/缓动一致，视觉方向轻微增强，未改变规范语义。

## S2 六视图覆盖（P1–P6）

- 侧栏恰 6 项（运行总览/API 配置/MCP 配置/调用日志/异常与告警/设置），视图逐一打开核验，`document.title` 随视图更新。
- **P1**：统计卡 5 张（1,284 / 98.6%（成功/失败/拒绝副文案）/ 430ms / 待处理 3（今日新增 5·处理中 1）/ 启用 6（API 3·MCP 3·未绑定 2））；环比 ↑80.3%（较昨日同时段 712）；双警示条（未解决异常 4 条含高危、未绑定任务 2）；趋势「今日 24h/近 7 天」分段 + 手写 SVG 三系列堆叠（info/red/border-strong var 色）+ 图例三点 + hover tip 四值（「12-19 · 成功 1,266 · 失败 15 · 已拒绝 3 · 总量 1,284」）；占比环图（API/MCP 双 hue + 中心总量 + title 百分比）；连接器健康 8 行异常置顶（CRM 98.8%/ERP 98.9%/知识库 95.7% 带「异常」dot 徽标在前）+ 行点击 `APP.goto(api/mcp,{open:id})` 深链；最近未解决异常 5 条行点击深链工单；刷新按钮（setLoading→600ms→goto 重渲染→toast「已刷新 · 数据截至…」）；footer 对账行「今日总量 1,284 = 成功 1,266 + 失败 15 + 已拒绝 3 · 成功率 98.6% · 平均耗时 430ms」逐字命中。
- **P2 API**：5 条种子（认证列/端点数/今日调用/最近测试/启用 switch）；新建弹窗（默认停用注记）；CRM 抽屉（ID/状态/超时重试/最近测试/4 端点/连接测试/试调用/编辑/查看日志）；采集任务子 tab 3 条（SCH-7f21/SCH-3d97 绑定、T-003「未绑定—绑定」）。
- **P3 MCP**：视图存在且侧栏可切（本轮经 P1 健康行深链验证抽屉承载）；4 条种子在表格/DB 层核对（stdio×2/http/sse）。
- **P4 日志**：组合筛选（今天/全部类型/全部来源/全部状态四下拉）+ 统计条（「成功 1,267 失败 15 已拒绝 3」读 `stats.rejected`）+ 分页「1–20 / 1,285 · 1 2 3 4 5 … 65」aria-label「第 N 页」+ 翻页实测（第 2 页首行 21–40 递降）+ 导出 CSV 弹窗（1,285 条 + 模拟路径 + 复制路径 + 「原型模拟，不产生真实文件」）+ 详情抽屉（连接器/接口/call_id/触发方式/耗时/写入行数 + 处理链路 6 环节含各段耗时 + 请求/响应展开 + 复制 call_id）。
- **P5 异常**：默认未解决视图 4 行；子 tab「异常工单 3 / 告警规则 2」；工单详情抽屉（分类/级别/状态/连接器/工具/聚合 3 次（30 分钟窗口）/错误详情/关联日志 3 条 + 认领/重试/标记解决/忽略）；告警规则面板（2 内置规则含阈值与静默、编辑/删除、最近告警事件 14:12/14:06 与工单对齐、新建规则）。
- **P6 设置**：插件默认值（API 超时/重试/策略、MCP 重试、测试上限固定 30s 只读）、数据保留（7/30/90/180 + 3/7/14 + 上次清理 03:00·2,140 条）、存储位置（meta.db/data.db 只读路径）、版本信息、「重置演示数据」确认弹窗。
- 观察项 A2（低）：P1 趋势分段标签「今日 24h」实为今日 00 时–模拟时刻 14 时的小时桶（15 根），与 DSH 版滚动 24h（24 根）口径不同；两版各自标注自洽，功能稿「近 24 小时/近 7 天分段」语义满足。

## S3 交互抽测（全部真实点击/输入）

1. **新建必填校验**：空表单点「创建（默认停用）」→ 「请填写名称」「Base URL 须以 http(s):…」两条字段级错误，弹窗不关、DB 无新记录 ✓。
2. **创建 + 连接测试**：填「验收临时连接器」+ https URL → 创建成功（默认停用/端点 0/API 6 条）→ 行内「连接测试」→ 行更新「通过 665ms」+ toast ✓。
3. **试调用 dry_run 异步轮询**：CRM 抽屉「试调用」→ 弹窗（端点下拉 + dry_run switch 默认开 + 「call_start 秒回 call_id，随后轮询 call_status 至终态」）→ 发起 → call_id **C-20261219-9000** → 进度弹窗（排队 %）→ 终态「调用完成 耗时 4,282ms · dry_run 未写入数据」+「查看日志 LOG-20261219-001285」深链 ✓；EX-002 重试中间态「排队 15% · 821ms」亦实证轮询过程 ✓。
4. **任务绑定引导**：T-003「绑定」→ 弹窗「面板不直接创建宿主定时。请复制以下请求，在宿主会话调用 schedule_create…回填」+ arguments JSON + 复制请求 + 「模拟宿主回填（演示）」→ 回填 SCH-8adc → `T-003.hostScheduleId` 写入、启用未绑定 2→1（剩 T-004）+ toast「已回填 ScheduleId」✓。
5. **日志详情抽屉**：见 S2 P4；新日志行连接器列「CRM 客户系统」正确（addLog cid→connectorId 映射随修复带入）✓。
6. **工单流转**：认领 EX-004 → processing + 处理人管理员 + toast ✓；标记解决空备注 → 「请填写处理备注」状态不变 ✓ → 填备注 → resolved、未解决 4→3、侧栏徽标 4→3 ✓；EX-002（远程运维·停用）重试 → 「连接器已停用…临时放行本次调用（不影响停用状态）」确认 → 「临时放行并重试」→ C-20261219-9001 → 终态失败 ECONNREFUSED 10.20.3.15:443（如实呈现）+ 工单保持 pending + 连接器保持停用 ✓。
7. **明暗与 look 切换**：见 S1 ✓。
8. **视图切换轮询清理**：源码三重保险（`AUI.poll` 内 `APP.track(stop)`、`APP.goto` 先 `clearTracked()`、弹窗 onClose stop）；运行时探针：包装 window.callStatus 计数，UI 发起试调用轮询进行中（计数增至 4）→ `APP.goto('settings')` → 1.5s/3.5s 后计数恒 4，leaked=0 ✓。

## S4 运行质量

- 控制台 `listConsoleMessages(types:[error,warn], includePreservedMessages:true)`：全程（含多次 reload、全部交互）**0 条**（清理后复检仍 0）。
- 无死链：见 S0。
- 刷新后种子恢复：「重置演示数据」确认 → resetDB 移除 `m10-affectui-db-v1` 并 reload → 另清 `m10-affectui-theme/look` → 复核 1,284=1,266+15+3、API 5/MCP 4、工单 9（EX-002/004 回待处理）、日志 7,914、T-003 未绑定、sessionStorage 空 ✓。

## S5 数据口径（vm 沙箱实算 + 页面比对）

- 沙箱实算与 DSH 版种子**逐项一致**：今日 1,284 = 1,266 成功 + 15 失败 + 3 拒绝；API 968 / MCP 316（75.4%/24.6%）；成功率 98.6%；平均耗时 430ms（仅成功）；启用 3+3=6（接入 API 5 + MCP 4 = 9）；待处理 3；今日新增工单 5；工单共 9；启用任务未绑定 2；全量日志 7,914；昨日同时段 712（环比 80.3%）；NOW=2026-12-19T06:30Z（本地 14:30）。
- 工具白名单恰 31（`not_whitelisted` 文案与 DSH 版同款）；call_id 分配沿用 opSeq=9000（避开种子 0001–1284，实测新 op 9000/9001/9002/9003 无撞号）；addLog 入口 cid→connectorId 统一映射在位（新日志三处显示正确）。

## S6 隔离性

- 存储键独立：sessionStorage 仅 `m10-affectui-db-v1`；localStorage 仅 `m10-affectui-theme` / `m10-affectui-look`（+宿主无关的 _arms/m10pub 键）。运行全程未出现任何 `ai-connector-*` 键读写（DSH 版键集不受影响）。
- 既有交付物未动：见 S0 mtime 佐证；`docs/test-report.md`、`docs/test-report-v2.md`、`docs/test-evidence*/` 均未触碰。

## 清理确认

- 设置页「重置演示数据」→ 确认重置 + 移除 `m10-affectui-theme` / `m10-affectui-look` + reload：种子完全恢复（见 S4）；测试写入的验收临时连接器、新增日志（LOG-…001285–001287）、SCH-8adc 绑定、EX-004/EX-002 流转全部还原。测试标签页已关闭；工作区仅新增本验收报告与证据文件。

---

# v2.1 复验证据记录（V1–V7）· 2026-12-19 下午

- 对象：v2.1 改造修订（index.html 14:43、assets/ 10 文件 14:36–14:44，新增 i18n.js 14:42）。基准：功能稿 v2.1 §14（14:29 修订）+ 界面稿 v2.1 §2.2/§8/§10/§11；风格基准沿用 affectui-ref（抽查不重验）。
- 手段：node --check + i18n 词典沙箱校验 + vm 沙箱两组织实算 + 内置浏览器真实点击/输入 + AX/计算样式 + callStatus 包装探针 + listConsoleMessages 分类终检。**未做视觉截图复核**（面板不可见）；时区对比实测 China Standard Time vs Pacific Standard Time。
- 环境现象沿上轮：后台标签页样式重算节流（既有节点 computed 偶发旧值，重渲染节点正确）；一次 BROWSER_PAGE_UNAVAILABLE 后重开标签页续测（localStorage 持久化状态保留，恰好实证了 org 切换写键生效）。

## V0 静态检查

- `node --check`：10 个 JS 全过；index.html 引用 10 文件逐一存在（新增 i18n.js 于 data.js 后加载），无死链。
- diff 范围：docs/ 两稿 14:29 修订（v2.1 基准本身，早于交付窗口）；prototype/（13:15）、affectui-ref/（13:43）、v1/v2 报告证据均未动。
- 存储键：data.js:386 `m10-affectui-db-v2`；loadDB 兼容读旧键**仅用于迁移清理**（394 行 `sessionStorage.removeItem('m10-affectui-db-v1')`），不读取旧数据；全库 grep 无 `m10-affectui-look` 写入残留 ✓。
- i18n 词典沙箱校验：zh 643 键 / en 643 键，双向差集为空 ✓；键名约定 `视图.区块.键`（p1.* 43 键、nav.* 6 键等）。
- 时区清单：TZLIST 恰 14 项（IANA + Windows 名 + 中英显示名），与功能稿 §14.3 表逐项一致；TZMAP 反查兜底 + 缺失回落 Etc/UTC 并 console.warn（tzResolve）✓。
- org 种子：DB.orgs = org_default「总部默认组织」+ org_subsidiary「子公司（示例）」（slug subsidiary，均 enabled）；迁移回填 `if (!x.orgId) x.orgId = 'org_default'`（幂等）✓；存储字段名 orgId（驼峰），语义对应设计稿 org_id。

## V1 顶栏重设（标准 1）

- **无 look 残留**：DOM 无任何 data-look 元素；localStorage 无 m10-affectui-look 键（切换器不存在，无从写入）✓。
- **两行结构**：knav__row1（品牌 + 切换器组）+ knav__row2（role=tablist，六视图胶囊 tabs，aria-current 标注当前）✓。
- **切换器组**（AX 实测）：组织 Select（2 项启用组织，label「组织」）+ 语言 Select（中文/English）+ 时区 Select（**14 项**，「中国标准时间 · China Standard Time」格式）+ 主题三态循环按钮（aria「切换主题（浅色 / 深色 / 跟随系统）」，label 随态显示 跟随系统/浅色/深色）+ 时钟「14:30:00 · UTC+08:00」+ 头像「admin · 管理员（示例身份，只读）」（点击 toast 提示只读）✓。
- **持久化**：切换组织 → `ai-connector.org=org_subsidiary` 立即写入（页面实例意外重建后新标签页直接落在子公司视图，反向实证写键生效）；语言/时区/主题切换各写对应键；reload 后四键还原（selVals 与 CTX 一致、时钟仍 PST）✓。首次加载未写键（默认值），切换即写——行为与「持久化生效且刷新还原」相符。

## V2 多组织（标准 2）

- **种子**：org_default 9 连接器 + 9 工单 + 全量日志；org_subsidiary 恰含 ≥1 API（c-sub-hr 子公司考勤 API）+ ≥1 MCP（m-sub-wiki 子公司 Wiki Server）+ 今日 7 条日志（08:31–13:40，6 成功 1 失败）+ 工单 EX-SUB-001 + 任务 T-201，符合 §14.1 种子约定 ✓。
- **今日口径拆分**：org_default 1,277 = 1,259 成功 + 15 失败 + 3 拒绝；org_subsidiary 7 = 6+1；合计 1,284 ✓（沙箱实算）。
- **切换隔离（真实点击组织 Select）**：切子公司 → P1 统计 7/85.7%/408ms、告警横幅切 EX-SUB-001、健康列表仅 2 行、最近异常仅 EX-SUB-001、侧栏徽标 4→1；切回总部 → 1,277/98.6%、徽标 4、9 连接器、页面上子公司字样零残留（indexOf 验证）✓ 双向隔离。
- **组织管理卡**：列表（名称/slug mono/状态 badge/连接器数/创建时间/共 2 个组织说明）；org_default 行「默认组织/当前」+ 🔒 + 无停用按钮 + 删除 disabled（title「非空组织不可删除：含 9 个连接器、7904 条日志」）；子公司行删除 disabled（「含 2 个连接器、10 条日志」）；**新建**：Modal（名称*/slug* 唯一小写「创建后不可改」/启用 checkbox）→ 默认 disabled 落库；**编辑**：回填、slug disabled（不可改）、改名+启用保存生效；**停用警示**：子公司停用 → 二次确认 warnCard「该组织 **2 个连接器与 1 个采集任务**的展示与调度提示将停摆，数据不删除」（n/m 实算正确，取消未停用）；**删除空组织**：验收临时组织（0 连接器）删除可点 → 确认「仅空组织可删除；删除后不可恢复」→ 落库移除。全流程通过 ✓。
- **org_mismatch**：execTool 默认注入 CTX.org（显式 org_id 优先，1196 行注释与实现一致）；显式传 org_default 查子公司 log_info/api_info/exception_info → 均返回 `org_mismatch`（「目标属于其他组织，当前组织不可见」）；同组织查询 ok；不存在 id → `not_found`（区分正确）✓。
- **日志归属**：试调用新日志 orgId 随连接器（org_default）✓（§14.1「call_start 执行与日志归属连接器配置所在组织」）。

## V3 多语言（标准 3）

- **词典层**：zh/en 各 643 键零缺（沙箱互查）。
- **运行时抽查（真实切换中文→English）**：视图 tabs（Overview/API Config/MCP Config/Call Logs/Exceptions & Alerts/Settings）、document.title、P1 统计卡（Today's calls/Success rate/Avg duration/Pending exceptions/Active connections）、footer（Today 1,277 = OK 1,259 + Failed 15 + Rejected 3）、P4 表头（Time/Connector · iface/Type/Trigger/Duration/Rows/Status/Summary）、导出按钮 Export CSV、统计条 OK/Failed/Rejected、详情抽屉（Call details/Log ID/Time/Connector/Trigger/Status/Duration/Auto retries）、设置页 footer（MCP tools/time zone/settings write）全英 ✓。
- **组织名与时区显示名本地化**：组织显示名「HQ Default」（en）/「总部默认组织」（zh）；时区显示「China Standard Time · China Standard Time」（en）/「中国标准时间 · China Standard Time」（zh）✓。
- **业务数据不翻译**：「CRM 客户系统」连接器名、EX-20261219-001 摘要、告警横幅业务名 en 下保留中文 ✓（§14.2 协议惯例）。
- **持久化**：locale=en 写 localStorage 并 reload 还原 ✓。
- **缺键探针：不通过**——包装 t() 探测「en 缺但 zh 有」场景为 0，但实现自带缺键告警暴露**两词典均缺**的调用键：控制台 warn `[i18n] 缺键： p5.lv.high/mid/low` 共 18 条（终检 error=0 / warn=18）；P5 列表筛选「全部级别」与详情抽屉「调整级别」下拉选项**直接显示原始键名** p5.lv.high/p5.lv.mid/p5.lv.low（views-exceptions.js:12 LEVELS 引用词典不存在的键；词内实际存在 common.lv.*）。徽标不受影响（AUI.levelBadge 走 common.lv.*）。详见问题 #1。

## V4 多时区（标准 4）

- 14 项清单落地（顶栏 14 option 逐项 AX 可见）✓；存储值为 IANA id（ai-connector.tz=America/Los_Angeles）✓。
- **CST→PST 真实切换对比**（NOW=北京 12-19 14:30 = PST 12-18 22:30）：
  - 顶栏时钟：14:30:00 · UTC+08:00 → **22:30:00 · UTC-08:00**，title「美国太平洋标准时间 · Pacific Standard Time」✓；
  - 「今日」日界：tzDayStart() 返回 2026-12-18T08:00Z（= PST 00:00，两次 formatToParts 抵消偏移的算法核验正确）；今日总量 1,277 → **1,587**（窗口扩大并入 12-18 部分时段，窗口数学自洽）、成功率重算 98.7%、环比重算 ↑54.8%（1,587 vs 昨日同时段 1,025）✓；
  - 日志时间列：首行 14:29:58 → **12-18 22:29:58** ✓；
  - P1 趋势桶：23 个 PST 小时桶（00–22），桶数据与 CST 下对应时段一致（同一批日志重新分桶）✓；
  - P5 相对时间 title：EX-001 最近发生「12-18 22:12:08（美国太平洋标准时间 · Pacific Standard Time）」✓；
  - P2 任务上次运行：T-001 08:30:05 → **12-18 16:30:05**、T-002 14:25 → **12-18 22:25:00** ✓；
  - CSV 导出：PST 下「已导出 1,587 条」「CSV 时间列为 美国太平洋标准时间 · Pacific Standard Time」结果卡注明 ✓（界面稿 §10-12）。
- **存储恒定**：切换显示时区仅改 CTX.tz 与 localStorage tz 键；LOGS ts 为时间戳不被改写（切回 CST 后 1,277/98.6%/14:30:00 全部还原，同日志 ts 值不变）✓。

## V5 回归（标准 5）

- 新建必填校验（「请填写名称」「Base URL 须以 http(s)://」，弹窗保持、不落库）✓；试调用闭环（C-20261219-9000 → 「请求已发出 18% · 800ms」中间态 → 「调用完成 4,472ms · dry_run 未写入数据」→ LOG-…001285 success org_default）✓；工单认领（processing+管理员）+ 空备注拦截（「请填写处理备注」，状态不变）✓；日志详情抽屉（中英双态均验，链路/请求/时间线齐）✓。
- **控制台终检：error=0，warn=18**——warn 全部为 `[i18n] 缺键： p5.lv.*`（见 V3/问题 #1），无其他任何 error/warn（含多次 reload 与保留历史）。

## V6 声明差异 #6 判定（org_default 1,284→1,277）

- 沙箱实算：org_default 今日 1,277（1,259+15+3）+ org_subsidiary 7（6+1）= **1,284**，与 v2 总口径逐项对账 ✓；种子实现 TODAY_HOURS 合计 1284 的槽位由前置种子日志（含子公司）占用，org_default 新生成补足剩余——「子公司占用同一时间线 7 小时槽」属实。
- **判定：接受**。理由：①合计口径保住了与功能稿 §2.1/v2 种子的一致对账（两组织合计=1,284）；②org_default 成功率 98.6% 不变（1,259/1,277=98.59%≈98.6）；③符合 §14.1 种子约定「org_default 承载现有示例 + 第二组织少量示例」；④P1 页面显示与沙箱一致。
- 连带变化（建议声明补充）：org_default 成功均值 **430ms→423ms**（7 条成功日志划归子公司后重算）；两组织合计口径下 P1 不再显示 430ms。属同一拆分的必然结果，非缺陷，但实现方声明仅提及条数变化。

## V7 清理确认

- 设置页「重置演示数据」（确认弹窗文案注明「含两组织示例」）→ 移除 ai-connector.org/.locale/.tz/.theme 四键 → reload：org_default 1,277=1,259+15+3、98.6%、423ms、API 6/MCP 5（含子公司各 1）、工单 10（含 EX-SUB-001，EX-004 回 pending）、T-003 未绑定、日志 7,914、orgs 2、ai-connector.* 键零残留、sessionStorage 仅在下次写操作时重建（resetDB 已清 v2 键）、theme 回默认 light ✓。测试标签页已关闭；prototype/、docs/、affectui-ref/ 未动。

---

# v2.1 问题 #1 定向复测证据（V8）· 2026-12-19

- 对象：仅 `prototype-affectui/assets/i18n.js`（14:56，声明改动唯一文件）；其余 9 个 assets（14:36–14:44）与 index.html（14:43）mtime 未变，node --check 通过。
- 词典（沙箱）：zh/en 各 **646 键**（643+3），双向差集为空；`p5.lv.high/mid/low` zh=「高/中/低」、en=「High/Medium/Low」，与 P5 告警级别语义一致 ✓。
- 运行时（zh）：P5「全部级别」筛选下拉恰三选项「高/中/低」；详情抽屉「调整级别」下拉「高/中/低」；`document.body.textContent` 无 `p5.lv.` 残留 ✓。
- 运行时（en，真实切换）：筛选下拉「High/Medium/Low」、工单表级别列显示「High」、抽屉调整级别「High/Medium/Low」、无键名外露 ✓；locale 写键还原正常。
- 轻回归：P5 统计卡 4 张（3/1/1/1）与列表正常；认领 EX-20261219-004 → processing+管理员 ✓；空备注拦截「请填写处理备注」弹窗保持、状态不变 ✓。
- 控制台（含保留历史、复测全程多次 reload）：**error=0 / warn=0**（重置清理后终检仍 0）——v2.1 复验时的 18 条 `[i18n] 缺键： p5.lv.*` warn 全部消失 ✓。
- 清理：「重置演示数据」→ 清 ai-connector.* 四键 → reload：org_default 1,277=1,259+15+3、98.6%、orgs 2（均 enabled）、子公司今日 7 条、EX-004 回 pending、T-003 未绑定、日志 7,914、ai-connector.* 零残留、sessionStorage v2 键已清 ✓。测试标签页已关闭。
