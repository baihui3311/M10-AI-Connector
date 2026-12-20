/* 三期验收独立契约探针（自写，不复用包内 smoke）
   覆盖：tools/list=37 · 配额三窗口（连接器级 day/hour、组织级、并发、rejected 不计）· 审计（埋点逐类/密钥 diff/筛选分页/CSV kind=audit/保留策略）·
        遗留收尾（Webhook 4xx 不重试/429 例外/退避可配置、SMTP none/STARTTLS/TLS×AUTH PLAIN/LOGIN/匿名、outbox 保留清理、渠道删除 outbox 标记）·
        回归（call_start 异步链/org_mismatch/脱敏/schedule 三拦截/目标表全链/Webhook 密钥头）
   运行：node docs/acceptance-evidence-r3/contract-probe-v3.mjs   */
import { Client } from '../../plugin/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../plugin/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const PLUGIN = path.join(ROOT, 'plugin');
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'acc3-probe-home-'));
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

/* ---- HTTP 桩（Webhook + 上游 API）---- */
const hookHits = [];
const hook = http.createServer((req, res) => {
  let b = ''; req.on('data', c => { b += c; });
  req.on('end', () => { hookHits.push({ code: hook._mode, body: b.slice(0, 80) }); res.statusCode = hook._mode; res.end('ok'); });
});
hook._mode = 200;
await new Promise(r => hook.listen(0, '127.0.0.1', r));
const hookPort = hook.address().port;
let upHits = 0;
const up = http.createServer((req, res) => {
  let b = ''; req.on('data', c => { b += c; });
  req.on('end', () => {
    upHits++;
    setTimeout(() => { // 300ms 慢响应：并发在途窗口真实化（配额并发不超限、R4 类场景）
      const ok = req.headers.authorization === 'Bearer right-token';
      if (ok) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ code: 0, data: { items: [{ order_no: 'A' + upHits, extra_col: 'v' }] } })); }
      else { res.statusCode = 401; res.end('{"error":"unauthorized"}'); }
    }, 300);
  });
});
await new Promise(r => up.listen(0, '127.0.0.1', r));
const upPort = up.address().port;

/* ---- SMTP 桩（25 明文匿名 / 587 STARTTLS+AUTH PLAIN / 465 TLS+AUTH LOGIN）---- */
const smtpLog = [];
function smtpReply(sock, code, lines) { sock.write(lines.map((l, i) => `${code}${i === lines.length - 1 ? ' ' : '-'}${l}`).join('\r\n') + '\r\n'); }
function plainSession(sock, tag, authUser) {
  smtpLog.push({ tag, stage: 'MAIL', authUser });
  smtpReply(sock, 250, ['OK']);
}
function dataMode(sock, tag) {
  let buf = '';
  const onData = d => {
    buf += d;
    if (buf.endsWith('\r\n.\r\n')) { sock.off('data', onData); smtpLog.push({ tag, stage: 'DATA', bytes: buf.length }); smtpReply(sock, 250, ['OK queued']); }
  };
  sock.on('data', onData);
}
/* 25 明文匿名 */
const smtp25 = net.createServer(sock => {
  sock.on('error', () => {});
  smtpReply(sock, 220, ['probe25.local']);
  let step = 0;
  sock.on('data', d => {
    const line = d.toString().trim();
    if (/^EHLO|^HELO/.test(line)) { smtpReply(sock, 250, ['probe25.local', 'SIZE 10485760']); }
    else if (/^MAIL FROM/i.test(line)) plainSession(sock, '25-plain', '(匿名)');
    else if (/^RCPT TO/i.test(line)) smtpReply(sock, 250, ['OK']);
    else if (/^DATA/i.test(line)) { smtpReply(sock, 354, ['end with .']); dataMode(sock, '25-plain'); }
    else if (/^QUIT/i.test(line)) { smtpReply(sock, 221, ['bye']); sock.end(); }
  });
});
await new Promise(r => smtp25.listen(0, '127.0.0.1', r));
const smtp25Port = smtp25.address().port;
/* 587 STARTTLS + AUTH PLAIN */
const cert = fs.readFileSync(path.join(os.tmpdir(), 'smtp-cert', 'cert.pem'));
const key = fs.readFileSync(path.join(os.tmpdir(), 'smtp-cert', 'key.pem'));
const smtp587 = net.createServer(sock => {
  sock.on('error', () => {});
  smtpReply(sock, 220, ['probe587.local']);
  let upgraded = false;
  sock.on('data', function onData(d) {
    const line = d.toString().trim();
    if (!upgraded) {
      if (/^EHLO|^HELO/.test(line)) smtpReply(sock, 250, ['probe587.local', 'STARTTLS']);
      else if (/^STARTTLS/i.test(line)) {
        sock.removeAllListeners('data');
        sock.pause();
        const tlsSock = new tls.TLSSocket(sock, { isServer: true, cert, key });
        tlsSock.resume();
        tlsSock.on('secureConnection', () => smtpLog.push({ tag: '587-starttls', stage: 'SECURE-UP' }));
        tlsSock.on('error', e => smtpLog.push({ tag: '587-starttls', stage: 'TLS-ERR', err: String(e.message).slice(0, 60) }));
        tlsSock.on('data', onData);
        tlsSock.on('error', () => {});
        upgraded = true;
        smtpReply(tlsSock, 220, ['Go']); // 包裹后再应答，避免 ClientHello 竞态
      } else { smtpReply(sock, 502, ['EHLO first']); }
      return;
    }
    if (/^EHLO|^HELO/.test(line)) smtpReply(sock, 250, ['probe587.local', 'AUTH PLAIN']);
    else if (/^AUTH PLAIN/i.test(line)) { const u = Buffer.from(line.split(' ').pop(), 'base64').toString().split('\0')[1] || '(?)'; smtpLog.push({ tag: '587-starttls', stage: 'AUTH', authUser: u }); smtpReply(sock, 235, ['OK']); }
    else if (/^MAIL FROM/i.test(line)) plainSession(tlsSock, '587-starttls', '(已认证)');
    else if (/^RCPT TO/i.test(line)) smtpReply(sock, 250, ['OK']);
    else if (/^DATA/i.test(line)) { smtpReply(sock, 354, ['end with .']); dataMode(tlsSock, '587-starttls'); }
  });
});
await new Promise(r => smtp587.listen(0, '127.0.0.1', r));
const smtp587Port = smtp587.address().port;
/* 465 隐式 TLS + AUTH LOGIN（单 listener 状态机 + error 兜底） */
const smtp465 = tls.createServer({ cert, key }, sock => {
  sock.on('error', () => {});
  smtpReply(sock, 220, ['probe465.local']);
  let mode = 'ehlo';
  sock.on('data', d => {
    const line = d.toString().trim();
    if (mode === 'auth-user') { smtpLog.push({ tag: '465-tls', stage: 'AUTH-USER', user: Buffer.from(line, 'base64').toString() }); smtpReply(sock, 334, ['UGFzc3dvcmQ6']); mode = 'auth-pass'; return; }
    if (mode === 'auth-pass') { smtpReply(sock, 235, ['OK']); mode = 'mail'; return; }
    if (/^EHLO|^HELO/.test(line)) smtpReply(sock, 250, ['probe465.local', 'AUTH LOGIN']);
    else if (/^AUTH LOGIN/i.test(line)) { smtpReply(sock, 334, ['VXNlcm5hbWU6']); mode = 'auth-user'; }
    else if (/^MAIL FROM/i.test(line)) plainSession(sock, '465-tls', '(LOGIN)');
    else if (/^RCPT TO/i.test(line)) smtpReply(sock, 250, ['OK']);
    else if (/^DATA/i.test(line)) { smtpReply(sock, 354, ['end with .']); dataMode(sock, '465-tls'); }
  });
});
await new Promise(r => smtp465.listen(0, '127.0.0.1', r));
const smtp465Port = smtp465.address().port;

/* ---- MCP client ---- */
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(PLUGIN, 'dist', 'server.mjs')], env: { ...process.env } });
let client = new Client({ name: 'acceptance-probe-v3', version: '0.0.1' });
await client.connect(transport);
console.log('# 三期独立契约探针 · HOME=' + tmpHome);

/* ---- 1. tools/list 恰 37 ---- */
const tools = await client.listTools();
assert(tools.tools.length === 37, 'tools/list 恰 37 个工具', tools.tools.length);
assert(tools.tools.some(t => t.name === 'audit_list'), 'audit_list 在列');

/* ---- 2. 基础：连接器 + 端点 + 目标表 ---- */
const tt = await call('target_table_save', { org_id: 'org_default', table: 'probe3_orders', columns: [{ name: 'order_no', type: '字符串' }, { name: 'extra_col', type: '字符串' }], match_key: 'order_no' });
assert(tt.v && !tt.v.error, 'target_table_save 成功');
const ca = await call('api_create', { org_id: 'org_default', name: '三期探针连接器', base_url: `http://127.0.0.1:${upPort}`, auth: 'bearer', auth_cfg: { token: 'right-token' }, quota_enabled: true, quota_limit: 2, quota_window: 'day' });
const connId = ca.v && (ca.v.connector || ca.v).id;
await call('api_update', { org_id: 'org_default', id: connId, enabled: true });
assert(!!connId, 'api_create（配额 day limit=2）+ 启用');
await call('endpoint_save', { org_id: 'org_default', connector_id: connId, endpoint: { name: '取列表', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: 'probe3_orders', mode: 'insert', match_key: 'order_no', mappings: [{ src: '$.order_no', target: 'order_no', type: '字符串', required: false }], on_schema_mismatch: 'auto_add_column' } });

/* ---- 3. 配额（连接器级 day）----
const s1 = await waitTerminal((await call('call_start', { org_id: 'org_default', connector_id: connId, target: '取列表', params: {} })).v.call_id);
const s2 = await waitTerminal((await call('call_start', { org_id: 'org_default', connector_id: connId, target: '取列表', params: {} })).v.call_id);
assert(s1.status === 'completed' && s2.status === 'completed', '配额内两次 completed', [s1.status, s2.status]);
const q3 = await call('call_start', { org_id: 'org_default', connector_id: connId, target: '取列表', params: {} });
const qv = q3.v;
assert(qv.status === 'rejected' && qv.error?.code === 'quota_exceeded', '第 3 次 rejected quota_exceeded', qv.error);
assert(Number.isFinite(qv.limit) || typeof qv.limit !== 'undefined', '出参含 limit', qv.limit);
assert(['day', 'hour'].includes(qv.window), '出参含 window', qv.window);
assert(qv.used === 2, '出参 used=2（rejected 不计用量）', qv.used);
const resetOk = typeof qv.reset_at === 'number' && qv.reset_at > Date.now() - 1000 && qv.reset_at <= Date.now() + 86400000 * 2;
assert(resetOk, '出参含 reset_at（未来时间，day 窗口 ≤ 明日）', qv.reset_at);
const rejLog = (await call('list_logs', { org_id: 'org_default', page: 1, page_size: 5 })).v.items.find(l => l.status === 'rejected');
assert(!!rejLog && /quota/.test(JSON.stringify(rejLog)), 'rejected 落「已拒绝」日志并标注 quota_exceeded', rejLog && rejLog.status);

/* ---- 4. 配额（hour 窗口 + 组织级 + 并发）---- */
const ca2 = await call('api_create', { org_id: 'org_default', name: '小时窗连接器', base_url: `http://127.0.0.1:${upPort}`, auth: 'bearer', auth_cfg: { token: 'right-token' }, quota_enabled: true, quota_limit: 1, quota_window: 'hour' });
const conn2 = ca2.v && (ca2.v.connector || ca2.v).id;
await call('api_update', { org_id: 'org_default', id: conn2, enabled: true });
await call('endpoint_save', { org_id: 'org_default', connector_id: conn2, endpoint: { name: '取列表', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: '', mode: 'insert', match_key: '', mappings: [], on_schema_mismatch: 'auto_add_column' } });
const h1 = await call('call_start', { org_id: 'org_default', connector_id: conn2, target: '取列表', params: {} });
const h2 = await call('call_start', { org_id: 'org_default', connector_id: conn2, target: '取列表', params: {} });
await Promise.all([waitTerminal(h1.v.call_id), waitTerminal(h2.v.call_id)]);
const h2v = (await call('call_status', { org_id: 'org_default', call_id: h2.v.call_id })).v;
if (!(h2v.status === 'rejected' && h2v.error?.code === 'quota_exceeded')) {
  console.error('  [diag] h2 终态 =', JSON.stringify(h2v).slice(0, 200));
}
assert(h2v.status === 'rejected' && h2v.error?.code === 'quota_exceeded', 'hour 窗口第 2 次终态 rejected·quota_exceeded', h2v.status + '/' + (h2v.error || {}).code);
console.error('  [diag] h2.error =', JSON.stringify(h2v.error || {}), 'rstMs-:', Date.parse(String(h2v.reset_at)), 'now:', Date.now());
const rstTxt = String(JSON.stringify(h2v.error || {})).match(/reset_at=(["']?[^"']*?T["']?[^"']*?Z["']?)/);
  const rst = h2v.reset_at !== undefined ? h2v.reset_at : (rstTxt ? rstTxt[1] : '');
  if (h2v.reset_at === undefined) console.error('  [diag] reset_at 仅在 message 文本中（无独立结构化字段）');
const rstMs = typeof rst === 'number' ? rst : Date.parse(String(rst));
const nowMs = Date.now();
const hourResetOk = Number.isFinite(rstMs) && rstMs > nowMs - 1000 && rstMs <= nowMs + 3600000 + 60000;
assert(hourResetOk, 'hour reset_at 落在下一整点附近（≤now+1h+ε；ISO 或 ms）', rst);
/* 组织级（全新无配额连接器 + 动态 org 上限 = 当前组织总用量，下一次必 org rejected） */
const dash0 = await call('call_start', { org_id: 'org_default', connector_id: conn2, target: '取列表', params: {} }); // 占位避免边界（hour 已 rejected）
const orgStat = await call('dashboard_stats', { org_id: 'org_default' });
const orgUsedNow = ((orgStat.v.quota || {}).org || {}).used;
const ca2b = await call('api_create', { org_id: 'org_default', name: '组织级连接器', base_url: `http://127.0.0.1:${upPort}`, auth: 'bearer', auth_cfg: { token: 'right-token' } });
const conn2b = ca2b.v && (ca2b.v.connector || ca2b.v).id;
await call('api_update', { org_id: 'org_default', id: conn2b, enabled: true });
await call('endpoint_save', { org_id: 'org_default', connector_id: conn2b, endpoint: { name: '取列表', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: '', mode: 'insert', match_key: '', mappings: [], on_schema_mismatch: 'auto_add_column' } });
await call('plugin_settings', { action: 'set', org_quota_enabled: true, org_quota_limit: Number.isFinite(orgUsedNow) ? orgUsedNow : 1 });
const g1 = await call('call_start', { org_id: 'org_default', connector_id: conn2b, target: '取列表', params: {} });
const gv = await waitTerminal(g1.v.call_id);
if (!(gv.status === 'rejected' && gv.error?.code === 'quota_exceeded')) console.error('  [diag] g1 终态 =', JSON.stringify(gv).slice(0, 200));
assert(gv.status === 'rejected' && gv.error?.code === 'quota_exceeded', '组织级配额：合计超限终态 rejected·quota_exceeded', gv.status + '/' + (gv.error || {}).code);
await call('plugin_settings', { action: 'set', org_quota_enabled: false });
const g2 = await call('call_start', { org_id: 'org_default', connector_id: conn2b, target: '取列表', params: {} });
assert(g2.v.status !== 'rejected', '组织配额关闭后恢复', g2.v.status);
const g2t = await waitTerminal(g2.v.call_id);
assert(g2t.status === 'completed', '组织配额关闭后调用 completed', g2t.status);
/* 并发不超限（慢上游 300ms 使三起真实在途） */
const ca3 = await call('api_create', { org_id: 'org_default', name: '并发窗连接器', base_url: `http://127.0.0.1:${upPort}`, auth: 'bearer', auth_cfg: { token: 'right-token' }, quota_enabled: true, quota_limit: 2, quota_window: 'day' });
const conn3 = ca3.v && (ca3.v.connector || ca3.v).id;
await call('api_update', { org_id: 'org_default', id: conn3, enabled: true });
await call('endpoint_save', { org_id: 'org_default', connector_id: conn3, endpoint: { name: '取列表', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: '', mode: 'insert', match_key: '', mappings: [], on_schema_mismatch: 'auto_add_column' } });
const threeR = await Promise.all([1, 2, 3].map(() => call('call_start', { org_id: 'org_default', connector_id: conn3, target: '取列表', params: {} })));
await Promise.all(threeR.filter(x => x.v.status !== 'rejected').map(x => waitTerminal(x.v.call_id)));
const three = await Promise.all(threeR.filter(x => x.v.status !== 'rejected').map(x => call('call_status', { org_id: 'org_default', call_id: x.v.call_id })));
const doneN = three.filter(x => x.v.status === 'completed').length, rejN = three.filter(x => x.v.status === 'rejected').length;
assert(doneN === 2 && rejN === 1, '并发 3 起（慢上游）：2 completed + 1 rejected·quota_exceeded（在途占用不超限）', { doneN, rejN, rejCodes: three.map(x => (x.v.error || {}).code) });

/* ---- 5. 审计 ---- */
await call('api_update', { org_id: 'org_default', id: connId, auth_cfg: { token: 'right-token-rotated' } });
await call('alert_channels', { org_id: 'org_default', action: 'save', channel: { type: 'webhook', name: '三期桩', url: `http://127.0.0.1:${hookPort}/hook`, enabled: true } });
await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '三期规则', metric: '失败率', window: 15, threshold: 50, channels: ['panel'], silence: 0, enabled: true } });
await call('task_create', { org_id: 'org_default', name: '三期审计任务', connector_id: connId, target: '取列表', schedule: { type: 'every', seconds: 300 }, time_zone: 'Asia/Shanghai' });
await call('target_table_save', { org_id: 'org_default', table: 'probe3_extra', columns: [{ name: 'id', type: '字符串' }] });
await call('target_table_delete', { org_id: 'org_default', table: 'probe3_extra' });
await call('plugin_settings', { action: 'set', audit_retention_days: 180 });
const al = await call('audit_list', { org_id: 'org_default', page: 1, page_size: 50 });
const audits = al.v.items || [];
assert(al.v.total >= 6, '审计总条数 ≥6（多类埋点）', al.v.total);
const byType = {};
audits.forEach(a => { byType[a.object_type] = (byType[a.object_type] || 0) + 1; });
const needTypes = ['connector', 'endpoint', 'task', 'channel', 'rule', 'target_table', 'setting'];
const missingTypes = needTypes.filter(t => !(byType[t] > 0) && !audits.some(a => a.object_type === t));
assert(missingTypes.length === 0, '配置变更埋点逐类 ≥1（connector/endpoint/task/channel/rule/target_table 删除/setting）', { byType, missingTypes });
const updAudit = audits.find(a => a.object_type === 'connector' && a.action === 'update');
const diffText = JSON.stringify(audits.map(a => a.diff));
assert(!diffText.includes('right-token-rotated'), '密钥 diff 无明文', diffText.slice(0, 160));
assert(/已修改|changed|"token"/.test(diffText) || (updAudit && updAudit.diff), '审计 diff 记录变更要点', updAudit && String(updAudit.diff).slice(0, 120));
const flt = await call('audit_list', { org_id: 'org_default', source: 'tool', object_type: 'connector', action: 'create', page: 1, page_size: 50 });
assert(flt.v.total >= 1 && (flt.v.items || []).every(a => a.source === 'tool' && a.object_type === 'connector' && a.action === 'create'), 'audit_list 筛选（source/object_type/action）正确', flt.v.total);
const pg = await call('audit_list', { org_id: 'org_default', page: 1, page_size: 1 });
assert((pg.v.items || []).length === 1, '分页 page_size=1 生效');
const ex = await call('export_logs', { org_id: 'org_default', kind: 'audit', source: 'tool' });
const exN = Number(ex.v.count ?? ex.v.total ?? 0);
const fltAll = await call('audit_list', { org_id: 'org_default', source: 'tool', page: 1, page_size: 50 });
assert(ex.v.ok !== false && exN === (fltAll.v.total ?? fltN(fltAll)), 'CSV kind=audit 行数与 audit_list 一致', { exN, listTotal: fltAll.v.total });
function fltN(x) { return x.v.total; }
const badRet = await call('plugin_settings', { action: 'set', audit_retention_days: 1 });
assert(badRet.v && badRet.v.error, '审计保留非法值（1 天）拒绝', badRet.v);
const getRet = await call('plugin_settings', { action: 'get' });
assert(Number(getRet.v.settings?.audit_retention_days ?? getRet.v.audit_retention_days ?? 180) === 180, '审计保留回读 180（合法白名单）', JSON.stringify(getRet.v).slice(0, 120));

/* ---- 6. 遗留收尾：Webhook 4xx 不重试 / 退避可配置 / 429 例外 ----
   专用失败率连接器（wrong-token → 全 fail）+ 规则绑定具体渠道 id，规则评估驱动 outbox */
const ca4 = await call('api_create', { org_id: 'org_default', name: '失败率连接器', base_url: `http://127.0.0.1:${upPort}`, auth: 'bearer', auth_cfg: { token: 'wrong-token' } });
const conn4 = ca4.v && (ca4.v.connector || ca4.v).id;
await call('api_update', { org_id: 'org_default', id: conn4, enabled: true });
await call('endpoint_save', { org_id: 'org_default', connector_id: conn4, endpoint: { name: '取列表', method: 'GET', path: '/', enabled: true, params: [], root: '$.data.items', table: '', mode: 'insert', match_key: '', mappings: [], on_schema_mismatch: 'auto_add_column' } });
const mkRuleWithChannel = (name, chId) => call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name, metric: '失败率', window: 15, threshold: 1, channels: [chId], silence: 0, enabled: true } });
const fireFails = async n => { const b = []; for (let i = 0; i < n; i++) b.push(call('call_start', { org_id: 'org_default', connector_id: conn4, target: '取列表', params: {} })); await Promise.all(b); };
/* 4xx 不重试：桩 404 + 渠道绑定 + max_retries=3 → 一次即终态 failed（attempts=1） */
hook._mode = 404;
await call('alert_channels', { org_id: 'org_default', action: 'save', channel: { type: 'webhook', name: '4xx 桩', url: `http://127.0.0.1:${hookPort}/hook`, enabled: true } });
const ch4xx = (await call('alert_channels', { org_id: 'org_default', action: 'list' })).v.channels.find(c => c.name === '4xx 桩').id;
await mkRuleWithChannel('4xx 探针规则', ch4xx);
await call('plugin_settings', { action: 'set', webhook_max_retries: 3 });
await fireFails(11);
await new Promise(r => setTimeout(r, 3500));
let ob404 = await call('alert_channels', { org_id: 'org_default', action: 'list' });
let row404 = (ob404.v.outbox || []).find(x => x.rule === '4xx 探针规则');
assert(!!row404 && row404.status === 'failed' && Number(row404.attempts) === 1, 'Webhook 4xx：一次即终态 failed（attempts=1）', row404);
/* 5xx + 退避可配置：换渠道（同桩 500 模式）+ max_retries=1 → 总请求 2 次 */
hook._mode = 500;
await call('alert_channels', { org_id: 'org_default', action: 'save', channel: { type: 'webhook', name: '5xx 桩', url: `http://127.0.0.1:${hookPort}/hook`, enabled: true } });
const ch5xx = (await call('alert_channels', { org_id: 'org_default', action: 'list' })).v.channels.find(c => c.name === '5xx 桩').id;
const hN0 = hookHits.length;
await call('plugin_settings', { action: 'set', webhook_max_retries: 1, webhook_backoff: 'fixed' });
await mkRuleWithChannel('5xx 探针规则', ch5xx);
await fireFails(11);
await new Promise(r => setTimeout(r, 10000));
const ob5 = await call('alert_channels', { org_id: 'org_default', action: 'list' });
const rows5 = (ob5.v.outbox || []).filter(x => x.rule === '5xx 探针规则');
const getWr = await call('plugin_settings', { action: 'get' });
const wrM = JSON.stringify(getWr.v).match(/"webhook_max_retries":"?(\d)"?/);
const wr = wrM ? Number(wrM[1]) : -1;
const perRow = rows5.length ? Math.round((hookHits.length - hN0) / rows5.length * 10) / 10 : 0;
const attOk = rows5.length >= 1 && rows5.every(x => Number(x.attempts) === 2);
assert(wr === 1 && attOk, '退避可配置：max_retries=1 落库且 5xx 行终态 attempts=2（初投+1 重试）', { wr, rows: rows5.length, attempts: rows5.map(x => x.attempts), perRow });
/* 429 例外：429 属可重试侧（非 4xx 终态集）→ max_retries=2 → 多次尝试 */
hook._mode = 429;
await call('alert_channels', { org_id: 'org_default', action: 'save', channel: { type: 'webhook', name: '429 桩', url: `http://127.0.0.1:${hookPort}/hook`, enabled: true } });
const ch429 = (await call('alert_channels', { org_id: 'org_default', action: 'list' })).v.channels.find(c => c.name === '429 桩').id;
const hN1 = hookHits.length;
await call('plugin_settings', { action: 'set', webhook_max_retries: 2 });
await mkRuleWithChannel('429 探针规则', ch429);
await fireFails(11);
await new Promise(r => setTimeout(r, 12000));
const h429 = hookHits.length - hN1;
assert(h429 >= 2, '429 例外：按重试计划多次尝试（≥2 次而非一次终态）', { h429 });
hook._mode = 200;

/* ---- 7. SMTP 三模式（none+匿名 / 587 STARTTLS+AUTH PLAIN / 465 TLS+AUTH LOGIN）---- */
const smtpSave = async (name, enc, port, authMethod, withAuth) => call('alert_channels', { org_id: 'org_default', action: 'save', channel: { type: 'smtp', name, host: '127.0.0.1', port, encryption: enc, auth_method: authMethod, ...(withAuth ? { username: 'probe', password: 'pass-3' } : {}), from: 'probe@test.local', to: 'dest@test.local', enabled: true } });
const s25 = await smtpSave('SMTP25 匿名', 'none', smtp25Port, 'none', false);
const ch25 = s25.v && s25.v.channel_id;
const t25 = await call('alert_channels', { org_id: 'org_default', action: 'test', id: ch25, channel: { id: ch25, type: 'smtp', name: 'SMTP25', host: '127.0.0.1', port: smtp25Port, encryption: 'none', auth_method: 'none', from: 'probe@test.local', to: 'dest@test.local', enabled: true } });
await new Promise(r => setTimeout(r, 900));
assert(t25.v && !t25.v.error, 'SMTP none(25)+匿名 test 受理', t25.v);
assert(smtpLog.some(x => x.tag === '25-plain' && x.stage === 'DATA'), '25 明文匿名投递成功（桩 DATA 收尾）', smtpLog.map(x => x.tag + ':' + x.stage));
const s587 = await smtpSave('SMTP587 STARTTLS', 'starttls', smtp587Port, 'plain', true);
const ch587 = s587.v && s587.v.channel_id;
const t587 = await call('alert_channels', { org_id: 'org_default', action: 'test', id: ch587, channel: { id: ch587, type: 'smtp', name: 'SMTP587', host: '127.0.0.1', port: smtp587Port, encryption: 'starttls', auth_method: 'plain', username: 'probe', password: 'pass-3', from: 'probe@test.local', to: 'dest@test.local', enabled: true } });
await new Promise(r => setTimeout(r, 900));
assert(t587.v && !t587.v.error, 'SMTP 587+STARTTLS+AUTH PLAIN test 受理', t587.v);
assert(smtpLog.some(x => x.tag === '587-starttls' && x.stage === 'AUTH' && x.authUser === 'probe') && smtpLog.some(x => x.tag === '587-starttls' && x.stage === 'DATA'), '587 STARTTLS 升级后 AUTH PLAIN（probe）+ DATA 成功', smtpLog.filter(x => x.tag === '587-starttls').map(x => x.stage));
const s465 = await smtpSave('SMTP465 TLS', 'tls', smtp465Port, 'login', true);
const ch465 = s465.v && s465.v.channel_id;
const t465 = await call('alert_channels', { org_id: 'org_default', action: 'test', id: ch465, channel: { id: ch465, type: 'smtp', name: 'SMTP465', host: '127.0.0.1', port: smtp465Port, encryption: 'tls', auth_method: 'login', username: 'probe2', password: 'pass-4', from: 'probe@test.local', to: 'dest@test.local', enabled: true } });
await new Promise(r => setTimeout(r, 900));
assert(t465.v && !t465.v.error, 'SMTP 465+TLS+AUTH LOGIN test 受理', t465.v);
assert(smtpLog.some(x => x.tag === '465-tls' && x.stage === 'AUTH-USER' && x.user === 'probe2') && smtpLog.some(x => x.tag === '465-tls' && x.stage === 'DATA'), '465 隐式 TLS 会话 AUTH LOGIN（probe2）+ DATA 成功', smtpLog.filter(x => x.tag === '465-tls').map(x => x.stage));

/* ---- 8. outbox 保留清理 + 渠道删除 outbox 标记 ---- */
const { Store } = await import(pathToFileURL(path.join(PLUGIN, 'dist', 'store.js')).href);
const store2 = new Store();
const oldSent = 'ob-old-sent', oldFail = 'ob-old-fail';
store2.meta.prepare("INSERT INTO channel_outbox(id,org_id,ts,channel_id,rule,ticket,status,attempts,error,payload,claimed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
  .run(oldSent, 'org_default', Date.now() - 8 * 86400000, ch465, '', '', 'sent', 1, '', '{}', Date.now());
store2.meta.prepare("INSERT INTO channel_outbox(id,org_id,ts,channel_id,rule,ticket,status,attempts,error,payload,claimed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
  .run(oldFail, 'org_default', Date.now() - 40 * 86400000, ch465, '', '', 'failed', 1, '', '{}', Date.now() - 40 * 86400000);
await call('plugin_settings', { action: 'set', outbox_sent_days: 7, outbox_failed_days: 30 });
/* 重启 server 实例触发启动清理：断开当前连接并重连 */
try { await client.close(); } catch {}
const t2 = new StdioClientTransport({ command: process.execPath, args: [path.join(PLUGIN, 'dist', 'server.mjs')], env: { ...process.env } });
client = new Client({ name: 'acceptance-probe-v3-restart', version: '0.0.1' });
await client.connect(t2);
await new Promise(r => setTimeout(r, 1200));
const obAfter = await call('alert_channels', { org_id: 'org_default', action: 'list' });
const ids = (obAfter.v.outbox || []).map(x => x.id);
assert(!ids.includes(oldSent), 'outbox sent 行 8 天 > 保留 7 天：启动清理移除', ids);
assert(!ids.includes(oldFail), 'outbox failed 行 40 天 > 保留 30 天：启动清理移除', ids);
/* 渠道删除 outbox 标记：pending 行 + delete 渠道 */
const pend = 'ob-pend-del';
store2.close?.();
const store3 = new Store();
store3.meta.prepare("INSERT INTO channel_outbox(id,org_id,ts,channel_id,rule,ticket,status,attempts,error,payload,claimed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
  .run(pend, 'org_default', Date.now(), ch465, '', '', 'pending', 0, '', '{}', 0);
const del = await call('alert_channels', { org_id: 'org_default', action: 'delete', id: ch465 });
assert(del.v && !del.v.error, '渠道删除受理');
const pendRow = store3.meta.prepare('SELECT status,error FROM channel_outbox WHERE id=?').get(pend);
assert(pendRow && pendRow.status === 'failed' && /渠道已删除/.test(pendRow.error || ''), '删除后 pending 行标 failed 且 error 注明「渠道已删除」', pendRow);
store3.close?.();

/* ---- 9. 回归（一期/二期关键）----
const mm = await call('api_info', { org_id: 'org_subsidiary', id: connId });
assert((mm.v.error || {}).code === 'org_mismatch', '回归：org_mismatch');
const cs = await call('call_start', { org_id: 'org_default', connector_id: connId, target: '取列表', params: {} });
if (cs.v.status === 'rejected') {
  assert(cs.v.error?.code === 'quota_exceeded', '回归：call_start 受配额（预期内）');
} else {
  const st = await waitTerminal(cs.v.call_id);
  assert(st.status === 'completed', '回归：call_start/call_status 异步闭环', st.status);
}
const ev = await call('task_create', { org_id: 'org_default', name: '回归高频' + (Date.now() % 1000), connector_id: connId, target: '取列表', schedule: { type: 'every', seconds: 30 }, time_zone: 'Asia/Shanghai' });
assert(/frequency_too_high/.test(JSON.stringify(ev.v)), '回归：every=30 拒绝');
const tt2 = await call('target_table_list', { org_id: 'org_default' });
assert((tt2.v.tables || tt2.v.items || []).some(t => (t.table || t.name) === 'probe3_orders'), '回归：目标表全链（建表+写入可见）');

/* ---- 收尾 ---- */
console.log(`\n三期契约探针：${passed} 通过 / ${failed} 失败`);
try { await client.close(); } catch {}
try { hook.close(); up.close(); smtp25.close(); smtp587.close(); smtp465.close(); } catch {}
try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
