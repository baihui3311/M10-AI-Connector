import fs from 'node:fs';
// 1) strict EXPECT_FILES 补 diagnose-backend.mjs
let sc = fs.readFileSync('scripts/strict-pkg-check.mjs', 'utf8');
const oldA = "const EXPECT_FILES = ['dist/server.mjs', 'dist/server.main.mjs', 'dist/glue', 'cordis.patch.yml', 'preset.md', 'README.md', 'client.js', 'CHANGELOG.md'];";
if (sc.includes(oldA)) {
  sc = sc.split(oldA).join("const EXPECT_FILES = ['dist/server.mjs', 'dist/server.main.mjs', 'dist/glue', 'cordis.patch.yml', 'preset.md', 'README.md', 'client.js', 'CHANGELOG.md', 'scripts/diagnose-backend.mjs'];");
  fs.writeFileSync('scripts/strict-pkg-check.mjs', sc);
  console.log('strict EXPECT_FILES updated');
} else console.log('strict EXPECT already has diagnose');
// 2) CHANGELOG v0.4.4 条目
let c = fs.readFileSync('CHANGELOG.md', 'utf8');
if (!c.includes('v0.4.4')) {
  const e44 = [
    '## v0.4.4 - 2026-12-23',
    '',
    '### Fixed（P1/P2：fail-fast banner 在 ESM 链接阶段实际不可达）',
    '- **入口薄封装**：`dist/server.mjs` 改为薄入口——`builtinModules` 清单判定 node:sqlite 可用性（不触发内置模块解析；`DSH_FAKE_OLD_NODE=1` 为测试钩子），缺失时输出友好中文提示（含当前 Node 版本与升级指引）并 exit(1)；可用时 `await import("./server.main.mjs")` 动态加载主体（主体 bundle 保持 SDK 内联现状）。0.4.3 的 banner 方案在 ESM 静态 import 链接阶段不可达（评审对照实验实证），本版真正可达；glue 的 stdio 挂载路径（dist/server.mjs）不变。',
    '',
    '### Added（P3-a）',
    '- `scripts/diagnose-backend.mjs` 加入 npm files 白名单（零依赖可安全随包发）——目标机拷出即跑：Node/node:sqlite/已装版本与路径/安装副本 stdio 探针（含与不含 __m10_audit）/数据目录可写性/人读结论；README 快速开始补排障指引。',
    '',
    '### Process（P3-b）',
    '- 补打 tag `v0.4.3 → fbe312ca`（历史补齐，不影响已发布 npm 包）。',
    '',
    '## v0.4.3 - 2026-12-22',
  ].join(NL);
  c = c.replace('## v0.4.3 - 2026-12-22', e44 + NL);
  fs.writeFileSync('CHANGELOG.md', c);
  console.log('CHANGELOG v0.4.4 added');
} else console.log('CHANGELOG already');
