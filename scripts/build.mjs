/* build：tsc 编译 src → dist（.ts→.js 重写）；dist/server.js → dist/server.mjs；glue-src → dist/glue；拼接 client.js */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sh = (cmd) => { execSync(cmd, { cwd: root, stdio: 'inherit' }); };

// 1) tsc：src/**/*.ts → dist/**/*.js（rewriteRelativeImportExtensions）
sh('npx tsc -p tsconfig.json');

// 2) server 入口改名为 dist/server.mjs（exports ./server 固定指向）
const serverJs = path.join(root, 'dist', 'server.js');
const serverMjs = path.join(root, 'dist', 'server.mjs');
fs.copyFileSync(serverJs, serverMjs);
fs.rmSync(serverJs, { force: true });

// 2b) esbuild 打包：把 @modelcontextprotocol/sdk 等运行时依赖内联进 server.mjs，使 dependencies 为空（市场硬条件）
const serverBundleTmp = serverMjs + '.bundled.mjs';
await esbuild({
  entryPoints: [serverMjs],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: [
    "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
    "// R11 fail-fast：Node < 22.5 无内置 node:sqlite，静态 import 阶段即崩（裸 ERR_UNKNOWN_BUILTIN_MODULE）——",
    "// 在任何 import 之前给出可读指引（esbuild banner 位于全部 import 语句之前，必然先执行）。",
    "(function () {",
    "  try { require('node:sqlite'); } catch (e) {",
    "    console.error('[dsh-ai-connector] 本插件需要 Node ≥ 22.5（内置 node:sqlite 模块），当前 Node ' + process.versions.node + '。');",
    "    console.error('[dsh-ai-connector] 请升级 Node（https://nodejs.org）或使用 DSH 宿主自带 runtime 后重启宿主。');",
    "    process.exit(1);",
    "  }",
    "})();",
  ].join('\n') },
  outfile: serverBundleTmp,
  external: ['@deepseek-ai/*'],
  legalComments: 'none',
  logLevel: 'info',
});
fs.rmSync(serverMjs, { force: true });
fs.renameSync(serverBundleTmp, serverMjs);
console.log('[build] server.mjs bundled (SDK inlined)');

// 3) glue（纯 JS，无宿主类型依赖）：glue-src → dist/glue
const glueOut = path.join(root, 'dist', 'glue');
fs.rmSync(glueOut, { recursive: true, force: true });
fs.mkdirSync(glueOut, { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'glue-src'))) {
  fs.copyFileSync(path.join(root, 'glue-src', f), path.join(glueOut, f));
}

// 4) client.js：client-src 分段拼接（i18n → ui 基建 → 视图 → 壳；css 内联注入）。分段齐备才产出。
const partFiles = fs.readdirSync(path.join(root, 'client-src')).filter(f => f.endsWith('.js')).sort();
if (partFiles.length) {
  const order = ['00-head.js', '10-css.js', '20-i18n.js', '30-ui.js', '40-views-overview.js', '41-views-connectors.js',
    '42-views-logs.js', '43-views-exceptions.js', '44-views-settings.js', '50-app.js'];
  const out = order.filter(f => fs.existsSync(path.join(root, 'client-src', f)))
    .map(p => `/* ======== ${p} ======== */\n` + fs.readFileSync(path.join(root, 'client-src', p), 'utf8'))
    .concat(partFiles.filter(f => !order.includes(f)).map(p => `/* ======== ${p} ======== */\n` + fs.readFileSync(path.join(root, 'client-src', p), 'utf8')))
    .join('\n');
  fs.writeFileSync(path.join(root, 'client.js'), out);
  console.log('[build] client.js assembled:', partFiles.length, 'segments');
} else {
  console.warn('[build] client-src 为空，跳过 client.js（先跑 server/glue 冒烟）');
}

// 5) preset.md：从 dist/preset.js（PRESET_TEXT，单一源）自动生成——消除 src/preset.ts 与 preset.md 手工副本漂移（R5 收口）
const { PRESET_TEXT } = await import(pathToFileURL(path.join(root, 'dist', 'preset.js')).href);
const presetHeader = '# preset · M10 AI Connector 接入助手引导（自动生成）\n\n'
  + '> English key points: configure third-party WebAPI / MCP connectors, map and validate responses into local SQLite, unified logs & exception tickets. Follow the standard flows below; call `schedule_create` (host-native) with `host_schedule_request` **verbatim**; destructive actions require `ask_user_question`; never echo secrets; ask the user for `org_id` when multiple organizations are enabled and unspecified.\n\n'
  + '> 本文件由 build 从 `src/preset.ts`（PRESET_TEXT）自动生成，**勿手改**；实际注入经 `initialize` 返回的 `instructions` 字段（与本文件同源）。新增能力请先改 `src/preset.ts` 再重新 build。\n\n';
fs.writeFileSync(path.join(root, 'preset.md'), presetHeader + PRESET_TEXT.trimEnd() + '\n');
console.log('[build] preset.md generated from dist/preset.js (single source)');

console.log('[build] done');
