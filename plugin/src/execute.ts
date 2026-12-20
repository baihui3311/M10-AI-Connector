/* 调用执行引擎：请求 → 解析 → 映射 → 校验 → 写入；链路留痕、失败分类、工单聚合、告警评估 */
import { Store, DEFAULT_ORG } from './store.ts';
import { httpOnce, authHeaders, retryDelayMs, isRetryable, type RetryPlan } from './http.ts';
import { callUpstreamTool, type UpstreamCfg } from './upstream.ts';
import { pickPath, trunc, dayKey, safeJsonParse, clipJson, sleep, maskHeaders } from './util.ts';
import { pad } from './common.ts';

export interface CallSpec {
  org: string; connectorId: string; target: string; dry: boolean;
  trigger: string; ticketId?: string; allowDisabled?: boolean; task?: { id: string; lastRunMs: number };
  params?: Record<string, unknown>;
}

export interface PipelineStage { name: string; state: 'ok' | 'fail' | 'skip'; ms: number; note?: string; err?: string }
export interface QuotaState { limit: number; window: 'day' | 'hour'; used: number; reset_at: number }
export interface CallResult {
  ok: true; status: 'completed' | 'failed' | 'rejected';
  call_id: string; duration_ms: number; connector: string; target: string; dry_run: boolean;
  log_id?: string; rows_written?: number | null; table?: string; retries?: number; ticket_id?: string;
  quota?: QuotaState;
  error?: { code: string; message: string };
}

function newCallId(store: Store, ts: number): string {
  const n = store.nextCounter('call_' + dayKey(ts));
  return `C-${dayKey(ts)}-${pad(n, 4)}`;
}
function newLogId(store: Store, ts: number): string {
  const n = store.nextCounter('log_' + dayKey(ts));
  return `LOG-${dayKey(ts)}-${pad(n, 6)}`;
}
function newTicketId(store: Store, ts: number): string {
  const n = store.nextCounter('tk_' + dayKey(ts));
  return `EX-${dayKey(ts)}-${pad(n, 3)}`;
}

interface ConnectorRow { [k: string]: unknown }
function readConnector(store: Store, id: string): ConnectorRow | undefined {
  return store.meta.prepare('SELECT * FROM connectors WHERE id=?').get(id) as ConnectorRow | undefined;
}
function ifaceRow(store: Store, c: ConnectorRow, target: string): ConnectorRow | undefined {
  if (c.kind === 'API') {
    return store.meta.prepare('SELECT * FROM endpoints WHERE connector_id=? AND (id=? OR name=?)')
      .get(String(c.id), target, target) as ConnectorRow | undefined;
  }
  return store.meta.prepare('SELECT * FROM tool_maps WHERE connector_id=? AND name=?')
    .get(String(c.id), target) as ConnectorRow | undefined;
}

function convertType(v: unknown, type: string): { ok: true; value: unknown } | { ok: false; msg: string } {
  if (v == null) return { ok: true, value: null };
  switch (type) {
    case '数字': case 'number': {
      const n = Number(v);
      return Number.isFinite(n) ? { ok: true, value: n } : { ok: false, msg: `无法转换为数字：${trunc(v, 40)}` };
    }
    case '布尔': case 'boolean':
      if (typeof v === 'boolean') return { ok: true, value: v ? 1 : 0 };
      const s = String(v).toLowerCase();
      if (s === 'true' || s === '1') return { ok: true, value: 1 };
      if (s === 'false' || s === '0') return { ok: true, value: 0 };
      return { ok: false, msg: `无法转换为布尔：${trunc(v, 40)}` };
    case '整数': {
      const n = Number(v);
      return Number.isInteger(n) ? { ok: true, value: n } : { ok: false, msg: `无法转换为整数：${trunc(v, 40)}` };
    }
    default: return { ok: true, value: String(v) };
  }
}

/** 组装 API 请求（路径变量/Query/Body/Header 参数映射 + 认证注入） */
function buildApiRequest(
  store: Store, c: ConnectorRow, ep: ConnectorRow, runtime: Record<string, unknown>,
): { url: string; method: string; headers: Record<string, string>; body: string | null } {
  const base = String(c.base_url ?? '').replace(/\/+$/, '');
  let p = String(ep.path ?? '');
  const headers: Record<string, string> = {};
  for (const [k, v] of (JSON.parse(String(c.headers ?? '[]')) as Array<[string, string]>) ?? []) if (k) headers[k] = v;
  const params = (JSON.parse(String(ep.params ?? '[]')) as Array<{ name: string; pos: string; def?: string; required?: boolean }>) ?? [];
  const query = new URLSearchParams();
  let bodyObj: Record<string, unknown> | null = null;
  for (const prm of params) {
    const val = runtime[prm.name] ?? prm.def ?? '';
    if (val === '' || val == null) {
      if (prm.required) throw Object.assign(new Error(`必填参数缺失：${prm.name}`), { kind: 'validation_failed', stage: 0 });
      continue;
    }
    if (prm.pos === 'Path') p = p.replace(`{${prm.name}}`, encodeURIComponent(String(val)));
    else if (prm.pos === 'Query') query.set(prm.name, String(val));
    else if (prm.pos === 'Header') headers[prm.name] = String(val);
    else if (prm.pos === 'Body') { bodyObj = bodyObj ?? {}; bodyObj[prm.name] = val; }
  }
  const url = base + p + (query.toString() ? '?' + query.toString() : '');
  const body = bodyObj ? JSON.stringify(bodyObj) : null;
  if (body) headers['content-type'] = 'application/json';
  return { url, method: String(ep.method ?? 'GET'), headers, body };
}

interface LogSpec {
  org: string; ts: number; callId: string; connectorId: string; iface: string; type: string;
  trigger: string; duration: number; status: string; retries: number; rows: number | null;
  req: string; res: string; ticket: string; category: string; pipeline: PipelineStage[];
  request?: unknown; response?: unknown;
}
function addLog(store: Store, s: LogSpec): string {
  const id = newLogId(store, s.ts);
  store.meta.prepare(`INSERT INTO call_logs(id,org_id,ts,call_id,connector_id,iface,type,trigger,duration,status,retries,rows_written,
      req_summary,res_summary,ticket,category,pipeline,request,response)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, s.org, s.ts, s.callId, s.connectorId, s.iface, s.type, s.trigger, s.duration, s.status, s.retries,
      s.rows, trunc(s.req), trunc(s.res), s.ticket, s.category, JSON.stringify(s.pipeline),
      s.request == null ? null : JSON.stringify(clipJson(s.request)), s.response == null ? null : JSON.stringify(clipJson(s.response)));
  return id;
}

/** 失败 → 工单生成/聚合（30 分钟窗口同类）+ 告警评估 */
function recordFailure(store: Store, org: string, c: ConnectorRow, iface: string, type: string, category: string,
  summary: string, errorFull: string, logId: string, ts: number, retried: number): string {
  const win = 30 * 60 * 1000;
  // M1：聚合仅命中 30 分钟窗口内的活动工单；resolved/ignored 同类再发重开
  let tk = store.meta.prepare(`SELECT * FROM tickets WHERE org_id=? AND connector_id=? AND iface=? AND category=?
      AND status IN ('pending','processing') AND last >= ? ORDER BY last DESC LIMIT 1`)
    .get(org, String(c.id), iface, category, ts - win) as ConnectorRow | undefined;
  let reopened = false;
  if (!tk) {
    const closed = store.meta.prepare(`SELECT * FROM tickets WHERE org_id=? AND connector_id=? AND iface=? AND category=?
        AND status IN ('resolved','ignored') ORDER BY last DESC LIMIT 1`)
      .get(org, String(c.id), iface, category) as ConnectorRow | undefined;
    if (closed) {
      tk = closed;
      reopened = true;
      store.meta.prepare("UPDATE tickets SET status='pending', assignee='' WHERE id=?").run(String(closed.id));
      const hist0 = JSON.parse(String(closed.history ?? '[]')) as Array<unknown>;
      hist0.push({ time: ts, actor: '系统', action: '重新打开', note: '同类失败再次发生，自动重开' });
      store.meta.prepare('UPDATE tickets SET history=? WHERE id=?').run(JSON.stringify(hist0), String(closed.id));
    }
  }
  // M1：按分类默认级别（连接失败/认证失败/写入失败=高；超时/数据校验=中）
  const level = (category === '超时' || category === '数据校验失败') ? 'mid' : 'high';
  // N1：重开语义 = 复用原工单 id 并同步 last/count/related_logs（不再另插新单，杜绝孤儿 pending）
  let ticketId: string;
  if (tk) {
    ticketId = String(tk.id);
    const related = JSON.parse(String(tk.related_logs ?? '[]')) as string[];
    related.push(logId);
    store.meta.prepare('UPDATE tickets SET count=count+1, last=?, related_logs=? WHERE id=?')
      .run(ts, JSON.stringify(related), ticketId);
  } else {
    ticketId = newTicketId(store, ts);
    store.meta.prepare(`INSERT INTO tickets(id,org_id,category,level,status,connector_id,iface,type,summary,error_full,first,last,count,assignee,note,related_logs,retries,history)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(ticketId, org, category, level, 'pending', String(c.id), iface, type, summary, errorFull, ts, ts, 1, '', '',
        JSON.stringify([logId]), JSON.stringify([]),
        JSON.stringify([{ time: ts, actor: '系统', action: '创建工单', note: '30 分钟窗口内同类失败聚合计数' }]));
  }
  if (retried > 0) {
    const retries = JSON.parse(String((tk && tk.retries) ?? '[]')) as Array<unknown>;
    retries.push({ time: ts, kind: '自动重试', result: 'fail', logId });
    store.meta.prepare('UPDATE tickets SET retries=? WHERE id=?').run(JSON.stringify(retries), ticketId);
  }
  void reopened;
  evaluateAlerts(store, org, ts, ticketId, category, summary, String(c.name), iface, String(c.id), level);
  return ticketId;
}

/** 告警规则评估（r-1 失败率窗口 / r-2 高危即时 语义） */
function evaluateAlerts(store: Store, org: string, ts: number, ticketId: string, category: string, summary: string, connName: string, iface: string, connectorId: string, level: string): void {
  const rules = store.meta.prepare('SELECT * FROM alert_rules WHERE org_id=? AND enabled=1').all(org) as Array<ConnectorRow>;
  for (const r of rules) {
    // M2：scope 过滤（空=全部连接器）
    const scope = JSON.parse(String(r.scope ?? '[]')) as string[];
    if (scope.length && !scope.includes(connectorId)) continue;
    const metric = String(r.metric);
    const windowMs = Math.max(1, Number(r.window ?? 15)) * 60_000;
    const thr = Number(r.threshold ?? 1);
    if (metric === '异常数') {
      // 语义声明（R2/M2 残留）：「异常数」按即时告警语义实现——高级别新增即记，window/threshold 对该指标不参与判定
      if (level !== 'high') continue;
      if (pushAlert(store, org, ts, String(r.name), `${connName} · ${iface} ${category}（${ticketId}）`, ticketId, Number(r.silence ?? 15) * 60_000))
      dispatchAlertChannels(store, org, ts, String(r.name), `[${category}] ${connName} · ${iface}（${ticketId}）`, ticketId).catch(function (e) { try { console.error('[ai-connector] 渠道分发异常:', e); } catch (_) {} });
    } else if (metric === '超时数') {
      if (category !== '超时') continue;
      const n = (store.meta.prepare('SELECT COUNT(*) AS n FROM call_logs WHERE org_id=? AND category=? AND ts>=?').get(org, '超时', ts - windowMs) as { n: number }).n;
      if (n >= thr && pushAlert(store, org, ts, String(r.name), `${windowMs / 60000} 分钟内超时 ${n} 次 ≥ ${thr}`, ticketId, Number(r.silence ?? 15) * 60_000))
        dispatchAlertChannels(store, org, ts, String(r.name), `[超时] ${windowMs / 60000} 分钟内超时 ${n} 次（${ticketId}）`, ticketId).catch(function (e) { try { console.error('[ai-connector] 渠道分发异常:', e); } catch (_) {} });
    } else if (metric === '失败率') {
      // R3/M3：分母剔除 rejected（rejected=未发起实际请求，计入会稀释失败率漏报）；规则适用范围非空时按 scope 收窄计数
      const scopeIds = JSON.parse(String(r.scope ?? '[]')) as string[];
      const scopeSql = scopeIds.length ? `AND connector_id IN (${scopeIds.map(() => '?').join(',')})` : '';
      const row = store.meta.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN status='fail' THEN 1 ELSE 0 END) AS f
        FROM call_logs WHERE org_id=? AND ts>=? AND status!='rejected' ${scopeSql}`)
        .get(org, ts - windowMs, ...scopeIds) as { n: number; f: number };
      const calls = Number(row?.n ?? 0), fails = Number(row?.f ?? 0);
      const MIN_CALLS_FOR_RATE = 10; // M2 顺手：失败率告警的最小调用量门槛（原硬编码常量化）
      if (calls >= MIN_CALLS_FOR_RATE && (fails / calls) * 100 >= thr) {
        if (pushAlert(store, org, ts, String(r.name), `${windowMs / 60000} 分钟内失败率 ${(fails / calls * 100).toFixed(1)}% ≥ ${thr}%，调用量 ${calls}`, ticketId, Number(r.silence ?? 15) * 60_000))
        dispatchAlertChannels(store, org, ts, String(r.name), `[失败率] ${windowMs / 60000} 分钟内失败率 ${(fails / calls * 100).toFixed(1)}%（${ticketId}）`, ticketId).catch(function (e) { try { console.error('[ai-connector] 渠道分发异常:', e); } catch (_) {} });
      }
    }
  }
}
/** v0.2.0 告警渠道分发：写入 outbox 并按渠道类型投递（Webhook 重试≤3 退避；SMTP 一次会话）；失败保留待重试 */
async function dispatchAlertChannels(store: Store, org: string, ts: number, ruleName: string, text: string, ticketId: string): Promise<void> {
  const ruleRow = store.meta.prepare('SELECT id, channels FROM alert_rules WHERE name=? AND org_id=? ORDER BY rowid DESC LIMIT 1').get(ruleName, org) as { id?: string; channels?: string } | undefined;
  const ruleChannels = JSON.parse(ruleRow?.channels ?? '[]') as string[];
  const channels = (store.meta.prepare("SELECT * FROM channels WHERE org_id=? AND enabled=1").all(org) as Array<Record<string, unknown>>)
    .filter(ch => ruleChannels.includes(String(ch.id)));
  if (!channels.length) return;
  const payload = JSON.stringify({ text, ticket: ticketId, rule: ruleName, ts });
  for (const ch of channels) {
    const id = 'ob-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
    store.meta.prepare("INSERT INTO channel_outbox(id,org_id,ts,channel_id,rule,payload,ticket,status,attempts,error) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(id, org, ts, String(ch.id), ruleName, payload, ticketId, 'pending', 0, '');
    void deliverOutbox(store, id).catch(() => {});
  }
}

/** 投递单条 outbox（重试计划取 plugin_settings：webhook_max_retries/webhook_backoff；SMTP 按渠道加密/认证配置一次会话；密钥不入 transcript/错误消息） */
export async function deliverOutbox(store: Store, outboxId: string): Promise<void> {
  // R4-N1：滞留 delivering 恢复按抢占时刻（claimed_at）计时——并发 redeliver 不再以行创建 ts 打断 A 的在途投递。
  // 兼容兜底：旧库行 claimed_at 缺省 0（COALESCE），若 upgrade 前进程遗留 delivering 悬挂行，仍会被判定为滞留并恢复。
  store.meta.prepare("UPDATE channel_outbox SET status='failed', error=CASE WHEN IFNULL(error,'')='' THEN '投递中断恢复（delivering 超时）' ELSE error END WHERE id=? AND status='delivering' AND COALESCE(claimed_at,0)<?")
    .run(outboxId, Date.now() - 120000);
  // M2：条件 UPDATE 抢占（sent 行拒绝、并发只允许一次通过）+ R4-N1 记录抢占时刻
  const claimed = store.meta.prepare("UPDATE channel_outbox SET status='delivering', claimed_at=? WHERE id=? AND status IN ('pending','failed')").run(Date.now(), outboxId).changes;
  if (!claimed) return;
  const row = store.meta.prepare('SELECT * FROM channel_outbox WHERE id=?').get(outboxId) as Record<string, unknown> | undefined;
  if (!row) return;
  const ch = store.meta.prepare('SELECT * FROM channels WHERE id=?').get(String(row.channel_id)) as Record<string, unknown> | undefined;
  if (!ch) { store.meta.prepare("UPDATE channel_outbox SET status='failed', error='渠道已删除' WHERE id=?").run(outboxId); return; }
  const cfg = JSON.parse(String(ch.config ?? '{}')) as Record<string, unknown>;
  const payload = String(row.payload ?? '{}');
  let lastError = '';
  // R3/N2c：attempts 累计口径（跨 redeliver 累加）——重投是否真实生效可从 attempts 增量观察
  const baseAtt = Number(row.attempts ?? 0);
  let attempts = 0;
  try {
    if (String(ch.type) === 'webhook') {
      const url = String(cfg.url ?? '');
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (cfg.secret_header_name && cfg.secret_header_value) headers[String(cfg.secret_header_name)] = String(cfg.secret_header_value);
      // v0.3.0 §15.3-4：重试计划可配置（webhook_max_retries 0–5 默认 3；webhook_backoff fixed/exp 默认 exp 1s→2s→4s）；
      // 4xx（400–499，除 408/429）为不可重试终态 failed（attempts 停在本次）
      const retriesMax = Math.min(5, Math.max(0, Number(store.getSetting('webhook_max_retries', '3'))));
      const backoffFixed = String(store.getSetting('webhook_backoff', 'exp')) === 'fixed';
      for (let i = 0; i <= retriesMax; i++) {
        attempts = baseAtt + i + 1;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 15000);
        try {
          const resp = await fetch(url, { method: 'POST', headers, body: payload, signal: ctl.signal });
          if (resp.ok) { lastError = ''; break; }
          lastError = `HTTP ${resp.status}`;
          if (resp.status >= 400 && resp.status < 500 && resp.status !== 408 && resp.status !== 429) break;
        } catch (e) { lastError = String((e as Error).message ?? e); }
        finally { clearTimeout(timer); }
        if (i < retriesMax) await sleep(backoffFixed ? 1000 : 1000 * Math.pow(2, i));
      }
    } else if (String(ch.type) === 'smtp') {
      attempts = baseAtt + 1;
      const { smtpSend } = await import('./smtp.ts');
      const r = await smtpSend({
        host: String(cfg.host ?? ''), port: Number(cfg.port ?? 25),
        username: cfg.username ? String(cfg.username) : undefined,
        password: cfg.password ? String(cfg.password) : undefined,
        from: String(cfg.from ?? ''), to: String(cfg.to ?? '').split(/[,;\s]+/).filter(Boolean),
        encryption: cfg.encryption === 'starttls' || cfg.encryption === 'tls' ? cfg.encryption as 'starttls' | 'tls' : undefined,
        authMethod: cfg.auth_method === 'login' || cfg.auth_method === 'none' ? cfg.auth_method as 'login' | 'none' : undefined,
        subject: `[M10 AI Connector] ${String(row.rule ?? '告警')}`, text: payload,
      });
      if (r.ok) lastError = '';
      else lastError = `${r.error?.code ?? 'smtp_failed'}：${r.error?.message ?? ''}`;
    } else {
      lastError = '未知渠道类型';
    }
  } catch (e) {
    // R3/N2b：投递全程捕获（含 CRLF 校验抛出/动态导入失败/配置损坏），行必达 failed 终态，不再悬挂 delivering
    lastError = String((e as Error).message ?? e);
  }
  if (lastError === '') {
    store.meta.prepare("UPDATE channel_outbox SET status='sent', attempts=?, error='' WHERE id=?").run(attempts, outboxId);
  } else {
    store.meta.prepare("UPDATE channel_outbox SET status='failed', attempts=?, error=? WHERE id=?")
      .run(attempts, lastError.slice(0, 300), outboxId);
  }
}

function pushAlert(store: Store, org: string, ts: number, rule: string, desc: string, ticket: string, silenceMs: number): boolean {
  const last = store.meta.prepare('SELECT ts FROM alert_events WHERE org_id=? AND rule=? ORDER BY ts DESC LIMIT 1').get(org, rule) as { ts: number } | undefined;
  if (last && ts - Number(last.ts) < silenceMs) return false; // M3：静默期去重——返回 false 表示被静默
  store.meta.prepare('INSERT INTO alert_events(ts,org_id,rule,desc,ticket) VALUES(?,?,?,?,?)').run(ts, org, rule, desc, ticket);
  return true;
}

/** 记「已拒绝」日志（连接器停用，调用被拒） */
function recordRejected(store: Store, spec: CallSpec, c: ConnectorRow | undefined, iface: string, callId: string, ts: number): CallResult {
  const pipeline: PipelineStage[] = [{ name: '发起请求', state: 'skip', ms: 0, note: '连接器停用，调用被拒绝' }];
  const logId = addLog(store, {
    org: spec.org, ts, callId, connectorId: spec.connectorId, iface, type: String(c?.kind ?? 'API'),
    trigger: spec.trigger, duration: 2, status: 'rejected', retries: 0, rows: null,
    req: iface, res: '已拒绝 · 原因：连接器停用', ticket: '', category: '', pipeline,
  });
  void logId;
  const name = c ? String(c.name) : spec.connectorId;
  return { ok: true, status: 'rejected', call_id: callId, duration_ms: 2, connector: name, target: iface, dry_run: spec.dry, log_id: logId,
    error: { code: 'disabled', message: '连接器停用，调用被拒绝' } };
}

/* ── v0.3.0 §15.1 调用配额限流 ──
   计数口径（R3/M2 对齐 §15.1「含重试，每次实际请求计 1 次」）：used = COUNT(call_logs 行) + SUM(retries)
   ——自动重试的每次实际请求均计入（日志行 retries 列记录实际请求增量）。rejected 不计数、不计成功率分母。
   窗口：连接器级 day/hour 二选一；组织级全局 day。日界/整点按宿主 OS 时区（服务端确定性），存储仍 UTC；
   DST 切换日的日界/整点存在 ±1h 固有偏差（本地时钟口径的已知近似，README 已标注）。 */
export function quotaWindowBounds(window: 'day' | 'hour', now: number): { from: number; resetAt: number } {
  const d = new Date(now);
  if (window === 'hour') {
    d.setMinutes(0, 0, 0);
    return { from: d.getTime(), resetAt: d.getTime() + 3600000 };
  }
  d.setHours(0, 0, 0, 0);
  return { from: d.getTime(), resetAt: d.getTime() + 86400000 };
}

/** 窗口内实际请求用量（R3/M2：含重试的每次实际请求 = COUNT(*) + SUM(retries)；rejected 不计） */
function quotaUsed(store: Store, org: string, connectorId: string | null, from: number): number {
  const row = connectorId
    ? store.meta.prepare("SELECT COUNT(*) AS n, IFNULL(SUM(retries),0) AS r FROM call_logs WHERE org_id=? AND connector_id=? AND ts>=? AND status!='rejected'")
      .get(org, connectorId, from) as { n: number; r: number }
    : store.meta.prepare("SELECT COUNT(*) AS n, IFNULL(SUM(retries),0) AS r FROM call_logs WHERE org_id=? AND ts>=? AND status!='rejected'")
      .get(org, from) as { n: number; r: number };
  return Number(row?.n ?? 0) + Number(row?.r ?? 0);
}

// R3/M1：在途占用表（受理即计入，终态 finally 释放）——单进程 server 内存态；进程崩溃丢失方向为「少计」，不产生误拒
const inflight = new Map<string, number>();
const qk = (org: string, cid: string): string => org + '|' + cid;

/** 配额受理：原子判定 + 在途占用。连接器级启用 → 连接器键；否则组织级启用 → 组织键；均未启用 → 不占位。 */
export function quotaAcquire(store: Store, org: string, c: ConnectorRow): { ok: true; key: string } | { ok: false; exceeded: QuotaState } {
  const now = Date.now();
  const kind = String(c.kind ?? 'API');
  const selfInflight = inflight.get(qk(org, String(c.id))) ?? 0;
  if (Number(c.quota_enabled ?? 0) === 1 && Number(c.quota_limit ?? 0) > 0) {
    const w: 'day' | 'hour' = String(c.quota_window ?? 'day') === 'hour' ? 'hour' : 'day';
    const b = quotaWindowBounds(w, now);
    const limit = Number(c.quota_limit);
    const used = quotaUsed(store, org, String(c.id), b.from) + selfInflight;
    if (used >= limit) return { ok: false, exceeded: { limit, window: w, used, reset_at: b.resetAt } };
    const key = qk(org, String(c.id));
    inflight.set(key, selfInflight + 1);
    return { ok: true, key };
  }
  const s = store.getSettings();
  if (Number(s.org_quota_enabled ?? 0) === 1) {
    const scoped = kind === 'API' ? Number(s.quota_scope_api ?? 1) === 1 : Number(s.quota_scope_mcp ?? 1) === 1;
    const limit = Number(s.org_quota_limit ?? 0);
    if (scoped && limit > 0) {
      const b = quotaWindowBounds('day', now);
      const orgInflight = inflight.get(qk(org, '*')) ?? 0;
      const used = quotaUsed(store, org, null, b.from) + orgInflight;
      if (used >= limit) return { ok: false, exceeded: { limit, window: 'day', used, reset_at: b.resetAt } };
      const key = qk(org, '*');
      inflight.set(key, orgInflight + 1);
      return { ok: true, key };
    }
  }
  return { ok: true, key: '' };
}

/** 释放在途占用（engineRun 终态 finally 调用） */
export function quotaRelease(key: string): void {
  if (!key) return;
  const n = (inflight.get(key) ?? 1) - 1;
  if (n <= 0) inflight.delete(key);
  else inflight.set(key, n);
}

/** 记「已拒绝」日志（配额超限；不生成工单、不进失败告警聚合——运营策略而非故障） */
function recordQuotaRejected(store: Store, spec: CallSpec, c: ConnectorRow, iface: string, callId: string, ts: number, q: QuotaState): CallResult {
  const pipeline: PipelineStage[] = [{ name: '发起请求', state: 'skip', ms: 0, note: '配额超限，调用被拒绝（quota_exceeded）' }];
  const resetLabel = new Date(q.reset_at).toISOString();
  const logId = addLog(store, {
    org: spec.org, ts, callId, connectorId: String(c.id), iface, type: String(c.kind),
    trigger: spec.trigger, duration: 2, status: 'rejected', retries: 0, rows: null,
    req: iface, res: `已拒绝 · 配额超限（${q.used}/${q.limit} · ${q.window === 'hour' ? '每小时' : '每日'}窗口，${resetLabel} 重置）`,
    ticket: '', category: 'quota_exceeded', pipeline,
  });
  void logId;
  return { ok: true, status: 'rejected', call_id: callId, duration_ms: 2, connector: String(c.name), target: iface, dry_run: spec.dry, log_id: logId,
    quota: { limit: q.limit, window: q.window, used: q.used, reset_at: q.reset_at },
    error: { code: 'quota_exceeded', message: `配额超限：本${q.window === 'hour' ? '小时' : '日'}已用 ${q.used}/${q.limit} 次，${q.window === 'hour' ? '整点' : '次日'}重置（reset_at=${resetLabel}）` } };
}

/** 引擎主流程（异步执行；call_status 轮询终态）。callId 由 beginCall 预分配并登记 ops。 */
export function beginCall(store: Store, spec: CallSpec): string {
  const callId = newCallId(store, Date.now());
  store.meta.prepare('INSERT INTO ops(call_id,spec,t0,done,result) VALUES(?,?,?,0,NULL)').run(callId, JSON.stringify(spec), Date.now());
  return callId;
}

/** 引擎主流程（异步执行；call_status 轮询终态）。callId 由 beginCall 预分配并登记 ops。
    外层：受理时配额原子判定+在途占用（R3/M1，并发不可超限），终态 finally 释放。 */
export async function engineRun(store: Store, spec: CallSpec, callId?: string): Promise<CallResult> {
  const ts0 = Date.now();
  const cid = callId ?? newCallId(store, ts0);
  const c = readConnector(store, spec.connectorId);
  if (!c) return { ok: true, status: 'failed', call_id: cid, duration_ms: 0, connector: spec.connectorId, target: spec.target, dry_run: spec.dry, error: { code: 'not_found', message: '连接器不存在' } };
  if (!c.enabled && !spec.allowDisabled) return recordRejected(store, spec, c, spec.target, cid, ts0);
  // R3/M1：受理即原子判定+占用（node 单线程内受理段同步执行，判定→占用无窗口）；手动重试遇超限同样 quota_exceeded
  const acq = quotaAcquire(store, spec.org, c);
  if (!acq.ok) return recordQuotaRejected(store, spec, c, spec.target, cid, ts0, acq.exceeded);
  try {
    return await engineRunInner(store, spec, cid, c, ts0);
  } finally {
    quotaRelease(acq.key); // 终态（成功/失败/拒绝）释放在途占用
  }
}

async function engineRunInner(store: Store, spec: CallSpec, cid: string, c: ConnectorRow, ts0: number): Promise<CallResult> {
  const ep = ifaceRow(store, c, spec.target);
  if (!ep && c.kind === 'API') return { ok: true, status: 'failed', call_id: cid, duration_ms: 0, connector: String(c.name), target: spec.target, dry_run: spec.dry, error: { code: 'not_found', message: '端点不存在' } };
  if (!ep && c.kind === 'MCP') return { ok: true, status: 'failed', call_id: cid, duration_ms: 0, connector: String(c.name), target: spec.target, dry_run: spec.dry, error: { code: 'not_found', message: '工具不存在' } };
  // M5：停用端点拒绝调用；未勾选/失效工具明确报错（模型/命令路径的闸门）
  if (c.kind === 'API' && ep && Number(ep.enabled) === 0) return recordRejected(store, spec, c, String(ep.name), cid, ts0);
  if (c.kind === 'MCP' && ep) {
    if (Number(ep.checked) !== 1) return { ok: true, status: 'failed', call_id: cid, duration_ms: 0, connector: String(c.name), target: spec.target, dry_run: spec.dry, error: { code: 'tool_unchecked', message: `工具 ${spec.target} 未勾选，对调用不可见` } };
    if (Number(ep.invalid) === 1) return { ok: true, status: 'failed', call_id: cid, duration_ms: 0, connector: String(c.name), target: spec.target, dry_run: spec.dry, error: { code: 'tool_invalid', message: `工具 ${spec.target} 已在服务端下线（映射失效）` } };
  }
  const iface = c.kind === 'API' ? String(ep!.name) : String(ep!.name);
  const isApi = c.kind === 'API';
  const timeout = Math.min(120000, Math.max(1000, Number(c.timeout ?? 10000)));
  const retriesSetting = c.kind === 'MCP'
    ? Number(store.getSetting('mcpRetries', '1'))
    : Number(c.retries ?? 2);
  const plan: RetryPlan = { retries: retriesSetting, strategy: String(c.strategy ?? 'exp'), fixedInterval: Number(c.fixed_interval ?? 1) };
  const pipeline: PipelineStage[] = [];
  let attempt = 0, lastError: { kind: string; message: string } | null = null, respStatus = 0, respText = '', respJson: unknown = null;
  let reqDesc = '', reqDetail: unknown = null;
  const t0 = Date.now();

  // ── 发起请求（含自动重试：仅连接失败/超时/5xx）──
  pipeline.push({ name: '发起请求', state: 'ok', ms: 0 });
  let stage2: PipelineStage = { name: '响应到达', state: 'ok', ms: 0 };
  try {
    while (true) {
      attempt++;
      if (isApi) {
        const epParams = (JSON.parse(String(ep!.params ?? '[]')) as Array<{ name: string; pos: string; required?: boolean; def?: string }>) ?? [];
        const runtime: Record<string, unknown> = {};
        for (const p of epParams) {
          if (p.pos === 'Body') runtime[p.name] = (p as unknown as Record<string, unknown>)['def'] ?? '';
          // N2：所有位置统一预填默认值；必填判定仅在「无默认值且未由 params 提供」时拒绝
          if (runtime[p.name] == null && p.def != null && p.def !== '') runtime[p.name] = p.def;
          if (spec.params && spec.params[p.name] !== undefined) runtime[p.name] = spec.params[p.name];
          if (p.required && runtime[p.name] == null) {
            throw Object.assign(new Error(`必填参数缺失：${p.name}（可在 call_start.params 提供或配置默认值）`), { kind: 'validation_failed', stage: 0 });
          }
        }
        const built = buildApiRequest(store, c, ep!, runtime);
        const authH = await authHeaders(store, String(c.id), String(c.auth ?? 'none'), (JSON.parse(String(c.auth_cfg ?? '{}'))), timeout);
        Object.assign(built.headers, authH);
        if (String(c.auth) === 'apikey' && (JSON.parse(String(c.auth_cfg ?? '{}')).inject === 'query')) {
          const cfg = JSON.parse(String(c.auth_cfg ?? '{}')) as { keyName?: string; keyValue?: string };
          const u = new URL(built.url);
          u.searchParams.set(String(cfg.keyName ?? 'api_key'), String(cfg.keyValue ?? ''));
          built.url = u.toString();
          delete built.headers[String(cfg.keyName ?? 'api_key')];
        }
        const safeUrl = built.url.replace(/([?&])([^=&]+)=([^&]*)/g, (m, a, k) => /key|token|secret|passwd|password/i.test(k) ? `${a}${k}=••••` : m);
        reqDesc = `${built.method} ${safeUrl}`;
        // H3：入库请求详情一律脱敏（authorization/apikey 头 → ••••，URL 查询串密钥掩码）
        reqDetail = { method: built.method, url: safeUrl, headers: maskHeaders(Object.entries(built.headers)), body: built.body ? safeJsonParse(built.body).ok ? JSON.parse(built.body) : built.body : null };
        const r = await httpOnce(built.url, built.method, built.headers, built.body, timeout);
        respStatus = r.status; respText = r.text; stage2.ms = r.ms;
        if (!r.ok && r.error) lastError = r.error;
        else if (!r.ok && respStatus === 401 || respStatus === 403) lastError = { kind: 'auth_failed', message: `HTTP ${respStatus} · ${trunc(respText, 160)}` };
        else if (!r.ok) lastError = { kind: 'http_failed', message: `HTTP ${respStatus}` };
        else { lastError = null; }
      } else {
        const tm = (JSON.parse(String(ep!.param_map ?? '[]')) as Array<{ name: string; source: string; value: string }>) ?? [];
        const args: Record<string, unknown> = {};
        for (const p of tm) {
          if (p.source === 'runtime') {
            const v = spec.params?.[p.name];
            if (v === undefined) throw Object.assign(new Error(`参数 ${p.name} 需调用时提供（call_start.params）`), { kind: 'validation_failed', stage: 0 });
            args[p.name] = v;
          } else if (p.source === 'expr') args[p.name] = evalExpr(p.value);
          else args[p.name] = p.value;
        }
        // M4：调用方直传参数合并（无映射时也生效）——工具面 params 即上游 arguments
        Object.assign(args, (spec.params ?? {}) as Record<string, unknown>);
        reqDesc = `${spec.target} ${JSON.stringify(args)}`;
        reqDetail = { transport: String(c.transport), command: c.transport === 'stdio' ? `${c.command} ${c.args ?? ''}` : c.url, arguments: args };
        const upstream: UpstreamCfg = {
          transport: String(c.transport), command: String(c.command ?? ''), args: JSON.parse(String(c.args ?? '[]')) as string[],
          workdir: String(c.workdir ?? ''), url: String(c.url ?? ''),
          headers: (JSON.parse(String(c.headers ?? '[]')) as Array<[string, string]>) ?? [],
          env: (JSON.parse(String(c.env ?? '[]')) as Array<{ k: string; v: string }>) ?? [],
          sessionTimeout: Number(c.session_timeout ?? 60),
        };
        const r = await callUpstreamTool(String(c.id), upstream, spec.target, args, Math.min(timeout, 30000) + 30000);
        respText = r.text; respJson = r.structured; stage2.ms = r.ms;
        lastError = r.ok ? null : (r.error ?? { kind: 'connect_failed', message: '上游调用失败' });
        if (r.ok) respJson = r.structured ?? { text: r.text };
      }
      const retryable = lastError && isRetryable(lastError.kind, respStatus);
      if (!lastError || !retryable || attempt > plan.retries) break;
      await sleep(retryDelayMs(plan.strategy, attempt, plan.fixedInterval));
      stage2.note = `第 ${attempt} 次重试后成功/失败`;
    }
    pipeline.push(stage2);
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    const kind = (e as { kind?: string }).kind ?? 'validation_failed';
    pipeline.push({ name: '响应到达', state: 'skip', ms: 0, err: msg });
    return finishFailure(store, spec, c, iface, isApi, cid, Date.now() - t0, kind, msg, pipeline, reqDesc, reqDetail, ep, attempt - 1);
  }

  if (lastError) {
    const stageIdx = lastError.kind === 'connect_failed' ? 0 : 1;
    pipeline[stageIdx] = { ...pipeline[stageIdx], state: 'fail', err: lastError.message };
    for (let i = stageIdx + 1; i < 6; i++) pipeline[i] = { name: STAGES[i], state: 'skip', ms: 0, note: '未执行' };
    const category = lastError.kind === 'auth_failed' ? '认证失败' : lastError.kind === 'timeout' ? '超时' : '连接失败';
    return finishFailure(store, spec, c, iface, isApi, cid, Date.now() - t0, category, lastError.message, pipeline, reqDesc, reqDetail, ep, attempt - 1);
  }

  // ── 响应解析 ──
  const tParse = Date.now();
  let parsed: unknown;
  if (isApi) {
    const pr = safeJsonParse(respText);
    if (!pr.ok) {
      pipeline.push({ name: '响应解析', state: 'fail', ms: Date.now() - tParse, err: '响应非合法 JSON' });
      return finishFailure(store, spec, c, iface, isApi, cid, Date.now() - t0, '数据校验失败', '响应不是合法 JSON', pipeline, reqDesc, reqDetail, ep, attempt - 1, respStatus, respText);
    }
    parsed = pr.value;
    pipeline.push({ name: '响应解析', state: 'ok', ms: Date.now() - tParse, note: `HTTP ${respStatus}` });
  } else {
    parsed = respJson ?? { text: respText };
    pipeline.push({ name: '响应解析', state: 'ok', ms: Date.now() - tParse });
  }

  // ── 字段映射 ──
  const tMap = Date.now();
  const root = pickPath(parsed, String(ep!.root ?? '')) ?? (String(ep!.root ?? '') ? null : parsed);
  if (String(ep!.root ?? '') && root == null) {
    pipeline.push({ name: '字段映射', state: 'fail', ms: Date.now() - tMap, err: `根路径 ${ep!.root} 无匹配` });
    return finishFailure(store, spec, c, iface, isApi, cid, Date.now() - t0, '数据校验失败', `响应根路径 ${ep!.root} 无匹配`, pipeline, reqDesc, reqDetail, ep, attempt - 1, respStatus, respText);
  }
  const mappings = (JSON.parse(String(ep!.mappings ?? '[]')) as Array<{ src: string; target: string; type: string; required?: boolean }>) ?? [];
  const records: Array<Record<string, unknown>> = Array.isArray(root) ? root as Array<Record<string, unknown>> : [root as Record<string, unknown>];
  const rowsOut: Array<Record<string, unknown>> = [];
  let validationError: string | null = null;
  for (let ri = 0; ri < records.length; ri++) {
    const rec = records[ri] as Record<string, unknown>;
    if (!rec || typeof rec !== 'object') continue;
    const out: Record<string, unknown> = {};
    for (const m of mappings) {
      const v = pickPath(rec, m.src);
      if (m.required && (v == null || v === '')) { validationError = `记录 #${ri + 1}：必填目标字段 ${m.target} 的源 ${m.src} 值为空`; break; }
      const cv = convertType(v, m.type);
      if (!cv.ok) { validationError = `记录 #${ri + 1}：${cv.msg}（目标 ${m.target}）`; break; }
      out[m.target] = cv.value;
    }
    if (validationError) break;
    if (Object.keys(out).length) rowsOut.push(out);
  }
  if (validationError) {
    pipeline.push({ name: '字段映射', state: 'fail', ms: Date.now() - tMap, err: validationError });
    return finishFailure(store, spec, c, iface, isApi, cid, Date.now() - t0, '数据校验失败', validationError, pipeline, reqDesc, reqDetail, ep, attempt - 1, respStatus, respText, rowsOut.length ? { preview: rowsOut } : undefined);
  }
  pipeline.push({ name: '字段映射', state: 'ok', ms: Date.now() - tMap, note: `${rowsOut.length} 条记录` });

  // ── 数据校验（必填已随映射校验；此处校验目标表声明） ──
  const tCheck = Date.now();
  const table = String(ep!.table_name ?? '');
  pipeline.push({ name: '数据校验', state: 'ok', ms: Date.now() - tCheck, note: table ? `目标 ${table} · ${String(ep!.mode)}` : '未配置写入' });

  // ── 写入目标表（v0.2.0：写入前 schema 校验，缺列按 on_schema_mismatch 策略自动建列或报错） ──
  const tWrite = Date.now();
  let written: number | null = null;
  const schemaPolicy = String((ep as { on_schema_mismatch?: unknown })?.on_schema_mismatch
    ?? (ep as Record<string, unknown>).on_schema_mismatch
    ?? 'auto_add_column');
  if (table && !spec.dry) {
    const mappingsForCols = (JSON.parse(String(ep!.mappings ?? '[]')) as Array<{ target: string; type: string }>) ?? [];
    try {
      // M7：PRAGMA/ALTER 前先过标识符白名单
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) throw Object.assign(new Error('illegal table name: ' + table), { kind: 'write_failed' });
      const existingCols = new Set((store.data.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>).map(x => x.name));
      const declared = mappingsForCols.map(m => ({ name: m.target, type: m.type }));
      if (existingCols.size > 0) {
        const missing = declared.filter(c => !existingCols.has(c.name));
        if (missing.length) {
          if (schemaPolicy === 'auto_add_column') {
            for (const c of missing) store.data.exec(`ALTER TABLE "${table}" ADD COLUMN "${c.name}" ${c.type === '数字' ? 'REAL' : 'TEXT'}`);
          } else {
            throw Object.assign(new Error(`目标表 ${table} 缺列：${missing.map(c => c.name).join(', ')}（策略 on_schema_mismatch=error）`), { kind: 'write_failed' });
          }
        }
      }
      store.ensureDataTable(table, declared, String(ep!.match_key ?? ''));
      written = store.writeRows(table, String(ep!.mode ?? 'insert'), String(ep!.match_key ?? ''), rowsOut);
      pipeline.push({ name: '写入目标表', state: 'ok', ms: Date.now() - tWrite, note: `写入 ${written} 行` });
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      pipeline.push({ name: '写入目标表', state: 'fail', ms: Date.now() - tWrite, err: msg });
      return finishFailure(store, spec, c, iface, isApi, cid, Date.now() - t0, '写入失败', `写入目标表 ${table} 失败：${msg}`, pipeline, reqDesc, reqDetail, ep, attempt - 1, respStatus, respText, { rows: rowsOut });
    }
  } else {
    pipeline.push({ name: '写入目标表', state: 'skip', ms: 0, note: spec.dry ? 'dry_run 未写入' : '未配置写入，跳过' });
  }

  const duration = Date.now() - t0;
  const logId = addLog(store, {
    org: spec.org, ts: ts0, callId: cid, connectorId: String(c.id), iface, type: String(c.kind),
    trigger: spec.trigger, duration, status: 'success', retries: attempt - 1, rows: spec.dry ? null : written,
    req: reqDesc + (spec.dry ? '（dry_run）' : ''), res: isApi ? `HTTP ${respStatus} · ${trunc(respText, 160)}` : trunc(respText, 160),
    ticket: '', category: '', pipeline, request: reqDetail, response: isApi ? { status: respStatus, body: safeJsonParse(respText).ok ? JSON.parse(respText) : respText } : respJson,
  });
  if (spec.task) {
    store.meta.prepare('UPDATE tasks SET last_run=?, last_ok=1 WHERE id=?').run(spec.task.lastRunMs, spec.task.id);
  }
  return {
    ok: true, status: 'completed', call_id: cid, duration_ms: duration, connector: String(c.name), target: iface,
    dry_run: spec.dry, log_id: logId, rows_written: spec.dry ? 0 : written, table: table || undefined, retries: attempt - 1,
  };
}

const STAGES = ['发起请求', '响应到达', '响应解析', '字段映射', '数据校验', '写入目标表'];

function evalExpr(expr: string): string {
  // 支持的表达式：${today} / ${today-Nd}（UTC 日期）；其余原样返回
  return expr.replace(/\$\{today(?:-(\d+)d)?\}/g, (_m, d) => {
    const dt = new Date(Date.now() - (Number(d) || 0) * 86400000);
    return dt.toISOString().slice(0, 10);
  });
}

function finishFailure(
  store: Store, spec: CallSpec, c: ConnectorRow, iface: string, isApi: boolean, callId: string, duration: number,
  category: string, message: string, pipeline: PipelineStage[], reqDesc: string, reqDetail: unknown, ep: ConnectorRow | undefined,
  retried: number, respStatus = 0, respText = '', extra?: unknown,
): CallResult {
  const summary = `${category}：${message.slice(0, 160)}`;
  const errorFull = `${reqDesc}\n${category} · ${message}\n自动重试 ×${retried}${retried ? ' 仍失败' : ''}。判定：${category}。`;
  const logId = addLog(store, {
    org: spec.org, ts: Date.now(), callId, connectorId: String(c.id), iface, type: String(c.kind),
    trigger: spec.trigger, duration, status: 'fail', retries: retried, rows: null,
    req: reqDesc, res: `${category} · ${message}`, ticket: '', category, pipeline,
    request: reqDetail, response: respStatus ? { status: respStatus, body: respText.slice(0, 4000) } : (extra ?? undefined),
  });
  const ticketId = recordFailure(store, spec.org, c, iface, String(c.kind), category, summary, errorFull, logId, Date.now(), retried);
  store.meta.prepare('UPDATE call_logs SET ticket=? WHERE id=?').run(ticketId, logId);
  if (spec.ticketId) {
    const tk = store.meta.prepare('SELECT * FROM tickets WHERE id=?').get(spec.ticketId) as ConnectorRow | undefined;
    if (tk) {
      const retries = JSON.parse(String(tk.retries ?? '[]')) as Array<unknown>;
      retries.push({ time: Date.now(), kind: '手动重试', result: 'fail', logId });
      const related = JSON.parse(String(tk.related_logs ?? '[]')) as string[];
      if (!related.includes(logId)) related.push(logId);
      store.meta.prepare('UPDATE tickets SET retries=?, related_logs=? WHERE id=?').run(JSON.stringify(retries), JSON.stringify(related), String(spec.ticketId));
    }
  }
  if (spec.task) store.meta.prepare('UPDATE tasks SET last_run=?, last_ok=0 WHERE id=?').run(spec.task.lastRunMs, spec.task.id);
  return {
    ok: true, status: 'failed', call_id: callId, duration_ms: duration, connector: String(c.name), target: iface,
    dry_run: spec.dry, log_id: logId, retries: retried, ticket_id: ticketId,
    error: { code: category, message },
  };
}

/** 连接测试（有界同步，上限 min(连接器超时,30s)） */
export async function runTest(store: Store, connectorId: string): Promise<Record<string, unknown>> {
  const c = readConnector(store, connectorId);
  if (!c) throw new Error('连接器不存在');
  const t0 = Date.now();
  const timeout = Math.min(30000, Math.max(1000, Number(c.timeout ?? 10000)));
  let result: Record<string, unknown>;
  if (c.kind === 'API') {
    // M7：测试请求带认证（注入到根路径探测）
    const auth = String(c.auth ?? 'none');
    const cfg = JSON.parse(String(c.auth_cfg ?? '{}')) as Record<string, unknown>;
    let probeUrl = String(c.base_url ?? '').replace(/\/+$/, '') + '/';
    let headers: Record<string, string> = {};
    try {
      headers = await authHeaders(store, String(c.id), auth, cfg, timeout);
      if (auth === 'apikey' && String(cfg.inject ?? 'header') === 'query') {
        const u = new URL(probeUrl);
        u.searchParams.set(String(cfg.keyName ?? 'api_key'), String(cfg.keyValue ?? ''));
        probeUrl = u.toString();
        delete headers[String(cfg.keyName ?? 'api_key')];
      }
    } catch (e) {
      result = { ok: false, time: ts0(), cost: Date.now() - t0, category: '认证失败', msg: String((e as Error).message ?? e), advice: '检查认证配置（含 OAuth2 Token URL）后重测' };
      store.meta.prepare('UPDATE connectors SET last_test=? WHERE id=?').run(JSON.stringify(result), connectorId);
      return { ok: true, id: connectorId, name: String(c.name), result };
    }
    const r = await httpOnce(probeUrl, 'GET', headers, null, timeout);
    if (r.error) result = { ok: false, time: ts0(), cost: r.ms, category: r.error.kind === 'timeout' ? '超时' : '连接失败', msg: r.error.message, advice: r.error.kind === 'timeout' ? '检查网络与超时设置后重测' : '确认 Base URL 可达（DNS / 防火墙 / TLS）后重测' };
    else if (r.status === 401 || r.status === 403) result = { ok: false, time: ts0(), cost: r.ms, category: '认证失败', msg: `HTTP ${r.status} · ${trunc(r.text, 160)}`, advice: '检查认证配置（密钥/Token）后重测' };
    else if (r.status >= 400) result = { ok: false, time: ts0(), cost: r.ms, category: '连接失败', msg: `根路径探测 HTTP ${r.status}（服务可达但探测点异常，若业务端点路径不同可忽略此探测）`, advice: '确认服务健康或改用具体端点验证' };
    else result = { ok: true, time: ts0(), cost: r.ms };
  } else {
    const upstream: UpstreamCfg = {
      transport: String(c.transport), command: String(c.command ?? ''), args: JSON.parse(String(c.args ?? '[]')) as string[],
      workdir: String(c.workdir ?? ''), url: String(c.url ?? ''),
      headers: (JSON.parse(String(c.headers ?? '[]')) as Array<[string, string]>) ?? [],
      env: (JSON.parse(String(c.env ?? '[]')) as Array<{ k: string; v: string }>) ?? [],
      sessionTimeout: Number(c.session_timeout ?? 60),
    };
    const r = await callUpstreamTool(String(c.id), upstream, '__probe__', {}, 30000);
    // M7：连接失败与超时均判失败；probe 工具不存在（-32601 等）说明 initialize 握手已成功 → 通过
    if (r.error && (r.error.kind === 'connect_failed' || r.error.kind === 'timeout')) {
      result = { ok: false, time: ts0(), cost: r.ms, category: r.error.kind === 'timeout' ? '超时' : '连接失败', msg: r.error.message, advice: r.error.kind === 'timeout' ? '调大超时或检查 Server 负载后重测' : '确认 Server URL / 启动命令与网络策略后重测' };
    } else {
      const info = (r.structured as { serverInfo?: { name?: string; version?: string } })?.serverInfo;
      result = { ok: true, time: ts0(), cost: r.ms, ...(info ? { server: (info.name + (info.version ? ' ' + info.version : '')).trim() } : {}) };
    }
    await closeQuiet(String(c.id));
  }
  const cost = Date.now() - t0;
  if (typeof result.cost !== 'number') result.cost = cost;
  result.time = Date.now();
  store.meta.prepare('UPDATE connectors SET last_test=? WHERE id=?').run(JSON.stringify(result), connectorId);
  return { ok: true, id: connectorId, name: String(c.name), result };
}
function ts0(): number { return Date.now(); }
async function closeQuiet(id: string): Promise<void> {
  const { closeUpstream } = await import('./upstream.ts');
  await closeUpstream(id).catch(() => {});
}

/** 工具发现（mcp_tools_refresh） */
export async function refreshTools(store: Store, connectorId: string): Promise<Record<string, unknown>> {
  const c = readConnector(store, connectorId);
  if (!c) throw new Error('连接器不存在');
  const lastTest = c.last_test ? JSON.parse(String(c.last_test)) as { ok?: boolean } : null;
  if (!lastTest?.ok) throw Object.assign(new Error('请先通过连接测试（mcp_test）再发现工具'), { code: 'untested' });
  const upstream: UpstreamCfg = {
    transport: String(c.transport), command: String(c.command ?? ''), args: JSON.parse(String(c.args ?? '[]')) as string[],
    workdir: String(c.workdir ?? ''), url: String(c.url ?? ''),
    headers: (JSON.parse(String(c.headers ?? '[]')) as Array<[string, string]>) ?? [],
    env: (JSON.parse(String(c.env ?? '[]')) as Array<{ k: string; v: string }>) ?? [],
    sessionTimeout: Number(c.session_timeout ?? 60),
  };
  const client = await import('./upstream.ts').then(m => m.openSessionPublic(String(c.id), upstream));
  const listed = await client.listTools();
  const discoveredAt = Date.now();
  for (const t of listed.tools ?? []) {
    const name = t.name;
    const existing = store.meta.prepare('SELECT name, checked, mapping, schema, param_map, root, table_name, mode, match_key, mappings FROM tool_maps WHERE connector_id=? AND name=?').get(connectorId, name) as ConnectorRow | undefined;
    const schema = (t.inputSchema ?? {}) as unknown;
    if (existing) {
      const prev = JSON.parse(String(existing.schema ?? '{}')) as { properties?: Record<string, unknown>; required?: string[] };
      const next = schema as { properties?: Record<string, unknown>; required?: string[] };
      const changed = JSON.stringify(prev.properties ?? {}) !== JSON.stringify(next.properties ?? {});
      store.meta.prepare('UPDATE tool_maps SET desc=?, schema=?, invalid=0 WHERE connector_id=? AND name=?')
        .run(String(t.description ?? ''), JSON.stringify(next), connectorId, name);
      void changed;
    } else {
      store.meta.prepare('INSERT INTO tool_maps(connector_id,name,desc,checked,mapping,invalid,schema,param_map,root,table_name,mode,match_key,mappings) VALUES(?,?,?,0,?,0,?,?,?,?,?,?,?)')
        .run(connectorId, name, String(t.description ?? ''), 'none', JSON.stringify(schema), '[]', '', '', 'insert', '', '[]');
    }
  }
  // M6：对账上游清单——消失的工具标 invalid（失效）；Schema 变化保留映射并出参提示
  const upstreamNames = new Set((listed.tools ?? []).map((t: { name: string }) => t.name));
  const known = store.meta.prepare('SELECT name FROM tool_maps WHERE connector_id=?').all(connectorId) as Array<ConnectorRow>;
  const vanished: string[] = [];
  const schemaChanged: string[] = [];
  for (const k of known) {
    if (!upstreamNames.has(String(k.name))) {
      store.meta.prepare('UPDATE tool_maps SET invalid=1 WHERE connector_id=? AND name=?').run(connectorId, String(k.name));
      vanished.push(String(k.name));
    } else {
      // M6 顺手：Schema 变化保留映射并出参提示
      const cur = store.meta.prepare('SELECT schema FROM tool_maps WHERE connector_id=? AND name=?').get(connectorId, String(k.name)) as ConnectorRow | undefined;
      const fresh = (listed.tools ?? []).find((t: { name: string }) => t.name === String(k.name));
      if (cur && fresh) {
        const prev = JSON.stringify(JSON.parse(String(cur.schema ?? '{}')).properties ?? {});
        const nextSchema = (fresh.inputSchema ?? {}) as { properties?: unknown };
        if (JSON.stringify(nextSchema.properties ?? {}) !== prev) schemaChanged.push(String(k.name));
      }
    }
  }
  const tools = (store.meta.prepare('SELECT name,desc,checked,mapping,invalid,schema FROM tool_maps WHERE connector_id=?').all(connectorId) as Array<ConnectorRow>)
    .map(r => ({ name: String(r.name), desc: String(r.desc), checked: Number(r.checked) === 1, mapping: Number(r.invalid) === 1 ? 'invalid' : String(r.mapping), invalid: Number(r.invalid) === 1, schema: JSON.parse(String(r.schema ?? '{}')) }));
  return { ok: true, discovered_at: discoveredAt, total: tools.length, tools, vanished, schema_changed: schemaChanged,
    note: [vanished.length ? `已标记失效（上游不存在）：${vanished.join(', ')}` : '',
      schemaChanged.length ? `Schema 已变化（映射保留）：${schemaChanged.join(', ')}` : ''].filter(Boolean).join(' · ') || undefined };
}
