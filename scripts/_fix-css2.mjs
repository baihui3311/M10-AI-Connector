import fs from 'node:fs';
let s = fs.readFileSync('client-src/10-css.js', 'utf8');
const NL = String.fromCharCode(10);
// 1) 字符串字面量内的真换行还原为 \n 转义（本文件应为单行长字符串）
const a = s.indexOf('"');
const b = s.lastIndexOf('"');
if (a >= 0 && b > a) {
  const body = s.slice(a + 1, b);
  const fixed = body.split(/\r?\n[ \t]*/).join('\\n');
  s = s.slice(0, a + 1) + fixed + s.slice(b);
  console.log('newlines restored:', (body.match(/\r?\n/g) || []).length, '->', (fixed.match(/\r?\n/g) || []).length);
}
// 2) 删除 knav 区尾部重复的 .knav__actions 规则（align-items:center + 无 nowrap，会覆盖单行修复）
const dup = '.knav__actions { display: flex; align-items: center; gap: 8px; flex: none; margin-left: auto; }';
if (s.includes(dup)) { s = s.split(dup).join(''); console.log('duplicate .knav__actions rule removed'); }
else console.log('duplicate rule not found (already clean)');
fs.writeFileSync('client-src/10-css.js', s);
