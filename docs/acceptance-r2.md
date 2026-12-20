# dsh-ai-connector@0.2.0 真机验收报告（二期收口）

- 日期：2026-12-19　验收人：测试验收（独立真机验收，只验证未修改任何代码；实验限 m10test profile，结束后完整还原）
- 验收对象：`plugin/dsh-ai-connector-0.2.0.tgz`（npm pack 产物，与工作区 build 产物逐哈希一致）
- 基准：`docs/功能设计稿.md` v2.2（含 §14）、`docs/宿主对接确认报告.md`、`docs/code-review-r2.md`（R2 原审 + 复审 + R3 + R4「可合入」）、一期验收 `docs/acceptance-r1.md`
- 环境：Windows 11 / Node v26.13.1 / dsh CLI 0.2.1-rc.2 / m10test profile
- 证据：`docs/acceptance-evidence-r2/run-log.md`（B1–B6）+ `docs/acceptance-evidence-r2/contract-probe-v2.mjs`（独立契约探针脚本）
- 验证方式备注：宿主 Web UI 受 browser-auth trust 保护，面板可视化与 /connector 命令面（LLM 凭据）延续一期「无法验证（需有显示器宿主会话 / LLM 凭据）」结论，不判不通过。

## 结论：**通过**

R4 收尾修复（claimed_at 抢占计时 + README 措辞回退 + 清理）独立验证通过：实现方声明三关（smoke 73/0 含 116 秒老化并发场景、mount-test 28/0、m10test 安装三关）独立复跑全部属实；自写二期契约探针 29/0 全绿——目标表链路与缺列策略两分支、Webhook 渠道真实发送（密钥头）+ outbox 流转 + sent 重发守卫、schedule_reconcile 幂等、**R4-N1 老化行并发 redeliver×2 实收恰 1 次（claimed_at 修复核心实证）**、一期关键回归无回退；README 关键声明与实际一致。

## 逐项检查表

| # | 标准 | 判定 | 证据要点（run-log 节） |
|---|---|---|---|
| 1 | 三关独立复跑 | **通过** | build 幂等；**smoke 73/0**（R4-N1「并发 redeliver 实收恰 1 次（claimed_at 计时不打断在途投递）」等断言逐条在列，全程约 3 分钟属声明预期）；**mount-test 28/0**（六视图 renderCalls + 目标表卡 N1-dom + L13 命名空间）；m10test add→启动零插件报错（端口 62415，日志仅 1 行 URL）→glue 401 防线（跨源 403 / 同源无 token 401 / 错 token 401，覆盖二期新 op）→remove 完整还原（B3） |
| 2 | 二期契约抽测 | **通过** | 自写探针 **29/0**：tools/list 恰 36；target_table 建表→绑定→写入→缺列策略两分支（error 报「目标表缺列（策略 on_schema_mismatch=error）」/ auto_add_column 加列成功且新列入表结构）；alert_channels Webhook 桩收 `x-webhook-secret` + H1 读侧脱敏 + 告警规则评估驱动 outbox→sent + sent 行重发守卫（M2）；schedule_reconcile 幂等（开单 1/1 → 复用同 id → 宿主恢复 lost 归零）；**R4-N1 并发复现实收恰 1 次 + attempts 单调**（B4） |
| 3 | 一期回归抽测 | **通过** | call_start 秒回→call_status 异步闭环、org_mismatch、日志脱敏（无明文 wrong-token）、schedule 三拦截（Japan Standard Time→Asia/Tokyo 归一 / every=30 拒绝 / title≤120 截断）（B4-6） |
| 4 | 工程核验 | **通过** | tgz 22 文件与源码 6 关键文件哈希一致、build 幂等；engines/exports/0.2.0 metadata 正确；README 声明逐项核对一致（工具 36、断言 73+28、别名模式收敛声明、0.3.0 措辞已回退、遗留登记）（B1/B2/B5） |
| 5 | 遗留登记核对 | **通过** | README 差异章 9 条 + 可视化/LLM 未闭环声明在案；二期专项遗留（面板可视化、SMTP TLS、webhook 4xx、outbox 保留策略、L11/L13 别名模式）由本报告遗留清单如实登记（B5/下方清单） |

## 问题清单

| # | 严重度 | 问题 | 证据 | 建议 |
|---|---|---|---|---|
| 1 | 低（文档） | README 差异章未逐项列出二期专项遗留（SMTP STARTTLS、webhook 4xx 重试语义、outbox 非 sent 行保留策略），散见代码与评审文档 | run-log B5 | 下次发版在差异/限制章补一行「渠道告警遗留（STARTTLS/4xx/outbox 保留策略）」，集中可查 |
| 2 | 信息（非缺陷） | 新建连接器默认停用、task 出参字段 task_id、alert save 出参 channel_id、sent 行 redeliver 不重发（M2 守卫）——探针初版按错误假设判失败，均已按实现/设计语义修正判据 | run-log B4 调试备注 | 无需改动；后续测试工具可直接参考本探针判据 |

## 遗留清单登记（如实转记，均不阻断 0.2.0）

1. **面板 Web UI 可视化**：browser-auth trust 环境限制，需有显示器宿主会话验证（README:105 声明在案）；
2. **/connector 命令面**：需 LLM 凭据，未闭环（README:105 声明在案）；
3. **SMTP STARTTLS 未实现**（R2-M9 延续）：明文会话传 AUTH 凭据，建议二期后排期；
4. **Webhook 4xx 语义**：投递对 4xx 的重试/放弃策略未细化（当前按非 2xx 失败重试≤3）；
5. **outbox 非 sent 行保留策略**：store.js 仅清理 sent>30 天行，failed/pending 滞留行无上限（R4 结论遗留）；
6. **L11**：面板 --aui-* token 与宿主 --dsw-alias-* 变量映射（需真机双主题回归）；
7. **L13 别名模式**：window 旧名（DB/CTX/APP 等）为工厂闭包别名，唯一入口 `window.__M10_AIC__`（README:117 已声明收敛形态）；
8. **R4 遗留小项**：README 建议补渠道告警遗留集中说明（本报告问题 #1）；0.3.0-rc.4 真机观察记录佐证事项已以「README 措辞回退」方式关闭（本轮核实）。

## 实验还原确认

m10test profile 最终清单 = cordis.yml / cordis.patch.yml / package.json / pnpm-lock.yaml / pnpm-workspace.yaml（与实验前一致）：bundles 恢复 base+web-app、dependencies 与 pnpm-lock 零插件条目、node_modules 已移除、cordis.patch.yml 恢复实验前内容（实验期临时追加 webserver port 覆盖规避 m10-web 的 3080 占用）。宿主 m10test 实例已停止；临时脚本与日志已清；desktop / m10-web / m10-headless 全程未触碰；探针临时 HOME 由脚本自删，`%LOCALAPPDATA%\dsh-ai-connector` 本轮未涉及。
