# affectUI 版验收报告 · M10 AI Connector · affectUI 原型

- 日期：2026-12-19　验收人：测试验收（独立验证，只验证未修改任何实现与文档；DSH 版两轮报告与证据保留不动）
- 验收对象：`prototype-affectui/index.html` + `assets/` 9 文件（mtime 13:48–14:04；无 git，以 mtime 标识修订）
- 基准：风格 `affectui-ref/components/ui/` 23 个 .tsx 真实源码（--aui-* token、类名结构、四段式壳、明暗主题、动效与响应式）；功能 `docs/功能设计稿.md` v2 六视图 + DSH 版 `prototype/` 种子口径
- 方法：node --check + CSS/TSX 源码逐项对照 + vm 沙箱种子实算 + 内置浏览器 file:// 真实点击/输入 + AX/计算样式 + callStatus 计数探针
- 证据明细：[test-evidence-affectui/verification-log.md](test-evidence-affectui/verification-log.md)（S0–S6）
- 验证方式备注：**未做视觉截图复核**（浏览器面板不可见，以 AX/计算样式/脚本断言替代）；**≤640px 仅核验 CSS 媒体查询结构，未实测真机宽度**。

## 结论：**通过**

六项验收标准全部通过，零阻塞问题。风格层与 affectui-ref 源码逐项吻合（token 值、kshell 四段式字号/字体变体、data-look 双半径、明暗 token、one-shot 动效、reduced-motion、640px 断点）；六视图齐全且种子口径与 DSH 版完全对账；八项交互抽测（含 dry_run 异步轮询中间态、停用放行确认、任务绑定回填、轮询清理探针 leaked=0）全部闭环；控制台全程零报错；存储键与 DSH 版完全隔离，既有交付物未被触碰。

遗留 2 项低严重度观察（A1 动画位移增强、A2 趋势 24h 口径措辞）与 1 项环境现象（后台标签页样式重算节流），均不影响验收。

## 逐项检查表

| # | 标准 | 判定 | 证据要点 |
|---|---|---|---|
| 1 | 风格忠实度 | **通过**（附观察 A1） | token 逐项对 ref（radius 5/7/10、surface #fff、border .08、ink .88、muted .45、语义色九组明暗、ease cubic-bezier(.22,1,.36,1)）；kshell title 15px/600、subtitle 12px muted、footer tabular-nums 运行时实测；data-look classic→10px / clean→7px 真实切换生效并持久化；暗色 surface #1c1c1e（变量读取+强制 reflow+重渲染三重证实），暗色图表解析 #8ab4ff；kshell-in .22s one-shot + reduced-motion 全局块；@media 640px 等断点齐备（仅结构核验）（S1） |
| 2 | 六视图覆盖 | **通过**（附观察 A2） | P1–P6 齐全：5 统计卡+环比+双警示条、24h/7d 堆叠趋势+占比环图、健康 8 行异常置顶+行点击深链、最近异常 5 条、刷新+footer 对账；API/MCP 配置+任务绑定；日志筛选/统计条/分页 65 页/导出/详情链路；工单流转+告警规则 2 条+告警事件；设置四组（S2） |
| 3 | 交互抽测 | **通过** | 新建必填校验（「请填写名称」「Base URL 须以 http(s):…」且不落库）；连接测试「通过 665ms」+toast；试调用 dry_run 全闭环（C-20261219-9000 → 排队进度 → 「调用完成 4,282ms · dry_run 未写入数据」→ 查看日志深链）；任务绑定引导（schedule_create arguments + 模拟回填 SCH-8adc，未绑定 2→1）；日志详情抽屉（6 环节链路+请求响应）；工单认领/解决（备注必填）/重试停用放行确认（ECONNREFUSED 如实呈现、工单与停用态不变）；明暗+look 切换；轮询清理探针 leaked=0（S3） |
| 4 | 运行质量 | **通过** | 控制台 error/warn=0（含保留历史、多次 reload）；index.html 引用 9 文件逐一存在、无外链死链；重置后种子恢复 1,284=1,266+15+3、工单 9、日志 7,914、T-003 未绑定（S4） |
| 5 | 数据口径 | **通过** | vm 实算与 DSH 版逐项一致：1,284=1,266+15+3、968/316（75.4%/24.6%）、98.6%、430ms、启用 6（接入 9）、待处理 3、今日新增 5、未绑定 2、工单 9、日志 7,914、昨日同时段 712/环比 80.3%；工具 31、call_id 自 9000 起无撞号、addLog 映射在位（S5） |
| 6 | 隔离性 | **通过** | sessionStorage 仅 `m10-affectui-db-v1`，localStorage 仅 `m10-affectui-theme/look`，全程无 `ai-connector-*` 键；交付窗口（13:48–14:04）内 prototype/（13:15）、docs/（13:14）、affectui-ref/（13:43）mtime 未变；v1/v2 报告与证据未触碰（S0/S6） |

## 问题清单

| # | 严重度 | 问题 | 复现步骤 | 建议 |
|---|---|---|---|---|
| A1 | 低（观察项） | kshell-in 动画移植版比 ref 多了 `translateY(4px)` 起始位移（ref 仅 opacity 渐显） | 对照 kevinui-screen-shell.tsx STYLE 与 aui.css:242 | 如需像素级一致可去掉位移；时长/缓动/one-shot 语义均已一致，不阻塞 |
| A2 | 低（观察项） | P1 趋势分段「今日 24h」实为今日 00:00–模拟时刻的小时桶（15 根），与 DSH 版滚动 24h（24 根）口径不同 | 打开 P1 对比两版趋势卡 | 两版各自标注自洽；如需跨版本一致，建议统一为滚动 24h 或在功能稿注明口径 |

## 环境现象（非缺陷，未据此判不通过）

- 后台标签页样式重算节流：class 翻转（切暗色）后**既有节点** computed style 偶发返回旧值，而 custom property、新建元素、视图重渲染节点均正确；经强制 reflow / 探针 div / 前台重渲染交叉证实暗色 token 实际生效。真实前台使用路径不受影响。沿 DSH v2「后台动画冻结」同类现象。

## 清理确认

见证据 S4/S6：重置演示数据 + 清除 `m10-affectui-theme/look` 键后种子完全恢复，测试标签页已关闭；工作区仅新增本报告与 `docs/test-evidence-affectui/`（DSH 版产物与设计稿未动）。
