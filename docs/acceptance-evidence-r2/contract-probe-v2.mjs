/* 二期验收独立契约探针（自写，不复用包内 smoke）
   覆盖：tools/list=36 · target_table 建表→绑定→写入→缺列策略两分支 · alert_channels Webhook 真实发送+outbox 流转+redeliver ·
        schedule_reconcile 幂等 · R4-N1 老化行并发 redeliver 实收 1 次 · 一期回归（call_start 异步链/org_mismatch/脱敏/schedule 三拦截）
   运行：node docs/acceptance-evidence-r2/contract-probe-v2.mjs   */
import { Client } from '../../plugin/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../plugin/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const PLUGIN = path.join(ROOT, 'plugin');
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'acc2-probe-home-'));
process.env.AI_CONNECTOR_HOME = tmpHome;

let passed = 0, failed = 0;
const assert = (c, name, extra) => { if (c) { passed++; console.log('  ✓ ' + name); } else { failed++; console.error('  ✗ ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 260) : '')); } };
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content ?? []).map(b => (typeof b.text === 'string' ? b.text : '')).join('');
  let v = null; try { v = JSON.parse(text); } catch { v = { _raw: text.slice(0, 200) }; }
  return { v, isError: r.isError === true };
};
const waitTerminal = async (callId, maxMs = 30000) => {
  let st = { status: 'running' }; const t0 = Date.now();
  while (st.status === 'running' && Date.now() - t0 < maxMs) {
    await new Promise(r => setTimeout(r, 300));
    st = (await call('call_status', { org_id: 'org_default', call_id: callId })).v;
  }
  return st;
};

/* Webhook 桩：记录密钥头与请求体次数 */
const hits = [];
const hook = http.createServer((req, res) => {
  let b = '';
  req.on('data', c => { b += c; });
  req.on('end', () => { hits.push({ secret: req.headers['x-webhook-secret'] ?? null, body: b.slice(0, 120) }); res.end('ok'); });
});
await new Promise(r => hook.listen(0, '127.0.0.1', r));
const hookPort = hook.address().port;

/* 上游假 API：Bearer right-token 通过 */
const upHits = [];
const up = http.createServer((req, res) => {
  let b = ''; req.on('data', c => { b += c; });
  req.on('end', () => {
    upHits.push(req.headers.authorization || '');
    const ok = req.headers.authorization === 'Bearer right-token';
    if (ok) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ code: 0, data: { items: [{ order_no: 'A1', customer: 'C1', amount: '9.9', extra_col: '新列值' }] } })); }
    else { res.statusCode = 401; res.end('{"error":"unauthorized"}'); }
  });
});
await new Promise(r => up.listen(0, '127.0.0.1', r));
const upPort = up.address().port;

const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(PLUGIN, 'dist', 'server.mjs')], env: { ...process.env } });
const client = new Client({ name: 'acceptance-probe-v2', version: '0.0.1' });
await client.connect(transport);
console.log('# 二期独立契约探针 · HOME=' + tmpHome);

/* ---- 1. tools/list 恰 36 ---- */
const tools = await client.listTools();
assert(tools.tools.length === 36, 'tools/list 恰 36 个工具', tools.tools.length);
const names = tools.tools.map(t => t.name);
assert(['target_table_list', 'target_table_save', 'target_table_delete', 'alert_channels', 'schedule_reconcile'].every(n => names.includes(n)), '二期 5 工具在列');

/* ---- 2. target_table 建表 + 连接器（wrong-token，缺列分支延后至换正确密钥后） ---- */
const tt = await call('target_table_save', { org_id: 'org_default', table: 'probe_orders', columns: [{ name: 'order_no', type: '字符串' }, { name: 'customer', type: '字符串' }, { name: 'amount', type: '数字' }], match_key: 'order_no' });
assert(tt.v && !tt.v.error, 'target_table_save 建表成功', tt.v);
const ca = await call('api_create', { org_id: 'org_default', name: '二期探针连接器', base_url: `http://127.0.0.1:${upPort}`, auth: 'bearer', auth_cfg: { token: 'wrong-token' } });
const connId = ca.v && (ca.v.connector || ca.v).id;
await call('api_update', { org_id: 'org_default', id: connId, enabled: true }); // 新建默认停用，探针场景启用
assert(!!connId, 'api_create 成功');
await call('endpoint_save', { org_id: 'org_default', connector_id: connId, endpoint: { name: '写自动加列', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: 'probe_orders', mode: 'insert', match_key: 'order_no', mappings: [{ src: '$.order_no', target: 'order_no', type: '字符串', required: false }, { src: '$.extra_col', target: 'extra_col', type: '字符串', required: false }], on_schema_mismatch: 'auto_add_column' } });

/* ---- 3. 认证失败回归（脱敏）+ 告警规则驱动 outbox：Webhook 真实发送 + 流转 + redeliver ---- */
const bad = await call('call_start', { org_id: 'org_default', connector_id: connId, target: '写自动加列', params: {} }); // wrong-token → 401
const badSt = await waitTerminal(bad.v.call_id);
assert(badSt.status === 'failed' || badSt.status === 'rejected', '认证失败终态 failed/rejected', badSt.status);
const li0 = await call('log_info', { org_id: 'org_default', id: badSt.log_id || (await call('list_logs', { org_id: 'org_default', page: 1, page_size: 3 })).v.items[0].id });
assert(!JSON.stringify(li0.v).includes('wrong-token'), '回归：日志/详情无明文密钥（wrong-token）');

const chSave = await call('alert_channels', { org_id: 'org_default', action: 'save', channel: { type: 'webhook', name: '验收桩', url: `http://127.0.0.1:${hookPort}/hook`, secret_header_name: 'x-webhook-secret', secret_header_value: 'whsec-789', enabled: true } });
const chId = chSave.v && (chSave.v.channel_id || (chSave.v.channel || {}).id);
assert(!!chId, 'alert_channels save（webhook+密钥头）', chSave.v);
const chList = await call('alert_channels', { org_id: 'org_default', action: 'list' });
const savedCfg = (chList.v.channels || []).find(c => c.id === chId);
assert(savedCfg && savedCfg.config.secret_header_value === '••••', 'H1：密钥头读侧脱敏（••••）', savedCfg && savedCfg.config);
const chTest = await call('alert_channels', { org_id: 'org_default', action: 'test', id: chId, channel: { id: chId, type: 'webhook', name: '验收桩', url: `http://127.0.0.1:${hookPort}/hook`, secret_header_name: 'x-webhook-secret', secret_header_value: 'whsec-789', enabled: true } });
await new Promise(r => setTimeout(r, 800));
assert(chTest.v && !chTest.v.error, 'alert_channels test 受理');
assert(hits.some(h => h.secret === 'whsec-789' && /test|测试/.test(h.body)), 'Webhook 真实发送：桩收到密钥头 x-webhook-secret=whsec-789', hits);
/* 告警规则（失败率阈值 1%，绑定渠道）+ 连续失败调用 → 规则评估 → outbox → sent */
await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '探针失败率规则', metric: '失败率', window: 15, threshold: 1, channels: [chId], silence: 0, enabled: true } });
for (let i = 0; i < 11; i++) await call('call_start', { org_id: 'org_default', connector_id: connId, target: '写自动加列', params: {} });
await new Promise(r => setTimeout(r, 3000));
let ob = await call('alert_channels', { org_id: 'org_default', action: 'list' });
let obRow = (ob.v.outbox || [])[0];
assert(!!obRow, '规则评估触发渠道告警：outbox 行产生', ob.v.outbox && ob.v.outbox.length);
if (obRow && obRow.status !== 'sent') {
  await new Promise(r => setTimeout(r, 2000));
  ob = await call('alert_channels', { org_id: 'org_default', action: 'list' });
  obRow = (ob.v.outbox || [])[0];
}
assert(obRow && obRow.status === 'sent', 'outbox 状态流转至 sent', obRow);
const nBefore = hits.length;
const rd = await call('alert_channels', { org_id: 'org_default', action: 'redeliver', outbox_id: obRow.id });
assert(rd.v && !rd.v.error, 'redeliver 受理');
await new Promise(r => setTimeout(r, 1200));
assert(hits.length === nBefore, 'M2 守卫：sent 行 redeliver 不再重发（hits 不变）', { before: nBefore, after: hits.length });

/* ---- 3.5 换正确密钥 → 缺列策略两分支 ---- */
await call('api_update', { org_id: 'org_default', id: connId, auth_cfg: { token: 'right-token' } });
await call('endpoint_save', { org_id: 'org_default', connector_id: connId, endpoint: { name: '写错误策略', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: 'probe_orders', mode: 'insert', match_key: 'order_no', mappings: [{ src: '$.order_no', target: 'order_no', type: '字符串', required: false }, { src: '$.nope', target: 'not_a_col', type: '字符串', required: false }], on_schema_mismatch: 'error' } });
const cs1 = await call('call_start', { org_id: 'org_default', connector_id: connId, target: '写错误策略', params: {} });
const st1 = await waitTerminal(cs1.v.call_id);
assert(st1.status === 'failed' && /缺列/.test(st1.error?.message || '') && /on_schema_mismatch=error/.test(st1.error?.message || ''), '缺列策略=error：终态 failed 并报「目标表缺列（策略 on_schema_mismatch=error）」', st1.error);
await call('endpoint_save', { org_id: 'org_default', connector_id: connId, endpoint: { name: '写自动加列', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: 'probe_orders', mode: 'insert', match_key: 'order_no', mappings: [{ src: '$.order_no', target: 'order_no', type: '字符串', required: false }, { src: '$.extra_col', target: 'extra_col', type: '字符串', required: false }], on_schema_mismatch: 'auto_add_column' } });
const cs2 = await call('call_start', { org_id: 'org_default', connector_id: connId, target: '写自动加列', params: {} });
const st2 = await waitTerminal(cs2.v.call_id);
assert(st2.status === 'completed', '缺列策略=auto_add_column：终态 completed（新列自动加）', st2.error);
const tl = await call('target_table_list', { org_id: 'org_default' });
const tbl = (tl.v.tables || tl.v.items || []).find(t => t.table === 'probe_orders' || t.name === 'probe_orders');
assert(!!tbl, 'target_table_list 可见建表');
const rowsTxt = JSON.stringify(tbl);
assert(/extra_col/.test(rowsTxt), 'auto_add_column 后 extra_col 列出现在表结构', rowsTxt.slice(0, 200));

/* ---- 4. schedule_reconcile 幂等 ---- */
const tk = await call('task_create', { org_id: 'org_default', name: '对账探针任务', connector_id: connId, target: '写自动加列', schedule: { type: 'every', seconds: 300 }, time_zone: 'Asia/Shanghai' });
const taskId = tk.v && (tk.v.task || tk.v).task_id;
assert(!!taskId, 'task_create 出参含 task_id', tk.v);
await call('task_update', { org_id: 'org_default', id: taskId, host_schedule_id: 'SCH-PROBE-1' });
const r1 = await call('schedule_reconcile', { org_id: 'org_default', host_schedules: ['SCH-OTHER-1'], generate_ticket: true });
const lostN1 = (r1.v.lost || []).length, tickN1 = (r1.v.tickets || []).length;
assert(lostN1 === 1 && tickN1 === 1, '对账发现绑定丢失并开单（1/1）', r1.v);
const r2 = await call('schedule_reconcile', { org_id: 'org_default', host_schedules: ['SCH-OTHER-1'], generate_ticket: true });
const tickN2 = (r2.v.tickets || []).length;
assert(tickN2 === 1 && (r2.v.tickets || [])[0] === (r1.v.tickets || [])[0], '再次对账幂等：工单数恒定且复用同 id', r2.v.tickets);
const r3 = await call('schedule_reconcile', { org_id: 'org_default', host_schedules: ['SCH-PROBE-1'], generate_ticket: true });
assert((r3.v.lost || []).length === 0, '宿主清单恢复后 lost 归零（bind_lost 复位）', r3.v.lost);

/* ---- 5. R4-N1：老化 failed 行并发 redeliver ×2 → 实收 1 次 ---- */
const { Store } = await import(pathToFileURL(path.join(PLUGIN, 'dist', 'store.js')).href);
const store2 = new Store(); // 读同一 AI_CONNECTOR_HOME
const oid = 'ob-r4n1-' + Date.now();
const chRow = store2.meta.prepare('SELECT * FROM channels WHERE id=?').get(chId);
store2.meta.prepare("INSERT INTO channel_outbox(id,org_id,ts,channel_id,rule,ticket,status,attempts,error,payload,claimed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
  .run(oid, 'org_default', Date.now(), chId, 'rule-probe', '', 'failed', 1, '', JSON.stringify({ text: 'R4-N1 老化行', probe: true }), 0);
store2.meta.prepare('UPDATE channel_outbox SET claimed_at=? WHERE id=?').run(Date.now() - 3 * 60000, oid); // 老化 claimed_at（3 分钟前）
store2.meta.prepare("UPDATE channel_outbox SET status='failed' WHERE id=?").run(oid);
const n0 = hits.length;
const p1 = call('alert_channels', { org_id: 'org_default', action: 'redeliver', outbox_id: oid });
const p2 = call('alert_channels', { org_id: 'org_default', action: 'redeliver', outbox_id: oid });
await Promise.all([p1, p2]);
await new Promise(r => setTimeout(r, 2500));
const got = hits.length - n0;
const fin = store2.meta.prepare('SELECT status,attempts,claimed_at FROM channel_outbox WHERE id=?').get(oid);
assert(got === 1, 'R4-N1：老化 failed 行并发 redeliver×2 → Webhook 实收恰 1 次', { got });
assert(fin && fin.status === 'sent' && Number(fin.attempts) >= 1, '终态 sent 且 attempts 单调（无丢失更新）', fin);
store2.close?.();

/* ---- 6. 一期回归：call_start 异步链 / org_mismatch / 脱敏 / schedule 三拦截 ---- */
const mm = await call('api_info', { org_id: 'org_subsidiary', id: connId });
assert((mm.v.error || {}).code === 'org_mismatch', '回归：org_mismatch', mm.v.error);
const li = await call('log_info', { org_id: 'org_default', id: (await call('list_logs', { org_id: 'org_default', page: 1, page_size: 3 })).v.items.find(l => l.status !== 'success').id });
assert(!JSON.stringify(li.v).includes('wrong-token'), '回归：日志无明文密钥');
const tz = await call('task_create', { org_id: 'org_default', name: '回归时区任务' + (Date.now() % 1000), connector_id: connId, target: '写自动加列', schedule: { type: 'daily', time: '08:30' }, time_zone: 'Japan Standard Time' });
const tzn = tz.v && tz.v.host_schedule_request && ((tz.v.host_schedule_request.weekly || tz.v.host_schedule_request.daily || {}).time_zone);
assert(tzn === 'Asia/Tokyo', '回归：Windows 名 Japan Standard Time → Asia/Tokyo 归一', tzn);
const ev = await call('task_create', { org_id: 'org_default', name: '回归高频', connector_id: connId, target: '写自动加列', schedule: { type: 'every', seconds: 30 }, time_zone: 'Asia/Shanghai' });
assert(/frequency_too_high/.test(JSON.stringify(ev.v)), '回归：every=30 拒绝');
const longName = '名'.repeat(200);
const tc = await call('task_create', { org_id: 'org_default', name: longName, connector_id: connId, target: '写自动加列', schedule: { type: 'daily', time: '08:30' }, time_zone: 'Asia/Shanghai' });
const ttl = tc.v && tc.v.host_schedule_request && tc.v.host_schedule_request.title;
assert(ttl && ttl.length <= 120, '回归：title ≤120 截断', ttl && ttl.length);

/* ---- 收尾 ---- */
console.log(`\n二期契约探针：${passed} 通过 / ${failed} 失败`);
try { await client.close(); } catch {}
try { hook.close(); up.close(); } catch {}
try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
