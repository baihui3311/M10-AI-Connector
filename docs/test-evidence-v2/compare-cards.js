// 验收辅助脚本：逐字比对界面稿 §9.2 三张示例卡与 cards.js C.EXAMPLES
// 用法：node docs/test-evidence-v2/compare-cards.js（从仓库根运行）
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const doc = fs.readFileSync(path.join(root, 'docs/界面设计稿.md'), 'utf8');
const blocks = [...doc.matchAll(/```\n([🔌📡🛠][\s\S]*?)```/g)].map(m => m[1].trim());

// 在沙箱中执行 cards.js 的 EXAMPLES 定义段（纯数据，无副作用）
const src = fs.readFileSync(path.join(root, 'prototype/assets/cards.js'), 'utf8');
const start = src.indexOf('EXAMPLES');
const arrStart = src.indexOf('[', start);
// 找到与 [ 匹配的 ]
let depth = 0, end = -1;
for (let i = arrStart; i < src.length; i++) {
  if (src[i] === '[') depth++;
  else if (src[i] === ']') { depth--; if (depth === 0) { end = i; break; } }
}
const arrSrc = src.slice(arrStart, end + 1);
const EXAMPLES = eval(arrSrc);

console.log('doc blocks:', blocks.length, '| impl examples:', EXAMPLES.length);
let allPass = true;
for (let i = 0; i < 3; i++) {
  const impl = String(EXAMPLES[i].text).trim();
  const ok = blocks[i] === impl;
  if (!ok) allPass = false;
  console.log('card', i + 1, ok ? 'IDENTICAL ✓' : 'DIFF ✗');
  if (!ok) {
    console.log('DOC :', JSON.stringify(blocks[i]));
    console.log('IMPL:', JSON.stringify(impl));
  }
}
console.log(allPass ? 'ALL THREE VERBATIM MATCH' : 'MISMATCH FOUND');