import fs from 'node:fs';
let s = fs.readFileSync('scripts/client-mount-test.mjs', 'utf8');
const NL = String.fromCharCode(10);
const lines = s.split(NL);
const start = lines.findIndex(l => l.includes('R6：桌面态降级——DB 为 00-head 兜底空结构'));
if (start < 0) { console.log('start miss'); process.exit(1); }
const endMarker = 'R8-sec：token 注入经 webServer 上下文订阅 + {global:true} 全局兜底';
let end = -1;
for (let i = start; i < lines.length; i++) if (lines[i].includes(endMarker)) { end = i; break; }
if (end < 0) { console.log('end miss'); process.exit(1); }
const q = JSON.stringify;
const clean = [
  '  // R6：桌面态降级——DB 为 00-head 兜底空结构（首屏接口失败场景）时切 API 视图正常降级渲染',
  '  vm.runInContext(' + q('window.DB = { api: [], mcp: [], tasks: [], tickets: [], rules: [], settings: {}, orgs: [], tables: [] };') + ', sandboxWindow);',
  '  vm.runInContext(' + q('APP.goto("api")') + ', sandboxWindow);',
  '  await flush();',
  '  var apiLatest = vm.runInContext(' + q('(function(el){ var kids = el && el.children || []; var last = kids[kids.length - 1]; return last && last.getText ? last.getText() : ""; })(document.getElementById("panel-main"))') + ', sandboxWindow);',
  '  assert(!!apiLatest && !apiLatest.includes(' + q('Cannot read') + ') && !apiLatest.includes(' + q("reading 'api'") + '),',
  '    ' + q('R6：DB 空结构兜底下 API 视图最新子树降级渲染（无 Uncaught TypeError，规避累积伪影）') + ');',
  '  // R8-sec（0.4.0 安全版）：token 唯一凭证——cookie 凭证分支已撤销（防 CSRF/本地越权），判定顺序固化',
  '  const glueWebSrc = fs.readFileSync(path.join(pluginRoot, ' + q('glue-src') + ', ' + q('web.js') + '), ' + q('utf8') + ');',
  '  assert(glueWebSrc.includes(' + q('if (!checkToken(req, token)) {') + '), ' + q('R8-sec：token 判定先行') + ');',
  '  assert(!glueWebSrc.includes(' + q('hasHostSession') + ') && !glueWebSrc.includes(' + q("startsWith('dsh-auth-')") + '), ' + q('R8-sec：cookie 凭证分支已撤销（不残留）') + ');',
  '  assert(glueWebSrc.includes(' + q('{ global: true }') + ') && glueWebSrc.includes(' + q("ctx.inject?.(['webServer']") + '), ' + q('R8-sec：token 注入经 webServer 上下文订阅 + {global:true} 全局兜底') + ');',
  '  // ══ R10 时序断言（0.4.2）：401 重载窗口 / 成功响应不触时间戳 / storage 异常 / inject dispose 守卫 ══',
  '  // 测试台：真实 window.execTool 调用（api() 闭包经 window 暴露），sessionStorage/location 为可控 stub。',
  '  vm.runInContext([',
  '    ' + q('window.__tss = { store: {}, fail: false };'),
  '    ' + q('window.sessionStorage = { getItem: function (k) { if (window.__tss.fail) throw new Error("simulated: storage unavailable"); return (k in window.__tss.store) ? window.__tss.store[k] : null; }, setItem: function (k, v) { if (window.__tss.fail) throw new Error("simulated: storage unavailable"); window.__tss.store[k] = String(v); }, clear: function () { window.__tss.store = {}; } };'),
  '    ' + q('window.location = { reload: function () { window.__testReloads = (window.__testReloads || 0) + 1; } };'),
  '    ' + q('window.__testReloads = 0;'),
  '  ].join("\\n"), sandboxWindow);',
  '  var getReloads = function () { return Number(vm.runInContext("window.__testReloads || 0", sandboxWindow)); };',
  '  var getKey = function () { return vm.runInContext("window.__tss.store[\\"m10-401-reloaded-at\\"] || null", sandboxWindow); };',
  '  // R10-A：成功（200）响应调用 api() 后，m10-401-reloaded-at 不被写入/更新（0.4.1 缺陷：判定在 .then 顶层必写入——此断言旧代码必红）',
  '  OP_STUBS.dashboard_stats = DASH; // 200 响应',
  '  vm.runInContext(' + q('window.__tss.clear(); window.__testReloads = 0;') + ', sandboxWindow);',
  '  execDash("__lastErr");',
  '  await flush();',
  '  var tsAfter200 = getKey();',
  '  var rlAfter200 = getReloads();',
  '  assert(tsAfter200 === null && rlAfter200 === 0, ' + q('R10-A：成功响应不触碰 401 重载时间戳（未写入且不 reload）') + ', "ts=" + tsAfter200 + " rl=" + rlAfter200);',
  '  // R10-B：401 窗口逻辑——首次放行重载、窗口内二次不重载且文案为「请手动强刷」',
  '  const prevFetch = sandboxWindow.fetch;',
  '  sandboxWindow.fetch = function () { return Promise.resolve({ status: 401, json: function () { return Promise.resolve({ ok: false, error: { code: "unauthorized", message: "stale" } }); } }); };',
  '  vm.runInContext(' + q('window.__tss.clear(); window.__testReloads = 0;') + ', sandboxWindow);',
  '  var errB1 = "";',
  '  vm.runInContext(' + q('window.execTool("dashboard_stats", { org_id: "org_default" }).catch(function (e) { errB1 = e && e.message; })') + ', sandboxWindow);',
  '  await flush();',
  '  var reloads1 = getReloads();',
  '  var tsWritten = getKey() !== null;',
  '  var errB2 = "";',
  '  vm.runInContext(' + q('window.execTool("dashboard_stats", { org_id: "org_default" }).catch(function (e) { errB2 = e && e.message; })') + ', sandboxWindow);',
  '  await flush();',
  '  var reloads2 = getReloads();',
  '  assert(reloads1 === 1 && tsWritten && reloads2 === 1 && errB2.includes(' + q('请手动强刷') + '),',
  '    ' + q('R10-B：401 首次重载放行（reload=1）、窗口内二次不重载且文案「请手动强刷」') + ', "r1=" + reloads1 + " r2=" + reloads2 + " msg=" + errB2);',
  '  // R10-C：sessionStorage 抛异常 → 401 不重载（杜绝无限循环）',
  '  vm.runInContext(' + q('window.__tss.clear(); window.__tss.fail = true; window.__testReloads = 0;') + ', sandboxWindow);',
  '  var errC = "";',
  '  vm.runInContext(' + q('window.execTool("dashboard_stats", { org_id: "org_default" }).catch(function (e) { errC = e && e.message; })') + ', sandboxWindow);',
  '  await flush();',
  '  var reloadsC = getReloads();',
  '  assert(reloadsC === 0 && errC.includes(' + q('手动强刷') + '),',
  '    ' + q('R10-C：storage 异常时 401 不重载（不无限循环）') + ', "r=" + reloadsC + " msg=" + errC);',
  '  vm.runInContext(' + q('window.__tss.fail = false;') + ', sandboxWindow);',
  '  sandboxWindow.fetch = prevFetch;',
  '  // R10-D：inject dispose 守卫（glue-src/web.js 源断言）——dispose 后异步回调不注册监听',
  '  const glueWebSrcR10 = fs.readFileSync(path.join(pluginRoot, ' + q('glue-src') + ', ' + q('web.js') + '), ' + q('utf8') + ');',
  '  const cbIdx = glueWebSrcR10.indexOf(' + q("ctx.inject?.(['webServer'], (webCtx) => {") + ');',
  '  const afterCb = glueWebSrcR10.slice(cbIdx, cbIdx + 400);',
  '  const guardPos = afterCb.indexOf(' + q('if (disposed) return;') + ');',
  '  const regPos = afterCb.indexOf(' + q('disposeInject = webCtx.on') + ');',
  '  assert(guardPos >= 0 && regPos >= 0 && guardPos < regPos,',
  '    ' + q('R10-D：inject 回调 disposed 守卫先于监听注册（dispose 后不注册不泄漏）') + ');',
  '  assert(glueWebSrcR10.indexOf(' + q('disposed = true') + ') >= 0 && glueWebSrcR10.indexOf(' + q('disposed = true') + ') < glueWebSrcR10.indexOf(' + q('disposeInject = null;') + '),',
  '    ' + q('R10-D：disposed 置位先于注入路径（竞态窗口闭合）') + ');',
];
lines.splice(start, end - start + 1, ...clean);
fs.writeFileSync('scripts/client-mount-test.mjs', lines.join(NL));
console.log('region rewritten clean: lines', start + 1, 'to', end + 1, '->', clean.length, 'lines');
