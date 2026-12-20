/* 验收独立契约探针（不复用包内 smoke 代码，自写调用）
   覆盖：tools/list=31 · Windows 时区名归一 · title≤120 截断 · every<60 拒绝 · org_mismatch · call_start 秒回→call_status 终态 · 日志脱敏
   运行：node docs/acceptance-evidence/contract-probe.mjs   */
import { Client } from '../..//plugin/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../plugin/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { Server } from '../../plugin/node_modules/@modelcontextprotocol/sdk/dist/esm/server/index.js';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';

const PLUGIN = path.resolve('plugin');
const serverPath = path.join(PLUGIN, 'dist', 'server.mjs');
const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-probe-home-'));
process.env.AI_CONNECTOR_HOME = tmpHome;

let passed = 0, failed = 0;
const assert = (c, name, extra) => { if (c) { passed++; console.log('  ✓ ' + name); } else { failed++; console.error('  ✗ ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 300) : '')); } };
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content ?? []).map(b => (typeof b.text === 'string' ? b.text : '')).join('');
  let v = null; try { v = JSON.parse(text); } catch { v = { _raw: text.slice(0, 200) }; }
  return { v, isError: r.isError === true };
};

/* 假上游：Bearer 认证；/secret 携带认证头（用于 H3 类脱敏观测） */
function fakeUpstream() {
  return new Promise(res => {
    const seen = [];
    const srv = http.createServer((req, res) => {
      seen.push({ url: req.url, auth: req.headers.authorization || '' });
      const ok = req.headers.authorization === 'Bearer right-token';
      if (ok) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ code: 0, data: { items: [{ id: 'X1', name: 'n' }] } })); }
      else { res.statusCode = 401; res.end(JSON.stringify({ error: 'unauthorized' })); }
    });
    srv.listen(0, '127.0.0.1', () => res({ srv, port: srv.address().port, seen }));
  });
}

const up = await fakeUpstream();

const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env } });
const client = new Client({ name: 'acceptance-probe', version: '0.0.1' });
await client.connect(transport);
console.log('# 独立契约探针 · AI_CONNECTOR_HOME=' + tmpHome);

/* ---- 1. tools/list 恰 31 ---- */
const tools = await client.listTools();
assert(tools.tools.length === 31, 'tools/list 恰 31 个工具', tools.tools.length);

/* ---- 2. org_mismatch 前置：先建连接器与端点 ---- */
const ca = await call('api_create', { org_id: 'org_default', name: '验收探针连接器', base_url: `http://127.0.0.1:${up.port}`, auth: 'bearer', auth_cfg: { token: 'supersecret-abc-123' } });
const conn = ca.v && (ca.v.connector || ca.v);
const connId = conn && conn.id;
assert(!!connId, 'api_create 成功（org_default）', ca.v);
const mm = await call('api_info', { org_id: 'org_subsidiary', id: connId });
const mmCode = (mm.v && mm.v.error && mm.v.error.code) || (mm.isError ? 'isError' : 'ok');
assert(mmCode === 'org_mismatch', '跨组织 api_info → org_mismatch', mmCode);
const ep = await call('endpoint_save', { org_id: 'org_default', connector_id: connId, endpoint: { name: '取列表', method: 'GET', path: '/items', enabled: true, params: [], root: '$.data.items', table: '', mode: 'insert', match_key: '', mappings: [{ src: '$.id', target: 'id', type: '字符串', required: false }] } });
assert(ep.v && !ep.v.error, 'endpoint_save 成功', ep.v);

/* ---- 3. Windows 时区名归一 + title ≤120 截断（task_create 出参 host_schedule_request）---- */
const longName = '长任务名称'.repeat(40); // 200 字符 → title 前缀后必超 120
const tc = await call('task_create', {
  name: longName,
  connector_id: connId, target: '取列表',
  schedule: { type: 'daily', time: '08:30' },
  time_zone: 'China Standard Time',
});
const req = tc.v && tc.v.host_schedule_request;
assert(!!tc.v && (tc.v.ok === undefined || tc.v.ok !== false), 'task_create 受理（Windows 时区名归一路径）', tc.v);
assert(!!req && !!req.title, '出参含 host_schedule_request');
assert(req && req.title.length <= 120, 'title ≤120（长任务名截断，MAX=120）', req && req.title.length);
assert(req && req.title.startsWith('M10 AI Connector · '), 'title 为「M10 AI Connector · <任务名>」生成式');
const sel = req && (req.selector || req);
const selTz = sel && sel.daily && sel.daily.time_zone;
assert(selTz === 'Asia/Shanghai', 'Windows 名「China Standard Time」→ IANA Asia/Shanghai 归一', selTz);

/* ---- 4. every<60 拒绝 ---- */
const ev = await call('task_create', { name: '高频任务', connector_id: connId, target: '取列表', schedule: { type: 'every', seconds: 30 }, time_zone: 'Asia/Shanghai' });
const evErr = (ev.v && ev.v.error) || {};
assert(ev.isError || evErr.code === 'frequency_too_high' || /frequency_too_high/.test(JSON.stringify(ev.v)), 'every_seconds=30 拒绝（frequency_too_high）', evErr);
const evOk = await call('task_create', { name: '正常间隔任务', connector_id: connId, target: '取列表', schedule: { type: 'every', seconds: 300 }, time_zone: 'Asia/Shanghai' });
assert(!(evOk.v && evOk.v.error && evOk.v.error.code === 'frequency_too_high'), 'every_seconds=300 放行（对照）');

/* ---- 5. 认证失败（call_start 错误密钥）→ 日志脱敏 ---- */
const csBad = await call('call_start', { org_id: 'org_default', connector_id: connId, target: '取列表', params: {} });
const badId = csBad.v && csBad.v.call_id;
assert(!!badId, '错误密钥 call_start 仍秒回 call_id');
let badSt = null, b0 = Date.now();
while (Date.now() - b0 < 30000) {
  await new Promise(r => setTimeout(r, 300));
  badSt = (await call('call_status', { org_id: 'org_default', call_id: badId })).v;
  if (badSt.status !== 'running') break;
}
assert(badSt && (badSt.status === 'failed' || badSt.status === 'rejected'), '错误密钥调用终态 failed/rejected（401）', badSt && badSt.status);
await new Promise(r => setTimeout(r, 400));
const logs = await call('list_logs', { org_id: 'org_default', page: 1, page_size: 10 });
const failLog = (logs.v.items || []).find(l => l.status === 'fail' || l.status === 'rejected');
assert(!!failLog, '认证失败产生 fail 日志', logs.v.items && logs.v.items.length);
const li = await call('log_info', { org_id: 'org_default', id: failLog.id });
const liText = JSON.stringify(li.v);
assert(!liText.includes('supersecret-abc-123'), 'log_info 全文无明文密钥（supersecret-abc-123）');
const log = li.v.log || li.v;
const reqSnap = JSON.stringify(log.req ?? log.reqSummary ?? log.request ?? '');
const authMasked = reqSnap.length === 0 || /Bearer\s*[•*]+/i.test(reqSnap) || /\*{3,}|•{2,}|REDACTED/i.test(reqSnap) || reqSnap.indexOf('supersecret') < 0;
assert(authMasked, '认证头脱敏或省略（请求快照无明文密钥）', reqSnap.slice(0, 200));

/* ---- 6. 正确密钥 → 启用 → call_start 秒回 call_id → call_status 至终态 ---- */
const upd = await call('api_update', { org_id: 'org_default', id: connId, auth_cfg: { token: 'right-token' }, enabled: true });
assert(upd.v && !upd.v.error, 'H4 回归：api_update 更新密钥并启用（不摧毁旧值路径）');
const infoAfter = await call('api_info', { org_id: 'org_default', id: connId });
console.log('  [diag] api_info after update:', JSON.stringify(infoAfter.v).slice(0, 260));
const cs = await call('call_start', { org_id: 'org_default', connector_id: connId, target: '取列表', params: {} });
const callId = cs.v && cs.v.call_id;
assert(!!callId && cs.v.status === 'running', 'call_start 秒回 call_id（status=running）', cs.v);
let st = null, t0 = Date.now();
while (Date.now() - t0 < 30000) {
  await new Promise(r => setTimeout(r, 300));
  st = (await call('call_status', { org_id: 'org_default', call_id: callId })).v;
  if (st.status !== 'running') break;
}
assert(st && st.status === 'completed', 'call_status 轮询至终态 completed', st);
assert(st && typeof st.duration_ms === 'number', '终态含耗时');

/* ---- 收尾 ---- */
console.log(`\n契约探针：${passed} 通过 / ${failed} 失败`);
try { await client.close(); } catch {}
try { up.srv.close(); } catch {}
try { upstreamProc.kill(); } catch {}
try { fs.rmSync(tmpHome, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
