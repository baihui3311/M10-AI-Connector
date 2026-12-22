/* build：tsc 编译 src → dist（.ts→.js 重写）；主体 bundle → dist/server.main.mjs；
   薄入口（node:sqlite 守卫）→ dist/server.mjs；glue-src → dist/glue；拼接 client.js；preset.md 单源生成 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as esbuild } from 'esbuild';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sh = (cmd) => { execSync(cmd, { cwd: root, stdio: 'inherit' }); };

// 1) tsc：src/**/*.ts → dist/**/*.js（rewriteRelativeImportExtensions）
sh('npx tsc -p tsconfig.json');

// 2) 主体：dist/server.js 经 esbuild 内联 SDK → dist/server.main.mjs（R12/0.4.4：dependencies 为空的市场硬条件）
const serverJs = path.join(root, 'dist', 'server.js');
const serverMainMjs = path.join(root, 'dist', 'server.main.mjs');
await esbuild({
  entryPoints: [serverJs],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: serverMainMjs,
  external: ['@deepseek-ai/*'],
  legalComments: 'none',
  logLevel: 'info',
});
fs.rmSync(serverJs, { force: true });
console.log('[build] server.main.mjs bundled (SDK inlined)');

// 3) 薄入口：scripts/server-thin-entry.mjs → dist/server.mjs（R12/0.4.4 P1/P2）——
//    builtinModules 清单判定 node:sqlite 可用性（不触发内置模块解析；DSH_FAKE_OLD_NODE=1 为测试钩子），
//    旧 Node 先得到可读中文提示并 exit(1)，可用时动态 import('./server.main.mjs')。
//    glue 的 stdio 挂载路径（dist/server.mjs）不变。顺序必须在主体 bundle 之后（覆盖占位文件）。
const serverMjs = path.join(root, 'dist', 'server.mjs');
const thinEntrySrc = path.join(root, 'scripts', 'server-thin-entry.mjs');
fs.cpSync(thinEntrySrc, serverMjs);
console.log('[build] server.mjs thin entry installed (node:sqlite guarded)');

// 4) glue（纯 JS，无宿主类型依赖）：glue-src → dist/glue
const glueOut = path.join(root, 'dist', 'glue');
fs.rmSync(glueOut, { recursive: true, force: true });
fs.mkdirSync(glueOut, { recursive: true });
for (const f of fs.readdirSync(path.join(root, 'glue-src'))) {
  fs.copyFileSync(path.join(root, 'glue-src', f), path.join(glueOut, f));
}

// 5) client.js：client-src 分段拼接（i18n → ui 基建 → 视图 → 壳；css 内联注入）。分段齐备才产出。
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

// 6) preset.md：从 dist/preset.js（PRESET_TEXT，单一源）自动生成——消除 src/preset.ts 与 preset.md 手工副本漂移（R5 收口）
const { PRESET_TEXT } = await import(pathToFileURL(path.join(root, 'dist', 'preset.js')).href);
const presetHeader = '# preset · M10 AI Connector 接入助手引导（自动生成）\n\n'
  + '> English key points: configure third-party WebAPI / MCP connectors, map and validate responses into local SQLite, unified logs & exception tickets. Follow the standard flows below; call `schedule_create` (host-native) with `host_schedule_request` **verbatim**; destructive actions require `ask_user_question`; never echo secrets; ask the user for `org_id` when multiple organizations are enabled and unspecified.\n\n'
  + '> 本文件由 build 从 `src/preset.ts`（PRESET_TEXT）自动生成，**勿手改**；实际注入经 `initialize` 返回的 `instructions` 字段（与本文件同源）。新增能力请先改 `src/preset.ts` 再重新 build。\n\n';
fs.writeFileSync(path.join(root, 'preset.md'), presetHeader + PRESET_TEXT.trimEnd() + '\n');
console.log('[build] preset.md generated from dist/preset.js (single source)');

console.log('[build] done');
