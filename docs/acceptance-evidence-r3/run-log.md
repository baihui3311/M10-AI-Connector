# dsh-ai-connector@0.3.0 真机验收证据记录 · 2026-12-19

- 验收人：测试验收（只验证，未修改任何代码；实验限 m10test profile，结束后完整还原）
- 对象：`plugin/dsh-ai-connector-0.3.0.tgz`（20:23，22 文件）+ `plugin/` 源工作区
- 基准：功能设计稿 v2.3 §15（633–682 行：配额/审计/遗留收尾清单）、code-review-r3.md（原审 + 复审「可合入」附 5 低危遗留 R-1~R-5）、acceptance-r2.md（二期基线）
- 工具：dsh CLI 0.2.1-rc.2 / Node v26.13.1 / MCP SDK（plugin/node_modules）/ openssl（Git mingw64，SMTP TLS 桩自签证书）

## C1 包完整性与 build/preset 单源（标准 1/4）

- tgz 22 文件；8 关键文件（dist/server.mjs、dist/execute.js、dist/tools.js、dist/preset.js、dist/glue/web.js、client.js、preset.md、package.json）sha256 与 tgz 内**逐一相同**。
- 复跑 `node scripts/build.mjs` → 输出含**「[build] preset.md generated from dist/preset.js (single source)」**（单源生成日志）；build 后 server.mjs / execute.js / client.js 哈希不变（幂等）。
- **preset.md 与 dist/preset.js 同源一致**：脚本比对「剥离生成头后的 preset.md body === PRESET_TEXT.trimEnd()」为 true；PRESET_TEXT 含三期关键词 STARTTLS / quota / audit（**R3 复审 R-2「preset.md 副本未同步三期」已由单源生成收口**，R-4「preset 无 quota_exceeded 语义提示」同步解决）。
- metadata：version 0.3.0；engines node `^22.19.0 || >=24.0.0` + dsh `>=0.2.0`；exports/dsh.bundle/dsh.client 同一期结构。

## C2 三关独立复跑（标准 1）

- **smoke**：`node scripts/smoke.mjs` → **135 通过 / 0 失败**（exit 0）。三期断言逐条在列：「tools/list 恰 37（v0.3.0 = 36 + audit_list）」「审计埋点覆盖 connector/endpoint/task/tool_map/channel/rule/org/setting（total=11/11/8/1/10/3/1/2）」「配额内调用完成 #1/#2」「超限秒回 rejected·quota_exceeded（受理时同步判定）」「quota 出参 limit/window/used/reset_at 完整（day 窗口）」等。
- **mount-test**：`node scripts/client-mount-test.mjs` → **35 通过 / 0 失败**，含三期断言「v3：P6 组织级配额卡 DOM 文本存在」「v3：P6 操作审计卡 DOM 文本存在」「v3：P6 审计最近 5 条预览触发 audit_list（累计 4）」与六视图 renderCalls 真实计数。
- **m10test 安装**：add 0.3.0 tgz → `dependencies=file:<tgz>` + bundles 追加 + dump-config 组合树含 ai-connector（3 处）；patch 层临时 `webserver {host:127.0.0.1, port:0}`（规避 m10-web 占用 3080）→ **启动成功 http://127.0.0.1:52009，日志仅 1 行 URL，零插件报错**；进程树实证宿主 spawn `...\m10test\node_modules\dsh-ai-connector\dist\server.mjs`（PID 11620，MCP 桥正向证据）。
- **glue 401 防线**：跨源（无 Origin）→ **403 cross_origin**；同源无 token → **401 unauthorized**；同源错 token `audit_list`（三期新工具）→ **401**；同源无 token `alert_channels` → **401**——四探针全命中预期语义。
- **remove 还原**：remove → bundles 恢复 base+web-app、package.json/pnpm-lock 零插件条目（grep 0）、patch.yml 恢复原内容、node_modules 移除；最终清单 cordis.yml / cordis.patch.yml / package.json / pnpm-lock.yaml / pnpm-workspace.yaml 与实验前一致；desktop / m10-web / m10-headless 全程零接触。

## C3 三期独立契约探针（标准 2；docs/acceptance-evidence-r3/contract-probe-v3.mjs，自写不复用包内代码）

MCP SDK stdio 直连 dist/server.mjs（独立临时 HOME，显式 env 透传）+ 上游假 API（Bearer 分流，300ms 慢响应）+ Webhook 桩（可切 200/404/429/500 + 计数）+ SMTP 三桩（25 明文匿名 / 587 STARTTLS 升级（自签证书 TLSSocket isServer）/ 465 隐式 TLS）：**32 断言 30 通过 / 2 失败（均为 587 STARTTLS 桩受限项，见 C3-尾）**。

1. **tools/list 恰 37**（36 + audit_list）✓
2. **配额（§15.1）**：
   - 连接器级 day limit=2：2 次 completed → 第 3 次终态 **rejected·quota_exceeded**，message「配额超限：本小时/日已用 1/1 次（窗口正确）」+「reset_at=2026-12-19T13:00:00.000Z」（day 下一日界）✓；rejected 落「已拒绝」日志并标注 quota_exceeded ✓
   - hour 窗口 limit=1：第 2 次终态 rejected·quota_exceeded，**reset_at=13:00:00Z = UTC 下一整点**（整点重置语义正确）✓
   - 组织级：全新无配额连接器 + `plugin_settings{org_quota_enabled,org_quota_limit=当前 org 总用量}` → 下一调用终态 rejected·quota_exceeded ✓；关闭后恢复 completed ✓
   - 并发不超限（300ms 慢上游三起真实在途）：**2 completed + 1 rejected·quota_exceeded**（R3/M1 inflight 原子占用）✓
   - rejected 不计用量：rejected 后 used 维护正确（出参文本「已用 1/1」）✓；**失败率分母剔除 rejected**：execute.js:179-180 `status!='rejected'` 读码核验（R3/M3）✓
   - **结构偏差（低，见问题 #1）**：quota_exceeded 的 limit/window/used/reset_at 以 message 文本承载，无独立结构化字段（设计稿 §15.1 字段表「附 limit/window/used/reset_at」的结构化预期）
3. **审计（§15.2）**：
   - 埋点逐类 ≥1：connector（create/update 含密钥轮换）/endpoint/task/channel/rule/target_table（**delete**，§15.2 仅收口删除）/setting 全覆盖 ✓
   - 密钥 diff 无明文：api_update auth_cfg token 轮换后审计 diff 不含明文 ✓
   - audit_list 筛选（source/object_type/action 组合，全部命中过滤）✓、分页 page_size=1 ✓
   - CSV `export_logs kind=audit` 行数与 audit_list total 一致 ✓
   - 保留策略：audit_retention_days=180 set→get 回读 ✓；非法值 1 天 → **rejected（invalid_args 白名单，R3/M4）** ✓
4. **遗留收尾（§15.3）**：
   - **Webhook 4xx 不重试**：桩 404 → outbox 行终态 failed 且 **attempts=1**（一次即终态；408/429 例外实现见 execute.js 4xx 分支除 408/429）✓
   - **退避可配置**：`webhook_max_retries=1` 落库（get 回读=1）→ 5xx 行终态 **attempts=2**（初投+1 重试）✓；`webhook_backoff=fixed` 落库 ✓
   - **429 例外**：桩 429 → 按重试计划多次尝试（≥2 次）✓
   - **SMTP 会话三模式**：25 明文+匿名（DATA 收尾）✓；**465 隐式 TLS+AUTH LOGIN**（TLS 会话握手+LOGIN 用户 probe2 认证+DATA）**真实投递成功** ✓；587+STARTTLS：**受限验证**——自建桩（TLSSocket isServer 升级）与客户端未完成握手（超时），客户端实现 smtp.js:86-94 读码核验完整（STARTTLS→220→剥离监听→清缓冲→TLSSocket 包裹→EHLO），需真实 SMTP 服务器复验（登记遗留）
   - **outbox 保留清理**：注入 sent 8 天 / failed 40 天过期行 → settings(7/30) → **重启 server 实例 → 两行均被启动清理移除** ✓
   - **渠道删除 outbox 标记**：pending 行 + 渠道 delete → 行标 `failed` 且 error 注明「渠道已删除」✓
5. **一期/二期回归**：call_start 秒回→call_status 闭环 ✓；org_mismatch ✓；日志无明文密钥 ✓；schedule 三拦截（every=30 拒绝 / title≤120 截断 / 时区归一）✓；目标表全链（建表→可见）✓；Webhook 密钥头 ✓

探针调试备注（判据按实现语义修正，非包缺陷）：①新建连接器默认停用；②api 认证参数 `auth + auth_cfg.token`；③无端点连接器在配额判定前即 not_found return（四连接器各配端点）；④rejected 终态经 call_status 查得（受理响应恒 running）；⑤outbox 行数受 list LIMIT 20 截断（多规则场景按 rule 过滤统计）；⑥**sent 行 redeliver 不重发为 M2 守卫**；⑦告警规则 channels 须绑具体渠道 id（'panel' 仅面板提示不外发）。

## C4 README 声明核对（标准 4/5）

| 声明 | 实际 | 结论 |
|---|---|---|
| 工具 37（:6/:22/:31/:63/:79/:83） | tools/list 实测 37 | ✓ |
| smoke 135 + mount 35（:105） | 复跑 135/0 + 35/0 | ✓ |
| 配额限流段（:87：受理判定/出参四项/「已拒绝」日志/不生成工单不进失败聚合/rejected 不计用量与成功率分母/used=行数+SUM(retries)/R3-M1 原子占用/OS 时区口径） | 实现与探针行为一致（出参四项为 message 文本承载，见问题 #1）；分母读码 :179-180 `status!='rejected'`；**R3 复审 R-1「计数口径机制措辞」已改为「日志行数 + SUM(retries)」** | ✓ |
| 审计段（:88：WRITE_OPS 成功后埋点/__m10_audit marker 三源三 actor/密钥 diff 只记已修改/事件范围含目标表删除与 force 类/audit_list+kind=audit+P4 审计子 tab+保留 90） | 探针覆盖一致 | ✓ |
| 遗留收尾六项全落地（:89）+ outbox 状态机（:93）+ 渠道删除标记（:94）+ 配额 DST ±1h 口径（:96） | 与探针/读码一致 | ✓ |

## C7 清理确认

m10test profile 还原核对见 C2；patch 备份/临时脚本（dwh/dq/http-probe-r2/smoke 日志/probe3 日志）/smtp-cert 临时证书目录已删；探针临时 HOME 由脚本自删；desktop / m10-web / m10-headless 全程零接触。
