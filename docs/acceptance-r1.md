# dsh-ai-connector@0.1.0 真机验收报告（一期收口）

- 日期：2026-12-19　验收人：测试验收（独立真机验收，只验证未修改任何代码；实验限 m10test profile，结束后完整还原）
- 验收对象：`plugin/dsh-ai-connector-0.1.0.tgz`（npm pack 产物，与工作区 build 产物逐哈希一致）+ `plugin/` 源工作区
- 基准：`docs/功能设计稿.md` v2.2（§1.7 schedule 契约、§14 平台能力）、`docs/宿主对接确认报告.md`（§11/§12/§13）、`docs/code-review-r1.md`（R1/R2/R3，R3 判定必修完成即可合入）
- 环境：Windows 11 / Node v26.13.1 / dsh CLI 0.2.1-rc.2（`D:/deepseek-harness/apps/cli`）/ m10test profile
- 证据：`docs/acceptance-evidence/run-log.md`（A1–A6）+ `docs/acceptance-evidence/contract-probe.mjs`（独立契约探针脚本）
- 验证方式备注：宿主 Web UI 在本环境受 browser-auth trust 保护（无显示器/无登录态），面板可视化与 client.js 端到端分发路径判「无法验证（需有显示器宿主会话）」，按验收标准不得判不通过；/connector 命令面同理（LLM 凭据缺失）。

## 结论：**通过**（附 1 项低危文档问题与 2 项无法验证声明）

实现方三项声明（smoke 45/0、mount-test 21/0、m10test 安装三关）独立复跑全部属实；R3 必修三项（N6 tz 白名单 / T1 mount-test 真实 render 断言 / README 延后声明）抽查确认生效；独立自写契约探针 20/0 全绿（tools/list=31、schedule 三契约、org_mismatch、call_start→call_status 异步链、日志脱敏）；m10test 真机闭环 add→宿主启动零插件报错→server.mjs 子进程被宿主拉起（MCP 桥正向证据）→面板路由 401/403 安全语义→remove 完整还原；实验全程 desktop/m10-web/m10-headless 零接触。

## 逐项检查表

| # | 标准 | 判定 | 证据要点（run-log 节） |
|---|---|---|---|
| 1 | 独立复跑三关 | **通过** | build 复跑幂等（哈希不变）；smoke **45/0**、mount-test **21/0**（六视图 renderCalls=1 真实计数）；m10test add→启动（OS 分配端口 58050，零插件报错）→api_list 无 token/错 token 均 **401 unauthorized**（跨源 403 防线同样生效）→remove 还原与 §13 基线逐项一致（A3/A5） |
| 2 | 契约抽测（独立编写） | **通过** | 自写探针 20/0：tools/list 恰 31；Windows 名「China Standard Time」→IANA Asia/Shanghai 归一；title 截断 ≤120（按功能稿 §1.7「生成并截断」口径；验收标准原文「拒绝」与设计稿不符，按基准判合规）；every=30 → frequency_too_high；org_mismatch/not_found 区分；call_start 秒回→call_status 终态 completed；log_info 全文无明文密钥 + 认证头脱敏 + api_info 读回 •••••（A4） |
| 3 | 工程核验 | **通过** | tgz 21 文件=files 白名单；8 关键文件与 tgz 哈希一致、build 幂等；R3 抽查：N6 白名单 tz、T1 panel-main/renderCalls、词典 p4.range.*/p6.about.demo 均生效；engines node/dsh、exports、dsh.bundle/client 正确（A1/A2） |
| 4a | 宿主 Web UI 面板可视化 | **无法验证（需有显示器宿主会话）** | 宿主 browser-auth trust：无登录态对 `/` 返回 401，capability token 无法取得；替代证据：client.js 产物 313,922B 存在且语法通过、mount-test 21/21（factory→挂载→六视图真实渲染）、加载器契约断言全绿（A5） |
| 4b | /connector 命令面 | **无法验证（需 LLM 凭据）** | 同 README:100 声明（MISSING_CREDENTIAL / ACCOUNT_SIGN_IN_REQUIRED）；命令面 server 侧 31 工具协议链已由 smoke 45/0 + 独立探针 20/0 覆盖 |
| 5 | 遗留清单登记 | **通过**（README 附 1 处数字失真，见问题 #2） | 延后 3 项（L11 token 映射、L13 window 命名、glue 命令卡时区）README:111-113 如实声明 ✓；R3-六低危残留在本报告「遗留清单」如实转记（README 未逐项列出，属可选载体） |

## 问题清单

| # | 严重度 | 问题 | 证据 | 建议 |
|---|---|---|---|---|
| 1 | 低 | README:100 面板挂载断言数写「15 项」，实际 mount-test 已扩至 **21** 项（T1 修复后扩展未同步文档） | run-log A2/A6；复跑输出 21 通过 | 改为「smoke 45 项 + 面板挂载 21 项」；下次发版顺带修正 |
| 2 | 信息（非缺陷） | smoke.mjs/mount-test 依赖 StdioClientTransport 显式 `env:{...process.env}` 透传 AI_CONNECTOR_HOME（SDK 默认 env 白名单不含自定义变量）；包内脚本已正确处理，验收探针初版曾因此向默认目录 `%LOCALAPPDATA%\dsh-ai-connector` 产生残留（已核实内容并整目录删除还原） | run-log A4 | 无需改动包；提示后续测试工具注意显式透传 |

## 遗留清单登记（如实转记，均不阻断一期合入）

**R2/R3 低危残留（R3-六 + R3-四，约 8 项）**：
1. H3 固定脱敏词表不覆盖自定义 header keyName（execute.ts:275、util.ts maskHeaders）；
2. M2 告警阈值不可配、`calls>=10` 与「异常数」即时语义已注释声明但未参数化（execute.ts:175/186）；
3. M6 `void changed` 死变量（execute.ts:549；schema_changed 出参已实现）；
4. L8 死代码族：orgCurrent 只写不读（tools.ts:84-85）、rowsToMcp 死条件+camelCase 双份（tools.ts:35-38）、`void segs`（util.ts:52）、applyMirror 死函数（00-head.js:48-58）；
5. `p6.about.reset*` 词典死键（按钮已删，键保留无害）；
6. org_admin 仅传 name_en 不生效（面板恒传 name 无实际影响，tools.ts update 分支闸门）；
7. `p6.about.demo` 之外的 R3-四文档级残留已清（demo 文案本轮已改为 SQLite 持久化语义，核实通过）；
8. 面板 Web UI 可视化与命令面 LLM 链路两项环境性未闭环（本报告判「无法验证」，非代码缺陷）。

**延后 3 项（README:111-113 已声明）**：L11 面板 --aui-* token 与宿主 --dsw-alias-* 映射（需真机双主题回归）；L13 面板 window 全局命名收敛；glue 命令卡时间戳宿主本地时区渲染统一。

## 实验还原确认

m10test profile 最终清单 = cordis.yml / cordis.patch.yml / package.json / pnpm-lock.yaml / pnpm-workspace.yaml（与宿主对接报告 §13 初始态一致）：package.json bundles 恢复 2 项、dependencies 空；pnpm-lock 无插件条目；node_modules 目录已移除；cordis.patch.yml 恢复实验前内容（实验期仅临时追加 webserver port 覆盖用于规避 m10-web 占用的 3080）。`%LOCALAPPDATA%\dsh-ai-connector` 验收残留已删；临时脚本/日志已清；desktop / m10-web / m10-headless 全程未触碰。
