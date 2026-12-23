/* Web 面板同源路由：同源校验 + capability token + 加固版双凭证（0.5.1 双通道 cookie）+ op 白名单（37 工具 + 2 个内部 op），经 executeHostToolCall 形态自适应转发 ctx.tools.execute */
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { GLUE_CALL_PREFIX, extractToolJson, executeHostToolCall } from './result.js';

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

// R11（0.4.3）：__m10_audit marker 宿主兼容探测——部分宿主/mcp-client 版本按工具入参 schema 校验时
// 会拒绝带 marker 的调用（面板全部数据接口失败）。首次带 marker 调用若报参数类错误 → 自动去掉 marker
// 重试一次，并在连接生命周期内记忆「marker 不受支持」（后续调用不再带），两种宿主版本都能工作。
const PARAM_ERROR_PATTERN = /invalid_params|invalid param|unknown (param|argument|field|key)|unexpected (param|argument|field|key)|additionalProp|extra.?param|too many param|__m10_audit/i;
// 0.4.8：首参由 execute 包装函数改为 tools（createPanelCallTool(tools, …)）——send() 经 executeHostToolCall
// 形态自适应执行（打包版宿主 batch 形态解构 input.calls，单调用形态会抛 ToolBatchExecutionError）。
export function createPanelCallTool(tools, brandCallId = (id) => id, getActor = null) {
  let markerSupported = true; // 探测结果记忆（连接生命周期；未知时乐观假定支持）
  return async (tool, args, signal) => {
    // §15.2 审计来源：面板路径注入 marker（source=panel，actor=账号 name；外部 stdio server 拿不到会话身份，不臆造）。
    // server 端仅在 WRITE_OPS 成功后消费该 marker；普通键不进任何工具 schema 语义（handler 忽略未知顶层键）。
    let callArgs = args;
    if (markerSupported) {
      try {
        const actor = getActor ? await getActor() : 'panel';
        callArgs = { ...(args ?? {}), __m10_audit: { source: 'panel', actor: actor || 'panel' } };
      } catch { callArgs = args; }
    }
    const send = (a) => executeHostToolCall(tools, {
      callId: brandCallId(`${GLUE_CALL_PREFIX}${tool}-${Date.now()}`),
      name: `${TOOL_PREFIX}${tool}`,
      arguments: a,
      signal: signal ?? new AbortController().signal,
    });
    let result = await send(callArgs);
    let json = extractToolJson(result);
    // 探测降级：报参数类错误且请求确实带了 marker → 去 marker 重试一次并记忆（不再带）
    if (markerSupported && json && json.ok === false && json.error && PARAM_ERROR_PATTERN.test(String(json.error.message ?? '') + ' ' + String(json.error.code ?? ''))) {
      result = await send({ ...(args ?? {}) });
      json = extractToolJson(result);
      if (!(json && json.ok === false && json.error && PARAM_ERROR_PATTERN.test(String(json.error.message ?? '') + ' ' + String(json.error.code ?? '')))) {
        markerSupported = false; // 去 marker 后成功 → 记忆降级
      }
    }
    return json;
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

/* ══ 0.5.0 加固版双凭证（安全评审 Option A）══
 * Mac 桌面版实测：桌面 webview 缓存旧 index → capability token 缺失 → 桌面壳 forwardWebRequest
 * （apps/desktop/src/web-document.ts）删除 origin/sec-fetch-site 后带宿主 cookie 转发 → glue 无 token
 * 无 Origin → 403。修复：无 token 时认可**宿主精确名 dsh-auth cookie** 作为第二凭证。
 * 精确名规则（宿主 packages/client/connection/src/browser-auth.ts cookieName 同款）：
 *   'dsh-auth-' + base64url(sha256(authority))；authority（requestAudience 语义）= HTTP host:port / HTTPS origin。
 * 与 0.3.7 被否决形态的区别：① 精确名全等匹配（非 dsh-auth-* 前缀宽松匹配——种植者需算出 sha256(authority)，
 * 且单靠 cookie 仍不够）；② cookie 路径仍检查 Origin 信任集合：dsh-app:// 桌面形态白名单 / glue 同源 /
 * 无 Origin（桌面转发删除 Origin 的信任路径；浏览器跨源必带 Origin，因此「任意跨源页面种精确名 cookie」
 * 仍被 403 拒绝——0.3.7 的 CSRF 向量保持关闭）。残余风险：cookie 值不验签，无 Origin 的本机进程
 * （curl 类）持精确名 cookie 可调用面板 API——与宿主 webServer 既有暴露面一致，记入 README 安全要点。 */

/** 派生宿主精确 cookie 名（browser-auth.ts cookieName 同款）：'dsh-auth-' + base64url(sha256(authority))。 */
export function deriveHostCookieName(origin) {
  try {
    const u = new URL(origin);
    const authority = u.protocol === 'https:' ? u.origin : u.host;
    return 'dsh-auth-' + createHash('sha256').update(authority).digest('base64url');
  } catch { return ''; }
}

/** 读取指定名 cookie 值（browser-auth.ts cookieValue 同款：精确名全等，无通用 Cookie 解码）；不存在/空值返回 null。 */
export function exactCookieValue(req, name) {
  const header = req.headers.cookie;
  if (!name || typeof header !== 'string') return null;
  for (const segment of header.split(';')) {
    const at = segment.indexOf('=');
    if (at === -1 || segment.slice(0, at).trim() !== name) continue;
    const v = segment.slice(at + 1).trim();
    return v.length > 0 ? v : null;
  }
  return null;
}

/** cookie 凭证路径的 Origin 信任集合：dsh-app:// 桌面形态白名单 / glue 同源 / 无 Origin（桌面转发删除 Origin 的信任路径；浏览器跨源必带 Origin）。 */
export function cookieOriginTrusted(req, webOrigin) {
  const o = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (o) return o.startsWith('dsh-app://') || checkSameOrigin(req, webOrigin);
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string' && site !== 'same-origin') return false; // 声称跨源却不带 Origin：不信任
  return true;
}

/* ══ 0.5.1 双通道 cookie 凭证（真实桌面实证后的修复）══
 * 本机桌面版（0.3.0-rc.4）地面真相：桌面壳转发链（forwardWebRequest）附加的是固定名
 * dsh-desktop-session=<secret> cookie（壳与宿主经 IPC 私下交付的会话凭据），并非 dsh-auth-<hash>；
 * 且桌面态页面注入走 IPC boot 通道（index-inject 的 token 行不到页面）——capability token 在桌面面板
 * 恒缺失，0.5.0 的精确名 dsh-auth 路径在桌面链路上永远匹配不上 → 全接口 403。
 * 通道 b：把请求 cookie 交给宿主 ConnectionAuthentication.authenticate 亲验（宿主裁值，认证通过返回
 * { peer }）——凭据值的真伪由宿主裁定，伪造 cookie 种植即便过了名字关也过不了值验证。 */

/** 通道 b（0.5.1）：桌面壳会话凭据——存在 dsh-desktop-session cookie 时交宿主 ConnectionAuthentication 验证。 */
export async function desktopSessionAdmitted(ctx, req) {
  if (exactCookieValue(req, 'dsh-desktop-session') === null) return false;
  try {
    const authSvc = ctx.get?.('connection.authentication');
    if (!authSvc || typeof authSvc.authenticate !== 'function') return false;
    const admission = await authSvc.authenticate({ headers: { cookie: String(req.headers.cookie ?? '') } });
    return Boolean(admission); // 认证通过 → { peer }（truthy）；拒绝 → falsy
  } catch { return false; } // 服务缺席（monorepo 宿主）/调用异常：保守拒绝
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
    // R8-sec（0.4.0）→ 0.5.1 双通道 cookie 凭证（安全评审 Option A + 真实桌面实证）：
    // ① 有效 capability token → 放行（Origin 不限：桌面 dsh-app://、浏览器同源、缓存场景全覆盖）；
    // ② 无 token：cookie 凭证通道（Origin ∈ 信任集合为前提）——
    //    通道 a：宿主精确名 dsh-auth-<sha256(authority)>（browser-auth.ts 同款派生，HTTP 形态宿主）；
    //    通道 b：桌面壳 dsh-desktop-session 会话凭据（桌面壳转发链附加的固定名 cookie）交宿主
    //            ConnectionAuthentication.authenticate 亲验（值由宿主裁定，伪造值过不了验证）。
    // ③ 同源无有效凭证 → 401；
    // ④ 其余（跨源无凭证、cookie 名不符/值不过验证、任意跨源 Origin）→ 403。
    // 与 0.3.7 被否决形态的区别：精确名全等（非 dsh-auth-* 宽松前缀）+ cookie 路径仍查 Origin 信任集合
    // ——本机其他端口页面种的任意名/伪造名 cookie 因 Origin 非白名单被拒，CSRF 向量保持关闭。
    // token 经宿主 index 注入下发（attachInject：webServer 上下文订阅 + {global:true} 跨 scope 兜底，见下）；
    // 桌面态页面注入走 IPC boot 通道（token 行不到页面），cookie 通道 b 为桌面面板的主凭证路径。
    if (!checkToken(req, token)) {
      const webOrigin = ctx.get?.('webServer')?.getOrigin?.() ?? '';
      const trusted = cookieOriginTrusted(req, webOrigin);
      let cookieOk = trusted && exactCookieValue(req, deriveHostCookieName(webOrigin)) !== null; // 通道 a
      if (!cookieOk && trusted) cookieOk = await desktopSessionAdmitted(ctx, req); // 通道 b（桌面形态宿主）
      if (!cookieOk) {
        if (!checkSameOrigin(req, webOrigin)) {
          res.statusCode = 403; res.end(JSON.stringify({ ok: false, error: { code: 'cross_origin', message: '跨源请求被拒绝' } })); return;
        }
        res.statusCode = 401; res.end(JSON.stringify({ ok: false, error: { code: 'unauthorized', message: '凭证缺失或不符（请刷新页面）' } })); return;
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
      // R8-sec（0.4.0 处理 0.3.6 缺口）：token 注入监听改为**在 webServer 上下文内订阅**
      // （范式 remote-access 同款：ctx.inject(['webServer'], webCtx => webCtx.on(...))——
      //  事件按 scope/bundle 隔离，插件 ctx 直订阅可能收不到宿主侧 emit），
      // 并加 Cordis { global: true } 全局监听选项兜底（跨 scope 收听）。
      // 事件每次 emit 都 fresh 收集、订阅者 push 当前 live token（宿主源码 collectIndexInjections 语义），
      // 因此每次渲染 index 都携带当次启动的最新 token，不依赖 HTML 缓存。
      // R9-a（0.4.1）：订阅只走 webCtx 单路径（评审 P3a）——旧实现 inject 回调 + 插件 ctx.on 兜底并存时
      // 同一 token push 两次、兜底 disposer 被覆盖。inject 服务不可用时 disposeInject 保持 null，
      // 面板面随路由缺席（与既有降级语义一致）。
      disposeInject = null;
      try {
        // {global:true} 同时加在 inject 调用上（0.5.1 桌面实证：打包宿主的 scope 结构下，
        // 不带该选项时 ['webServer'] 注入回调不触发——订阅必须全局化才能在桌面宿主建立）。
        ctx.inject?.(['webServer'], (webCtx) => {
          if (disposed) return; // R10（0.4.2）：dispose 后异步回调才触发时不注册监听、不泄漏
          if (typeof webCtx?.on !== 'function') return;
          disposeInject = webCtx.on('webserver/index-inject', (table) => { table.push(tokenInjection(token)); }, { global: true });
        }, { global: true });
      } catch { /* inject 服务不可用时面板面静默缺席 */ }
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
