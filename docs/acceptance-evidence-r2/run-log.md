# dsh-ai-connector@0.2.0 真机验收证据记录 · 2026-12-19

- 验收人：测试验收（只验证，未修改任何代码；实验限 m10test profile，结束后完整还原）
- 对象：`plugin/dsh-ai-connector-0.2.0.tgz`（18:55，22 文件，scripts 不随包发布）
- 基准：功能设计稿 v2.2（§14）、宿主对接确认报告、code-review-r2.md（R2 原审 + 复审 + R3 + R4「可合入」）、一期验收 acceptance-r1.md
- 工具：dsh CLI 0.2.1-rc.2 / Node v26.13.1 / MCP SDK（plugin/node_modules）

## B1 包完整性与 build 幂等（标准 4）

- tgz 22 文件（一期 21 + README 差异章扩展），`files` 白名单外无内容（scripts/r2fix.mjs、r2r2-fix.mjs、v2-diag.mjs 等 R4 遗留工件**已从工作区删除**且不在包内 ✓）。
- 6 关键文件（dist/server.mjs、dist/glue/web.js、dist/tools.js、dist/execute.js、dist/store.js、client.js、package.json）sha256 与 tgz 内**逐一相同**。
- 复跑 `node scripts/build.mjs`（10 segments）后 server.mjs / execute.js / client.js 哈希不变（幂等）；`node --check` dist/server.mjs、dist/execute.js 通过。
- metadata：version **0.2.0**；engines node `^22.19.0 || >=24.0.0` + dsh `>=0.2.0`（add 预检通过）；exports/dsh.bundle/dsh.client 结构与一期一致。

## B2 R4 收尾修复点抽查（claimed_at + README 回退 + 清理）

| 项 | 证据 | 结论 |
|---|---|---|
| claimed_at 抢占计时（R4-N1） | dist/store.js:126 迁移 `ALTER TABLE channel_outbox ADD COLUMN claimed_at`；dist/execute.js:210 重置条件 `COALESCE(claimed_at,0)<now-120000`（旧库行兜底）、:213 抢占 UPDATE 写入 `claimed_at=now` | 修复生效（运行时并发场景见 B4-5） |
| README 措辞回退 | README 全文无「0.3.0」字样（R4 遗留「0.3.0-rc.4 真机观察记录缺佐证→回退措辞」已执行）；:104 同源路由 401 语义与本轮实测一致；:105 断言数「73 项 + 28 项」与实际吻合；:117 L13 改为「别名模式已收敛，唯一入口 `window.__M10_AIC__`」 | 完成 |
| 清理 | scripts/ 仅剩 build.mjs / smoke.mjs / client-mount-test.mjs；src/engine 空目录不存在（R4 遗留「工件累积」清零） | 完成 |

## B3 三关独立复跑（标准 1）

- **build**：复跑幂等（见 B1）。
- **smoke**：`node scripts/smoke.mjs` → **smoke：73 通过 / 0 失败**（耗时约 3 分钟，含 116 秒老化并发场景，属声明预期）。R4-N1 断言逐条在列：「R4-N1 前置：慢投渠道首投 failed（ts 开始老化）」「R4-N1：并发 redeliver 行终态 sent 且 attempts 不丢失（4→5 累计）」「R4-N1：并发 redeliver 实收恰 1 次（claimed_at 计时不打断在途投递）」「C2：多次对账不 UNIQUE 冲突且工单 id 稳定（M1 去重）」。
- **mount-test**：`node scripts/client-mount-test.mjs` → **28 通过 / 0 失败**，含「N1-dom：目标表卡渲染出桩表行（orders）」「L13：__M10_AIC__ 命名空间挂载完整（AUI/APP/CTX）」与六视图 renderCalls 真实计数。
- **m10test 安装**：`dsh plugin --profile m10test add <0.2.0 tgz>` → pnpm 安装、dependencies `file:` 引用、bundles 追加、`--dump-config` 组合树含 ai-connector 层；patch 层临时加 `webserver {host:127.0.0.1, port:0}`（规避 m10-web 占用的 3080，m10-web 未触碰）→ **启动成功 http://127.0.0.1:62415，日志仅 1 行 URL，零插件报错**；进程树实证宿主 spawn `...\m10test\node_modules\dsh-ai-connector\dist\server.mjs`（MCP 桥正向证据）。
- **glue 401 防线探针**：跨源（无 Origin）→ **403 cross_origin**；同源无 token / 错 token → **401 unauthorized**「capability token 缺失或不符（请刷新页面）」；覆盖二期新 op `target_table_list`、`alert_channels`（88B JSON，无泄漏无 500）。
- **remove 还原**：remove → package.json bundles 恢复 base+web-app、dependencies/lock 零插件条目（grep 0）；patch.yml 恢复原内容；node_modules 目录移除；最终清单 cordis.yml / cordis.patch.yml / package.json / pnpm-lock.yaml / pnpm-workspace.yaml 与实验前一致；desktop / m10-web / m10-headless 全程零接触。

## B4 二期独立契约探针（标准 2/3；docs/acceptance-evidence-r2/contract-probe-v2.mjs，自写不复用包内代码）

MCP SDK stdio 直连 dist/server.mjs（独立临时 HOME，显式 env 透传）+ Webhook 桩（记录密钥头）+ 假上游（Bearer 分流）：**29 通过 / 0 失败**。

1. tools/list 恰 **36**，二期 5 工具（target_table_list/save/delete、alert_channels、schedule_reconcile）在列 ✓
2. **target_table 链路**：建表（3 列 + match_key）→ 端点绑定 table → 写入链路 → **缺列策略两分支**：`on_schema_mismatch=error` 映射引用缺列 → 终态 failed 报「目标表 … 缺列：…（策略 on_schema_mismatch=error）」；`auto_add_column` → 终态 completed 且 `extra_col` 出现在表结构 ✓
3. **alert_channels**：save（Webhook + secret_header_*）→ list 读侧密钥脱敏 `••••`（H1）→ test 真实发送（桩收到 `x-webhook-secret: whsec-789`）→ **告警规则（失败率阈值 1%，channels 绑定渠道）评估驱动 outbox 产生 → 状态流转至 sent** → redeliver 受理且 **sent 行不再重发（M2 状态守卫）** ✓
4. **schedule_reconcile 幂等**：task_create→task_update 回填 SCH-PROBE-1 → 对账（清单不含）→ lost=1 且开单 1 张 → **再次对账工单数恒为 1 且复用同一工单 id**（M1 幂等）→ 宿主清单恢复后 lost=0（bind_lost 复位）✓
5. **R4-N1 并发场景**：直接经 dist/store.js（同 HOME）造 failed 老化行（claimed_at = 3 分钟前）→ 并发 redeliver×2 → **Webhook 实收恰 1 次**、终态 sent、attempts 单调无丢失更新——claimed_at 抢占计时修复独立实证 ✓
6. **一期回归**：错误密钥 call_start → 终态 failed/rejected（401）→ log_info 无明文密钥 ✓；org_mismatch（org_subsidiary 查 org_default 连接器）✓；schedule 三拦截回归：Windows 名「Japan Standard Time」→ Asia/Tokyo 归一、every=30 拒绝 frequency_too_high、200 字符任务名 title 截断 ≤120 ✓

探针调试备注（判据按实现语义修正，非包缺陷）：①新建连接器默认停用 → 需 api_update 启用后才能 call_start；②api 认证参数为 `auth + auth_cfg.token`；③alert save 出参为 `channel_id`；④task_create 出参字段为 `task.task_id`；⑤**sent 行 redeliver 无重发属 M2 修复语义**（failed 行重发语义由 R4-N1 段覆盖）。

## B5 README 声明核对（标准 4）

| 声明 | 实际 | 结论 |
|---|---|---|
| 工具 36（:6/:62/:81） | tools/list 实测 36 | ✓ |
| smoke 73 + 面板挂载 28（:105） | 复跑 73/0 + 28/0 | ✓ |
| 别名模式声明（:117 L13「已收敛，入口 __M10_AIC__」） | mount-test L13 断言 + client-src/00-head 工厂别名 | ✓ |
| 0.3.0 措辞回退 | 全文无 0.3.0 字样 | ✓ |
| 同源路由 401 语义（:104） | B3 探针实测一致 | ✓ |
| 遗留登记 | README 差异章 9 条（命令卡中文/React 混合形态/内部 op/MCP 判据/滚动 24h/schedule_reconcile/L11/L13 别名/命令卡时区）+ :105 可视化与 LLM 未闭环声明；二期专项遗留（面板可视化、SMTP TLS、webhook 4xx、outbox 保留策略）由 acceptance-r2.md 遗留清单登记 | ✓ |

## B6 清理确认

m10test profile 还原核对见 B3；临时脚本（/tmp/http-probe-r2.mjs、d2/d3 诊断、patch 备份）与日志已删；smoke 自清理（dist/ 无 smoke-home-* 残留）；探针临时 HOME（mkdtemp）由脚本自删；`%LOCALAPPDATA%\dsh-ai-connector` 本轮全程未涉及（探针显式透传 env，一期教训已吸收）。
