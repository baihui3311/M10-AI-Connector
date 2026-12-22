/* strict-pkg-check：npm 包白名单与完整性核验（0.3.5 P2 起为发布闸门）
   检查：files 白名单与 P2 收窄方案一致、包内无 tsc 中间产物（tools.js 等）、CHANGELOG.md 在 files、
   package.json 无重复键、files 无重复项、name 一致。用法：node scripts/strict-pkg-check.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
let failed = 0;
const ok = (cond, name, extra) => { if (cond) console.log('  ✓', name); else { failed++; console.error('  ✗', name, extra ?? ''); } };

/* 1) files 白名单（P2 收窄方案） */
const EXPECT_FILES = ['dist/server.mjs', 'dist/server.main.mjs', 'dist/glue', 'cordis.patch.yml', 'preset.md', 'README.md', 'client.js', 'CHANGELOG.md', 'scripts/diagnose-backend.mjs'];
ok(JSON.stringify(pkg.files) === JSON.stringify(EXPECT_FILES), 'files 白名单与 P2 收窄方案一致', JSON.stringify(pkg.files));

/* 2) files 无重复项 */
const uniq = new Set(pkg.files);
ok(uniq.size === pkg.files.length, 'files 无重复项');

/* 3) 白名单每项在仓库存在 */
for (const f of EXPECT_FILES) ok(fs.existsSync(path.join(root, f)), `白名单项存在：${f}`);

/* 4) 包内不再有 tsc 中间产物（P2：tools.js 等不得出现在 files 覆盖范围） */
const intermediates = ['dist/tools.js', 'dist/execute.js', 'dist/store.js', 'dist/http.js', 'dist/smtp.js', 'dist/tz.js', 'dist/util.js', 'dist/common.js', 'dist/preset.js', 'dist/upstream.js', 'dist/upstream.session.js', 'dist/version.js', 'dist/server.js'];
const leaked = intermediates.filter(f => pkg.files.some(entry => {
  // dist 通配语义：files 只列 dist/server.mjs 与 dist/glue，中间产物不在其中
  return entry === 'dist' || entry === f.replace('/server.mjs', '').replace('.js', '');
}));
ok(leaked.length === 0, 'files 不覆盖 tsc 中间产物（tools.js/execute.js 等不随包发出）', JSON.stringify(leaked));
for (const f of intermediates) {
  if (f === 'dist/server.js') continue; // tsc 临时文件，build 后改名，不存在
  const p = path.join(root, f);
  if (fs.existsSync(p)) console.log('  · 本地中间产物（不发包）：', f);
}

/* 5) package.json 无重复键（原始文本级检测） */
const raw = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
const keyCounts = {};
for (const m of raw.matchAll(/^\s{2}"([^"]+)":/gm)) keyCounts[m[1]] = (keyCounts[m[1]] || 0) + 1;
const dupKeys = Object.entries(keyCounts).filter(([, n]) => n > 1).map(([k]) => k);
ok(dupKeys.length === 0, 'package.json 顶层无重复键', JSON.stringify(dupKeys));

/* 6) name/version 与发布语义一致 */
ok(pkg.name === 'dsh-ai-connector', 'name = dsh-ai-connector');
ok(/^\d+\.\d+\.\d+$/.test(pkg.version), 'version 语义化（' + pkg.version + '）');
ok(!raw.includes('"0.3.3"') && !raw.includes('"0.3.4"'), 'package.json 不残留旧版本号字面');

/* 7) CHANGELOG.md 存在且含当前版本条目（P3） */
const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
ok(changelog.includes(pkg.version), 'CHANGELOG.md 含当前版本 ' + pkg.version + ' 条目');

console.log(failed === 0 ? `\nstrict-pkg-check：全部通过` : `\nstrict-pkg-check：${failed} 项失败`);
process.exit(failed ? 1 : 0);
