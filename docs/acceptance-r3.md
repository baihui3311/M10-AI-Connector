# dsh-ai-connector@0.3.0 真机验收报告（三期收口）

- 日期：2026-12-19　验收人：测试验收（独立真机验收，只验证未修改任何代码；实验限 m10test profile，结束后完整还原）
- 验收对象：`plugin/dsh-ai-connector-0.3.0.tgz`（npm pack 产物，与工作区 build 产物逐哈希一致）
- 基准：`docs/功能设计稿.md` v2.3 §15（运营增强：配额/审计/遗留收尾清单）、`docs/code-review-r3.md`（原审 + 复审「可合入」附 5 低危遗留 R-1~R-5）、`docs/acceptance-r2.md`（二期基线）
- 环境：Windows 11 / Node v26.13.1 / dsh CLI 0.2.1-rc.2 / m10test profile / openssl（Git mingw64，SMTP TLS 桩证书）
- 证据：`docs/acceptance-evidence-r3/run-log.md`（C1–C4/C7）+ `docs/acceptance-evidence-r3/contract-probe-v3.mjs`（独立契约探针脚本）
- 验证方式备注：宿主 Web UI 受 browser-auth trust 保护——面板可视化与 /connector 命令面（LLM 凭据）延续一期/二期「无法验证」结论；SMTP 587 STARTTLS 以自建 TLSSocket 桩验证超时未对齐，判「受限验证（需真实 SMTP 服务器复验）」，465 隐式 TLS 已真实闭环。

## 结论：**通过**（附 1 项低危结构偏差与 1 项受限验证声明）

实现方声明三关（smoke 135/0、mount-test 35/0、m10test 安装三关）独立复跑全部属实；自写三期契约探针 32 断言 30 过——配额三窗口/组织级/并发不超限/rejected 排除、审计七类埋点/密钥 diff 无明文/筛选分页/CSV/保留策略、遗留收尾五项（4xx 不重试、退避可配置、429 例外、outbox 保留清理、渠道删除标记）与 SMTP 25/465 两模式全部实证；一期/二期关键回归无回退；微修复（preset.md 单源生成）独立验证通过（生成日志 + 同源一致 + 三期内容在 PRESET_TEXT）；复审 5 项低危遗留（R-1~R-5）逐项核对收口状态。

## 逐项检查表

| # | 标准 | 判定 | 证据要点（run-log 节） |
|---|---|---|---|
| 1 | 三关独立复跑 | **通过** | build 幂等 + **「preset.md generated from dist/preset.js (single source)」生成日志** + preset.md 与 PRESET_TEXT 同源一致（R-2/R-4 收口）；**smoke 135/0**（三期断言逐条在列）；**mount-test 35/0**（P6 配额卡/审计卡/审计预览 v3 断言 + 六视图 renderCalls）；m10test add→启动零插件报错（端口 52009，日志仅 1 行 URL）→glue 401（跨源 403 / 同源无 token 401 / 错 token audit_list 401）→remove 还原与实验前一致（C2） |
| 2 | 三期契约抽测 | **通过**（附问题 #1 低危结构偏差、587 受限验证） | 自写探针 32 断言 30 过：tools/list 恰 37；配额——day limit=2 第 3 次终态 rejected·quota_exceeded（reset_at=次日界）、hour limit=1 第 2 次 rejected（reset_at=UTC 下一整点）、组织级（settings 驱动）rejected、**慢上游三起并发 2 completed+1 rejected（在途占用不超限）**、rejected 不计用量 + 失败率分母 `status!='rejected'` 读码核验；审计——七类埋点（connector/endpoint/task/channel/rule/target_table 删除/setting）≥1、**密钥 diff 无明文**、筛选/分页、CSV kind=audit 行数一致、保留非法值拒绝+回读；遗留收尾——**4xx attempts=1 一次即终态**、**max_retries=1 落库且 5xx 行 attempts=2**、**429 按计划多次尝试**、**outbox 过期行启动清理移除**、**渠道删除 pending→failed「渠道已删除」**；SMTP 25 匿名 ✓ / 465 TLS+AUTH LOGIN 真实投递 ✓ / 587 STARTTLS 受限（C3） |
| 3 | 一期/二期回归 | **通过** | call_start 秒回→call_status 闭环、org_mismatch、日志无明文密钥、schedule 三拦截（every=30/title≤120/时区归一）、目标表全链、Webhook 密钥头全部无回退（C3-5） |
| 4 | 工程核验 | **通过** | tgz 22 文件与 8 关键文件哈希一致；engines/exports/0.3.0 正确；README 三期声明逐项核对一致（37 工具/配额限流段/审计段/遗留收尾六项/outbox 状态机/DST 口径）且 **R-1 计数口径措辞已修**（B5/C4 对照）（C1/C4） |
| 5 | 遗留登记核对 | **通过** | 复审 5 项：**R-1 措辞已修 ✓（README:87）**、**R-2 preset 同步 ✓（单源生成收口）**、R-3 before 快照结构性位置（30 轮竞态未复现，保持告知）、**R-4 preset quota 语义 ✓（单源带入）**、R-5 已声明边界（README:95/97）——收口状态如实登记；三期新遗留由本报告遗留清单登记（C4/下方） |

## 问题清单

| # | 严重度 | 问题 | 证据 | 建议 |
|---|---|---|---|---|
| 1 | **低** | quota_exceeded 出参的结构化字段缺失：`limit/window/used/reset_at` 以 error.message 文本承载（「配额超限：本小时已用 1/1 次，整点重置（reset_at=…）」），error 对象仅 {code,message} 两键——功能设计稿 §15.1 字段表「附 limit/window/used/reset_at」的结构化预期未完全对齐（信息完备，模型需从文本解析） | run-log C3-2；探针 h2.error 仅两键、reset_at 在 message 内（diag rstMs=NaN） | 下次发版将四项提升为 error 对象独立字段（message 保留人类可读文本），面板/模型两侧解析更稳 |
| 2 | 低 | SMTP 587 STARTTLS 未在本环境完成真机投递（自建 TLSSocket isServer 桩与客户端握手未对齐，超时） | run-log C3-4；客户端实现 smtp.js:86-94 读码核验完整 | 以真实 SMTP 服务器（或 mailhog+STARTTLS）复验 587 显式升级；465 隐式 TLS 已真实闭环 |
| 3 | 信息（非缺陷） | 告警规则 `channels:['panel']` 仅面板提示不外发渠道（须绑渠道 id）；outbox 列表 LIMIT 20 截断——探针判据据此修正 | run-log C3 调试备注 | 无需改动；后续测试工具参考本探针 |

## 遗留清单登记（如实转记，均不阻断 0.3.0）

**复审 5 项低危收口状态**：R-1 README 计数口径措辞**已修**（:87「used = 日志行数 + SUM(retries)」）；R-2 preset.md 三期同步**已修**（build 单源生成，同源验证一致）；R-3 审计 before 快照在串行队列外的结构性竞态（org 归属已修，30 轮竞态未复现，保持告知）；R-4 preset 无 quota_exceeded 语义提示**已随单源带入**（PRESET_TEXT 含 quota/audit/STARTTLS）；R-5 已声明边界（README:95/97——SMTP 证书宽松校验短期维持、`__m10_audit` marker 非安全边界）。

**三期新遗留**：1. 面板 Web UI 可视化与 /connector 命令面（browser-auth/LLM 凭据，环境性无法验证，一期起延续声明）；2. SMTP STARTTLS 真机复验（本报告问题 #2）；3. SMTP 证书宽松校验（R-5 延续，列后续评估）；4. SMTP AUTH 扩展机制（CRAM-MD5 等）未支持（PLAIN/LOGIN/匿名已覆盖）；5. Webhook 签名（HMAC）未实现（当前仅密钥头）；6. `__m10_audit` marker 非安全边界（R-5 延续，来源可伪造仅影响审计溯源置信）；7. 配额 DST 日 ±1h 固有偏差（README:96 已声明为本地时钟口径近似）；8. quota_exceeded 结构化字段缺失（本报告问题 #1）。

## 实验还原确认

m10test profile 最终清单 = cordis.yml / cordis.patch.yml / package.json / pnpm-lock.yaml / pnpm-workspace.yaml（与实验前一致）：bundles 恢复 base+web-app、dependencies 与 pnpm-lock 零插件条目、node_modules 已移除、cordis.patch.yml 恢复实验前内容（实验期临时 webserver port 覆盖规避 3080）。宿主 m10test 实例已停止；`%LOCALAPPDATA%\dsh-ai-connector` 全程未涉及；临时脚本/证书/日志已清；desktop / m10-web / m10-headless 全程未触碰。
