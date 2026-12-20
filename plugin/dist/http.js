const OAUTH_SKEW_MS = 60_000;
export async function getAccessToken(store, connectorId, cfg, timeoutMs) {
    const hit = store.meta.prepare('SELECT access_token, expires_at FROM oauth_tokens WHERE connector_id=?')
        .get(connectorId);
    if (hit && hit.expires_at > Date.now() + OAUTH_SKEW_MS)
        return hit.access_token;
    const tokenUrl = String(cfg.tokenUrl ?? '');
    const clientId = String(cfg.clientId ?? '');
    const clientSecret = String(cfg.clientSecret ?? '');
    const scope = cfg.scope ? String(cfg.scope) : '';
    if (!tokenUrl || !clientId)
        throw Object.assign(new Error('OAuth2 配置不完整（tokenUrl/clientId）'), { kind: 'auth_failed' });
    const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret });
    if (scope)
        body.set('scope', scope);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.min(timeoutMs, 30_000));
    let resp;
    try {
        resp = await fetch(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: ctl.signal });
    }
    catch (e) {
        throw Object.assign(new Error(`OAuth2 token 获取失败：${String(e.message ?? e)}`), { kind: 'auth_failed' });
    }
    finally {
        clearTimeout(timer);
    }
    if (!resp.ok) {
        throw Object.assign(new Error(`OAuth2 token 获取失败：HTTP ${resp.status}`), { kind: 'auth_failed' });
    }
    const j = (await resp.json());
    if (!j.access_token)
        throw Object.assign(new Error('OAuth2 响应缺少 access_token'), { kind: 'auth_failed' });
    const expiresAt = Date.now() + Math.max(30, Number(j.expires_in ?? 300)) * 1000;
    store.meta.prepare('INSERT INTO oauth_tokens(connector_id,access_token,expires_at) VALUES(?,?,?) '
        + 'ON CONFLICT(connector_id) DO UPDATE SET access_token=excluded.access_token, expires_at=excluded.expires_at')
        .run(connectorId, j.access_token, expiresAt);
    return j.access_token;
}
/** 注入认证头 / Query（API Key 注入 Query 时由调用方改 URL） */
export async function authHeaders(store, connectorId, auth, cfg, timeoutMs) {
    const headers = {};
    if (auth === 'apikey' && String(cfg.inject ?? 'header') !== 'query') {
        // H2：API Key 请求头注入（inject!=='query'；面板默认 header）
        headers[String(cfg.keyName ?? 'X-API-Key')] = String(cfg.keyValue ?? '');
    }
    if (auth === 'bearer')
        headers['authorization'] = `Bearer ${String(cfg.token ?? '')}`;
    else if (auth === 'basic')
        headers['authorization'] = `Basic ${Buffer.from(`${String(cfg.username ?? '')}:${String(cfg.password ?? '')}`).toString('base64')}`;
    else if (auth === 'oauth2')
        headers['authorization'] = `Bearer ${await getAccessToken(store, connectorId, cfg, timeoutMs)}`;
    return headers;
}
/** 单次 HTTP 调用（超时控制；返回原文与状态码） */
export async function httpOnce(url, method, headers, body, timeoutMs) {
    const t0 = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
        const resp = await fetch(url, { method, headers, body: body ?? undefined, signal: ctl.signal });
        const text = await resp.text();
        return { ok: resp.ok, status: resp.status, text, ms: Date.now() - t0 };
    }
    catch (e) {
        const msg = String(e.message ?? e);
        const aborted = ctl.signal.aborted;
        return { ok: false, status: 0, text: '', ms: Date.now() - t0,
            error: aborted ? { kind: 'timeout', message: `timeout after ${timeoutMs}ms` } : { kind: 'connect_failed', message: msg } };
    }
    finally {
        clearTimeout(timer);
    }
}
/** 指数退避序列：1s→2s→4s…上限 30s；固定间隔：1s/3s/5s 轮换 */
export function retryDelayMs(strategy, attempt, fixedInterval) {
    if (strategy === 'fixed')
        return [1000, 3000, 5000][(attempt - 1) % 3];
    return Math.min(30000, 1000 * Math.pow(2, attempt - 1));
}
export function isRetryable(kind, status) {
    if (kind === 'timeout' || kind === 'connect_failed')
        return true;
    return status >= 500;
}
