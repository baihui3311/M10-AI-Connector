# v2 验收证据记录 · AI Connector DSH 插件面板原型

- 日期：2026-12-19　验收人：测试验收（独立验证，未修改任何实现代码与设计文档）
- 对象：`docs/功能设计稿.md` v2.0（mtime 12:01）、`docs/界面设计稿.md` v2.0（12:02）、`prototype/index.html`（12:21）+ `assets/` 11 文件（12:17–12:26）。无 git，以 mtime 标识修订。
- 手段：`node --check` + vm 沙箱数据实算 + 逐字比对脚本（[compare-cards.js](compare-cards.js)）+ 内置浏览器 file:// 加载真实点击/输入 + AX 快照 + 计算样式 + 计时器/callStatus 探针。
- **未做视觉截图复核**（浏览器面板不可见，沿 v1 约定以 AX/计算样式替代）；**390px 用页内 390×844 iframe 等效视口实测**（CSS px 等效，非真机）。
- 环境现象（非缺陷，沿 v1 实证）：后台标签页 CSS 过渡冻结 → 用 `document.getAnimations().finish()` settle 辅助；一次「取消」点击被冻结动画吞掉（重试后正常弹出确认）。SDK 模板串内 `\d`/`\/` 转义会失效，探针脚本已改用字符串 indexOf 规避。

## F1 静态检查

- `node --check`：11 个 JS 全部通过。
- `#4A7DFF` 在 prototype/ 零残留；仅界面稿 2 处弃用标注（允许）。
- JS 中无 var() 之外硬编码颜色（grep 零命中）。app.css 非 var 颜色仅 3 类：
  1. `html[data-sim-theme="dark"]` 块 17 个 `--dsw-alias-*` 暗色变量定义（模拟宿主下发，合法）；
  2. modalMask `rgba(15,17,21,.45)`、drawer boxShadow `rgba(15,17,21,.12)`（与范式/界面稿 S 表一致）；
  3. **drawer-mask `rgba(15,17,21,.28)`**：S 表未定义的硬编码 scrim（观察项 O1）。
- 界面稿 §1.2 C 表 17 token 与范式 `dsh-sqlite-backup/client.js` 28–44 行逐项一致；S 表 modalMask/modal 640/drawer 380/92vw/阴影与范式 75–77 行一致。
- 功能稿 §9 工具分组 6+2+6+2+4+2+3+4+2=31；§8 命令族 8 条；六视图映射、order:56、徽标待确认、轮询 1s×600 / 8×800ms 两稿一致；待宿主确认功能稿 §13 七项 / 界面稿 §12 五项均显式标注。
- 两稿低严重度措辞差：界面稿 §3「手写 SVG 面积/柱状图」vs 功能稿 §2.2「手写 SVG/CSS 轻量实现」（实现取 CSS，P1 主区 0 个 SVG）；界面稿 §3 指标卡 4 张（平均耗时为副文案）vs 功能稿 §2.1 五指标（平均耗时辅助指标）。

## F2 工具清单 / 命令族 / 示例卡（vm 沙箱 + 逐字比对）

- `TOOL_NAMES` 恰 31，与功能稿 §9 逐名双向差集为空；`TOOL_GROUPS` 9 组 6+2+6+2+4+2+3+4+2，平铺与 TOOL_NAMES 一致。
- `execTool('bogus_op')` → `{ok:false,error:{code:'not_whitelisted',message:'op 不在白名单（恰 31 个工具）'}}` ✓。
- chat.js CHIPS 8 条命令；cards.js runCommand 覆盖 api(list/new/test/on/off)、mcp(list/new/test/tools/on/off)、call(--dry + 8×800ms 短轮询)、call-status、logs、exceptions [all]、retry（含 disabled_confirm 放行分支）、settings、默认帮助——功能稿 §8 八族全覆盖。
- **三张 §9.2 示例卡逐字一致**：compare-cards.js 输出 `card 1/2/3 IDENTICAL ✓ · ALL THREE VERBATIM MATCH`；运行时展开渲染同文本（F10）。
- `U.poll(fn,isDone,interval,max)` 返回 cancel，guard.stopped + clearTimeout，与界面稿 §10.6 一致（ui.js:161）。
- app.js goto 先执行旧视图 cleanup 再渲染（app.js:52/68）；toolsim/chat 均返回 cancels 清理函数。
- **偏差**：data.js:1068 `call_status` 标 `async:true`，模拟器显示「异步」徽标，与功能稿 §9「异步约定仅 call_start/exception_retry 两处」不符（自动跟踪逻辑仅对这两者，行为无影响）→ 问题 #4。

## F3 数据对账（vm 沙箱实算，种子态）

| 口径 | 实算 | 一致 |
|---|---|---|
| 今日日志 | 1,284 = 1,266 成功 + 15 失败 + 3 拒绝 | ✓ |
| API / MCP | 968 / 316（75.4% / 24.6%） | ✓ |
| 成功率 | 98.6% | ✓ |
| 成功平均耗时 | 430ms | ✓ |
| 启用连接器 | API 3 + MCP 3 = 6（接入共 9：API 5 + MCP 4） | ✓ |
| 待处理异常 | 3（仅待处理态，v2 功能稿 §2.1 口径，v1 文档冲突已修复） | ✓ |
| 今日新增工单 | 5；工单共 9 | ✓ |
| 启用任务未绑定 | 2（T-003 API + T-004 MCP，字段 hostScheduleId） | ✓ |

## F4 P1 总览（运行时）

- 指标卡 **6 张**：今日调用 1,284 / 成功率 98.6%（成功/失败/拒绝 1,266/15/3）/ 待处理异常 3（今日新增 5）/ 启用连接器 6（API 3·MCP 3，接入共 9）/ 平均耗时 430ms / 定时未绑定 2。数值全部与种子对账一致。
- 告警条（高危即时告警·EX-001）+ 未绑定警示条（去处理）；今日调用分布（API 968 75.4% / MCP 316 24.6% + 按连接器 6 行计数）；今日调用趋势（15 根小时柱，hover title「8:00 · 110 次」）；最近失败 5 行（详情按钮）；待处理/处理中工单 4 行（处理按钮）；快捷操作 5 按钮。
- 「处理」→ 异常视图并自动打开 EX-20261219-002 详情抽屉 ✓（真实点击验证）。
- **与界面稿 §3 / 功能稿 §2.2–2.3 的未声明偏差**（问题 #5）：
  - 趋势卡无「近 24 小时 / 近 7 天」分段（0 个按钮）；单系列柱（无成功/失败堆叠、无双点图例）；hover title 仅时间/总量（规格要求时间/成功/失败/总量）；标题「今日调用趋势」非「最近调用趋势」。
  - 无连接器健康卡（最近状态点 + 今日成功率 + 异常置顶 + 行点击定位 P2/P3）；分布卡按连接器计数行不可点击（clickable 元素 0），§2.3「点健康行→定位连接器」流程不可达。
  - 无头部「刷新」按钮（功能稿 §2.3 要求手动刷新）。
  - 今日调用量无「与昨日同时段环比 ↑↓」。
  - 指标卡 6 张 vs 规格 4 张（平均耗时拆独立卡 + 新增定时未绑定卡，信息为超集）；「最近异常卡」实现为「最近失败」（日志）+「待处理/处理中工单」（工单，深链正常）双卡，功能覆盖、措辞不同。

## F5 风格 token / 主题 / 响应式（计算样式）

- 浅色：body `rgb(245,246,247)`=#F5F6F7（C.bg 兜底）✓；文字 #0F1115 ✓；卡片 #FFFFFF ✓；主按钮 `rgb(65,118,230)`=#4176e6 + 白字 ✓；选中 tab 边框 rgba(15,17,21,.18) ✓；徽标 11px/999 ✓；指标 22px/500 ✓；面板标题 17px/600 ✓；body 13px ✓。
- 暗色（顶栏「暗」）：`data-sim-theme="dark"`，CSS 块 17 个 --dsw-alias 变量生效；body 解析 `rgb(20,22,27)`、卡片 `rgb(33,37,45)`、主按钮解析宿主暗值 `#6b9bff`（≠浅色兜底 #4176e6，证明走 var 解析而非硬编码）✓。
- 主题持久化：切暗 → reload → `data-sim-theme="dark"` 恢复（sessionStorage ai-connector-theme）✓。
- Modal：宽 640 / maxWidth 640px / 圆角 14 / 遮罩 rgba(15,17,21,.45) ✓。Drawer：宽 380 / maxWidth 92vw / 阴影 -8px 0 24px rgba(15,17,21,.12) ✓。
- **390px 实测**（页内 390×844 同源 iframe）：body scrollWidth 386 ≤ 390 无横向滚动；侧栏转横排（flex-direction:row）；指标卡纵排全宽 352；抽屉 355.1px（=92vw 生效）；Modal 354px（=390−32 padding）无内部溢出；开 Modal 后 body 仍无横向溢出 ✓。CSS 断点 @media 860/560px 与规格 §1.5 对应。

## F6 P2 API 配置

- 5 条种子（CRM Bearer 启用 / ERP API Key 启用 / OA OAuth2 启用 / 物流 API Key 停用·测试失败 / 天气 无认证 停用·未测试）；子 tab 连接器/采集任务 ✓。
- 新建 Modal 640：空提交 → 「名称为必填项」「Base URL 为必填项」（#d64545=C.danger）且弹窗不关 ✓；认证五档下拉、Bearer 联动 Token 字段、超时 10000/重试 2/指数退避默认 ✓。
- 创建 → toast「已创建…（默认停用，请先测试）」、新行停用/端点 0/未测试 ✓。
- 行点击 → 380 抽屉；连接测试 → 「测试中…」→「通过 651ms」+ 密钥脱敏「••••」✓。
- CRM 抽屉：4 端点（编辑/删除）+ 试调用区（call_start → call_status 标注）；发起试调用 → 秒回 call_id=C-20261219-0007 → 「轮询中（1s）」阶段排队 → 终态 completed 4.3s → dry_run 预览未写入 + 新日志 LOG-…001285 ✓。
- 启用态删除：确认 Modal「请先停用再删除」+ danger 按钮禁用 ✓；停用态删除：danger 实底可点 → 行移除 + toast ✓。
- 表单有改动点「取消」→ 「放弃未保存的修改？」确认 → 放弃修改关闭 ✓（首次点击被冻结动画吞掉，重试正常——环境现象）。

## F7 采集任务定时绑定闭环

- API 任务子 tab：T-001/T-002 已绑定（SCH-7f21/SCH-3d97）、T-003 「⚠ 未绑定」+「去会话绑定」；页内警示「1 个启用任务定时未绑定」为**当前列表口径**（全局 2，总览显示 2；观察项 O2）。
- 去会话绑定 → host_schedule_request Modal（title/prompt/daily JSON + 复制）→ 「去会话绑定 →」→ 会话视图（模拟 uiWorkspace.startSession）：schedule_create arguments 展示 + 提示词预填输入框 ✓。
- 「模拟宿主 schedule_create 成功」→ ok 卡「宿主定时已创建：SCH-a302，并已回填 task_update（host_schedule_id）」+ toast；DB 复核 T-003.hostScheduleId=SCH-a302、全局 unboundTasks 2→1 ✓。
- **降级路径**：设置页开启「模拟宿主深链桥缺失」→ 去会话绑定 → GuideModal「宿主未提供 uiWorkspace.startSession 深链（模拟降级）」+ 可复制提示词，停留面板 ✓。

## F8 命令族（会话视图）

- `/connector call CRM 客户系统 获取客户列表 --dry`（chip 真实点击）→ call_start 秒回 C-…0008 → 「call_status 短轮询（8×800ms）」运行中卡（阶段/耗时/重试，与 §9 示例卡 2 同构）→ ✅ 完成卡（5.1s · dry_run 未写入 · 日志 LOG-…001286）✓。
- `/connector retry EX-20261219-002`（停用连接器）→ 「⚠ 连接器已停用…临时放行本次调用（不改变停用状态）」+「确认并重试」→ 放行受理 C-…0009 → 轮询 → ❌ 失败（ECONNREFUSED，种子设定服务器下线，如实呈现）；工单保持待处理、连接器保持停用 ✓。
- 实时总览卡显示「接入：9 个（API 5 · MCP 4，启用 3+3）」——声明差异 #1 的实证（示例卡字面 8 逐字保留，实时卡实算 9）。

## F9 P5 异常 / P4 日志 / P3 MCP / P6 设置

- **P5**：9 工单、统计卡 待处理 3/处理中 1/已解决（今日）1/已忽略 1（种子自洽：4 个已解决中仅 1 个今日）；重试失败自动聚合（EX-002 发生 ×3→×4）✓。
  - 认领 EX-004 → processing + 处理人管理员 + toast ✓；重试 → 异步弹窗 C-…0010 → completed 3.8s → 重试记录追加（自动失败+手动成功）✓。
  - 标记解决：空备注 → 「请填写处理备注」状态不变；填备注 → resolved + toast，待处理 3→2 ✓。
  - 忽略 EX-001：空原因被阻；填写 → ignored，待处理 2→1 ✓。
  - 详情抽屉：错误全文/重试记录/关联日志 4 条/流转历史 ✓。告警规则子 tab：2 内置规则（全局失败率 15 分钟≥20% 且调用量≥10；高危即时）+ 新建 + 近 24h 事件 5 条 ✓。
- **P4**：筛选 状态=失败 → 16 条统计联动；关键字无匹配 → 空态 ✓；分页「共 1,288 条 · 第 1/65 页」上一页禁用、第 2 页首行递降 ✓；导出 CSV → 结果 Modal（绝对路径 + 复制路径 + 「原型模拟，不产生真实文件」）+ toast ✓。
  - 种子日志详情（LOG-…001233）：380 抽屉、处理链路 6 节点（失败节点 Error + 后续跳过未执行）、密钥 `••••••••` 脱敏、关联工单链接、「处理工单 →」跨视图打开工单抽屉 ✓。
  - **缺陷 #1**：统计条恒显「已拒绝 undefined」（views-logs.js:52 读 `res.stats.rej`，list_logs 出参为 `stats.rejected`）。
  - **缺陷 #2**：运行时新产生日志（试调用/重试/拒绝）连接器列为空、按连接器筛选漏检、详情 connector=null/url/method 空。根因：data.js `window.addLog` 直推入参对象，finalizeOp 传 `cid` 字段（data.js:659）未映射 `connectorId`（种子日志经 pushLog 有映射，故种子行正常）。探针：4 条新日志 connectorId 全 UNDEF；`list_logs{connector_id:'m-kb'}` 不含新重试日志 LOG-…001288。
  - **缺陷 #3（低）**：opSeq 从 7 起（data.js:639），新 op call_id C-20261219-0007…与种子 call_id（0001–1284）撞号：C-…0008 同属 LOG-…000008（种子）与 LOG-…001286（新）。
- **P3**：4 条种子（stdio×2 / http / sse，勾选 5/7、2/4、2/3、1/5）✓；文件系统抽屉：7 工具、watch_directory 已失效+警示、发现工具按钮；勾选 write_file → 6/7 + DB.checked=true ✓；映射 Modal 640（参数取值 inputSchema/写入目标表/写入模式/Upsert 匹配键/字段映射）✓。
- **P6**：调用默认值（API 超时/重试/策略、MCP 重试、测试上限）、保留策略（7/30/90/180 + 3/7/14 + 上次清理 03:00·2,140 条 + 立即清理）、告警管理入口、版本与 meta.db/data.db/exports 路径+复制、原型演示选项（深链降级开关）、重置示例数据 ✓。

## F10 工具模拟器 / 附加式投影 / 轮询清理

- 左列 9 组 31 工具按钮（实数 31）；call_start/exception_retry 标「异步」（call_status 也标——问题 #4）。
- 详情卡：`mcp__ai_connector__call_start` + 「POST ai-connector/api/call_start · x-ai-connector-token ✓（模拟同源白名单路由）」+ 参数表单 ✓。
- 执行 call_start（CRM/获取客户列表/dry_run）→ 原始 JSON 在前（call_id 秒回）+ post-execute 卡追加在后 → 「call_status 自动轮询 · 1s × 600」进度条/阶段 → 终态原始 JSON + 完成卡 ✓（附加式投影顺序正确）。
- 会话种子消息：原始返回 codeBlock 在前 + 总览卡在后 ✓；§9 三示例卡展开逐字渲染 ✓。
- **轮询清理探针**：包装 window.callStatus 计数；执行 op 轮询进行中切视图 → 切换后 4s 内计数零增长（leakedTicks=0）✓；chat/toolsim cleanup 均登记取消函数。空闲期 setTimeout 增量 2 为 toast 消散定时器（非轮询）。

## F11 控制台与清理

- `listConsoleMessages(types:[error,warn], includePreservedMessages:true)` 覆盖全程（含多次 reload）：**0 条**。
- 清理：设置页「重置示例数据」确认 Modal → 重置（resetDB 移除 ai-connector-db-v2 并 reload）；另移除测试写入的 ai-connector-theme / ai-connector-bridge-off 键后刷新。复核：1,284=1,266+15+3、98.6%、430ms、待处理 3、未绑定 2、API 5/MCP 4、工单 9（EX-001/004 回待处理）、日志 7,914、T-003 未绑定、write_file 未勾选 ✓。注：reload 后 app 自身会写 ai-connector-theme='light'（应用行为，非测试残留）。测试标签页已关闭。

---

# 复测证据记录（R1–R7）· 2026-12-19 下午

- 对象：修复后修订（mtime：data.js 12:55、views-logs.js 12:55、views-core.js 12:56、界面设计稿.md 12:54；功能稿 12:01 与其余 8 个 assets 未动，diff 范围与声明一致）。
- 手段与 v2 相同：node --check + 内置浏览器真实点击/输入 + AX/verbose 快照 + 计算样式 + evaluateScript 数据断言 + MutationObserver 探针。**未做视觉截图复核**（面板不可见，沿约定以 AX/计算样式替代）。
- 环境现象沿 v2：后台标签页动画冻结用 settle() 辅助；ax 索引须每次重取（一次按行号误点 StaticText 报 scrollIntoView 错，改取方括号内索引后正常）。

## R0 静态复核（修复源码）

- `node --check` data.js / views-logs.js / views-core.js 全过。
- #1：views-logs.js:52 改读 `res.stats.rejected` ✓。
- #2：data.js `window.addLog` 入口统一映射 `if (l.cid && !l.connectorId) { l.connectorId = l.cid; delete l.cid; }`，覆盖 finalizeOp 三分支与 extraLogs 持久化 ✓。
- #3：data.js:642–644 `opSeq = 9000`（注释注明避开种子 0001–1284 与 addLog 回落 9000+n，n≥1285）；call_status 占位符同步 `C-20261219-9000` ✓。
- #4：call_status 无 `async` 标记，desc 改「同步查询，非异步 op」；`async:true` 恰 call_start（1068）/ exception_retry（1094）两处 ✓。
- #5：views-core.js 四区块代码齐全——trendBuckets() 24h 滚动小时桶/7d 日桶含 ok/fail/rej 计数；buildTrendCard() 分段按钮+三段堆叠（var 色）+完整 hover tip+三点图例+7d 今日累计注；buildHealthCard() 6 行 bad 置顶+行点击 `APP.goto(row.dataset.t,{open:row.dataset.c})`（views-config.js:780 承接 payload.open）；刷新按钮 U.busy→restore→toast；环比昨日同时段实算。
- #6：界面稿 §3 四处措辞对齐功能稿（SVG/CSS、五指标承载注、堆叠、待处理口径注）；「面积」两稿 grep 零残留；工具 31/命令 8/集成点等已验收内容未触碰。
- **新观察 O3（低，仅记录）**：界面稿 §3 更新后仍写「指标卡 4 张」「平均耗时并入成功率副文案」「底部图例两点」「hover title（时间/成功/失败/总量）」，实现为 6 张/平均耗时独立卡/图例三点/hover 含已拒绝——实现为信息超集且三段堆叠正是本次复测标准第 4 项要求；措辞差留文档负责人后续统一，不阻塞。

## R1 日志统计条（问题 #1 复测）

- 种子态统计条：「筛选结果 1,284 条 成功 1,266 失败 15 已拒绝 3」✓；`document.body.textContent.indexOf('undefined')` = -1（全页零 undefined）✓。
- 新增 2 条日志后：「筛选结果 1,286 条 成功 1,267 失败 15 已拒绝 4」✓（+1 成功 +1 拒绝对账）。
- 筛选连接器=物流查询：「筛选结果 2 条 成功 0 失败 0 已拒绝 2」，统计随筛选联动 ✓。

## R2 新日志连接器信息（问题 #2 复测，成功+拒绝双路径）

- 工具模拟器执行 call_start（CRM 客户系统/获取客户列表/dry_run）→ call_id C-20261219-9000 → completed 3.7s → 新日志 LOG-20261219-001285：`connectorId='c-crm'`，`cid` 字段不存在 ✓。
- **拒绝路径**：call_start（物流查询·停用/查询运单）→ C-20261219-9001 → 原始 JSON `status:'rejected'` + `error.code:'disabled'`「连接器停用，调用被拒绝」→ LOG-20261219-001286：`connectorId='c-logi'` ✓。
- 三处显示逐一实测：
  1. 表格连接器列：两新行分别显示「物流查询」「CRM 客户系统」（非空）✓；
  2. 按连接器筛选：`list_logs{connector_id:'c-logi'}` 命中 LOG-…001286、`{connector_id:'c-crm'}` 命中 LOG-…001285；UI 筛选物流查询 → 2 行含 C-…9001 ✓；
  3. 详情抽屉（真实点击行）：380px，连接器=物流查询 API、端点=查询运单、状态=已拒绝、处理链路「发起请求：连接器停用，调用被拒绝→后续跳过」、请求行 `GET https://api.logistics-example.com/查询运单`（url/method 由连接器正确导出）✓。
- 全量断言：LOGS 7,916 条中 `cid` 残留 0、缺 connectorId 0 ✓。

## R3 call_id 与异步徽标（问题 #3/#4 复测）

- 新 op call_id 依次 C-20261219-9000 / 9001 / 9002（试调用/拒绝/异常重试），避开种子 0001–1284 ✓。
- 全量 LOGS（7,916 条）call_id 唯一性：重复 0 ✓（v2 撞号现象消除）。
- 工具模拟器左列「异步」徽标 DOM 计数恰 2：`call_start异步`、`exception_retry异步`；call_status 无徽标 ✓。

## R4 P1 四区块（问题 #5 复测）

- **24h 趋势**：恰 24 根柱；堆叠段内联样式全走 var——成功段 `var(--dsw-alias-state-business-primary,#4176e6)`、失败段 `var(--dsw-alias-state-error-primary,#d64545)`、已拒绝段 `var(--dsw-alias-label-caption,#6b7280)`；浅色解析 rgb(65,118,230)/rgb(214,69,69)/rgb(107,114,128) ✓。hover tip 样例「12-19 01:00–02:00 · 成功 6 · 失败 0 · 已拒绝 0 · 总量 6」「12-19 13:00–14:00 · 成功 189 · 失败 7 · 已拒绝 0 · 总量 196」四值齐全 ✓；图例三点（成功/失败/已拒绝）✓；标题「最近调用趋势」+「近 24 小时/近 7 天」分段按钮 ✓。
- **7 天切换**：真实点击 → 恰 7 根日柱（2026-12-13…12-19）+「今日为 00:00 至模拟时刻 14:30 的累计」注 ✓；切回 24h 正常。
- **连接器健康卡**：6 行，异常置顶（CRM 98.8%·1 未解决工单 / ERP 98.9%·1 工单 / 知识库检索 95.7%·1 工单在前，OA/文件系统等 100% 在后），行 title「点击定位该连接器」✓。**行点击深链**：真实点击知识库检索行 → 子 tab 切至「MCP 配置」+ 380px 抽屉「知识库检索 Server」（状态启用/http/URL/工具勾选 2/3/试调用区齐全）✓——§2.3 健康行定位流程可达。
- **刷新按钮**：MutationObserver 探针 + 真实点击：按钮文案序列「刷新中…」→「刷新」（busy→恢复），toast「总览已刷新（重新拉取 api_list / mcp_list / list_logs / list_exceptions）」，重绘后 24 根柱与 hover tip 完好 ✓。
- **环比**：「较昨日同时段 ↑ 80.3%」，与实算一致（今日 1,284 vs 昨日同时段 712，(1284−712)/712=80.3%）✓。
- **暗色变量解析**（顶栏「暗」真实点击，data-sim-theme="dark"）：成功段解析 rgb(107,155,255)=#6b9bff（≠兜底 #4176e6）、失败段 rgb(240,122,122)（≠#d64545）、已拒绝段 rgb(139,147,162)（≠#6b7280）、环比 text-ok rgb(92,195,140)、健康卡背景 rgb(33,37,45)、body rgb(20,22,27)——新区块全部走宿主暗值解析，非硬编码 ✓。

## R5 回归抽查

- **异常重试闭环 + 工单计数**：认领 EX-20261219-004 → processing + toast「已认领…（处理人：管理员）」，统计 待处理 3→2 / 处理中 1→2 ✓；重试 → 异步弹窗 C-20261219-9002 → 「轮询中（1s）」→ completed 4.4s + 日志 LOG-…001287，工单 retries 2 条（自动失败+手动成功）✓；标记解决空备注 → 「请填写处理备注」状态不变 ✓；填备注 → resolved，处理中 2→1 / 已解决（今日）1→2 ✓。
- **连接器 CRUD**：API 配置「＋ 新建连接器」→ 640px Modal → 填名称「复测临时连接器」+ Base URL → 创建 → 新行 停用/端点 0/未测试 ✓；停用态删除 → 确认 Modal danger 按钮可点 → 删除 → DB 移除、API 回到 5 条、toast「已删除「复测临时连接器」」✓。

## R6 文档对齐与范围

- 见 R0：diff 范围恰为声明 4 文件；「面积」零残留；§3 措辞与功能稿 §2.1/§2.2 口径一致；31 工具/8 命令族等已验收内容未被触碰。新观察 O3（低）记录于 R0，不阻塞。

## R7 控制台与清理

- `listConsoleMessages(types:[error,warn], includePreservedMessages:true)` 复测全程（含多次 reload、全部真实交互）：**0 条**（重置前后各查一次均 0）。
- 清理：设置页「重置示例数据」确认 → resetDB reload；移除 ai-connector-theme / ai-connector-bridge-off 键（清后 keys=[]）→ 再 reload 复核种子：今日 1,284=1,266+15+3、UI 显示 98.6%、430ms、待处理 3、未绑定 2、启用 6（API 5/MCP 4）、工单 9（EX-001/EX-004 回待处理）、日志 7,914、extraLogs 0、T-003 未绑定、write_file 未勾选 ✓。reload 后 app 自写 ai-connector-theme 为应用正常行为。测试标签页已关闭；工作区仅追加本报告复测章节与本证据节。