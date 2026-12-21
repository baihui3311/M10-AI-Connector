# 更新日志 / Changelog

本文件遵循 Keep a Changelog 与语义化版本（SemVer）。

## v0.3.5 - 2026-12-21

### Fixed（P1 阻断级）
- 版本回显修复：`initialize` serverInfo 与 `plugin_settings` / `dashboard_stats` 出参的 `version` 此前硬编码为上一版（0.3.4 包对外报 0.3.3）。新增 `src/version.ts` 运行时读取包内 package.json 作为单一来源，`src/server.ts` / `src/tools.ts` ×2 / `src/upstream.ts`（0.1.0 装饰性标识）全部改引 `VERSION`；`npm run smoke` 与 client-mount-test 均改为断言 `version === package.json.version`，焊死漂移。

### Changed（P2）
- npm `files` 收窄为 `["dist/server.mjs","dist/glue","cordis.patch.yml","preset.md","README.md","client.js","CHANGELOG.md"]`：tsc 中间产物（tools.js/execute.js/store.js 等，携带无解 `@modelcontextprotocol/sdk` 裸依赖且正常路径不可达）不再随包发出；运行入口 `./server`（esbuild 内联 SDK）与 `.`（glue）不受影响。新增 `scripts/strict-pkg-check.mjs` 发布闸门（files 白名单/中间产物泄漏/重复键/CHANGELOG 条目核验）。

### Docs（P3）
- `docs/plugin-README.md` 安装示例版本号同步（0.3.3.tgz → 0.3.5.tgz）；本 CHANGELOG 随包发出（加入 files）。

## v0.3.4 - 2026-12-21

### Changed
- 仓库布局：插件包由 `plugin/` 子目录平铺至仓库根，满足 DSH 市场「仓库根 = 插件包」硬条件，支持贴 GitHub 地址安装。
- 构建：`scripts/build.mjs` 新增 esbuild 打包步骤，将运行时依赖 `@modelcontextprotocol/sdk` 内联进 `dist/server.mjs`（`@deepseek-ai/*` 与 Node 内置保持 external，并注入 `createRequire` banner 兼容 CJS 动态 require）；`dependencies` 清空，`@modelcontextprotocol/sdk` 移至 `devDependencies`。
- 固化 `repository` 字段与 `private: false`（v0.3.3 已加，本版随平铺保留）。

### Tests
- `npm run smoke` 全绿：336 通过 / 0 失败（含 client-mount-test）。
