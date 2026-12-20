# M10 AI Connector

DeepSeek Harness（DSH）的**第三方系统统一接入插件**：以配置化方式接入第三方 WebAPI 与 MCP Server，把返回数据经字段映射、校验后写入本机 SQLite（data.db），统一留痕（调用日志 + 6 节点处理链路）与统一排障（异常工单 + 告警渠道 + 重试），并提供 Web 管理面板（六视图、中英双语、多组织、多时区）与 `/connector` 命令族。

- 当前版本：v0.3.3（三期：调用配额限流 + 操作审计 + 遗留收尾；详见 `docs/功能设计稿.md` §15）
- MCP 工具：39 个（API/MCP 连接器、采集任务、调用执行、日志、异常、目标表、告警渠道、宿主对账、审计检索等）
- 架构：glue（cordis 插件，stdio 挂载 + 命令族 + 同源面板路由）→ stdio server（node:sqlite，单写入者）→ client.js 面板（affectUI 视觉语言）

## 目录结构

```
docs/                  设计稿（功能/界面 v2.3）、宿主对接确认报告、三轮代码评审（code-review-r1~r3）
                       与验收记录（acceptance-r1~r3 及证据目录、测试报告）
plugin/                DSH 插件包（可构建/安装）
  ├─ src/              stdio server TypeScript 源（node:sqlite / 执行引擎 / 39 工具 / SMTP 客户端）
  ├─ glue-src/         glue 层（同源路由 + capability token + 命令族 + 文本卡）
  ├─ client-src/       面板分段源（affectUI 组件 + i18n 双语 + 六视图）
  ├─ scripts/          build.mjs / smoke.mjs / client-mount-test.mjs / demo-seed.mjs
  ├─ dist/             构建产物（server.mjs / glue / 编译 JS）
  └─ preset.md         MCP instructions（build 从 src/preset.ts 自动生成，勿手改）
prototype/             界面静态原型（HTML）
prototype-affectui/    affectUI 组件语言版静态原型（HTML）
```

> `affectui-ref/`（KevinUI affectUI 组件镜像源码）为第三方版权材料，**不入库**；本地开发时置于工作区根目录供视觉对照。

## 快速开始

```bash
cd plugin
npm install
npm run build          # tsc 编译 + glue 拷贝 + client.js 拼接 + preset.md 生成
npm run smoke          # MCP stdio 冒烟（136 断言）+ 面板挂载冒烟（49 断言）
npm pack               # 出 dsh-ai-connector-0.3.x.tgz

# 安装到 DSH profile（宿主 CLI）
dsh plugin --profile <p> add ./dsh-ai-connector-0.3.x.tgz
dsh --profile <p>      # 启动宿主，侧栏出现 AI Connector（order 56）
```

演示数据（可选）：停止宿主后运行 `node scripts/demo-seed.mjs`（幂等，可 `--home=<路径>` 指定数据目录），写入 10 个演示连接器、采集任务、工单、告警规则与近 7 天调用日志，再启动宿主即可预览面板。

## 文档索引

- `docs/功能设计稿.md`（v2.3）——功能定义：一期接入/工单/日志、二期目标表/告警渠道/对账、三期配额限流（§15.1）/操作审计（§15.2）/遗留收尾（§15.3）
- `docs/界面设计稿.md`（v2.3）——面板六视图界面规范
- `docs/宿主对接确认报告.md`——宿主集成 tech spike 结论（stdio 挂载、schedule 契约、密钥环境 scrub 等）
- `docs/code-review-r1~r3.md`——三轮代码评审阻断清单
- `docs/acceptance-r1~r3.md`（+ 证据目录）——三轮验收记录与实证
- `docs/test-report*.md`——冒烟/面板测试报告
- `plugin/README.md`——插件包构建/安装/能力清单与遗留说明

## 安全要点

密钥只存本机 meta.db（出参脱敏、禁走环境变量）；面板同源路由 + capability token + op 白名单；审计来源标注为运营归因字段、非安全边界；SMTP 支持 STARTTLS/TLS，默认明文端口建议内网使用。完整声明见 `plugin/README.md`。
