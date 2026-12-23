/* smoke v3：MCP SDK stdio 冒烟 + R1/R2/R4 回归 + v0.3.0 三期回归（§15 配额/审计/遗留收尾） */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import fs from 'node:fs';
import http from 'node:http';
import tls from 'node:tls';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PKG_VERSION = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const serverPath = path.join(root, 'dist', 'server.mjs');
const clientJs = path.join(root, 'client.js');
const tmpHome = fs.mkdtempSync(path.join(path.dirname(serverPath), 'smoke-home-'));
process.env.AI_CONNECTOR_HOME = tmpHome;

let passed = 0; let failed = 0;
function assert(cond, name, extra) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}${extra ? ' — ' + JSON.stringify(extra).slice(0, 260) : ''}`); }
}

async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content ?? []).map(b => (typeof b.text === 'string' ? b.text : '')).join('');
  return { v: JSON.parse(text), isError: r.isError === true };
}
async function waitTerminal(callId, maxMs = 30000) {
  let st = { status: 'running' };
  const t0 = Date.now();
  while (st.status === 'running' && Date.now() - t0 < maxMs) {
    await new Promise(res => setTimeout(res, 250));
    st = (await call('call_status', { call_id: callId, org_id: 'org_default' })).v;
  }
  return st;
}

/* 假 WebAPI：/api/orders 支持 query key / Bearer header / X-API-Key 三认证；根路径 404（M7 判据） */
function startFakeApi() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://local');
      const bearer = (req.headers.authorization ?? '') === 'Bearer real-token';
      const headerKey = req.headers['x-api-key'] === 'hdr-123';
      const queryKey = (u.searchParams.get('key') ?? '') === 'k-123';
      const okAuth = bearer || headerKey || queryKey;
      if (u.pathname === '/api/orders') {
        if (okAuth) {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ code: 0, data: { list: [
            { orderNo: 'SO-1', customerId: 'C-1', amount: '12.5', state: 'paid', createdAt: '2026-12-19 10:00:00' },
            { orderNo: 'SO-2', customerId: 'C-2', amount: 8, state: 'paid', createdAt: '2026-12-19 11:00:00' },
          ] } }));
        } else { res.statusCode = 401; res.end('{"error":"unauthorized"}'); }
      } else if (u.pathname === '/api/echo') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ code: 0, echo: u.searchParams.get('msg') ?? '', auth: okAuth }));
      } else if (u.pathname === '/api/slow') {
        // R3/M1 探针：慢端点（700ms）制造在途窗口
        setTimeout(() => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ code: 0, slow: true })); }, 700);
      } else { res.statusCode = 404; res.end('not found'); }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

/* 内联假上游 MCP stdio server：echo 工具回显 params（验证 M4 runtime 透传 / M10 env 继承 / M6） */
function fakeMcpCode() {
  return `
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { CallToolRequestSchema, ListToolsRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const srv = new Server({ name: 'fake-mcp', version: '1.0.0' }, { capabilities: { tools: {} } });
srv.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{
  name: 'echo', description: 'echo params',
  inputSchema: { type: 'object', properties: { payload: { type: 'string', description: 'payload' } }, required: ['payload'] }
}] }));
srv.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.arguments && req.params.arguments.payload === '__die__') {
    setTimeout(() => process.exit(1), 50);
    return { content: [{ type: 'text', text: JSON.stringify({ dying: true }) }] };
  }
  return { content: [{ type: 'text', text: JSON.stringify({ echoed: req.params.arguments ?? {}, ok: true }) }] };
});
srv.connect(new StdioServerTransport()).catch(() => process.exit(1));
`;
}

const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env } });
const client = new Client({ name: 'smoke', version: '0.0.0' }, { capabilities: {} });

try {
  await client.connect(transport);
  const listed = await client.listTools();
  assert(listed.tools.length === 39, `tools/list 恰 39（v0.3.0-R5 = 37 + dashboard_stats/org_admin 转正；实际 ${listed.tools.length}）`);
  assert(['dashboard_stats', 'org_admin'].every(n => listed.tools.some(t => t.name === n)), 'R5：dashboard_stats/org_admin 转正进 tools/list（宿主按 tools/list 网关校验，internal op 不可达）');
  assert(['target_table_list', 'target_table_save', 'target_table_delete', 'alert_channels', 'schedule_reconcile', 'audit_list'].every(n => listed.tools.some(t => t.name === n)), 'v0.2.0+v0.3.0 新工具全部在列');
  assert(['dashboard_stats', 'org_admin'].every(n => listed.tools.some(t => t.name === n)), 'R5：dashboard_stats/org_admin 转正进 tools/list（宿主网关语义）');
  const psDesc = listed.tools.find(t => t.name === 'plugin_settings')?.description ?? '';
  assert(!psDesc.includes('reset'), 'H5：plugin_settings 契约不含 reset');
  assert(listed.tools.some(t => t.name === 'call_start') && (listed.tools.find(t => t.name === 'call_start').inputSchema.properties?.params != null), 'M4：call_start schema 带 params 入参');
  // H1 静态断言：面板挂载入口局部 h = AUI.h（分段拼接完整性 + React 语义冲突修复）
  const clientSrc = fs.readFileSync(clientJs, 'utf8');
  assert(/window\.__AUI_MOUNT__ = function \(container\) \{\s*var h = window\.AUI\.h;/.test(clientSrc), 'H1：__AUI_MOUNT__ 内局部 h=window.AUI.h（NS 回退到 window 后）');
  assert(!clientSrc.includes("id: 'tab-ex-count'"), 'M18：面板 tab 内计数徽标已移除（改 PanelIcon 自绘）');
  assert(/NS.__AUI_SET_BADGE__ = function|window.__AUI_SET_BADGE__ = function/.test(clientSrc), 'M18：PanelIcon 角标 setter 已接线（NS 迁移后）');
  assert(/NS.__AUI_CTX__ = ctx|window.__AUI_CTX__ = ctx/.test(clientSrc), 'M14：宿主 ctx 回填（NS 迁移后）');
  assert(!clientSrc.includes("t('guide.simulate')"), 'M15：模拟宿主回填按钮已移除（词典键保留无害）');

  let r = await call('plugin_settings', { action: 'get' });
  assert(r.v.ok && r.v.version === PKG_VERSION, `P1：plugin_settings.version 与 package.json 一致（${r.v.version} === ${PKG_VERSION}）`);
  assert(r.v.orgs.some(o => o.id === 'org_default' && o.name === '总部'), 'R8：bootstrap org_default.name=总部（name_en=HQ）');
  // R8：迁移不改用户自定义名（独立 home 双实例模拟升级：改名 → 重开 migrate → 名称保留）
  {
    const home2 = fs.mkdtempSync(path.join(path.dirname(serverPath), 'r8-org-'));
    const prevHome = process.env.AI_CONNECTOR_HOME;
    process.env.AI_CONNECTOR_HOME = home2;
    try {
      const { Store: S1 } = await import(pathToFileURL(path.join(root, 'dist', 'store.js')).href);
      const s1 = new S1(); s1.close();
      const { Store: S2 } = await import(pathToFileURL(path.join(root, 'dist', 'store.js')).href);
      const s2 = new S2();
      s2.meta.prepare("UPDATE orgs SET name='我的公司', name_en='My Corp' WHERE id='org_default'").run();
      s2.close();
      const { Store: S3 } = await import(pathToFileURL(path.join(root, 'dist', 'store.js')).href);
      const s3 = new S3();
      const org = s3.meta.prepare("SELECT name FROM orgs WHERE id='org_default'").get();
      assert(org && org.name === '我的公司', 'R8：迁移不改用户自定义名（我的公司保留，未强改为总部）', org);
      s3.close();
    } finally { process.env.AI_CONNECTOR_HOME = prevHome; fs.rmSync(home2, { recursive: true, force: true }); }
  }
  assert(r.v.ok && r.v.orgs?.some(o => o.id === 'org_default' && o.locked), 'plugin_settings 返回 org_default（锁定）与设置');
  // H5 回归：契约外 reset 无清库副作用（schema 已移除；handler 不识别 reset → 回落 get）
  r = await call('plugin_settings', { action: 'reset' });
  assert(r.v.ok !== undefined, 'H5：reset 不再是合法动作（回落 get）');
  const afterReset = await call('api_list', {});
  assert(afterReset.v.total === 0, 'H5：reset 后数据完好（无清库）');

  const { srv, port } = await startFakeApi();
  const base = `http://127.0.0.1:${port}`;

  /* —— H2：API Key header 注入真实发出 —— */
  r = await call('api_create', { name: 'HeaderKey', base_url: base, auth: 'apikey',
    auth_cfg: { keyName: 'x-api-key', keyValue: 'hdr-123', inject: 'header' } });
  const hdrId = r.v.id;
  await call('api_update', { id: hdrId, enabled: true });
  r = await call('endpoint_save', { connector_id: hdrId, endpoint: { name: '订单-H', method: 'GET', path: '/api/orders', mappings: [] } });
  r = await call('call_start', { connector_id: hdrId, target: r.v.endpoint_id });
  let st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'H2：API Key header 注入真实发出（假 API 认证通过）', st.error);

  /* —— H4：哨兵不覆写密钥（bearer 连接器） —— */
  r = await call('api_create', { name: 'BearerConn', base_url: base, auth: 'bearer',
    auth_cfg: { token: 'real-token' } });
  const bearerId = r.v.id;
  r = await call('api_update', { id: bearerId, enabled: true, desc: '只改描述' });
  assert(r.v.ok, 'H4：编辑仅改描述保存成功');
  r = await call('api_update', { id: bearerId, auth_cfg: { token: '••••' } });
  assert(r.v.ok, 'H4：哨兵 •••• 提交被接受（视同留空）');
  r = await call('api_test', { id: bearerId });
  assert(r.v.ok && r.v.result?.ok === false && (r.v.result.msg ?? '').includes('404'), 'M7：bearer 根路径 404 → 警示分类（api_test 判据更新）', r.v.result);
  r = await call('endpoint_save', { connector_id: bearerId, endpoint: { name: '订单-B', method: 'GET', path: '/api/orders', mappings: [] } });
  r = await call('call_start', { connector_id: bearerId, target: r.v.endpoint_id });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'H4：哨兵提交后端点调用仍成功（真实 token 未被覆写）', st.error);
  const info2 = await call('api_info', { id: bearerId });
  assert((info2.v.connector.auth_cfg ?? {}).token === '••••', 'H4：出参继续脱敏显示');

  /* —— H3：日志无明文密钥 —— */
  r = await call('log_info', { id: st.log_id });
  const reqBlob = JSON.stringify(r.v.log.request ?? {});
  assert(!reqBlob.includes('real-token'), 'H3：日志请求详情无明文 Bearer token');

  /* —— M7：根路径 404 不再假通过（带认证探测 → 404 分类警示） —— */
  r = await call('api_test', { id: hdrId });
  assert(r.v.ok && r.v.result?.ok === false && (r.v.result.msg ?? '').includes('404'),
    'M7：根路径 404 给出警示分类（不再假通过）', r.v.result);

  /* —— M1：30 分钟窗口聚合 + 认证失败级别 = 高 —— */
  r = await call('api_create', { name: 'BadKey', base_url: base, auth: 'apikey',
    auth_cfg: { keyName: 'key', keyValue: 'bad', inject: 'query' } });
  const badId = r.v.id;
  await call('api_update', { id: badId, enabled: true });
  const badEp = (await call('endpoint_save', { connector_id: badId, endpoint: { name: 'E', method: 'GET', path: '/api/orders', params: [{ name: 'key', pos: 'Query', def: 'bad' }], mappings: [] } })).v.endpoint_id;
  r = await call('call_start', { connector_id: badId, target: badEp });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'failed' && st.ticket_id, '认证失败自动开单');
  const ticket1 = st.ticket_id;
  r = await call('call_start', { connector_id: badId, target: badEp });
  st = await waitTerminal(r.v.call_id);
  r = await call('exception_info', { id: st.ticket_id });
  assert(st.ticket_id === ticket1 && r.v.ticket.count === 2, `M1：30 分钟窗口同类聚合 count=2（实际 ${r.v.ticket.count}）`, { ticket: st.ticket_id });
  assert(r.v.ticket.level === 'high', 'M1：认证失败默认级别=高');
  /* —— M5：停用端点拒绝 —— */
  await call('endpoint_save', { connector_id: badId, endpoint: { id: badEp, name: 'E', method: 'GET', path: '/api/orders', enabled: false, params: [{ name: 'key', pos: 'Query', def: 'bad' }], mappings: [] } });
  r = await call('call_start', { connector_id: badId, target: badEp });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'rejected', 'M5：停用端点调用被拒绝', st.status);

  /* —— M13：call_status 跨组织 org_mismatch —— */
  await call('org_admin', { action: 'create', org: { name: '子组织', slug: 'sub-r1' } });
  const subOrg = (await call('org_admin', { action: 'list' })).v.orgs.find(o => o.slug === 'sub-r1').id;
  const anyCall = (await call('call_start', { connector_id: bearerId, target: (await call('api_info', { id: bearerId })).v.endpoints[0].id })).v;
  r = await call('call_status', { org_id: subOrg, call_id: anyCall.call_id });
  assert(r.v.ok === false && r.v.error?.code === 'org_mismatch', 'M13：call_status 跨组织 org_mismatch', r.v.error);
  await waitTerminal(anyCall.call_id);

  /* —— M3：task_update 绕过校验封堵 —— */
  const mk = await call('task_create', { name: 'R1任务', connector_id: hdrId, target: (await call('api_info', { id: hdrId })).v.endpoints[0].id, schedule: { type: 'daily', time: '08:00' }, time_zone: 'Asia/Shanghai' });
  const taskId = mk.v.task.task_id;
  r = await call('task_update', { id: taskId, schedule: { type: 'every', seconds: 30 } });
  assert(r.v.ok === false && r.v.error?.code === 'frequency_too_high', 'M3：task_update every=30 → frequency_too_high（不再绕过）', r.v.error);
  r = await call('task_update', { id: taskId, schedule: { type: 'daily', time: '09:00' } });
  assert(r.v.ok && r.v.host_schedule_request?.daily?.time === '09:00:00' && r.v.host_schedule_request?.daily?.time_zone === 'Asia/Shanghai', 'M3：合法 update 出参 host_schedule_request 仍可用');

  /* —— M4/M6/M10/M11：内联假上游 MCP stdio server —— */
  const code = fakeMcpCode();
  r = await call('mcp_create', { name: 'R1FakeMcp', transport: 'stdio', command: process.execPath,
    args: ['-e', code.replace(/\n/g, ' ')], env: [] });
  const mcpId = r.v.id;
  await call('mcp_update', { id: mcpId, enabled: true });
  r = await call('mcp_test', { id: mcpId });
  assert(r.v.ok && r.v.result?.ok === true, 'M7/M10：stdio MCP initialize 握手通过（env 缺省继承父环境，PATH 可用）', r.v.result);
  r = await call('mcp_tools_refresh', { id: mcpId });
  assert(r.v.ok && r.v.total === 1, 'M6：工具发现（echo）');
  r = await call('mcp_tool_map', { id: mcpId, tool: 'echo', checked: true });
  assert(r.v.ok && r.v.mapping === 'none', 'M6：勾选未映射工具 mapping 保持 none');
  r = await call('call_start', { connector_id: mcpId, target: 'echo', params: { payload: 'runtime-value' } });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'M4：runtime 透传调用完成', st);
  r = await call('log_info', { id: st.log_id });
  const upArgs = (r.v.log.request ?? {}).arguments ?? {};
  assert(upArgs.payload === 'runtime-value', 'M4：runtime 参数经 call_start.params 真实透传到上游（arguments.payload）', upArgs);
  /* —— M11：上游 __die__ 退出 → 会话驱逐、死会话不复用；白盒断言驱逐与 stdio 退出逻辑在产物中 —— */
  r = await call('call_start', { connector_id: mcpId, target: 'echo', params: { payload: '__die__' } });
  st = await waitTerminal(r.v.call_id, 15000);
  assert(st.status === 'completed' || st.status === 'failed', 'M11：上游退出不悬挂（终态返回）', st);
  r = await call('call_start', { connector_id: mcpId, target: 'echo', params: { payload: 'again' } });
  st = await waitTerminal(r.v.call_id, 20000);
  assert(st.status === 'completed' || st.status === 'failed', 'M11：死会话不复用（驱逐后重连或显式失败）', st);
  const upJs = fs.readFileSync(path.join(root, 'dist', 'upstream.js'), 'utf8');
  const srvMjs = fs.readFileSync(path.join(root, 'dist', 'server.main.mjs'), 'utf8');
  const srvThin = fs.readFileSync(path.join(root, 'dist', 'server.mjs'), 'utf8');
  assert(upJs.includes('onclose') && upJs.includes('sessions.delete'), 'M11 白盒：上游 onclose 驱逐会话缓存（产物）');
  assert(/stdin\.on\(\s*['"]end['"]/.test(srvMjs) && srvMjs.includes('shutdown'), 'M11 白盒：server 主体 stdio 断开即退出（server.main.mjs，引号无关）');
  assert(/import\(['"]\.\/server\.main\.mjs['"]\)/.test(srvThin), 'M11 白盒：薄入口动态加载主体（0.4.4 入口薄封装，引号无关）');

  /* —— H2 对照：query 注入仍工作 —— */
  r = await call('api_create', { name: 'QueryKey', base_url: base, auth: 'apikey',
    auth_cfg: { keyName: 'key', keyValue: 'k-123', inject: 'query' } });
  const qId = r.v.id;
  await call('api_update', { id: qId, enabled: true });
  const qEp = (await call('endpoint_save', { connector_id: qId, endpoint: { name: '订单-Q', method: 'GET', path: '/api/orders', params: [{ name: 'key', pos: 'Query', def: 'k-123' }], mappings: [] } })).v.endpoint_id;
  r = await call('call_start', { connector_id: qId, target: qEp });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'query 注入路径回归');

  /* —— R2 回归：N1 重开复用原工单 / N2 必填+默认值 / N4/N5 glue 白名单一致性 —— */
  await call('endpoint_save', { connector_id: badId, endpoint: { id: badEp, name: 'E', method: 'GET', path: '/api/orders', enabled: true, params: [{ name: 'key', pos: 'Query', def: 'bad' }], mappings: [] } });
  // N1：resolve 后同类再发 → 重开复用原工单（不另插新单）
  r = await call('exception_update', { org_id: 'org_default', id: ticket1, action: 'resolve', note: '修复后解决' });
  assert(r.v.ok && r.v.status === 'resolved', 'N1 前置：工单标记解决');
  r = await call('call_start', { connector_id: badId, target: badEp });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'failed' && st.ticket_id === ticket1, 'N1：重开复用原工单 id', { ticket: st.ticket_id });
  r = await call('exception_info', { id: ticket1 });
  assert(r.v.ticket.status === 'pending' && r.v.ticket.count >= 3, 'N1：重开后 pending 且计数延续', r.v.ticket);
  const pendList = (await call('list_exceptions', { status: 'pending' })).v.items.filter(t => t.id === ticket1);
  assert(pendList.length === 1, 'N1：无重复/孤儿 pending 工单');
  // N2：必填 Query 参数配默认值 → 不带 params 调用成功
  r = await call('endpoint_save', { connector_id: hdrId, endpoint: { name: '必填带默认', method: 'GET', path: '/api/echo', params: [{ name: 'msg', pos: 'Query', def: 'hello', required: true }], mappings: [] } });
  r = await call('call_start', { connector_id: hdrId, target: r.v.endpoint_id });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'N2：必填 Query 参数由默认值兜底（不再误拒）', st.error);
  // N2 反例：必填无默认且无 params → 显式报错
  r = await call('endpoint_save', { connector_id: hdrId, endpoint: { name: '必填无默认', method: 'GET', path: '/api/echo', params: [{ name: 'msg', pos: 'Query', required: true }], mappings: [] } });
  r = await call('call_start', { connector_id: hdrId, target: r.v.endpoint_id });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'failed' && (st.error?.message ?? '').includes('必填参数缺失'), 'N2 对照：必填无默认无 params 显式报错', st.error);
  // N4/N5：glue 白名单与 server 入参一致性（静态比对 dist/glue/web.js）
  const webJs = fs.readFileSync(path.join(root, 'dist', 'glue', 'web.js'), 'utf8');
  assert(/call_start: \[[^\]]*'params'/.test(webJs), 'N4：glue 白名单 call_start 含 params');
  assert(/call_status: \[[^\]]*'org_id'/.test(webJs), 'N5：glue 白名单 call_status 含 org_id');

  /* —— v0.2.0 二期回归：目标表 / 渠道 / 对账 —— */
  // 目标表建表 + 绑定 + 写入
  r = await call('target_table_save', { table: 'smoke_target', columns: [{ name: 'id', type: '字符串' }, { name: 'val', type: '数字' }], match_key: 'id' });
  assert(r.v.ok, 'v2：target_table_save 建表');
  r = await call('target_table_list', {});
  assert(r.v.ok && r.v.tables.some(t => t.name === 'smoke_target' && t.rows === 0), 'v2：target_table_list 含新表');
  // 绑定到端点并写入
  r = await call('endpoint_save', { connector_id: hdrId, endpoint: { name: '写入目标', method: 'GET', path: '/api/orders', root: '$.data.list', table: 'smoke_target', mode: 'upsert', match_key: 'id',
    params: [{ name: 'key', pos: 'Query', def: 'hdr-123' }],
    mappings: [{ src: '$.orderNo', target: 'id', type: '字符串', required: true }, { src: '$.amount', target: 'val', type: '数字', required: false }] } });
  r = await call('call_start', { connector_id: hdrId, target: r.v.endpoint_id });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed' && st.rows_written === 2 && st.table === 'smoke_target', 'v2：绑定目标表写入 2 行', st);
  // 缺列自动建列
  r = await call('endpoint_save', { connector_id: hdrId, endpoint: { name: '缺列自动建列', method: 'GET', path: '/api/orders', root: '$.data.list', table: 'smoke_target', mode: 'upsert', match_key: 'id',
    params: [{ name: 'key', pos: 'Query', def: 'hdr-123' }],
    mappings: [{ src: '$.orderNo', target: 'id', type: '字符串', required: true }, { src: '$.new_col', target: 'new_col', type: '字符串', required: false }] } });
  r = await call('call_start', { connector_id: hdrId, target: r.v.endpoint_id });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'v2：缺列自动建列成功', st.error);
  // error 策略
  r = await call('endpoint_save', { connector_id: hdrId, endpoint: { name: 'error策略', method: 'GET', path: '/api/orders', root: '$.data.list', table: 'smoke_target', mode: 'upsert', match_key: 'id', on_schema_mismatch: 'error',
    params: [{ name: 'key', pos: 'Query', def: 'hdr-123' }],
    mappings: [{ src: '$.orderNo', target: 'id', type: '字符串', required: true }, { src: '$.another_col', target: 'another_col', type: '字符串', required: false }] } });
  r = await call('call_start', { connector_id: hdrId, target: r.v.endpoint_id });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'failed' && (st.error?.message ?? '').includes('缺列'), 'v2：error 策略缺列报写入失败', st.error);
  // 对账（R3/M1：幂等断言=工单 id 对比；R4 顺手：重复 task_create 落实为「未绑定任务不计入 lost」探针）
  var rcTask = await call('task_create', { name: '对账绑定任务', connector_id: hdrId, target: (await call('api_info', { id: hdrId })).v.endpoints[0].id, schedule: { type: 'daily', time: '07:00' } });
  await call('task_update', { id: rcTask.v.task.task_id, host_schedule_id: 'SCH-FAKE01' });
  var rcUnbound = await call('task_create', { name: '对账未绑定任务', connector_id: hdrId, target: (await call('api_info', { id: hdrId })).v.endpoints[0].id, schedule: { type: 'daily', time: '07:00' } });
  r = await call('schedule_reconcile', { host_schedules: [], generate_ticket: true });
  assert(r.v.ok && r.v.lost.length > 0 && r.v.tickets.length > 0, 'v2：对账发现绑定丢失并生成工单', r.v);
  assert(r.v.lost.every(function (t) { return t.task_id !== rcUnbound.v.task.task_id; }),
    'R4 顺手：未绑定任务（无 host_schedule_id）不计入 lost', r.v.lost);
  var reconIds1 = r.v.tickets.slice().sort().join(',');
  r = await call('schedule_reconcile', { host_schedules: [], generate_ticket: true });
  assert(r.v.ok && r.v.tickets.slice().sort().join(',') === reconIds1,
    'M1：对账幂等——第二次复用同批工单 id（去重命中，不新开单）', { first: reconIds1, second: r.v.tickets });
  // 渠道
  var received = 0; var receivedHeaders = {};
  var whSrv = http.createServer(function (req, res) { received++; receivedHeaders = req.headers; res.writeHead(200); res.end('ok'); });
  await new Promise(function (resolve) { whSrv.listen(0, '127.0.0.1', resolve); });
  var whPort = whSrv.address().port;
  r = await call('alert_channels', { action: 'save', channel: { type: 'webhook', name: '冒烟渠道', url: 'http://127.0.0.1:' + whPort + '/hook', secret_header_name: 'X-Secret', secret_header_value: 'sv-001' } });
  assert(r.v.ok, 'v2：渠道创建');
  var chId = r.v.channel_id;
  r = await call('alert_channels', { action: 'test', channel: { type: 'webhook', name: '冒烟渠道', url: 'http://127.0.0.1:' + whPort + '/hook', secret_header_name: 'X-Secret', secret_header_value: 'sv-001' } });
  assert(r.v.ok && r.v.status === 'sent', 'v2：渠道测试真实发送');
  await new Promise(function (resolve) { setTimeout(resolve, 1000); });
  await new Promise(function (resolve) { setTimeout(resolve, 300); });
  assert(received > 0 && receivedHeaders['x-secret'] === 'sv-001', 'H1：webhook 桩收到密钥头', { received: received, hdr: receivedHeaders['x-secret'] });
  // 渠道触发告警→outbox 分发（R3 强断言：分发桩实收 + outbox 状态实证）
  var receivedBefore = received;
  await call('alert_channels', { action: 'save', channel: { id: chId, type: 'webhook', name: '冒烟渠道', url: 'http://127.0.0.1:' + whPort + '/hook', secret_header_name: 'X-Secret', secret_header_value: 'sv-001' } });
  await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '冒烟告警', metric: '异常数', threshold: 1, window: 15, channels: [chId], silence: 0, enabled: true } });
  r = await call('call_start', { connector_id: badId, target: badEp });
  st = await waitTerminal(r.v.call_id);
  await new Promise(function (resolve) { setTimeout(resolve, 2000); });
  assert(st.status === 'failed', 'v2：渠道触发告警（失败链路正常）', st.error);
  assert(received > receivedBefore, '渠道告警：webhook 分发桩实收（received 增量）', { received: received, before: receivedBefore });
  r = await call('alert_channels', { action: 'list' });
  var firedRows = (r.v.outbox || []).filter(function (x) { return x.rule === '冒烟告警'; });
  assert(firedRows.length > 0 && firedRows.every(function (x) { return x.status === 'sent'; }),
    '渠道告警：outbox 全部 sent（状态实证）', firedRows.map(function (x) { return { id: x.id, status: x.status, err: x.error }; }));
  whSrv.close();
  // M2：sent 不重发（R3：不可跳过——先断言 sent 行存在，再验证不重发）
  r = await call('alert_channels', { action: 'list' });
  var sentRows = (r.v.outbox || []).filter(x => x.status === 'sent');
  assert(sentRows.length > 0, 'M2 前置：outbox 存在 sent 行（不可跳过路径）', (r.v.outbox || []).map(x => x.status));
  var m2row = sentRows[0];
  var beforeCount = m2row.attempts;
  await call('alert_channels', { action: 'redeliver', outbox_id: m2row.id });
  await new Promise(function (resolve) { setTimeout(resolve, 1500); });
  r = await call('alert_channels', { action: 'list' });
  var after = (r.v.outbox || []).find(x => x.id === m2row.id);
  assert(after && after.status === 'sent' && after.attempts === beforeCount, 'M2：sent 行 redeliver 不重发', after);
  // SMTP 脱敏
  r = await call('alert_channels', { action: 'save', channel: { type: 'smtp', name: 'SMTP测试', host: 'smtp.test', port: 25, from: 'a@test', to: 'b@test', password: 'secret123' } });
  assert(r.v.ok, 'v2：SMTP 渠道创建');
  var chList = (await call('alert_channels', { action: 'list' })).v.channels;
  var smtpCh = chList.find(c => c.type === 'smtp');
  assert(smtpCh && smtpCh.config.password === '••••', 'v2：SMTP 密码脱敏');
  // R3/N2a：CRLF 渠道入库拒绝（save 双类型 + test 优雅路径不抛穿）
  r = await call('alert_channels', { action: 'save', channel: { type: 'webhook', name: 'CRLF渠道', url: 'http://127.0.0.1:9/hook\r\nX-Injected: 1' } });
  assert(r.v.ok === false && r.v.error?.code === 'invalid_args', 'N2a：CRLF webhook url 保存被拒（ok=false）', r.v);
  r = await call('alert_channels', { action: 'save', channel: { type: 'smtp', name: 'CRLF-SMTP', host: 'smtp.test', from: 'a@test\r\nBCC: x@y', to: 'b@test' } });
  assert(r.v.ok === false && r.v.error?.code === 'invalid_args', 'N2a：CRLF smtp from 保存被拒（ok=false）', r.v);
  r = await call('alert_channels', { action: 'test', channel: { type: 'smtp', name: 'crlftest', host: 'smtp.test', from: 'a@test\r\nBCC: x@y', to: 'b@test' } });
  assert(r.v.ok === false && r.v.error?.code === 'invalid_args', 'N2b：CRLF smtp test 优雅拒绝（不抛穿）', r.v);
  // R3/N2c：failed 行 redeliver 生效（连接拒绝 → failed 落终态；重投 attempts 递增）
  r = await call('alert_channels', { action: 'save', channel: { type: 'webhook', name: '死口渠道', url: 'http://127.0.0.1:9/hook' } });
  var deadChId = r.v.channel_id;
  await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '冒烟告警2', metric: '异常数', threshold: 1, window: 15, channels: [deadChId], silence: 0, enabled: true } });
  r = await call('call_start', { connector_id: badId, target: badEp });
  st = await waitTerminal(r.v.call_id);
  await new Promise(function (resolve) { setTimeout(resolve, 9000); }); // webhook ≤4 次尝试（退避 1+2+4s）等待终态
  r = await call('alert_channels', { action: 'list' });
  var deadRows = (r.v.outbox || []).filter(function (x) { return x.rule === '冒烟告警2'; });
  assert(deadRows.length > 0 && deadRows[0].status === 'failed' && (deadRows[0].error || '') !== '',
    'N2c：投递失败落 failed（连接拒绝被捕获，不抛穿）', deadRows.map(function (x) { return { status: x.status, attempts: x.attempts, err: x.error }; }));
  var beforeAtt = deadRows[0].attempts;
  await call('alert_channels', { action: 'redeliver', outbox_id: deadRows[0].id });
  await new Promise(function (resolve) { setTimeout(resolve, 9000); });
  r = await call('alert_channels', { action: 'list' });
  var afterDead = (r.v.outbox || []).find(function (x) { return x.id === deadRows[0].id; });
  assert(afterDead && afterDead.status === 'failed' && afterDead.attempts === beforeAtt + 4,
    'N2c：failed 行 redeliver 生效（attempts +4 = 1+3 重试）', afterDead);
  // R4-N1 并发回归：滞留重置按 claimed_at 计时——并发 redeliver 不打断 A 在途投递（实收 1 次、attempts 不丢失）
  // 造行：死口先行首投失败（ts=T0 起老化）→ 换慢投桩（2.5s 延迟）→ ts 老化 >120s 后 A 重投，0.4s 后 B 并发重投。
  // 旧实现（按行创建 ts 计时）此场景 B 会重置 A 的 delivering → 双投；新实现 claimed_at 兜住。
  var slowReceived = 0;
  var slowSrv = http.createServer(function (req, res) { setTimeout(function () { slowReceived++; res.writeHead(200); res.end('ok'); }, 2500); });
  await new Promise(function (resolve) { slowSrv.listen(0, '127.0.0.1', resolve); });
  var slowPort = slowSrv.address().port;
  r = await call('alert_channels', { action: 'save', channel: { type: 'webhook', name: '慢投渠道', url: 'http://127.0.0.1:9/hook' } });
  var slowChId = r.v.channel_id;
  await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '慢投告警', metric: '异常数', threshold: 1, window: 15, channels: [slowChId], silence: 0, enabled: true } });
  r = await call('call_start', { connector_id: badId, target: badEp });
  st = await waitTerminal(r.v.call_id);
  await new Promise(function (resolve) { setTimeout(resolve, 9000); }); // 首投 4 次尝试全败 → failed（ts=T0）
  r = await call('alert_channels', { action: 'list' });
  var slowRow = (r.v.outbox || []).find(function (x) { return x.rule === '慢投告警'; });
  assert(slowRow && slowRow.status === 'failed' && slowRow.attempts === 4, 'R4-N1 前置：慢投渠道首投 failed（ts 开始老化）', slowRow);
  await call('alert_channels', { action: 'save', channel: { id: slowChId, type: 'webhook', name: '慢投渠道', url: 'http://127.0.0.1:' + slowPort + '/hook' } });
  await new Promise(function (resolve) { setTimeout(resolve, 116000); }); // 行 ts 老化 >120s（进入旧实现的重置窗口）
  await call('alert_channels', { action: 'redeliver', outbox_id: slowRow.id });   // A：抢占 → delivering，claimed_at=now，在途 2.5s
  await new Promise(function (resolve) { setTimeout(resolve, 400); });
  await call('alert_channels', { action: 'redeliver', outbox_id: slowRow.id });   // B：并发重投（应被 claimed_at/抢占状态挡住）
  await new Promise(function (resolve) { setTimeout(resolve, 6000); }); // A 在途完成；B no-op
  r = await call('alert_channels', { action: 'list' });
  var slowAfter = (r.v.outbox || []).find(function (x) { return x.id === slowRow.id; });
  assert(slowAfter && slowAfter.status === 'sent' && slowAfter.attempts === 5,
    'R4-N1：并发 redeliver 行终态 sent 且 attempts 不丢失（4→5 累计）', slowAfter);
  assert(slowReceived === 1, 'R4-N1：并发 redeliver 实收恰 1 次（claimed_at 计时不打断在途投递）', { slowReceived: slowReceived });
  slowSrv.close();
  // R3/C2：多次对账不 UNIQUE 冲突且工单 id 稳定（具体 ID 对比）
  r = await call('schedule_reconcile', { host_schedules: [], generate_ticket: true });
  assert(r.v.ok && r.v.tickets.slice().sort().join(',') === reconIds1,
    'C2：多次对账不 UNIQUE 冲突且工单 id 稳定（M1 去重）', { tickets: r.v.tickets, expect: reconIds1 });

  /* ══════════ v0.3.0 三期回归（§15.1 配额 / §15.2 审计 / §15.3 遗留收尾）══════════ */
  // ── 审计埋点覆盖（逐类型检索，避免首页窗口遗漏早期事件） ──
  const coverTypes = ['connector', 'endpoint', 'task', 'tool_map', 'channel', 'rule', 'org', 'setting'];
  for (const k of coverTypes) {
    r = await call('audit_list', { org_id: 'org_default', object_type: k, page_size: 5 });
    assert(r.v.ok && r.v.total >= 1, `v3：审计埋点覆盖 ${k}（total=${r.v.total ?? 0}）`);
  }
  // ── A. 连接器级配额：day 窗口 ──
  r = await call('api_create', { name: 'QuotaConn', base_url: base, auth: 'none' });
  const qtcId = r.v.id;
  await call('api_update', { id: qtcId, enabled: true, quota_enabled: true, quota_limit: 2, quota_window: 'day' });
  const qtEp = (await call('endpoint_save', { connector_id: qtcId, endpoint: { name: 'E', method: 'GET', path: '/api/echo', params: [{ name: 'msg', pos: 'Query', def: 'q' }], mappings: [] } })).v.endpoint_id;
  r = await call('call_start', { connector_id: qtcId, target: qtEp }); st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'v3：配额内调用完成 #1', st.error);
  r = await call('call_start', { connector_id: qtcId, target: qtEp }); st = await waitTerminal(r.v.call_id);
  assert(st.status === 'completed', 'v3：配额内调用完成 #2', st.error);
  r = await call('call_start', { connector_id: qtcId, target: qtEp }); st = await waitTerminal(r.v.call_id);
  assert(st.status === 'rejected' && st.error?.code === 'quota_exceeded', 'v3：超限秒回 rejected·quota_exceeded（受理时同步判定）', st);
  assert(st.quota && st.quota.limit === 2 && st.quota.window === 'day' && st.quota.used === 2 && st.quota.reset_at > Date.now(),
    'v3：quota 出参 limit/window/used/reset_at 完整（day 窗口）', st.quota);
  r = await call('call_start', { connector_id: qtcId, target: qtEp }); st = await waitTerminal(r.v.call_id);
  assert(st.status === 'rejected' && st.quota?.used === 2, 'v3：rejected 不计入配额用量（used 稳定 2）', st.quota);
  r = await call('list_logs', { org_id: 'org_default', connector_id: qtcId, status: 'rejected' });
  assert(r.v.ok && r.v.items.length >= 2 && r.v.items.every(l => l.category === 'quota_exceeded'), 'v3：rejected 日志标注 quota_exceeded', r.v.items?.length);
  r = await call('list_exceptions', { all: true });
  assert(!r.v.items.some(t => t.connector_id === qtcId), 'v3：配额拒绝不生成工单（不进失败告警聚合）');
  // ── B. 连接器级配额：hour 窗口 ──
  await call('api_update', { id: qtcId, quota_limit: 1, quota_window: 'hour' });
  r = await call('call_start', { connector_id: qtcId, target: qtEp }); st = await waitTerminal(r.v.call_id);
  assert(st.status === 'rejected' && st.quota?.window === 'hour' && st.quota?.reset_at <= Date.now() + 3600000,
    'v3：hour 窗口超限（reset_at 为下一整点）', st.quota);
  await call('api_update', { id: qtcId, quota_enabled: false, quota_limit: 0 });
  // ── C. 组织级全局每日配额 ──
  r = await call('plugin_settings', { action: 'set', org_quota_enabled: true, org_quota_limit: 1 });
  assert(r.v.ok && Number(r.v.settings.org_quota_enabled) === 1, 'v3：组织级配额设置生效（布尔归一）', r.v.settings);
  r = await call('call_start', { connector_id: hdrId, target: (await call('api_info', { id: hdrId })).v.endpoints[0].id });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'rejected' && st.error?.code === 'quota_exceeded' && st.quota?.window === 'day', 'v3：组织级每日超限拒绝（无连接器级配额的连接器）', st);
  r = await call('plugin_settings', { action: 'set', org_quota_enabled: false });
  assert(r.v.ok && Number(r.v.settings.org_quota_enabled) === 0, 'v3：组织级配额关闭（恢复后续流程）');
  // ── D. Webhook 4xx 不重试 + 重试可配置（§15.3-4；在坏连接器仍启用时执行） ──
  var cnt4xx = { a400: 0, a429: 0, a500: 0 };
  var stub4xx = http.createServer(function (req, res) {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/400') { cnt4xx.a400++; res.writeHead(400); res.end('bad request'); }
    else if (p === '/429') { cnt4xx.a429++; res.writeHead(429); res.end('rate limited'); }
    else { cnt4xx.a500++; res.writeHead(500); res.end('server error'); }
  });
  await new Promise(function (resolve) { stub4xx.listen(0, '127.0.0.1', resolve); });
  var p4xx = stub4xx.address().port;
  r = await call('alert_channels', { action: 'save', channel: { type: 'webhook', name: '4xx渠道', url: 'http://127.0.0.1:' + p4xx + '/400' } });
  var ch400 = r.v.channel_id;
  r = await call('alert_channels', { action: 'save', channel: { type: 'webhook', name: '429渠道', url: 'http://127.0.0.1:' + p4xx + '/429' } });
  var ch429 = r.v.channel_id;
  r = await call('alert_channels', { action: 'save', channel: { type: 'webhook', name: '5xx渠道', url: 'http://127.0.0.1:' + p4xx + '/500' } });
  var ch500 = r.v.channel_id;
  await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '三期400', metric: '异常数', threshold: 1, window: 15, channels: [ch400], silence: 0, enabled: true } });
  await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '三期429', metric: '异常数', threshold: 1, window: 15, channels: [ch429], silence: 0, enabled: true } });
  await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '三期500', metric: '异常数', threshold: 1, window: 15, channels: [ch500], silence: 0, enabled: true } });
  // 重试可配置：maxRetries=1 + fixed 退避（1s）→ 4xx attempts 停在 1；429/500 各 2 次
  await call('plugin_settings', { action: 'set', webhook_max_retries: 1, webhook_backoff: 'fixed' });
  r = await call('call_start', { connector_id: badId, target: badEp }); st = await waitTerminal(r.v.call_id);
  await new Promise(function (resolve) { setTimeout(resolve, 4000); });
  r = await call('alert_channels', { action: 'list' });
  var row400 = (r.v.outbox || []).find(function (x) { return x.rule === '三期400'; });
  var row429 = (r.v.outbox || []).find(function (x) { return x.rule === '三期429'; });
  var row500 = (r.v.outbox || []).find(function (x) { return x.rule === '三期500'; });
  assert(row400 && row400.status === 'failed' && row400.attempts === 1 && row400.error === 'HTTP 400', 'v3：Webhook 4xx 不重试（attempts=1 终态 failed）', row400);
  assert(row429 && row429.attempts === 2 && cnt4xx.a429 === 2, 'v3：429 按可配置计划重试（maxRetries=1 → attempts=2）', { row: row429, hits: cnt4xx.a429 });
  assert(row500 && row500.attempts === 2 && cnt4xx.a500 === 2, 'v3：5xx 按可配置计划重试（settings 即刻生效）', { row: row500, hits: cnt4xx.a500 });
  stub4xx.close();
  await call('plugin_settings', { action: 'set', webhook_max_retries: 3, webhook_backoff: 'exp' });
  r = await call('plugin_settings', { action: 'get' });
  assert(Number(r.v.settings.webhook_max_retries) === 3 && r.v.settings.webhook_backoff === 'exp', 'v3：Webhook 重试配置还原（默认 3/exp）');
  // ── E. SMTP STARTTLS / AUTH LOGIN / 匿名 / 隐式 TLS（§15.3-3，真实 TLS 会话桩） ──
  var SMTP_TEST_KEY = fs.readFileSync(path.join(root, 'scripts', 'smtp-test-key.pem'), 'utf8');
  var SMTP_TEST_CERT = fs.readFileSync(path.join(root, 'scripts', 'smtp-test-cert.pem'), 'utf8');
  var smtpStats = { delivered: 0, upgraded: 0 };
  function attachSmtp(sock, stats, greet) {
    var authStep = 0, inData = false, buf = '';
    sock.on('error', function () {});
    if (greet) sock.write('220 smtp.test.local ESMTP\r\n');
    sock.on('data', function onData(d) {
      buf += d.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx); buf = buf.slice(idx + 2);
        if (inData) { if (line === '.') { inData = false; stats.delivered++; sock.write('250 ok queued\r\n'); } continue; }
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO')) sock.write('250-smtp.test.local\r\n250-STARTTLS\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd === 'STARTTLS') {
          sock.removeListener('data', onData);
          sock.write('220 Ready to start TLS\r\n');
          stats.upgraded++;
          const tsock = new tls.TLSSocket(sock, { isServer: true, secureContext: tls.createSecureContext({ key: SMTP_TEST_KEY, cert: SMTP_TEST_CERT }) });
          attachSmtp(tsock, stats, false);
          return;
        }
        else if (cmd === 'AUTH LOGIN') { authStep = 1; sock.write('334 VXNlcm5hbWU6\r\n'); }
        else if (cmd.startsWith('AUTH PLAIN')) { sock.write('235 auth ok\r\n'); }
        else if (authStep === 1) { authStep = 2; sock.write('334 UGFzc3dvcmQ6\r\n'); }
        else if (authStep === 2) { authStep = 0; sock.write('235 auth ok\r\n'); }
        else if (cmd.startsWith('MAIL FROM')) sock.write('250 mail from ok\r\n');
        else if (cmd.startsWith('RCPT TO')) sock.write('250 rcpt ok\r\n');
        else if (cmd === 'DATA') { inData = true; sock.write('354 end with .\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); try { sock.end(); } catch (e) {} }
        else sock.write('250 ok\r\n');
      }
    });
  }
  var smtpPlain = net.createServer(function (s) { attachSmtp(s, smtpStats, true); });
  var smtpTlsSrv = tls.createServer({ key: SMTP_TEST_KEY, cert: SMTP_TEST_CERT }, function (s) { attachSmtp(s, smtpStats, true); });
  await new Promise(function (resolve) { smtpPlain.listen(0, '127.0.0.1', resolve); });
  await new Promise(function (resolve) { smtpTlsSrv.listen(0, '127.0.0.1', resolve); });
  var spPort = smtpPlain.address().port, stPort = smtpTlsSrv.address().port;
  // E1：STARTTLS 显式升级 + AUTH LOGIN（587 语义）
  r = await call('alert_channels', { action: 'test', channel: { type: 'smtp', name: 'starttls-login', host: '127.0.0.1', port: spPort,
    encryption: 'starttls', auth_method: 'login', username: 'u1', password: 'p1', from: 'a@test', to: 'b@test' } });
  assert(r.v.ok && r.v.status === 'sent', 'v3：SMTP STARTTLS(587) + AUTH LOGIN 投递成功（真实 TLS 升级）', r.v);
  // E2：匿名（无认证）明文投递
  r = await call('alert_channels', { action: 'test', channel: { type: 'smtp', name: 'anon', host: '127.0.0.1', port: spPort,
    encryption: 'none', auth_method: 'none', from: 'a@test', to: 'b@test' } });
  assert(r.v.ok && r.v.status === 'sent', 'v3：SMTP 匿名（无认证）明文投递成功', r.v);
  // E3：隐式 TLS（465 语义，tls server）
  r = await call('alert_channels', { action: 'test', channel: { type: 'smtp', name: 'implicit-tls', host: '127.0.0.1', port: stPort,
    encryption: 'tls', auth_method: 'plain', username: 'u2', password: 'p2', from: 'a@test', to: 'b@test' } });
  assert(r.v.ok && r.v.status === 'sent', 'v3：SMTP TLS(465 隐式) + AUTH PLAIN 投递成功', r.v);
  assert(smtpStats.delivered >= 3 && smtpStats.upgraded >= 1, 'v3：SMTP 桩实收（delivered/upgraded 计数）', smtpStats);
  smtpPlain.close(); smtpTlsSrv.close();
  // ── F. 操作审计（§15.2：埋点覆盖 + 密钥 diff 脱敏 + 筛选 + 导出） ──
  r = await call('audit_list', { org_id: 'org_default' });
  assert(r.v.ok && r.v.total >= 15, `v3：audit_list 检索（total=${r.v.total}）`);
  await call('target_table_save', { table: 'smoke_audit_tt', columns: [{ name: 'id', type: '字符串' }] });
  r = await call('target_table_delete', { org_id: 'org_default', table: 'smoke_audit_tt' });
  assert(r.v.ok, 'v3：目标表删除（审计前置）', r.v);
  r = await call('audit_list', { org_id: 'org_default', object_type: 'target_table', action: 'delete' });
  assert(r.v.ok && r.v.items.some(x => x.object_id === 'smoke_audit_tt'), 'v3：target_table 删除审计事件');
  // force_retry 审计（停用连接器重试放行）
  await call('api_update', { id: badId, enabled: false });
  r = await call('exception_retry', { org_id: 'org_default', id: ticket1, allow_disabled: true });
  assert(r.v.ok, 'v3：force_retry 受理（allow_disabled）', r.v.error);
  st = await waitTerminal(r.v.call_id, 20000);
  await call('api_update', { id: badId, enabled: true });
  r = await call('audit_list', { org_id: 'org_default', action: 'force_retry' });
  assert(r.v.ok && r.v.items.length >= 1, 'v3：force_retry 审计事件');
  r = await call('audit_list', { org_id: 'org_default', action: 'redeliver' });
  assert(r.v.ok && r.v.items.length >= 1, 'v3：redeliver 审计事件（复用 M2/R4 流水）');
  r = await call('audit_list', { org_id: 'org_default', action: 'reconcile' });
  assert(r.v.ok && r.v.items.length >= 1, 'v3：reconcile 审计事件（复用对账流水）');
  r = await call('audit_list', { org_id: 'org_default', keyword: 'QuotaConn' });
  assert(r.v.ok && r.v.items.length >= 1 && r.v.items.every(x => JSON.stringify(x).toLowerCase().includes('quotaconn')), 'v3：audit_list keyword 筛选', r.v.total);
  assert(r.v.items.every(x => x.source === 'tool' && x.actor === 'model'), 'v3：source/actor 缺省口径（外部 stdio=tool/model，不臆造）', r.v.items?.[0]);
  // 密钥 diff 只记「已修改」，永不落明文（§11 同款纪律）
  r = await call('api_update', { id: hdrId, auth_cfg: { keyValue: 'SUPERSECRET-XYZ' } });
  assert(r.v.ok, 'v3：密钥修改受理');
  r = await call('audit_list', { org_id: 'org_default', object_type: 'connector', keyword: String(hdrId) });
  var lastUpd = r.v.items.find(x => x.action === 'update');
  assert(lastUpd && JSON.stringify(lastUpd.diff).includes('已修改') && !JSON.stringify(lastUpd.diff).includes('SUPERSECRET-XYZ'),
    'v3：密钥 diff 只记「已修改」，不落明文', lastUpd?.diff);
  await call('api_update', { id: hdrId, auth_cfg: { keyValue: 'hdr-123' } }); // 还原假 API 认证
  // 审计 CSV 导出（复用 export_logs 通道 kind=audit）
  r = await call('export_logs', { org_id: 'org_default', kind: 'audit' });
  assert(r.v.ok && r.v.count > 0 && /audit-\d+\.csv$/.test(r.v.path), 'v3：审计 CSV 导出（export_logs kind=audit）', r.v.path);
  // ── G. outbox/审计保留策略设置 + 白盒产物断言（§15.3-5 / §15.2） ──
  r = await call('plugin_settings', { action: 'set', outbox_sent_days: 3, outbox_failed_days: 7, audit_retention_days: 30 });
  assert(r.v.ok && Number(r.v.settings.outbox_sent_days) === 3 && Number(r.v.settings.outbox_failed_days) === 7 && Number(r.v.settings.audit_retention_days) === 30,
    'v3：outbox sent/failed 与审计保留天数设置生效', r.v.settings);
  await call('plugin_settings', { action: 'set', outbox_sent_days: 7, outbox_failed_days: 30, audit_retention_days: 90 });
  const distDir = path.join(root, 'dist');
  const distHit = (needle) => fs.readdirSync(distDir).some(f => {
    const p = path.join(distDir, f);
    try { return fs.statSync(p).isFile() && fs.readFileSync(p, 'utf8').includes(needle); } catch { return false; }
  });
  assert(distHit('outbox_sent_days'), 'v3：白盒——outbox 保留策略清理通道在产物中');
  assert(distHit('audit_retention_days'), 'v3：白盒——审计保留清理通道在产物中');
  const glueIdx = fs.readFileSync(path.join(root, 'dist', 'glue', 'index.js'), 'utf8');
  assert(/case 'audit'/.test(glueIdx) && glueIdx.includes('audit_list'), 'v3：白盒——/connector audit 命令族（8→9）');

  /* ══════════ R3 回归（H1 白名单 / M1 并发 / M2 计数 / M3 告警 / M4 非法值）══════════ */
  // ── R3/H1a：面板路由白名单与 server schema 键集一致性（防 N6 同族再犯）──
  const { API_OPS } = await import(pathToFileURL(path.join(root, 'dist', 'glue', 'web.js')).href);
  const wlErrs = [];
  for (const [op, keys] of Object.entries(API_OPS)) {
    const t = listed.tools.find(x => x.name === op);
    if (!t) continue; // dashboard_stats / org_admin 为内部 op（不在 tools/list，无 schema 可比）
    const schemaKeys = new Set(Object.keys((t.inputSchema ?? {}).properties ?? {}));
    for (const k of keys) if (!schemaKeys.has(k)) wlErrs.push(op + '.' + k);
  }
  assert(wlErrs.length === 0, 'H1：白名单与 server schema 键集一致性（全部 op 白名单键 ⊆ schema 键）', wlErrs);
  // ── R3/M1：配额并发不可超限（在途占用：受理即计入，终态释放）──
  r = await call('api_create', { name: 'QuotaConc', base_url: base, auth: 'none' });
  const qcId = r.v.id;
  await call('api_update', { id: qcId, enabled: true, quota_enabled: true, quota_limit: 2, quota_window: 'day' });
  const qcEp = (await call('endpoint_save', { connector_id: qcId, endpoint: { name: 'S', method: 'GET', path: '/api/slow', params: [], mappings: [] } })).v.endpoint_id;
  const mc1 = await call('call_start', { connector_id: qcId, target: qcEp });
  const mc2 = await call('call_start', { connector_id: qcId, target: qcEp });
  const mc3 = await call('call_start', { connector_id: qcId, target: qcEp });
  let ms3 = (await call('call_status', { call_id: mc3.v.call_id })).v;
  assert(ms3.status === 'rejected' && ms3.error?.code === 'quota_exceeded', 'R3/M1：limit=2 第 3 个并发受理被拒（受理即占用在途）', ms3);
  const ms1 = await waitTerminal(mc1.v.call_id);
  const ms2 = await waitTerminal(mc2.v.call_id);
  assert(ms1.status === 'completed' && ms2.status === 'completed', 'R3/M1：前两个并发受理在途完成', { s1: ms1.status, s2: ms2.status });
  await call('api_update', { id: qcId, quota_enabled: false });
  // ── R3/M2：自动重试每次实际请求计入用量（COUNT + SUM(retries)）──
  r = await call('api_create', { name: 'QuotaRetry', base_url: 'http://127.0.0.1:9', auth: 'none', retries: 2, timeout: 2000 });
  const qrId = r.v.id;
  await call('api_update', { id: qrId, enabled: true, quota_enabled: true, quota_limit: 3 });
  const qrEp = (await call('endpoint_save', { connector_id: qrId, endpoint: { name: 'D', method: 'GET', path: '/x', params: [], mappings: [] } })).v.endpoint_id;
  r = await call('call_start', { connector_id: qrId, target: qrEp });
  st = await waitTerminal(r.v.call_id, 30000);
  assert(st.status === 'failed' && st.retries === 2, 'R3/M2 前置：connect_failed 退避重试 2 次（3 次实际请求）', { status: st.status, retries: st.retries });
  r = await call('call_start', { connector_id: qrId, target: qrEp });
  st = await waitTerminal(r.v.call_id, 30000);
  assert(st.status === 'rejected' && st.quota?.used === 3 && st.quota?.limit === 3,
    'R3/M2：3 次实际请求计 3（used=COUNT 行 + SUM(retries)），受理即拒', st.quota);
  await call('api_update', { id: qrId, quota_enabled: false });
  // ── R3/M3：失败率告警分母剔除 rejected + scope 收窄计数 ──
  r = await call('api_create', { name: 'FRConn', base_url: base, auth: 'none' });
  const frId = r.v.id;
  await call('api_update', { id: frId, enabled: true });
  const frOkEp = (await call('endpoint_save', { connector_id: frId, endpoint: { name: 'OK', method: 'GET', path: '/api/echo', params: [{ name: 'msg', pos: 'Query', def: 'm' }], mappings: [] } })).v.endpoint_id;
  const frFailEp = (await call('endpoint_save', { connector_id: frId, endpoint: { name: 'NG', method: 'GET', path: '/api/missing', params: [], mappings: [] } })).v.endpoint_id;
  r = await call('alert_rules', { org_id: 'org_default', action: 'save', rule: { name: '三期失败率', metric: '失败率', threshold: 50, window: 5, scope: [frId], channels: [], silence: 0, enabled: true } });
  const frRuleId = r.v.rule_id;
  // 6 失败（404 不重试）+ 4 成功；失败率仅在失败调用时评估——末尾补 1 失败作评估触发点（真实 7/11=64% ≥ 50%）
  for (let i = 0; i < 6; i++) { r = await call('call_start', { connector_id: frId, target: frFailEp }); st = await waitTerminal(r.v.call_id); }
  for (let i = 0; i < 4; i++) { r = await call('call_start', { connector_id: frId, target: frOkEp }); st = await waitTerminal(r.v.call_id); }
  // 追加 10 条 rejected（停用后调用）——旧实现评估时分母 21（7/21=33%）漏报；新实现分母 11（64%）告警
  await call('api_update', { id: frId, enabled: false });
  let rejOk = 0;
  for (let i = 0; i < 10; i++) { r = await call('call_start', { connector_id: frId, target: frOkEp }); st = await waitTerminal(r.v.call_id); if (st.status === 'rejected') rejOk++; }
  assert(rejOk === 10, 'R3/M3 前置：10 条 rejected 生成（稀释源）', rejOk);
  // 重新启用并补 1 次失败作为评估触发点（此时 5 分钟窗口含全部 rejected 稀释源）
  await call('api_update', { id: frId, enabled: true });
  r = await call('call_start', { connector_id: frId, target: frFailEp });
  st = await waitTerminal(r.v.call_id);
  assert(st.status === 'failed', 'R3/M3 前置：评估触发点（第 7 次失败）', st.error);
  r = await call('alert_rules', { org_id: 'org_default' });
  assert(r.v.ok && (r.v.events || []).some(e => e.rule === '三期失败率'), 'R3/M3：高失败率场景正确告警（分母剔除 rejected + scope 收窄）', { n: (r.v.events || []).length });
  await call('alert_rules', { org_id: 'org_default', action: 'delete', id: frRuleId }); // 清理避免后续窗口重放
  await call('api_update', { id: frId, enabled: false });
  // ── R3/M4：plugin_settings 非法值拒绝（字符串归一 + 白名单）──
  r = await call('plugin_settings', { action: 'set', audit_retention_days: 'abc' });
  assert(r.v.ok === false && r.v.error?.code === 'invalid_args' && /audit_retention_days/.test(r.v.error.message), "R3/M4：audit_retention_days='abc' 被拒（invalid_args）", r.v);
  r = await call('plugin_settings', { action: 'set', logDays: '1' });
  assert(r.v.ok === false && r.v.error?.code === 'invalid_args', "R3/M4：logDays='1' 天被拒（白名单外）", r.v);
  r = await call('plugin_settings', { action: 'set', webhook_max_retries: 9 });
  assert(r.v.ok === false && r.v.error?.code === 'invalid_args', 'R3/M4：webhook_max_retries=9 被拒（0–5）', r.v);
  r = await call('plugin_settings', { action: 'set', webhook_backoff: 'linear' });
  assert(r.v.ok === false && r.v.error?.code === 'invalid_args', 'R3/M4：webhook_backoff=linear 被拒（枚举）', r.v);
  r = await call('plugin_settings', { action: 'get' });
  assert(Number(r.v.settings.audit_retention_days) === 90 && Number(r.v.settings.logDays) === 30,
    'R3/M4：非法请求整体拒绝不落库（保留默认值）', { a: r.v.settings.audit_retention_days, l: r.v.settings.logDays });
  // ── R3/H1b：面板同源调用路径探针（白名单过滤 + marker 注入 → server dispatch 全链路）──
  {
    const panelHome = fs.mkdtempSync(path.join(path.dirname(serverPath), 'panel-home-'));
    const prevHome = process.env.AI_CONNECTOR_HOME;
    process.env.AI_CONNECTOR_HOME = panelHome; // 独立存储，避免与主 server 单写入者冲突
    try {
      const { Store } = await import(pathToFileURL(path.join(root, 'dist', 'store.js')).href);
      const { buildTools } = await import(pathToFileURL(path.join(root, 'dist', 'tools.js')).href);
      const store2 = new Store();
      const disp = buildTools(store2).dispatch;
      const panelCall = async (tool, args) => {
        // 复刻 web.js 面板路由语义：API_OPS 逐参数键透传 + __m10_audit marker 注入
        const allowed = API_OPS[tool] ?? [];
        const filtered = {};
        for (const k of allowed) if (args[k] !== undefined) filtered[k] = args[k];
        const rr = await disp(tool, { ...filtered, __m10_audit: { source: 'panel', actor: 'admin' } });
        return JSON.parse(rr.content[0]?.text ?? '{}');
      };
      let pr = await panelCall('plugin_settings', { action: 'set', org_quota_enabled: true, org_quota_limit: 123 });
      assert(pr.ok !== false, 'H1 探针：面板路径 plugin_settings set 受理', pr);
      pr = await panelCall('plugin_settings', { action: 'get' });
      assert(Number(pr.settings.org_quota_enabled) === 1 && Number(pr.settings.org_quota_limit) === 123,
        'H1 探针：配额卡设置经面板白名单真实生效（修前缺键=假成功）', pr.settings);
      await panelCall('plugin_settings', { action: 'set', audit_retention_days: 30 });
      pr = await panelCall('plugin_settings', { action: 'get' });
      assert(Number(pr.settings.audit_retention_days) === 30, 'H1 探针：审计保留天数经面板路径生效');
      pr = await panelCall('audit_list', {});
      assert(pr.ok && pr.items.some(x => x.source === 'panel' && x.actor === 'admin'),
        'H1 探针：面板路径审计事件 source=panel/actor=admin（marker 注入全链路）', pr.items?.[0]);
      pr = await panelCall('api_create', { name: '面板配额连接器', base_url: 'http://127.0.0.1:9/', quota_enabled: true, quota_limit: 5, quota_window: 'hour' });
      assert(pr.ok !== false, 'H1 探针：api_create 含配额三键受理', pr);
      pr = await panelCall('api_list', {});
      const qc = (pr.items || []).find(x => x.name === '面板配额连接器');
      assert(qc && qc.quota_enabled === true && Number(qc.quota_limit) === 5 && qc.quota_window === 'hour',
        'H1 探针：配额三键经面板白名单真实落库', qc);
      store2.close();
    } finally {
      process.env.AI_CONNECTOR_HOME = prevHome;
      fs.rmSync(panelHome, { recursive: true, force: true });
    }
  }

  srv.close();
} catch (e) {
  failed++;
  console.error('✗ smoke 异常：', e);
} finally {
  try { await client.close(); } catch { /* ignore */ }
  fs.rmSync(tmpHome, { recursive: true, force: true });
}

/* ══ 0.4.9：数据目录平台惯例解析单测（resolveDataHome 纯函数，platform/env 注入；本机 win32 实跑 + darwin/linux 平台值单测）══ */
try {
  const { resolveDataHome } = await import(pathToFileURL(path.join(root, 'src', 'store.ts')).href);
  const envOf = (o) => ({ AI_CONNECTOR_HOME: '', LOCALAPPDATA: '', XDG_DATA_HOME: '', HOME: '/Users/demo', USERPROFILE: '', ...o });
  // win32 分支：与 0.4.8 及之前逐字符一致（向后兼容，已有 Windows 用户数据目录不变）
  assert(resolveDataHome('win32', envOf({ LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' })) === path.join('C:\\Users\\demo\\AppData\\Local', 'dsh-ai-connector'), '数据目录：win32 → %LOCALAPPDATA%\\dsh-ai-connector（现状保留）');
  assert(resolveDataHome('win32', envOf({ LOCALAPPDATA: '' })) === path.join('/Users/demo', 'AppData', 'Local', 'dsh-ai-connector'), '数据目录：win32 无 LOCALAPPDATA → HOME\\AppData\\Local 回退');
  // darwin 分支（本机无法实跑，平台值单测）
  assert(resolveDataHome('darwin', envOf({})) === path.join('/Users/demo', 'Library', 'Application Support', 'dsh-ai-connector'), '数据目录：darwin → ~/Library/Application Support/dsh-ai-connector');
  assert(resolveDataHome('darwin', envOf({ HOME: '' })) === path.join('.', 'Library', 'Application Support', 'dsh-ai-connector'), '数据目录：darwin 无 HOME → 当前目录兜底不抛');
  // linux 分支（XDG Base Directory 惯例）
  assert(resolveDataHome('linux', envOf({})) === path.join('/Users/demo', '.local', 'share', 'dsh-ai-connector'), '数据目录：linux → ~/.local/share/dsh-ai-connector');
  assert(resolveDataHome('linux', envOf({ XDG_DATA_HOME: '/xdg/data' })) === path.join('/xdg/data', 'dsh-ai-connector'), '数据目录：linux → $XDG_DATA_HOME 优先');
  // 显式指定优先（跨平台迁移入口，现状保留）
  assert(resolveDataHome('darwin', envOf({ AI_CONNECTOR_HOME: '/custom/home' })) === '/custom/home', '数据目录：AI_CONNECTOR_HOME 显式指定跨平台优先');
  assert(resolveDataHome('win32', envOf({ AI_CONNECTOR_HOME: 'D:\\custom' })) === 'D:\\custom', '数据目录：AI_CONNECTOR_HOME 在 win32 优先于 LOCALAPPDATA');
  // 本机实跑（显式注入本机真实 env——smoke 全程 process.env.AI_CONNECTOR_HOME=tmpHome，显式优先会短路平台分支）：解析 = 现有生产数据目录
  const realLocal = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || process.env.HOME || '.', 'AppData', 'Local');
  assert(resolveDataHome('win32', { AI_CONNECTOR_HOME: '', LOCALAPPDATA: process.env.LOCALAPPDATA || '', HOME: process.env.HOME || '', USERPROFILE: process.env.USERPROFILE || '' }) === path.join(realLocal, 'dsh-ai-connector'), '数据目录：本机 win32 实跑解析 = 现有生产数据目录（C:\\Users\\…\\AppData\\Local\\dsh-ai-connector）');
} catch (e) {
  failed++;
  console.error('✗ 数据目录单测异常：', e?.message ?? e);
}
console.log(`\nsmoke：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
