/* client-mount-test：Fake DOM 面板挂载实质冒烟（v0.3.0 三期回归）
   覆盖：applyTheme、__AUI_MOUNT__ 真实调用路径、六视图真实渲染计数（H3）、
   settings 三卡 DOM 存在（H2）、目标表卡初始渲染链（R3/N1）、
   i18n zh/en 键集一致、P1 配额徽标、P4 审计子 tab、P6 配额/审计卡、
   harness 文本节点伪影修复、DB 镜像初始化（C3）、NS 命名空间挂载（L13） */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';

const pluginRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PKG_VERSION = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'package.json'), 'utf8')).version;
const src = fs.readFileSync(path.join(pluginRoot, 'client.js'), 'utf8');

let passed = 0; let failed = 0;
function assert(cond, name, extra) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${extra ? ' — ' + String(extra).slice(0, 200) : ''}`); }
}

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag || 'div').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.style = {};
    this._attrs = {};
    this._handlers = {};
    this.className = '';
    this.id = '';
    this.textContent = '';
    this.innerHTML = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.rows = 0;
  }
  get classList() {
    const self = this;
    return {
      _set: new Set(String(self.className || '').split(/\s+/).filter(Boolean)),
      toggle(c, force) { const s = this._set; const on = force === undefined ? !s.has(c) : force; on ? s.add(c) : s.delete(c); self.className = [...s].join(' '); return on; },
      add(c) { this.toggle(c, true); }, remove(c) { this.toggle(c, false); },
      contains(c) { return this._set.has(c); },
    };
  }
  setAttribute(k, v) { this._attrs[k] = String(v); if (k === 'class') this.className = String(v); if (k === 'id') this.id = String(v); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return this._attrs[k] ?? null; }
  removeAttribute(k) { delete this._attrs[k]; }
  appendChild(child) {
    // R3：预构造文本节点（createTextNode 桩产物）直接入树——此前被 String() 二次包裹成 '[object Object]' 伪影，
    //     掩盖了目标表卡等真实文本断言（N1 漏网盲区之一）
    if (child && child.textNode) { child.parentNode = this; this.children.push(child); return child; }
    const node = (child && typeof child === 'object' && 'tagName' in child) ? child : { textNode: true, textContent: String(child) };
    if (node && node._isReactElement) throw new TypeError('appendChild got a React element (N3 regression)');
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  insertBefore(node) { return this.appendChild(node); }
  removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) this.children.splice(i, 1); child.parentNode = null; return child; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  addEventListener(type, fn) { (this._handlers[type] = this._handlers[type] ?? []).push(fn); }
  removeEventListener(type, fn) { const a = this._handlers[type] ?? []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }
  dispatch(type, ev) { (this._handlers[type] ?? []).forEach(fn => fn(Object.assign({ preventScroll: true, target: this, key: ev?.key }, ev))); }
  click() { this.dispatch('click'); }
  focus() { /* noop */ }
  closest() { return null; }
  getText() {
    var self = this;
    var txt = String(self.textContent || '');
    (self.children || []).forEach(function (c) {
      if (c && typeof c.getText === 'function') txt += c.getText();
      else if (c && typeof c.textContent === 'string') txt += c.textContent;
    });
    return txt;
  }
  querySelector() { return null; }
  querySelectorAll(sel) {
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    if (!cls) return [];
    var out = [];
    (function walk(n) { if (!n) return; if (String(n.className || '').split(/\s+/).indexOf(cls) >= 0) out.push(n); (n.children || []).forEach(walk); })(root);
    return out;
  }
}
const root = new FakeEl('div');
let mainEl = null;
const documentStub = {
  createElement: (t) => new FakeEl(t),
  createTextNode: (txt) => ({ textNode: true, textContent: String(txt) }),
  createElementNS: (_ns, t) => new FakeEl(t),
  getElementById: (id) => (id === 'main-ai-connector' ? root : (id === 'panel-main' ? mainEl : null)),
  querySelector: (sel) => {
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    if (!cls) return null;
    var found = null;
    (function walk(n) { if (found || !n) return; if (String(n.className || '').split(/\s+/).indexOf(cls) >= 0) { found = n; return; } (n.children || []).forEach(walk); })(root);
    return found;
  },
  querySelectorAll: (sel) => {
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    if (!cls) return [];
    var out = [];
    (function walk(n) { if (!n) return; if (String(n.className || '').split(/\s+/).indexOf(cls) >= 0) out.push(n); (n.children || []).forEach(walk); })(root);
    return out;
  },
  addEventListener() { /* noop */ },
  removeEventListener() { /* noop */ },
  head: new FakeEl('head'),
  body: new FakeEl('body'),
};

const DASH = {
  ok: true, stats: { total: 3, ok: 2, fail: 1, rej: 0, api: 2, mcp: 1, rate: 66.7, avgDur: 100, pending: 1, processing: 0, newToday: 1, apiEnabled: 1, mcpEnabled: 1, unboundTasks: 0, yesterdaySame: 2 },
  tz: 'Asia/Shanghai', tz_offset: 'UTC+08:00', now: Date.now(), day_start: Date.now() - 3600000 * 14,
  trend24h: [{ label: '08', ok: 1, fail: 0, rej: 0 }], trend7d: [{ label: '12-13', ok: 5, fail: 0, rej: 0 }],
  health: [{ id: 'c-x', kind: 'API', name: '冒烟连接器', desc: '', enabled: true, today: 3, rate: 66.7, abnormal: true }],
  quota: { org: { enabled: false, limit: 0, used: 3, reset_at: Date.now() + 3600000 },
    connectors: [{ connector_id: 'c-x', name: '冒烟连接器', kind: 'API', limit: 5, window: 'day', used: 4, reset_at: Date.now() + 3600000, percent: 80 }] },
  recent_exceptions: [], alerts: [],
  tables: [{ name: 'orders', label: '订单表 orders', pk: 'order_no', fields: [] }],
  timezones: [{ iana: 'Asia/Shanghai', win: 'China Standard Time', zh: '中国标准时间', en: 'China Standard Time' }],
  orgs: [{ id: 'org_default', name: '总部', name_en: 'HQ', slug: 'org_default', status: 'enabled', locked: true, created_at: Date.now() }],
  settings: { apiTimeout: 10000, apiRetries: 2, apiStrategy: 'exp', mcpRetries: 1, logDays: 30, payloadDays: 7, lastClean: '', cleaned: 0, testCap: 30,
    org_quota_enabled: 0, org_quota_limit: 0, quota_scope_api: 1, quota_scope_mcp: 1, webhook_max_retries: 3, webhook_backoff: 'exp',
    outbox_sent_days: 7, outbox_failed_days: 30, audit_retention_days: 90 },
  version: PKG_VERSION, tools: 39, meta_db_path: 'X:\\meta.db', data_db_path: 'X:\\data.db', exports_dir: 'X:\\exports',
};
const AUDIT_STUB = { ok: true, items: [
  { id: 'AUD-20261219-000001', ts: Date.now(), org_id: 'org_default', source: 'tool', actor: 'model',
    object_type: 'connector', object_id: 'c-x', action: 'update', summary: '更新 API 连接器 冒烟连接器',
    diff: [['name', ['旧名', '新名']], ['auth_cfg.token', '已修改']] }], total: 1, page: 1, page_size: 20 };
const OP_STUBS = {
  dashboard_stats: DASH,
  api_list: { ok: true, items: [], total: 0 },
  mcp_list: { ok: true, items: [], total: 0 },
  task_list: { ok: true, items: [], total: 0, unbound_enabled: 0 },
  list_exceptions: { ok: true, items: [], total: 0, counts: { pending: 0, processing: 0, resolved_today: 0, ignored: 0 } },
  alert_rules: { ok: true, rules: [], events: [] },
  alert_channels: { ok: true, channels: [], outbox: [] },
  target_table_list: { ok: true, tables: [{ name: 'orders', label: '订单表 orders', pk: 'order_no', fields: [{ name: 'order_no', type: '字符串' }, { name: 'amount', type: '数字' }], rows: 3 }] },
  audit_list: AUDIT_STUB,
  org_admin: { ok: true, orgs: DASH.orgs },
  plugin_settings: { ok: true, settings: DASH.settings, orgs: DASH.orgs, tables: DASH.tables, version: PKG_VERSION, tools: 39, meta_db_path: 'X', data_db_path: 'X', exports_dir: 'X' },
};
const opCalls = {}; // R3/N1：op 调用计数（验证目标表卡初始渲染链真实发出 target_table_list）
globalThis.fetch = (url) => {
  const m = /ai-connector\/api\/([a-z_]+)/.exec(String(url));
  if (m) opCalls[m[1]] = (opCalls[m[1]] || 0) + 1;
  const body = m ? (OP_STUBS[m[1]] ?? { ok: true }) : { ok: false, error: { code: 'no_route', message: url } };
  return Promise.resolve({ status: 200, json: async () => body });
};

let factoryCaptured = null;
let capturedId = null;
const sandboxWindow = {
  __ModuleLoader__: { load: (opts) => { factoryCaptured = opts.factory; capturedId = opts.id; } },
  document: documentStub,
  fetch: globalThis.fetch,
  localStorage: (() => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; })(),
  matchMedia: () => ({ matches: false, addEventListener() { /* noop */ } }),
  addEventListener() { /* noop */ },
  removeEventListener() { /* noop */ },
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  navigator: {}, console, Intl, Date, JSON, Math, Promise, URL, Error, TypeError,
  Object, Array, String, Number, Boolean, RegExp, Set, Map,
  AbortController: globalThis.AbortController,
};
sandboxWindow.window = sandboxWindow;
sandboxWindow.globalThis = sandboxWindow;
vm.createContext(sandboxWindow);

let factorySrc = null;
try {
  vm.runInContext(src, sandboxWindow, { filename: 'client.js' });
} catch (e) {
  console.error('  ✗ client.js 顶层执行失败：', e);
  console.log(`\nmount-test：${passed} 通过 / ${failed + 1} 失败`);
  process.exit(1);
}

assert(capturedId === 'dsh-ai-connector', 'factory 被捕获（id=dsh-ai-connector）');
let panelExports = null;
try {
  panelExports = factoryCaptured((name) => {
    if (name === 'react') {
      return { createElement: (t, p, ...ch) => ({ __isReactElement: true, _isReactElement: true, t, p, ch }), useState: (v) => [v, () => {}], useRef: (v) => ({ current: v }), useEffect: () => {} };
    }
    throw new Error('require 桩仅支持 react：' + name);
  });
} catch (e) {
  console.error('  ✗ factory 执行失败：', e && e.stack ? String(e.stack).split('\n').slice(0, 3).join(' | ') : e);
}
assert(panelExports && panelExports.apply && panelExports.name === 'dsh-ai-connector', 'factory 返回 module.exports（apply/inject/name）');

let mountError = null;
try {
  sandboxWindow.__AUI_MOUNT__(root);
} catch (e) { mountError = e; }
assert(mountError === null, 'N3：__AUI_MOUNT__ 真实调用不抛', mountError && (mountError.stack || mountError.message));
assert(root.children.some(c => c.className === 'knav'), 'N3：顶栏 .knav 真实渲染进容器');
assert(root.children.some(c => c.className === 'app'), 'N3：主区 .app 真实渲染进容器');
const themeBtn = (function find(node) {
  if (node && node.title && String(node.title).includes('主题')) return node;
  for (const c of node?.children ?? []) { const r = find(c); if (r) return r; }
  return null;
})(root);
assert(themeBtn !== null, 'applyTheme：主题按钮已构造（DOM Node）');
assert((themeBtn?.children?.length ?? 0) > 0, 'applyTheme：主题文案取词成功（window.t）');
const theme0 = root.getAttribute('data-theme');
assert(theme0 === 'light' || theme0 === 'dark', 'applyTheme：容器主题已应用');

// T1/C3：mount 后为 panel-main 设置 mainEl（使 APP.goto 可达主区）
(function () { var found = null; (function walk(n) { if (!n || found) return; if (n.id === 'panel-main') { found = n; return; } (n.children || []).forEach(walk); })(root); mainEl = found; })();
const flush = () => new Promise(res => { setImmediate(() => setImmediate(res)); });
await flush();

vm.runInContext(`
  window.__RENDER_CALLS__ = {};
  Object.keys(window.VIEWS).forEach(k => {
    var orig = window.VIEWS[k].render;
    window.VIEWS[k].render = function (m, p) { window.__RENDER_CALLS__[k] = (window.__RENDER_CALLS__[k] || 0) + 1; return orig(m, p); };
  });
`, sandboxWindow);
const views = ['overview', 'api', 'mcp', 'logs', 'exceptions', 'settings'];
for (const v of views) {
  try {
    vm.runInContext('window.__RENDER_CALLS__["' + v + '"] = 0;', sandboxWindow);
    vm.runInContext('APP.goto("' + v + '")', sandboxWindow);
    await flush();
    const rc = vm.runInContext('window.__RENDER_CALLS__["' + v + '"]', sandboxWindow);
    assert((rc || 0) > 0, `H3：视图 ${v} goto 真实到达 render（renderCalls=${rc}）`);
  } catch (e) {
    failed++;
    console.error(`  ✗ H3：视图 ${v} 渲染抛错：`, e && e.stack ? String(e.stack).split('\n')[0] : e);
  }
}
const dbOk = vm.runInContext('!!window.DB && Array.isArray(window.DB.api)', sandboxWindow);
assert(dbOk, 'C3：window.DB 镜像已初始化（api 数组存在）');

vm.runInContext('APP.goto("settings")', sandboxWindow);
await flush();
  const settingsSrc = fs.readFileSync(path.join(pluginRoot, 'client-src', '44-views-settings.js'), 'utf8');
  assert(settingsSrc.includes('channelsWrap'), 'H2-src：channelsWrap 在 44 源码中');
  assert(settingsSrc.includes('reconCard'), 'H2-src：reconCard 在 44 源码中');
  assert(settingsSrc.includes('tableCard'), 'H2-src：tableCard 在 44 源码中');
  assert(settingsSrc.includes('channelDialog'), 'H2-src：channelDialog 存在');
  assert(settingsSrc.includes('target_table_list'), 'H2-src：目标表列表工具引用');
  var uiCrdCount = vm.runInContext('document.querySelectorAll(".ui-crd").length', sandboxWindow);
  var mainExists = vm.runInContext('!!document.getElementById("panel-main")', sandboxWindow);
  assert(mainExists, 'H2-dom：settings 主区容器存在');
  var tabText = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.querySelector(".knav"))', sandboxWindow);
  assert(tabText.includes('设置'), 'H2-dom：设置 tab 文本存在');
assert(uiCrdCount >= 3, `H2-dom：settings DOM 中 .ui-crd 卡片 ≥3（实际 ${uiCrdCount}）`);

// R3/N1：目标表卡初始渲染链——进设置视图后 target_table_list 真实被调、卡 DOM 真实渲染（此前 drawT 无调用点）
assert((opCalls.target_table_list || 0) >= 1, `N1-op：进设置视图 target_table_list 被调 ≥1（实际 ${opCalls.target_table_list || 0}）`);
const settingsText = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.getElementById("panel-main"))', sandboxWindow);
assert(settingsText.includes('目标数据表'), 'N1-dom：目标数据表卡标题入 DOM');
assert(settingsText.includes('orders'), 'N1-dom：目标表卡渲染出桩表行（orders）');
assert(!settingsText.includes('[object Object]'), 'N1-dom：harness 文本节点双重包裹伪影已修复（无 [object Object]）');

var nsOk = vm.runInContext("!!window.__M10_AIC__ && !!window.__M10_AIC__.AUI && !!window.__M10_AIC__.APP && !!window.__M10_AIC__.CTX", sandboxWindow);
assert(nsOk, 'L13：__M10_AIC__ 命名空间挂载完整（AUI/APP/CTX）');

/* ══════════ v0.3.0 三期面板断言 ══════════ */
// i18n 键集一致（zh/en 全键同步）
var i18nParity = vm.runInContext("Object.keys(window.I18N.zh).sort().join(',') === Object.keys(window.I18N.en).sort().join(',')", sandboxWindow);
assert(i18nParity, 'v3：i18n zh/en 键集一致（新增三期键双语同步）');
// P1 健康行尾配额用量徽标（quota.connectors 桩 → 4/5）
vm.runInContext('APP.goto("overview")', sandboxWindow);
await flush();
var ovText = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.getElementById("panel-main"))', sandboxWindow);
assert(ovText.includes('4/5'), 'v3：P1 健康行配额用量徽标渲染（4/5，>80% warn 档）');
// P4 审计子 tab：goto logs {tab:'audit'} → audit_list 真实被调 + 表格渲染
vm.runInContext('APP.goto("logs", { tab: "audit" })', sandboxWindow);
await flush();
assert((opCalls.audit_list || 0) >= 1, `v3：P4 审计子 tab audit_list 被调 ≥1（实际 ${opCalls.audit_list || 0}）`);
var audText = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.getElementById("panel-main"))', sandboxWindow);
assert(audText.includes('审计') && audText.includes('更新 API 连接器 冒烟连接器') && audText.includes('connector · c-x'),
  'v3：P4 审计表格渲染（tab 文本 + 桩行对象列/摘要）');
// P6 新卡片：组织级配额卡 + 操作审计卡
vm.runInContext('APP.goto("settings")', sandboxWindow);
await flush();
var setText2 = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.getElementById("panel-main"))', sandboxWindow);
assert(setText2.includes('调用配额'), 'v3：P6 组织级配额卡 DOM 文本存在');
assert(setText2.includes('操作审计'), 'v3：P6 操作审计卡 DOM 文本存在');
assert((opCalls.audit_list || 0) >= 2, `v3：P6 审计最近 5 条预览触发 audit_list（累计 ${opCalls.audit_list || 0}）`);

/* ══════════ R5 真实宿主回归：P1 出参形状 + 降级 + ok 检查 + 顶栏单行 ══════════ */
// R5-a：真实形状出参（含 quota/orgs 全字段）喂 P1——渲染不抛、指标卡齐全、无错误卡
vm.runInContext('APP.goto("overview")', sandboxWindow);
await flush();
var ovText = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.getElementById("panel-main"))', sandboxWindow);
assert(!ovText.includes('本组织暂无连接器数据：'),
  'R5-a：P1 真实形状出参渲染无崩溃错误卡（load 失败卡=emptyTitle+冒号拼接文案）');
assert(ovText.includes('今日调用总量') && ovText.includes('成功率') && ovText.includes('平均耗时') && ovText.includes('待处理异常') && ovText.includes('启用接入'),
  'R5-a：P1 五张指标卡齐全');
// R5-b：stats 缺失的残缺出参 → 防御降级（0 值渲染，不抛、无错误卡）
OP_STUBS.dashboard_stats = { ok: true, tz: 'UTC', now: Date.now(), orgs: DASH.orgs, settings: {} };
vm.runInContext('APP.goto("overview")', sandboxWindow);
await flush();
var ovText2 = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.getElementById("panel-main"))', sandboxWindow);
assert(!ovText2.includes('本组织暂无连接器数据：') && ovText2.includes('今日调用总量'),
  'R5-b：stats 缺失出参降级渲染（防御规范化，不抛）');
// R5-c：ok:false 出参 → api 拒绝并以 server 消息显示错误卡（真异常语义保留）
OP_STUBS.dashboard_stats = { ok: false, error: { code: 'internal', message: 'R5 探针错误' } };
vm.runInContext('APP.goto("overview")', sandboxWindow);
await flush();
var ovText3 = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.getElementById("panel-main"))', sandboxWindow);
assert(ovText3.includes('R5 探针错误'), 'R5-c：ok:false 出参走 reject，错误卡透出 server 消息');
OP_STUBS.dashboard_stats = DASH; // 还原 stub
// R5-d：顶栏单行布局——.knav__actions 容器存在、子节点 ≥6（3 切换器+主题+头像+时钟）、.knav__sel ×3
var knavNodes = vm.runInContext('document.querySelectorAll(".knav__actions")', sandboxWindow);
// harness 伪影：Fake innerHTML 不清 children，nav 多次构建会累积节点——取最后一个（最新构建）判定
var latestActions = knavNodes[knavNodes.length - 1];
assert(!!latestActions && latestActions.children.length >= 6,
  'R5-d：顶栏切换器容器 .knav__actions 单行成员齐（最新构建子节点 ' + (latestActions ? latestActions.children.length : 0) + ' ≥6）');
var selCount = vm.runInContext('document.querySelectorAll(".knav__sel").length', sandboxWindow);
assert(selCount >= 3, 'R5-d：组织/语言/时区切换器均带 .knav__sel 布局类（含累积 ≥3，实际 ' + selCount + '）');
// R5-f：成对布局方向断言（T1 盲区修正）——knav 作用域新规则逐一存在（flex-direction:row / head contents / foot hidden）
const cssSrc = vm.runInContext('window.__AUI_CSS__', sandboxWindow);
const need = [
  ['.knav__actions .ui-fld { display:inline-flex; flex-direction:row', 'flex-direction:row（行内方向重置）'],
  ['.knav__actions .ui-fld .ui-fld__head { display:contents', 'head display:contents（label 成为直接 flex 项）'],
  ['.knav__actions .ui-fld .ui-fld__foot { display:none', 'foot display:none（空提示隐藏）'],
  ['.knav__actions .ui-fld .ui-fld__label { white-space:nowrap', 'label nowrap 12px 次要色'],
  ['.knav__actions .ui-fld .ui-sel { min-width:0', 'ui-sel min-width:0'],
];
for (const [frag, label] of need) {
  assert(cssSrc.includes(frag), 'R5-f：knav 成对布局规则——' + label);
}
// R5-f 补充：基础 .ui-fld 保持纵向堆叠实现（grid/未设 row）——方向重置仅在 knav 作用域（基础规则在 kit 区、knav 区之后，须全匹配过滤）
const baseFld = (cssSrc.match(/[^{}]*\.ui-fld \{[^}]*\}/g) || []).find(x => !x.includes('knav__actions'));
assert(!!baseFld && !/inline-flex/.test(baseFld) && !/flex-direction:\s*row/.test(baseFld),
  'R5-f：基础 .ui-fld 未被改为行内/row（方向重置仅在 knav 作用域）');
// R5-f 补充：pair 容器即 field root（ui-fld，label 与 select 同容器）
var pairNodes = vm.runInContext('document.querySelectorAll(".knav__pair")', sandboxWindow);
var latestPair = pairNodes[pairNodes.length - 1];
var pairOk = !!latestPair && String(latestPair.className || '').includes('ui-fld') && latestPair.children.length >= 2;
assert(pairOk, 'R5-f：.knav__pair 容器即 .ui-fld field root（label+select 同容器，children ' + (latestPair ? latestPair.children.length : 0) + ' ≥2）');
// R5-g：主区滚动链——.aui-root flex 根 + .app 滚动容器 + .main min-height:0 + 旧覆盖移除 + 表格横滚保持
const cssScroll = vm.runInContext('window.__AUI_CSS__', sandboxWindow);
const scrollNeed = [
  ['.aui-root { height: 100%; display: flex; flex-direction: column; overflow: hidden;', '.aui-root 高度链（flex 根 + overflow:hidden）'],
  ['.aui-root .app { flex: 1 1 auto; min-height: 0; overflow-y: auto', '.app 滚动容器（min-height:0 + overflow-y:auto）'],
  ['.main { min-width: 0; min-height: 0;', '.main min-height:0（grid 高度链）'],
  ['.aui-tablewrap { min-width: 0; overflow-x: auto', '表格横向容器内滚动（P2/P3 不撑破页面）'],
];
for (const [frag, label] of scrollNeed) {
  assert(cssScroll.includes(frag), 'R5-g：主区滚动链——' + label);
}
assert(!cssScroll.includes('min-height:auto}'), 'R5-g：宿主态 min-height:auto 覆盖已移除（不再锁死滚动链）');
const clientSrcScroll = fs.readFileSync(path.join(pluginRoot, 'client.js'), 'utf8');
assert(!clientSrcScroll.includes('.app{min-height:auto}'), 'R5-g：client.js 产物注入串不再含 .app{min-height:auto} 覆盖');
// R5-g 补充：结构断言——.app 为 .aui-root 子级（滚动容器挂载位置正确）
var appNode = vm.runInContext('document.querySelectorAll(".app")', sandboxWindow);
var appOk = appNodesCheck(appNode);
function appNodesCheck(nodes) { return nodes.length >= 1 && nodes[nodes.length - 1].parentNode && String(nodes[nodes.length - 1].parentNode.className || '').includes('aui-root'); }
assert(appOk, 'R5-g：.app 节点挂载于 .aui-root 之下（滚动容器位置正确，最新构建）');
  // R6：桌面态降级——DB 为 00-head 兜底空结构（首屏接口失败场景）时切 API 视图正常降级渲染
  vm.runInContext("window.DB = { api: [], mcp: [], tasks: [], tickets: [], rules: [], settings: {}, orgs: [], tables: [], __probe: 1 }", sandboxWindow);
  vm.runInContext("APP.goto(\"api\")", sandboxWindow);
  await flush();
  var apiLatest = vm.runInContext("(function(el){ var kids = el && el.children || []; var last = kids[kids.length - 1]; return last && last.getText ? last.getText() : \"\"; })(document.getElementById(\"panel-main\"))", sandboxWindow);
  assert(!!apiLatest && !apiLatest.includes("Cannot read") && !apiLatest.includes("reading 'api'"),
    "R6：DB 空结构兜底下 API 视图最新子树降级渲染（无 Uncaught TypeError，规避累积伪影）");
  // R8-sec（0.4.0 安全版）：token 唯一凭证——cookie 凭证分支已撤销（防 CSRF/本地越权），判定顺序固化
  const glueWebSrc = fs.readFileSync(path.join(pluginRoot, "glue-src", "web.js"), "utf8");
  assert(glueWebSrc.includes("if (!checkToken(req, token)) {"), "R8-sec：token 判定先行");
  assert(!glueWebSrc.includes("hasHostSession") && !glueWebSrc.includes("startsWith('dsh-auth-')"), "R8-sec：cookie 凭证分支已撤销（不残留）");
  assert(glueWebSrc.includes("{ global: true }") && glueWebSrc.includes("ctx.inject?.(['webServer']"), "R8-sec：token 注入经 webServer 上下文订阅 + {global:true} 全局兜底");
  // ══ R10 时序断言（0.4.2）：401 重载窗口 / 成功响应不触时间戳 / storage 异常 / inject dispose 守卫 ══
  // 测试台：真实 window.execTool 调用（api() 闭包经 window 暴露），sessionStorage/location 为可控 stub。
  vm.runInContext("window.__tss = { store: {}, fail: false };", sandboxWindow);
  vm.runInContext("window.__testReloads = 0;", sandboxWindow);
  vm.runInContext("window.sessionStorage = { getItem: function (k) { if (window.__tss.fail) throw new Error('simulated: storage unavailable'); return (k in window.__tss.store) ? window.__tss.store[k] : null; }, setItem: function (k, v) { if (window.__tss.fail) throw new Error('simulated: storage unavailable'); window.__tss.store[k] = String(v); }, clear: function () { window.__tss.store = {}; } };", sandboxWindow);
  vm.runInContext("window.location = { reload: function () { window.__testReloads = (window.__testReloads || 0) + 1; } };", sandboxWindow);
  var getReloads = function () { return Number(vm.runInContext("window.__testReloads || 0", sandboxWindow)); };
  var getKey = function () { return vm.runInContext("window.__tss.store[\"m10-401-reloaded-at\"] || null", sandboxWindow); };
  var execDash = function (errVar) { vm.runInContext("window.execTool(\"dashboard_stats\", { org_id: \"org_default\" }).catch(function (e) { window.__lastB = e && e.message; })", sandboxWindow); };
  var lastB = function () { var v = vm.runInContext("window.__lastB", sandboxWindow); return v == null ? 0 : String(v); };
  // R10-A：成功（200）响应调用 api() 后，m10-401-reloaded-at 不被写入/更新（0.4.1 缺陷：判定在 .then 顶层必写入——此断言旧代码必红）
  OP_STUBS.dashboard_stats = DASH; // 200 响应
  vm.runInContext("window.sessionStorage.clear(); window.__testReloads = 0; window.__lastB = \"\";", sandboxWindow);
  execDash("__x");
  await flush();
  var tsAfter200 = getKey();
  var rlAfter200 = getReloads();
  var lastBAfter200 = lastB();
  assert(tsAfter200 === null && rlAfter200 === 0 && lastBAfter200 === "",
    "R10-A：成功响应不触碰 401 重载时间戳（未写入、不 reload、错误消息为空）", "ts=" + tsAfter200 + " rl=" + rlAfter200 + " lastB=" + lastBAfter200);
  // R10-B：401 窗口逻辑——首次放行重载、窗口内二次不重载且文案为「请手动强刷」
  const prevFetch = sandboxWindow.fetch;
  sandboxWindow.fetch = function () { return Promise.resolve({ status: 401, json: function () { return Promise.resolve({ ok: false, error: { code: "unauthorized", message: "stale" } }); } }); };
  vm.runInContext("window.sessionStorage.clear(); window.__testReloads = 0; window.__lastB = \"\";", sandboxWindow);
  execDash("__b1");
  await flush();
  var reloads1 = getReloads();
  var tsWritten = getKey() !== null;
  execDash("__b2");
  await flush();
  var reloads2 = getReloads();
  var lastBB2 = lastB();
  assert(reloads1 === 1 && tsWritten && reloads2 === 1 && lastBB2.includes("请手动强刷"),
    "R10-B：401 首次重载放行（reload=1）、窗口内二次不重载且文案「请手动强刷」", "r1=" + reloads1 + " r2=" + reloads2 + " msg=" + lastBB2);
  // R10-C：sessionStorage 抛异常 → 401 不重载（杜绝无限循环）
  vm.runInContext("window.sessionStorage.clear(); window.__tss.fail = true; window.__testReloads = 0; window.__lastB = \"\";", sandboxWindow);
  execDash("__c");
  await flush();
  var reloadsC = getReloads();
  var lastBC = lastB();
  assert(reloadsC === 0 && lastBC.includes("手动强刷"),
    "R10-C：storage 异常时 401 不重载（不无限循环）", "r=" + reloadsC + " msg=" + lastBC);
  vm.runInContext("window.__tss.fail = false;", sandboxWindow);
  sandboxWindow.fetch = prevFetch;
  // R10-D：inject dispose 守卫（glue-src/web.js 源断言）——dispose 后异步回调不注册监听
  const glueWebSrcR10 = fs.readFileSync(path.join(pluginRoot, "glue-src", "web.js"), "utf8");
  const cbIdx = glueWebSrcR10.indexOf("ctx.inject?.(['webServer'], (webCtx) => {");
  const afterCb = glueWebSrcR10.slice(cbIdx, cbIdx + 400);
  const guardPos = afterCb.indexOf("if (disposed) return;");
  const regPos = afterCb.indexOf("disposeInject = webCtx.on");
  assert(guardPos >= 0 && regPos >= 0 && guardPos < regPos,
    "R10-D：inject 回调 disposed 守卫先于监听注册（dispose 后不注册不泄漏）");
  // ══ R11（0.4.3）：marker 宿主兼容降级（createPanelCallTool 单测，严格校验桩下必验）══
  // 0.4.8 起首参为 tools：桩形状 { execute }（无 selectRoot → 探测 single，走透传路径，与旧行为等价）
  const webMod = await import(pathToFileURL(path.join(pluginRoot, "dist", "glue", "web.js")));
  let r11Calls = [];
  let r11Mode = "strict"; // strict：带 __m10_audit 的调用返回 invalid_params（模拟严格校验宿主）
  const fakeExecute = async (input) => {
    r11Calls.push(JSON.stringify(input.arguments));
    if (r11Mode === "strict" && input.arguments && input.arguments.__m10_audit) return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: { code: "invalid_params", message: "Unknown argument: __m10_audit" } }) }] };
    return { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] };
  };
  const webModPanel = webMod.createPanelCallTool({ execute: fakeExecute }, function (id) { return id; }, null);
  const r11First = await webModPanel("dashboard_stats", {});
  assert(r11First && r11First.ok === true, "R11-A：严格校验宿主下 marker 降级重试后调用成功");
  assert(r11Calls.length === 2 && r11Calls[0].includes("__m10_audit") && !r11Calls[1].includes("__m10_audit"),
    "R11-A：两次调用（首带 marker → 重试无 marker）");
  const r11Second = await webModPanel("dashboard_stats", {});
  assert(r11Second && r11Second.ok === true && r11Calls.length === 3,
    "R11-B：marker 不受支持已记忆——后续调用不再带 marker（单次调用即成功）");
  // R11-C：node:sqlite 缺失 fail-fast（薄入口源 + dist 产物双源断言）
  assert(fs.readFileSync(path.join(pluginRoot, "scripts", "server-thin-entry.mjs"), "utf8").includes("本插件需要 Node ≥ 22.5"), "R11-C（唯一保留）：薄入口 fail-fast 友好报错在源（node:sqlite 缺失→提示升级 Node）");
  assert(fs.readFileSync(path.join(pluginRoot, "dist", "server.mjs"), "utf8").includes("server.main.mjs"), "R11-C：dist 薄入口动态加载主体（产物级）");
  // ══ R12（0.4.5 P0 防回归）：薄入口判定必须 try-require 实测（builtinModules 清单判 node:sqlite 在 22.x 全误判）══
  const thinSrc = fs.readFileSync(path.join(pluginRoot, "scripts", "server-thin-entry.mjs"), "utf8");
  assert(thinSrc.includes("require('node:sqlite')") && thinSrc.includes("__hasSqlite = true"), "R12：薄入口判定为 try-require 实测（真实加载 node:sqlite）");
  assert(!thinSrc.includes("builtinModules.indexOf('node:sqlite')") && !thinSrc.includes("builtinModules.includes(\"node:sqlite\")"), "R12：不得用 builtinModules 清单判定 node:sqlite（22.x 实验性模块误判缺陷防回归）");
  // ══ R12-spawn（真 spawn 行为测试）：spawn 构建产物 dist/server.mjs 双路径 ══
  const spawnProbe = async (envOverrides) => {
    const child = nodeSpawn(process.execPath, [path.join(pluginRoot, "dist", "server.mjs")], { env: { ...process.env, ...(envOverrides || {}) }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    child.stdout.on("data", d => { out += d.toString(); });
    child.stderr.on("data", d => { err += d.toString(); });
    const exitCode = await new Promise(res => { child.on("exit", c => res(c)); setTimeout(() => res(null), 8000); });
    return { exitCode, out, err };
  };
  // R12-spawn-b：DSH_FAKE_OLD_NODE=1 → stderr 友好中文提示 + 非零退出 + 无 ERR_UNKNOWN_BUILTIN_MODULE 裸堆栈
  const fakeOld = await spawnProbe({ DSH_FAKE_OLD_NODE: "1" });
  assert(fakeOld.err.includes("本插件需要 Node ≥ 22.5") && fakeOld.exitCode !== 0 && !fakeOld.err.includes("ERR_UNKNOWN_BUILTIN_MODULE"),
    "R12-spawn-b：模拟旧 Node → 友好中文提示 + 非零退出 + 无裸堆栈", "exit=" + fakeOld.exitCode + " err=" + fakeOld.err.slice(0, 80));
  // R12-spawn-a：正常路径（无 env）——initialize serverInfo.version 为当前版本 + tools/list
  const homeDir = path.join(pluginRoot, ".diag-home");
  const childA = nodeSpawn(process.execPath, [path.join(pluginRoot, "dist", "server.mjs")], { env: { ...process.env, AI_CONNECTOR_HOME: homeDir }, stdio: ["pipe", "pipe", "pipe"] });
  let errA = "";
  let mcpBuf = "";
  const mcpPending = new Map(); // id -> { res, timer }
  let initVersion = null, toolsCount = null;
  childA.stderr.on("data", d => { errA += d.toString(); });
  childA.stdin.on("error", () => { /* 子进程退出后 write 触发 EPIPE：pending 由 exit/error 统一短路，此处吞掉避免裸崩 */ });
  let spawnDead = null;
  const markDead = (why) => {
    if (spawnDead) return;
    spawnDead = why;
    for (const p of mcpPending.values()) { clearTimeout(p.timer); p.res(null); }
    mcpPending.clear();
  };
  childA.on("exit", (code) => markDead("server 进程提前退出 code=" + code + (errA ? " stderr=" + errA.slice(0, 160) : "")));
  childA.on("error", (e) => markDead("server 进程 spawn 失败：" + e.message));
  childA.stdout.on("data", d => {
    mcpBuf += d.toString();
    let nl;
    while ((nl = mcpBuf.indexOf("\n")) >= 0) {
      const line = mcpBuf.slice(0, nl).trim(); mcpBuf = mcpBuf.slice(nl + 1);
      if (!line) continue;
      try { const msg = JSON.parse(line);
        if (msg.id !== undefined && mcpPending.has(msg.id)) { const p = mcpPending.get(msg.id); mcpPending.delete(msg.id); clearTimeout(p.timer); p.res(msg); }
      } catch { /* 非 JSON 行忽略 */ }
    }
  });
  const mcpRequest = (id, method, params, timeoutMs) => new Promise(res => {
    const timer = setTimeout(() => { mcpPending.delete(id); res(null); }, timeoutMs || 15000);
    mcpPending.set(id, { res, timer });
    childA.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: params || {} }) + "\n");
  });
  try {
    // 事件驱动就绪等待（0.4.7 替代固定 sleep 1200ms）：initialize 最多等 15s；进程提前退出立即短路报清晰错误
    const initResp = await mcpRequest("i1", "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "mt", version: "0.0.0" } }, 15000);
    if (initResp && initResp.result && initResp.result.serverInfo) initVersion = initResp.result.serverInfo.version;
    await mcpRequest("i2", "notifications/initialized", {}, 15000);
    const tl = await mcpRequest("i3", "tools/list", {}, 15000);
    toolsCount = tl && tl.result && tl.result.tools ? tl.result.tools.length : null;
    assert(initVersion === PKG_VERSION, "R12-spawn-a：initialize serverInfo.version = package.json 版本（真实 stdio）", "got=" + initVersion + " expect=" + PKG_VERSION + (spawnDead ? " [" + spawnDead + "]" : ""));
    assert(toolsCount === 39, "R12-spawn-a：tools/list = 39（真实 stdio）", "got=" + toolsCount + (spawnDead ? " [" + spawnDead + "]" : ""));
  } finally {
    // 清理兜底：无论断言红绿/中途异常，进程与 .diag-home 数据目录都不残留
    // Windows 注意：kill() 是异步生效的——必须先等子进程 exit 释放 SQLite 文件句柄，rmSync 才能删干净
    const exited = new Promise(res => { if (childA.exitCode !== null || childA.signalCode) res(); else childA.once("exit", () => res()); });
    try { childA.kill(); } catch { /* ignore */ }
    await Promise.race([exited, new Promise(res => setTimeout(res, 3000))]);
    try { fs.rmSync(homeDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  // R9-a（0.4.1）：订阅单路径固化——webCtx 单注册（无插件 ctx 兜底并存 → 无重复 push / 无 disposer 覆盖）
  assert(glueWebSrc.includes("disposeInject = webCtx.on("), "R9-a：disposeInject 单赋值走 webCtx.on");
  assert(!glueWebSrc.includes("ctx.on('webserver/index-inject'"), "R9-a：插件 ctx 兜底直订阅已移除（无双路径并存）");
  assert(glueWebSrc.includes("disposeInject = null;"), "R9-a：注册前显式置 null（disposer 无覆盖歧义）");
  // R9-b（0.4.1）：401 自动重载时间戳窗口（client 侧源断言）
  const headSrc = fs.readFileSync(path.join(pluginRoot, 'client-src', '00-head.js'), 'utf8');
  assert(headSrc.includes("m10-401-reloaded-at") && headSrc.includes(">= 60000"), "R9-b：401 重载标记带时间戳窗口（60s）");
  assert(headSrc.includes("已自动刷新过，请手动强刷页面"), "R9-b：窗口内二次 401 文案与行为一致（提示手动强刷）");
  // ══ R13（0.4.8）：宿主 tools.execute 形态自适应（打包版 batch / monorepo single 双兼容，另一台电脑真机故障固化）══
  // R13-A：batch 形态桩（tools 带 selectRoot）——面板全链路调用成功、入参转 batch、出参还原
  let r13BatchInput = null;
  const batchTools = {
    selectRoot: () => ({}), // 打包版 ToolsService 独有方法
    execute: async (input) => {
      r13BatchInput = input;
      if (!input.calls || !Array.isArray(input.calls)) throw new Error("Tool batch execution failed（桩：batch 宿主解构 input.calls=undefined 复现）");
      const c = input.calls[0];
      return { results: [{ callId: c.id, result: { content: [{ type: "text", text: JSON.stringify({ ok: true, stats: { apiEnabled: 3, mcpEnabled: 2 } }) }], isError: false } }] };
    },
  };
  const batchPanel = webMod.createPanelCallTool(batchTools, (id) => id, null);
  const r13Out = await batchPanel("dashboard_stats", { org_id: "org_default" });
  assert(r13Out && r13Out.ok === true && r13Out.stats && r13Out.stats.apiEnabled === 3,
    "R13-A：batch 形态宿主面板调用成功且出参还原（extractToolJson 链路不回退）", JSON.stringify(r13Out).slice(0, 120));
  assert(r13BatchInput && Array.isArray(r13BatchInput.calls) && r13BatchInput.calls.length === 1 && typeof r13BatchInput.calls[0].arguments === "string",
    "R13-A：batch 桩收到 {calls:[…]} 且 arguments 为 JSON 字符串", JSON.stringify(r13BatchInput).slice(0, 160));
  assert(r13BatchInput && JSON.parse(r13BatchInput.calls[0].arguments).org_id === "org_default",
    "R13-A：batch 入参 JSON 序列化保真（org_id 透传）");
  // R13-B：single 形态桩（无 selectRoot）——原路径透传不回退
  let r13SingleInput = null;
  const singleTools = { execute: async (input) => { r13SingleInput = input; return { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] }; } };
  const singlePanel = webMod.createPanelCallTool(singleTools, (id) => id, null);
  const r13SingleOut = await singlePanel("api_list", { org_id: "org_default" });
  assert(r13SingleOut && r13SingleOut.ok === true && r13SingleInput && r13SingleInput.callId && typeof r13SingleInput.arguments === "object" && r13SingleInput.arguments.org_id === "org_default",
    "R13-B：single 形态宿主原样透传（arguments 保持对象、callId 保留）", JSON.stringify(r13SingleInput).slice(0, 160));
  // R13-C：探测健壮性——判定边界与读取失败保守回退（detectExecuteShape 在 result.js，直接单测）
  const resultMod = await import(pathToFileURL(path.join(pluginRoot, "dist", "glue", "result.js")));
  assert(resultMod.detectExecuteShape({ selectRoot: () => ({}) }) === "batch", "R13-C：selectRoot 函数 → batch");
  assert(resultMod.detectExecuteShape({ selectRoot: {} }) === "batch", "R13-C：selectRoot 对象 → batch");
  assert(resultMod.detectExecuteShape({}) === "single" && resultMod.detectExecuteShape(null) === "single" && resultMod.detectExecuteShape(undefined) === "single",
    "R13-C：无 selectRoot / tools 为空 → single");
  const evilTools = { get selectRoot() { throw new Error("probe boom"); }, execute: async (input) => ({ content: [{ type: "text", text: JSON.stringify({ ok: true }) }] }) };
  const evilPanel = webMod.createPanelCallTool(evilTools, (id) => id, null);
  const r13EvilOut = await evilPanel("dashboard_stats", {});
  assert(r13EvilOut && r13EvilOut.ok === true, "R13-C：selectRoot getter 抛异常 → 保守回退 single（调用仍成功）");
  // R13-D：batch 无结果兜底——还原 isError 形状而非炸 undefined
  const emptyBatchTools = { selectRoot: 1, execute: async () => ({ results: [] }) };
  const emptyBatchPanel = webMod.createPanelCallTool(emptyBatchTools, (id) => id, null);
  const r13Empty = await emptyBatchPanel("dashboard_stats", {});
  assert(r13Empty && r13Empty.ok === false, "R13-D：batch 无结果时还原 isError 形状（不炸 undefined）", JSON.stringify(r13Empty).slice(0, 120));
  // R13-E：源级固化——命令面/面板面/产物三处接线
  const glueIndexSrc = fs.readFileSync(path.join(pluginRoot, "glue-src", "index.js"), "utf8");
  assert(glueIndexSrc.includes("executeHostToolCall(ctx.tools,"), "R13-E：命令面 callTool 走 executeHostToolCall（ctx.tools 形态探测）");
  assert(glueIndexSrc.includes("createPanelCallTool(ctx.tools,"), "R13-E：setupWebPanel 传 ctx.tools（原 execute 包装函数已移除）");
  const glueWebSrcR13 = fs.readFileSync(path.join(pluginRoot, "glue-src", "web.js"), "utf8");
  assert(glueWebSrcR13.includes("createPanelCallTool(tools,") && glueWebSrcR13.includes("executeHostToolCall(tools,"),
    "R13-E：面板面首参 tools、send() 经 executeHostToolCall");
  assert(!glueWebSrcR13.includes("const send = (a) => execute({"), "R13-E：面板面不再直接调用旧 execute 包装");
  const distResultSrc = fs.readFileSync(path.join(pluginRoot, "dist", "glue", "result.js"), "utf8");
  assert(distResultSrc.includes("export function detectExecuteShape") && distResultSrc.includes("export async function executeHostToolCall"),
    "R13-E：形态自适应执行器在 dist 产物（result.js）");
  // ══ R14（0.5.0）：加固版双凭证——宿主精确名 dsh-auth cookie + Origin 信任集合（安全评审 Option A）══
  // R14-A：精确 cookie 名派生（browser-auth.ts cookieName 同款，独立 node:crypto 对拍）
  const mkReq = (headers) => ({ headers });
  const webOrigin14 = "http://127.0.0.1:3080";
  const cookieName14 = webMod.deriveHostCookieName(webOrigin14);
  const expectedName14 = "dsh-auth-" + createHash("sha256").update("127.0.0.1:3080").digest("base64url");
  assert(cookieName14 === expectedName14 && cookieName14.startsWith("dsh-auth-"),
    "R14-A：deriveHostCookieName = dsh-auth- + base64url(sha256(host:port))（browser-auth.ts 同款）", cookieName14 + " vs " + expectedName14);
  assert(webMod.deriveHostCookieName("https://demo.example.com") === "dsh-auth-" + createHash("sha256").update("https://demo.example.com").digest("base64url"),
    "R14-A：HTTPS origin 形态 authority = 整体 origin（requestAudience secure 语义）");
  assert(webMod.deriveHostCookieName("not a url") === "", "R14-A：非法 origin → 空名（不抛）");
  // R14-B：exactCookieValue 精确名全等提取（宽松 dsh-auth-* 前缀匹配不回来——R8-sec 向量关闭）
  assert(webMod.exactCookieValue(mkReq({ cookie: cookieName14 + "=abc123" }), cookieName14) === "abc123", "R14-B：精确名 cookie 值提取");
  assert(webMod.exactCookieValue(mkReq({ cookie: "dsh-auth-forged=x; other=y" }), cookieName14) === null, "R14-B：伪造名 cookie 不匹配（精确名全等）");
  assert(webMod.exactCookieValue(mkReq({ cookie: cookieName14 + "=" }), cookieName14) === null, "R14-B：空值 cookie 视为不存在");
  assert(webMod.exactCookieValue(mkReq({}), cookieName14) === null && webMod.exactCookieValue(mkReq({ cookie: "x=1" }), "") === null, "R14-B：无 cookie / 空名 → null");
  // R14-C：cookie 路径 Origin 信任集合（dsh-app:// 白名单 / 同源 / 无 Origin 转发路径；任意跨源拒绝）
  assert(webMod.cookieOriginTrusted(mkReq({ origin: "dsh-app://app" }), webOrigin14) === true, "R14-C：dsh-app:// 桌面形态白名单 → 信任");
  assert(webMod.cookieOriginTrusted(mkReq({ origin: "dsh-app://anything" }), webOrigin14) === true, "R14-C：dsh-app:// 前缀白名单（形态级）→ 信任");
  assert(webMod.cookieOriginTrusted(mkReq({}), webOrigin14) === true, "R14-C：无 Origin 无 site（桌面 forwardWebRequest 转发路径）→ 信任");
  assert(webMod.cookieOriginTrusted(mkReq({ origin: "http://127.0.0.1:3080", "sec-fetch-site": "same-origin" }), webOrigin14) === true, "R14-C：同源 Origin → 信任");
  assert(webMod.cookieOriginTrusted(mkReq({ origin: "http://localhost:3080", "sec-fetch-site": "same-origin" }), webOrigin14) === true, "R14-C：loopback 别名（localhost↔127.0.0.1）→ 信任");
  assert(webMod.cookieOriginTrusted(mkReq({ origin: "http://evil.example.com", "sec-fetch-site": "cross-site" }), webOrigin14) === false, "R14-C：任意跨源 Origin → 不信任（0.3.7 CSRF 向量保持关闭）");
  assert(webMod.cookieOriginTrusted(mkReq({ "sec-fetch-site": "cross-site" }), webOrigin14) === false, "R14-C：跨源 site 且无 Origin → 不信任");
  // R14-D：handle 判定顺序源级固化（token 先行 → 精确名 cookie + 信任 Origin → 同源 401 → 跨源 403）
  const glueWebSrcR14 = fs.readFileSync(path.join(pluginRoot, "glue-src", "web.js"), "utf8");
  assert(glueWebSrcR14.includes("let cookieOk = trusted && exactCookieValue(req, deriveHostCookieName(webOrigin)) !== null; // 通道 a"),
    "R14-D：通道 a cookie 凭证 = 精确名匹配 + Origin 信任集合（trusted 前置短路）");
  const tokPos14 = glueWebSrcR14.indexOf("if (!checkToken(req, token)) {");
  const trustedPos14 = glueWebSrcR14.indexOf("const trusted = cookieOriginTrusted");
  assert(tokPos14 >= 0 && trustedPos14 > tokPos14, "R14-D：判定顺序 token 先行、cookie 为第二凭证");
  assert(glueWebSrcR14.includes("code: 'unauthorized', message: '凭证缺失或不符（请刷新页面）'"), "R14-D：同源无有效凭证 → 401（文案双凭证化）");
  assert(!glueWebSrcR14.includes("startsWith('dsh-auth-')") && !glueWebSrcR14.includes("hasHostSession"), "R14-D：宽松 dsh-auth-* 前缀匹配不回归（R8-sec 防线保持）");
  // R14-E（0.5.1）：通道 b——桌面壳 dsh-desktop-session 凭据交宿主 ConnectionAuthentication 亲验（真实桌面实证修复）
  const mkCtx = (authenticate) => ({ get: (name) => (name === 'connection.authentication' && authenticate ? { authenticate } : undefined) });
  const cookieReq = mkReq({ cookie: 'dsh-desktop-session=dsk.abc.secret' });
  assert(await webMod.desktopSessionAdmitted(mkCtx(async () => ({ peer: {} })), cookieReq) === true,
    "R14-E：桌面会话凭据 + 宿主 authenticate 通过（{peer} truthy）→ 放行");
  assert(await webMod.desktopSessionAdmitted(mkCtx(async () => false), cookieReq) === false,
    "R14-E：宿主 authenticate 拒绝（falsy）→ 不放行");
  assert(await webMod.desktopSessionAdmitted(mkCtx(async () => { throw new Error('boom'); }), cookieReq) === false,
    "R14-E：authenticate 异常 → 保守拒绝");
  assert(await webMod.desktopSessionAdmitted(mkCtx(async () => ({ peer: {} })), mkReq({ cookie: 'other=x' })) === false,
    "R14-E：无 dsh-desktop-session cookie → 不调宿主直接拒绝");
  assert(await webMod.desktopSessionAdmitted({ get: () => { throw new Error('without inject'); } }, cookieReq) === false,
    "R14-E：宿主服务缺席（monorepo 形态）→ 保守拒绝");
  assert(glueWebSrcR14.includes("desktopSessionAdmitted(ctx, req)") && glueWebSrcR14.includes("dsh-desktop-session"),
    "R14-E：handle 判定接入通道 b（dsh-desktop-session + 宿主亲验）");
await flush();
OP_STUBS.dashboard_stats = DASH; // 还原
// R5-e：组织下拉非空（数据正常时列出 orgs——与 P1 根因同源验证）
vm.runInContext('APP.goto("overview")', sandboxWindow);
await flush();
var navText = vm.runInContext('(function(el){ return el ? el.getText() : ""; })(document.querySelector(".knav"))', sandboxWindow);
assert(navText.includes('总部'), 'R5-e：组织切换器列出启用组织（总部）');

console.log(`\nmount-test：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
