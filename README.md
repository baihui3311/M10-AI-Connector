# M10 AI Connector

DeepSeek Harness（DSH）的**第三方系统统一接入插件**：以配置化方式接入第三方 WebAPI 与 MCP Server，把返回数据经字段映射、校验后写入本机 SQLite（data.db），统一留痕（调用日志 + 6 节点处理链路）与统一排障（异常工单 + 告警渠道 + 重试），并提供 Web 管理面板（六视图、中英双语、多组织、多时区）与 `/connector` 命令族。

- 当前版本：v0.3.4（三期：调用配额限流 + 操作审计 + 遗留收尾；详见 `docs/功能设计稿.md` §15）
- MCP 工具：39 个（API/MCP 连接器、采集任务、调用执行、日志、异常、目标表、告警渠道、宿主对账、审计检索等）
- 架构：glue（cordis 插件，stdio 挂载 + 命令族 + 同源面板路由）→ stdio server（node:sqlite，单写入者）→ client.js 面板（affectUI 视觉语言）

## 简介 / Introduction

大家好，我提交一个个人开发的 DeepSeek Harness 插件：dsh-ai-connector（M10 AI Connector）。

这是一个第三方系统统一接入插件：把各类外部系统（WebAPI 服务与 MCP Server）统一接入 Harness，通过模型工具、斜杠命令和 Web 面板三种方式完成配置、调用、日志与异常处理的全流程。插件使用本地 SQLite（Node 内置 node:sqlite 驱动）保存配置与业务数据，零原生依赖、无需外部数据库，支持离线使用；面板以左侧导航入口内嵌宿主，支持中英双语、多组织与多时区显示。

主要特点：

1. 数据保存在本机（meta.db / data.db），不上传业务数据；密钥只存本地库，日志与审计全程脱敏；
2. 零外部依赖，开箱即用：npm install + build 后一条命令装入宿主 profile；
3. 统一接入 WebAPI 与 MCP：连接器 / 端点 / 工具映射可视化配置，连接测试与 dry_run 试调用，采集任务可绑定宿主定时调度（异步 call_id 轮询约定，规避宿主调用超时）；
4. 完整运营闭环：调用日志（六节点处理链路 / CSV 导出）、异常自动聚合开单与一键重试、告警规则 + Webhook / SMTP 渠道、调用配额限流、操作审计；
5. 面板与模型双入口：六视图 Web 面板（多组织 / 多时区 / 主题切换）+ 9 条 /connector 命令族 + 39 个 MCP 工具，人和模型都能操作；与宿主深度集成（侧栏入口、深链跳转、post-execute 富卡片）。

本项目为个人开发、个人维护，不是 DeepSeek 或其他公司的官方产品，与相关公司不存在隶属或授权关系。

---

Hello everyone, I'd like to submit a personally developed DeepSeek Harness plugin: dsh-ai-connector (M10 AI Connector).

This is a unified integration plugin for third-party systems: it brings external systems of all kinds (WebAPI services and MCP Servers) into the Harness, and lets you handle the full workflow — configuration, invocation, logs, and exception handling — through three channels: model tools, slash commands, and a web panel. The plugin stores its configuration and business data in a local SQLite database (Node's built-in node:sqlite driver), with zero native dependencies, no external database required, and full offline support. The panel is embedded into the host via a sidebar entry, with bilingual Chinese/English UI, multi-organization, and multi-timezone display.

Key highlights:

1. Data stays on your machine (meta.db / data.db) — no business data is uploaded; secrets live only in the local database, and logs and audit records are redacted throughout;
2. Zero external dependencies, works out of the box: after `npm install` and a build, one command installs it into a host profile;
3. Unified integration for WebAPI and MCP: visual configuration for connectors / endpoints / tool mappings, connection testing and `dry_run` trial invocations, and collection tasks that can bind to host-native scheduled dispatch (async `call_id` polling convention, avoiding host invocation timeouts);
4. A complete operations loop: invocation logs (six-stage processing pipeline / CSV export), automatic exception aggregation into tickets with one-click retry, alert rules + Webhook / SMTP channels, invocation quota limiting, and an operation audit trail;
5. Dual entry points for humans and models: a six-view web panel (multi-organization / multi-timezone / theme switching) + 9 `/connector` slash commands + 39 MCP tools — both people and models can operate it; deeply integrated with the host (sidebar entry, deep links, post-execute rich cards).

This project is personally developed and personally maintained. It is not an official product of DeepSeek or any other company, and it has no affiliation with or endorsement from any such company.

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
npm pack               # 出 dsh-ai-connector-0.3.x.tgz（示例 0.3.7）
排障：包内 scripts/diagnose-backend.mjs 可拷到目标机 node 直跑（Node/node:sqlite/已装版本/stdio 探针/数据目录可写性诊断）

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

## 开发约定（发布顺序）

- 版本发布顺序：**先 build、提交构建产物（client.js / dist），再打版本 tag**——tag 必须指向含最新产物的提交（v0.4.0 曾因 tag 先于产物提交指向旧树，已修正）。

## 升级与数据安全

- **数据目录**（0.4.9 起按平台惯例）：Windows `%LOCALAPPDATA%\dsh-ai-connector`、macOS `~/Library/Application Support/dsh-ai-connector`、Linux `$XDG_DATA_HOME/dsh-ai-connector`（回退 `~/.local/share/dsh-ai-connector`）（meta.db 配置与审计 / data.db 业务数据 / exports 导出）；可用环境变量 `AI_CONNECTOR_HOME` 整体迁移（跨平台优先）；卸载插件**不删除**数据目录。
- **升级保证（硬性）**：迭代升级**只迁移字段、绝不替换或清空数据库**——schema 变更走 `src/store.ts` 的版本化迁移数组（PRAGMA user_version 显式版本管理），启动时按版本顺序逐级执行、每步幂等、步骤级落盘（中断可续迁）、失败即启动失败并给出清晰错误（不允许半迁移静默继续）。代码注释与 `src/store.ts` R9 约定：所有未来结构变更必须走迁移数组。
- **防回归**：`scripts/upgrade-test.mjs`（随 `npm run smoke` 链执行）以 v0.3.3 形状旧库 + 样本数据模拟升级，断言数据全保留、新列默认值正确、新结构就位、user_version 落位、重复打开幂等。
- **降级边界**：旧版本插件打开新库文件——新增列对旧代码透明（不丢数据，但新列/新表不可见）；若数据库 schema 版本高于当前插件，启动会明确报错阻止（防止旧代码写入新库），升级插件即可继续。
- **演示数据**：`scripts/demo-seed.mjs` 幂等写入演示连接器与近 7 天日志，不含任何清库逻辑。

## 安全要点

- **面板鉴权（0.5.1 双通道 cookie 凭证，安全评审 Option A + 真实桌面实证）**：① **capability token** 为第一凭证（每次宿主启动随机轮换、经宿主 index 注入下发；index-inject 监听在 webServer 上下文订阅并带 Cordis `{ global: true }` 全局兜底，渲染不依赖 HTML 缓存）——有效 token 不限 Origin 放行。② 无 token 时按 **Origin ∈ 信任集合**（`dsh-app://` 桌面形态白名单 / glue 同源 / 无 Origin 的桌面壳转发路径）前提走 **cookie 双通道**：通道 a = 宿主精确名 `dsh-auth-<base64url(sha256(authority))>`（HTTP 形态宿主）；通道 b = 桌面壳会话凭据 `dsh-desktop-session`（桌面壳转发链附加的固定名 cookie）交宿主 `ConnectionAuthentication.authenticate` **亲验凭据值**——值由宿主裁定，伪造 cookie 种植即便过了名字关也过不了值验证。修复桌面版面板 403：桌面态页面注入走 IPC boot 通道（capability token 到不了页面）且桌面壳转发附加的是 dsh-desktop-session 而非 dsh-auth-<hash>，0.5.0 精确名路径在桌面链路匹配不上。判定顺序：token → 信任 Origin 前提下 cookie 双通道 → 同源 401 → 其余 403。**与 0.3.7 被否决形态的区别**：精确名/宿主亲验（非 `dsh-auth-*` 宽松前缀不验签）+ Origin 信任集合——本机其他端口页面种的任意名/伪造名 cookie 因 Origin 非白名单被 403，CSRF 向量保持关闭。**残余风险（如实声明）**：通道 a 的 cookie 值不验签（通道 b 由宿主亲验），无 Origin 的本机进程（curl 类）持有效凭据 cookie 可调用面板 API——与宿主 webServer 既有暴露面一致。收到 401 时面板自动绕缓存重载一次（sessionStorage 一次性标记防循环）。

密钥只存本机 meta.db（出参脱敏、禁走环境变量）；面板同源路由 + capability token + op 白名单；审计来源标注为运营归因字段、非安全边界；SMTP 支持 STARTTLS/TLS，默认明文端口建议内网使用。完整声明见 `plugin/README.md`。
