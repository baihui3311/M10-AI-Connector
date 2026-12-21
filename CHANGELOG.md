# 更新日志 / Changelog

本文件遵循 Keep a Changelog 与语义化版本（SemVer）。

## v0.3.4 - 2026-12-21

### Changed
- 仓库布局：插件包由 `plugin/` 子目录平铺至仓库根，满足 DSH 市场「仓库根 = 插件包」硬条件，支持贴 GitHub 地址安装。
- 构建：`scripts/build.mjs` 新增 esbuild 打包步骤，将运行时依赖 `@modelcontextprotocol/sdk` 内联进 `dist/server.mjs`（`@deepseek-ai/*` 与 Node 内置保持 external，并注入 `createRequire` banner 兼容 CJS 动态 require）；`dependencies` 清空，`@modelcontextprotocol/sdk` 移至 `devDependencies`。
- 固化 `repository` 字段与 `private: false`（v0.3.3 已加，本版随平铺保留）。

### Tests
- `npm run smoke` 全绿：336 通过 / 0 失败（含 client-mount-test）。
