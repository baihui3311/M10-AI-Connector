/* Web 面板同源路由：同源校验 + capability token + op 白名单（37 工具 + 2 个内部 op），转发 ctx.tools.execute */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { GLUE_CALL_PREFIX, extractToolJson } from './result.js';

export const ROUTE_PATH = '/ai-connector';
export const TOKEN_HEADER = 'x-ai-connector-token';
export const TOKEN_GLOBAL = '__AI_CONNECTOR_TOKEN__';

/** op 白名单：39 个工具（逐参数键透传；R5 起 dashboard_stats/org_admin 转正为正式工具，宿主网关按 tools/list 校验） */
export const API_OPS = {
  api_create: ['org_id', 'name', 'base_url', 'desc', 'auth', 'auth_cfg', 'headers', 'timeout', 'retries', 'strategy',
    'quota_enabled', 'quota_limit', 'quota_window'],
  api_list: ['org_id', 'keyword'],
  api_info: ['org_id', 'id'],
  api_update: ['org_id', 'id', 'name', 'desc', 'base_url', 'auth', 'auth_cfg', 'headers', 'timeout', 'retries', 'strategy', 'enabled',
    'quota_enabled', 'quota_limit', 'quota_window'],
  api_delete: ['org_id', 'id'],
  api_test: ['org_id', 'id'],
  endpoint_save: ['org_id', 'connector_id', 'endpoint'],
  endpoint_delete: ['org_id', 'connector_id', 'endpoint_id'],
  mcp_create: ['org_id', 'name', 'desc', 'transport', 'command', 'args', 'workdir', 'url', 'headers', 'session_timeout', 'env',
    'quota_enabled', 'quota_limit', 'quota_window'],
  mcp_list: ['org_id', 'keyword'],
  mcp_info: ['org_id', 'id'],
  mcp_update: ['org_id', 'id', 'name', 'desc', 'command', 'args', 'workdir', 'url', 'headers', 'env', 'session_timeout', 'enabled',
    'quota_enabled', 'quota_limit', 'quota_window'],
  mcp_delete: ['org_id', 'id'],
  mcp_test: ['org_id', 'id'],
  mcp_tools_refresh: ['org_id', 'id'],
  mcp_tool_map: ['org_id', 'id', 'tool', 'checked', 'param_map', 'root', 'table', 'mode', 'match_key', 'mappings', 'on_schema_mismatch'],
  task_create: ['org_id', 'name', 'connector_id', 'target', 'schedule', 'time_zone', 'enabled'],
  task_list: ['org_id', 'kind'],
  task_update: ['org_id', 'id', 'name', 'schedule', 'time_zone', 'enabled', 'host_schedule_id'],
  task_delete: ['org_id', 'id'],
  call_start: ['org_id', 'task_id', 'connector_id', 'target', 'dry_run', 'params'],
  call_status: ['org_id', 'call_id'],
  list_logs: ['org_id', 'keyword', 'type', 'connector_id', 'status', 'from', 'to', 'page', 'page_size', 'tz'],
  log_info: ['org_id', 'id', 'tz'],
  export_logs: ['org_id', 'keyword', 'type', 'connector_id', 'status', 'from', 'to', 'tz', 'kind',
    'source', 'object_type', 'action'],
  audit_list: ['org_id', 'from', 'to', 'source', 'object_type', 'action', 'keyword', 'page', 'page_size', 'tz'],
  list_exceptions: ['org_id', 'status', 'all'],
  exception_info: ['org_id', 'id'],
  exception_update: ['org_id', 'id', 'action', 'note', 'level'],
  exception_retry: ['org_id', 'id', 'allow_disabled'],
  alert_rules: ['org_id', 'action', 'rule', 'id'],
  target_table_list: ['org_id'],
  target_table_save: ['org_id', 'table', 'columns', 'match_key'],
  target_table_delete: ['org_id', 'table', 'force'],
  alert_channels: ['org_id', 'action', 'channel', 'id', 'outbox_id'],
  schedule_reconcile: ['org_id', 'host_schedules', 'generate_ticket'],
  plugin_settings: ['action', 'apiTimeout', 'apiRetries', 'apiStrategy', 'mcpRetries', 'logDays', 'payloadDays',
    'org_quota_enabled', 'org_quota_limit', 'quota_scope_api', 'quota_scope_mcp',
    'webhook_max_retries', 'webhook_backoff', 'outbox_sent_days', 'outbox_failed_days', 'audit_retention_days'],
  dashboard_stats: ['org_id', 'tz'],
  org_admin: ['org_id', 'action', 'org', 'id'],
};
const TOOL_PREFIX = 'mcp__ai_connector__';

export function createPanelCallTool(execute, brandCallId = (id) => id, getActor = null) {
  return async (tool, args, signal) => {
    // §15.2 审计来源：面板路径注入 marker（source=panel，actor=账号 name；外部 stdio server 拿不到会话身份，不臆造）。
    // server 端仅在 WRITE_OPS 成功后消费该 marker；普通键不进任何工具 schema 语义（handler 忽略未知顶层键）。
    let auditArgs = args;
    try {
      const actor = getActor ? await getActor() : 'panel';
      auditArgs = { ...(args ?? {}), __m10_audit: { source: 'panel', actor: actor || 'panel' } };
    } catch { auditArgs = args; }
    const result = await execute({
      callId: brandCallId(`${GLUE_CALL_PREFIX}${tool}-${Date.now()}`),
      name: `${TOOL_PREFIX}${tool}`,
      arguments: auditArgs,
      signal: signal ?? new AbortController().signal,
    });
    return extractToolJson(result);
  };
}

/** 同源校验：Sec-Fetch-Site same-origin / Origin == webServer origin（含 localhost↔127.0.0.1 回环别名） */
export function checkSameOrigin(req, origin) {
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string' && site !== 'same-origin') return false;
  let o = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (!o) {
    const ref = req.headers.referer;
    if (typeof ref === 'string' && ref) { try { o = new URL(ref).origin; } catch { o = ''; } }
  }
  if (!o) return false;
  if (o === origin) return true;
  try {
    const a = new URL(o), b = new URL(origin);
    const loop = h => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
    return a.protocol === b.protocol && a.port === b.port && loop(a.hostname) && loop(b.hostname);
  } catch { return false; }
}

export function checkToken(req, token) {
  const got = req.headers[TOKEN_HEADER];
  if (typeof got !== 'string' || !token) return false;
  const a = Buffer.from(got), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 请求体读取：64KB 上限 + 15s 读取超时（408） */
export function readBody(req, limit = 64 * 1024, timeoutMs = 15000) {
  return new Promise(resolve => {
    let size = 0; const chunks = [];
    const timer = setTimeout(() => { req.destroy(); resolve({ ok: false, code: 408 }); }, timeoutMs);
    req.on('data', c => {
      size += c.length;
      if (size > limit) { clearTimeout(timer); req.destroy(); resolve({ ok: false, code: 413 }); return; }
      chunks.push(c);
    });
    req.on('end', () => { clearTimeout(timer); resolve({ ok: true, body: Buffer.concat(chunks).toString('utf8') }); });
    req.on('error', () => { clearTimeout(timer); resolve({ ok: false, code: 400 }); });
  });
}

/** index-inject 行：结构化 global 行（宿主 webserver/injections.ts 的 IndexInjection 可辨识联合；范式 dsh-sqlite-backup 同款）。
 *  R5 根因修复：旧形状 {tag,attrs,content} 无 kind 字段 → 宿主 renderRow default → assertNever 抛错 →
 *  renderIndex 执行全部插件注入时被我们炸掉 → 携 cookie GET / 一律 400 空响应（m10test 与 m10-web 同时中招）。
 *  渲染结果 <script>globalThis["__AI_CONNECTOR_TOKEN__"]=…</script> 在 head，先于一切模块脚本，client 端 window 读值语义不变。 */
export function tokenInjection(token) {
  return { kind: 'global', name: TOKEN_GLOBAL, value: token };
}

/** 挂载面板路由：即时回调 + 3s 轮询兜底（100 次 × 3s ≈ 5 分钟窗口），幂等；重试上限后停止 */
export function setupWebPanel(ctx, callTool) {
  let token = '';
  let disposed = false;
  let timer = null;
  let disposeRoute = null;
  let disposeInject = null;
  async function handle(req, res, next) {
    if (disposed) { res.statusCode = 502; res.end(JSON.stringify({ ok: false, error: { code: 'disposed', message: '面板路由已卸载' } })); return; }
    const url = new URL(req.url ?? '/', 'http://local');
    if (!url.pathname.startsWith(ROUTE_PATH + '/api/')) return next?.();
    res.setHeader('content-type', 'application/json; charset=utf-8');
    // R7 双凭证判定：token 即身份；宿主会话 cookie（dsh-auth-*，HttpOnly + SameSite=Strict，宿主签发）
    // 存在即证明请求来自经宿主鉴权流程加载的客户端（桌面协议转发/同站会话形态），信任级别等同 web 会话。
    // 顺序：有效 token → 放行；无 token 但有 dsh-auth-* cookie → 放行；同源无两者 → 401；跨源无两者 → 403。
    const hasToken = checkToken(req, token);
    if (!hasToken) {
      const cookies = typeof req.headers.cookie === 'string' ? req.headers.cookie : '';
      const hasHostSession = cookies.split(';').some(seg => seg.trim().startsWith('dsh-auth-'));
      if (!hasHostSession) {
        if (!checkSameOrigin(req, ctx.get?.('webServer')?.getOrigin?.() ?? '')) {
          res.statusCode = 403; res.end(JSON.stringify({ ok: false, error: { code: 'cross_origin', message: '跨源请求被拒绝' } })); return;
        }
        res.statusCode = 401; res.end(JSON.stringify({ ok: false, error: { code: 'unauthorized', message: 'capability token 缺失或不符（请刷新页面）' } })); return;
      }
    }
    const op = url.pathname.slice((ROUTE_PATH + '/api/').length);
    const allowed = API_OPS[op];
    if (!allowed) {
      res.statusCode = 404; res.end(JSON.stringify({ ok: false, error: { code: 'not_whitelisted', message: `op 不在白名单：${op}` } })); return;
    }
    const body = await readBody(req);
    if (!body.ok) {
      res.statusCode = body.code ?? 400; res.end(JSON.stringify({ ok: false, error: { code: 'bad_request', message: '请求体读取失败' } })); return;
    }
    let args = {};
    try { args = body.body ? JSON.parse(body.body) : {}; } catch { res.statusCode = 400; res.end(JSON.stringify({ ok: false, error: { code: 'bad_json', message: '请求体不是合法 JSON' } })); return; }
    const filtered = {};
    for (const k of allowed) if (args[k] !== undefined) filtered[k] = args[k];
    // M12：每请求真实 AbortSignal——浏览器断连级联取消工具调用
    const abort = new AbortController();
    req.on('close', () => { if (!res.writableEnded) abort.abort(); });
    try {
      const r = await callTool(op, filtered, abort.signal);
      res.statusCode = 200; res.end(JSON.stringify(r));
    } catch (e) {
      res.statusCode = 502; res.end(JSON.stringify({ ok: false, error: { code: 'backend_unavailable', message: String((e && e.message) || e) } }));
    }
  }
  function attach(webServer) {
    if (disposed || !webServer || typeof webServer.register !== 'function') return false;
    try {
      token = randomBytes(24).toString('base64url');
      // M12：捕获并持有 disposer（卸载时注销路由与 index-inject 监听）
      disposeRoute = webServer.register({ kind: 'prefix', path: ROUTE_PATH, handler: handle });
      disposeInject = ctx.on?.('webserver/index-inject', (table) => { table.push(tokenInjection(token)); });
      return true;
    } catch { return false; }
  }
  ctx.effect(function* () {
    yield async () => {
      disposed = true;
      if (timer) clearInterval(timer);
      if (disposeRoute) { try { disposeRoute(); } catch { /* ignore */ } }
      if (disposeInject) { try { disposeInject(); } catch { /* ignore */ } }
    };
    const tryAttach = () => {
      const ws = ctx.get?.('webServer');
      if (ws && attach(ws)) return true;
      return false;
    };
    if (!tryAttach()) {
      let tries = 0;
      timer = setInterval(() => {
        if (tryAttach()) { clearInterval(timer); timer = null; }
        else if (++tries >= 100) clearInterval(timer); // 3s × 100 = 5 分钟窗口
      }, 3000);
    }
    yield () => {
      disposed = true;
      if (timer) clearInterval(timer);
      if (disposeRoute) { try { disposeRoute(); } catch { /* ignore */ } }
      if (disposeInject) { try { disposeInject(); } catch { /* ignore */ } }
    };
  }, 'dsh-ai-connector web panel');
}
