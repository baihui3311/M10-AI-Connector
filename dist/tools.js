/* 39 个 MCP 工具定义与实现（R5：dashboard_stats/org_admin 转正，宿主网关按 tools/list 校验） */
import { DEFAULT_ORG, orgList, tableCatalog, resolveIanaTz } from "./store.js";
import { ok, err, maskCfg, pickPath, dayKey } from "./util.js";
import { engineRun, beginCall, runTest, refreshTools, quotaWindowBounds } from "./execute.js";
import { VERSION } from "./version.js";
import { buildHostScheduleRequest, TZLIST, fmtTs, zonedDayStart, hourlyBuckets, dailyBuckets, tzOffsetLabel } from "./tz.js";
import { closeUpstream } from "./upstream.js";
const sStr = (desc) => ({ type: 'string', description: desc });
const sNum = (desc) => ({ type: 'number', description: desc });
const sBool = (desc) => ({ type: 'boolean', description: desc });
const sEnum = (desc, vals) => ({ type: 'string', description: desc, enum: vals });
const sArr = (items, desc) => ({ type: 'array', items, description: desc });
const sObj = (properties, required = [], desc = '') => ({ type: 'object', properties, required, additionalProperties: false, ...(desc ? { description: desc } : {}) });
const ORG_PARAM = () => ({ org_id: sStr('组织 id（可选；缺省回落 org_default；引用他组织对象返回 org_mismatch）') });
function rowsToApi(r, store) {
    const cfg = JSON.parse(String(r.auth_cfg ?? '{}'));
    return { id: r.id, org_id: r.org_id, name: r.name, desc: r.desc, base_url: r.base_url, auth: r.auth,
        auth_cfg: maskCfg(cfg), headers: JSON.parse(String(r.headers ?? '[]')), timeout_ms: r.timeout, retries: r.retries,
        strategy: r.strategy, fixed_interval: r.fixed_interval, enabled: Number(r.enabled) === 1,
        last_test: r.last_test ? JSON.parse(String(r.last_test)) : null, created_at: r.created_at,
        // v0.3.0 §15.1 配额（§15.1：连接器级开关/上限/窗口）
        quota_enabled: Number(r.quota_enabled ?? 0) === 1, quota_limit: Number(r.quota_limit ?? 0), quota_window: String(r.quota_window ?? 'day'),
        // camelCase 别名（面板移植兼容层）
        orgId: r.org_id, baseUrl: r.base_url, authCfg: maskCfg(cfg), timeoutMs: r.timeout, timeout: r.timeout,
        fixedInterval: r.fixed_interval, lastTest: r.last_test ? JSON.parse(String(r.last_test)) : null,
        quotaEnabled: Number(r.quota_enabled ?? 0) === 1, quotaLimit: Number(r.quota_limit ?? 0), quotaWindow: String(r.quota_window ?? 'day'),
        endpoints: store.meta.prepare('SELECT COUNT(*) AS n FROM endpoints WHERE connector_id=?').get(String(r.id)).n };
}
function rowsToMcp(r, store) {
    return { id: r.id, org_id: r.org_id, name: r.name, desc: r.desc, transport: r.transport, enabled: Number(r.enabled) === 1,
        command: r.command, args: JSON.parse(String(r.args ?? '[]')), workdir: r.workdir, url: r.url,
        session_timeout_s: r.session_timeout, env: JSON.parse(String(r.env ?? '[]')).map((e) => ({ k: String(e.k ?? ''), v: e.secret ? '••••' : String(e.v ?? ''), secret: !!e.secret })),
        discovered_at: r.discovered_at ?? null, last_test: r.last_test ? JSON.parse(String(r.last_test)) : null, created_at: r.created_at,
        quota_enabled: Number(r.quota_enabled ?? 0) === 1, quota_limit: Number(r.quota_limit ?? 0), quota_window: String(r.quota_window ?? 'day'),
        orgId: r.org_id, sessionTimeout: r.session_timeout, lastTest: r.last_test ? JSON.parse(String(r.last_test)) : null, discoveredAt: r.discovered_at ?? null,
        quotaEnabled: Number(r.quota_enabled ?? 0) === 1, quotaLimit: Number(r.quota_limit ?? 0), quotaWindow: String(r.quota_window ?? 'day'),
        tools_checked: store.meta.prepare('SELECT COUNT(*) AS n FROM tool_maps WHERE connector_id=? AND checked=1').get(store == null ? '' : String(r.id)).n,
        tools_total: store.meta.prepare('SELECT COUNT(*) AS n FROM tool_maps WHERE connector_id=?').get(store == null ? '' : String(r.id)).n,
        toolsChecked: store.meta.prepare('SELECT COUNT(*) AS n FROM tool_maps WHERE connector_id=? AND checked=1').get(store == null ? '' : String(r.id)).n,
        toolsTotal: store.meta.prepare('SELECT COUNT(*) AS n FROM tool_maps WHERE connector_id=?').get(store == null ? '' : String(r.id)).n };
}
function rowToTask(r, store) {
    const conn = store ? store.meta.prepare('SELECT id,name,kind FROM connectors WHERE id=?').get(String(r.connector_id)) : undefined;
    let targetName = String(r.target ?? '');
    if (conn && String(conn.kind) === 'API') {
        if (store) {
            const ep = store.meta.prepare('SELECT name FROM endpoints WHERE id=?').get(targetName);
            if (ep)
                targetName = String(ep.name);
        }
    }
    return { task_id: r.id, org_id: r.org_id, name: r.name, kind: r.kind, connector_id: r.connector_id, target: r.target,
        schedule: JSON.parse(String(r.schedule ?? '{}')), time_zone: r.time_zone, enabled: Number(r.enabled) === 1,
        host_schedule_id: r.host_schedule_id || '', last_run: r.last_run, last_ok: r.last_ok == null ? null : Number(r.last_ok) === 1,
        connector: conn ? String(conn.name) : r.connector_id, target_name: targetName,
        hostScheduleId: r.host_schedule_id || '', lastRun: r.last_run, lastOk: r.last_ok == null ? null : Number(r.last_ok) === 1, timeZone: r.time_zone, orgId: r.org_id,
        bind_lost: Number(r.bind_lost ?? 0) === 1 };
}
function rowToLog(r, tz, withDetail = false) {
    const base = { id: r.id, org_id: r.org_id, ts: r.ts, ts_display: fmtTs(Number(r.ts), tz), call_id: r.call_id,
        connector_id: r.connector_id, iface: r.iface, type: r.type, trigger: r.trigger, duration: r.duration,
        status: r.status, retries: r.retries, rows_written: r.rows_written, req_summary: r.req_summary,
        res_summary: r.res_summary, ticket: r.ticket || '', category: r.category || '',
        connectorId: r.connector_id, reqSummary: r.req_summary, resSummary: r.res_summary, rowsWritten: r.rows_written, orgId: r.org_id };
    if (withDetail) {
        base.pipeline = JSON.parse(String(r.pipeline ?? '[]'));
        base.request = r.request ? JSON.parse(String(r.request)) : null;
        base.response = r.response ? JSON.parse(String(r.response)) : null;
    }
    return base;
}
function rowToTicket(r) {
    return { id: r.id, org_id: r.org_id, category: r.category, level: r.level, status: r.status, connector_id: r.connector_id,
        iface: r.iface, type: r.type, summary: r.summary, error_full: r.error_full, first: r.first, last: r.last,
        count: r.count, assignee: r.assignee, note: r.note, related_logs: JSON.parse(String(r.related_logs ?? '[]')),
        retries: JSON.parse(String(r.retries ?? '[]')), history: JSON.parse(String(r.history ?? '[]')),
        connectorId: r.connector_id, errorFull: r.error_full, relatedLogs: JSON.parse(String(r.related_logs ?? '[]')), orgId: r.org_id };
}
export function buildTools(store) {
    const tools = [];
    const def = (name, description, inputSchema, handler, internal = false) => {
        tools.push({ name, description, inputSchema, handler, internal });
    };
    const org = (a) => (typeof a.org_id === 'string' && a.org_id ? a.org_id : DEFAULT_ORG);
    let orgCurrent = DEFAULT_ORG;
    const withOrg = (a, fn) => { orgCurrent = org(a); return fn(org(a)); };
    const resolveApi = (id) => store.meta.prepare('SELECT * FROM connectors WHERE id=? AND kind=\'API\'').get(id);
    const resolveMcp = (id) => store.meta.prepare('SELECT * FROM connectors WHERE id=? AND kind=\'MCP\'').get(id);
    const notFoundOrMismatch = (kind, id) => {
        const hit = (kind === 'API' ? resolveApi(id) : resolveMcp(id));
        if (hit)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        return err('not_found', '连接器不存在');
    };
    /* ── API 连接器组（6） ── */
    def('api_create', '新建 API 连接器（默认停用；name/base_url 必填；密钥仅存本机 meta.db；可选配额限流）', sObj({
        ...ORG_PARAM(),
        name: sStr('连接器名称（1–50 字符，组织内唯一）'), base_url: sStr('Base URL（http/https，末尾斜杠规范化）'),
        desc: sStr('描述（≤200）'), auth: sEnum('认证方式', ['none', 'bearer', 'apikey', 'basic', 'oauth2']),
        auth_cfg: sObj({}, [], '认证参数（随方式：bearer.token / apikey.keyName+keyValue+inject / basic.username+password / oauth2.tokenUrl+clientId+clientSecret+scope）'),
        headers: sArr(sArr(sStr('值'), '键值对'), '公共请求头'),
        timeout: sNum('超时 ms（1000–120000，默认取插件设置 10000）'), retries: sNum('失败自动重试次数（0–5，默认取设置）'),
        strategy: sEnum('重试策略', ['fixed', 'exp']),
        quota_enabled: sBool('配额限流开关（§15.1，默认关）'), quota_limit: sNum('窗口内最大调用次数（0=不限）'), quota_window: sEnum('配额窗口', ['day', 'hour']),
    }, ['name', 'base_url']), a => withOrg(a, o => {
        const name = String(a.name ?? '').trim();
        const baseUrl = String(a.base_url ?? '').trim().replace(/\/+$/, '');
        if (!name || name.length > 50)
            return err('invalid_args', 'name 必填且 ≤50 字符');
        if (!/^https?:\/\/.+/.test(baseUrl))
            return err('invalid_args', 'base_url 须以 http(s):// 开头');
        const dup = store.meta.prepare('SELECT id FROM connectors WHERE org_id=? AND name=?').get(o, name);
        if (dup)
            return err('duplicate', '名称已存在');
        const settings = store.getSettings();
        const id = 'c-' + Date.now().toString(36);
        const quotaWin = String(a.quota_window ?? 'day') === 'hour' ? 'hour' : 'day';
        store.meta.prepare(`INSERT INTO connectors(id,org_id,kind,name,desc,base_url,auth,auth_cfg,headers,timeout,retries,strategy,fixed_interval,enabled,created_at,quota_enabled,quota_limit,quota_window)
      VALUES(?,?, 'API', ?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)`)
            .run(id, o, name, String(a.desc ?? '').slice(0, 200), baseUrl, String(a.auth ?? 'none'), JSON.stringify(a.auth_cfg ?? {}), JSON.stringify(Array.isArray(a.headers) ? a.headers : []), Math.min(120000, Math.max(1000, Number(a.timeout ?? settings.apiTimeout ?? 10000))), Math.min(5, Math.max(0, Number(a.retries ?? settings.apiRetries ?? 2))), String(a.strategy ?? settings.apiStrategy ?? 'exp'), Number(a.fixed_interval ?? 1), Date.now(), a.quota_enabled ? 1 : 0, Math.max(0, Math.round(Number(a.quota_limit ?? 0))), quotaWin);
        return ok({ id, name, enabled: false, note: '新建默认停用，请先 api_test' });
    }));
    def('api_list', '列出当前组织的 API 连接器（keyword 模糊匹配名称/描述/URL）', sObj({ ...ORG_PARAM(), keyword: sStr('关键词') }), a => withOrg(a, o => {
        const kw = String(a.keyword ?? '').toLowerCase();
        const rows = store.meta.prepare("SELECT * FROM connectors WHERE org_id=? AND kind='API' ORDER BY created_at").all(o)
            .filter(r => !kw || (`${r.name}${r.desc}${r.base_url}`).toLowerCase().includes(kw));
        return ok({ items: rows.map(x => rowsToApi(x, store)), total: rows.length });
    }));
    def('api_info', 'API 连接器详情（含端点清单；auth_cfg 密钥脱敏）', sObj({ ...ORG_PARAM(), id: sStr('连接器 id') }, ['id']), a => withOrg(a, o => {
        const c = resolveApi(String(a.id));
        if (!c)
            return notFoundOrMismatch('API', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const endpoints = store.meta.prepare('SELECT * FROM endpoints WHERE connector_id=?').all(String(c.id))
            .map(e => ({ id: e.id, name: e.name, method: e.method, path: e.path, enabled: Number(e.enabled) === 1,
            params: JSON.parse(String(e.params ?? '[]')), root: e.root, table: e.table_name, mode: e.mode, match_key: e.match_key, mappings: JSON.parse(String(e.mappings ?? '[]')),
            on_schema_mismatch: String(e.on_schema_mismatch ?? 'auto_add_column'),
            matchKey: e.match_key }));
        return ok({ connector: rowsToApi(c, store), endpoints });
    }));
    def('api_update', '更新 API 连接器（name/desc/base_url/auth/auth_cfg/headers/timeout/retries/strategy/enabled/配额；auth_cfg 密钥留空=不修改）', sObj({
        ...ORG_PARAM(), id: sStr('连接器 id'), name: sStr('新名称'), desc: sStr('描述'), base_url: sStr('新 Base URL'),
        auth: sEnum('认证方式', ['none', 'bearer', 'apikey', 'basic', 'oauth2']),
        auth_cfg: sObj({}, [], '认证参数（空串值=不修改该项密钥）'), headers: sArr(sArr(sStr('值'), '键值对'), '公共请求头（整体替换）'),
        timeout: sNum('超时 ms'), retries: sNum('重试次数'), strategy: sEnum('重试策略', ['fixed', 'exp']),
        enabled: sBool('启用/停用（停用后调用被拒绝）'),
        quota_enabled: sBool('配额限流开关'), quota_limit: sNum('窗口内最大调用次数（0=不限）'), quota_window: sEnum('配额窗口', ['day', 'hour']),
    }, ['id']), a => withOrg(a, o => {
        const c = resolveApi(String(a.id));
        if (!c)
            return notFoundOrMismatch('API', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const sets = [];
        const vals = [];
        const put = (col, v) => { sets.push(`${col}=?`); vals.push(v); };
        // L12：更新路径复用创建校验
        if (a.name !== undefined) {
            const n = String(a.name).trim();
            if (!n || n.length > 50)
                return err('invalid_args', 'name 必填且 ≤50 字符');
            const dup = store.meta.prepare('SELECT id FROM connectors WHERE org_id=? AND name=? AND id<>?').get(o, n, String(c.id));
            if (dup)
                return err('duplicate', '名称已存在');
            put('name', n);
        }
        if (a.base_url !== undefined && !/^https?:\/\/.+/.test(String(a.base_url).trim()))
            return err('invalid_args', 'base_url 须以 http(s):// 开头');
        if (a.timeout !== undefined && !(Number(a.timeout) >= 1000 && Number(a.timeout) <= 120000))
            return err('invalid_args', 'timeout 须在 1,000 – 120,000ms');
        if (a.desc !== undefined)
            put('desc', String(a.desc));
        if (a.base_url !== undefined)
            put('base_url', String(a.base_url).trim().replace(/\/+$/, ''));
        if (a.auth !== undefined)
            put('auth', String(a.auth));
        if (a.auth_cfg !== undefined && typeof a.auth_cfg === 'object') {
            const old = JSON.parse(String(c.auth_cfg ?? '{}'));
            const merged = { ...old };
            // H4：留空或脱敏哨兵 '••••' 均视为不修改（面板编辑态预填脱敏值）
            for (const [k, v] of Object.entries(a.auth_cfg))
                if (v !== '' && v !== '••••')
                    merged[k] = v;
            put('auth_cfg', JSON.stringify(merged));
        }
        if (a.headers !== undefined)
            put('headers', JSON.stringify(a.headers));
        if (a.timeout !== undefined)
            put('timeout', Math.min(120000, Math.max(1000, Number(a.timeout))));
        if (a.retries !== undefined)
            put('retries', Math.min(5, Math.max(0, Number(a.retries))));
        if (a.strategy !== undefined)
            put('strategy', String(a.strategy));
        if (a.enabled !== undefined)
            put('enabled', a.enabled ? 1 : 0);
        // v0.3.0 §15.1：连接器级配额
        if (a.quota_enabled !== undefined)
            put('quota_enabled', a.quota_enabled ? 1 : 0);
        if (a.quota_limit !== undefined)
            put('quota_limit', Math.max(0, Math.round(Number(a.quota_limit))));
        if (a.quota_window !== undefined)
            put('quota_window', String(a.quota_window) === 'hour' ? 'hour' : 'day');
        if (sets.length)
            store.meta.prepare(`UPDATE connectors SET ${sets.join(',')} WHERE id=?`).run(...vals, String(c.id));
        const after = resolveApi(String(c.id));
        return ok({ id: c.id, enabled: Number(after.enabled) === 1 });
    }));
    def('api_delete', '删除 API 连接器（须先停用；级联删除端点与其采集任务定义，历史日志保留；返回孤儿定时清单）', sObj({ ...ORG_PARAM(), id: sStr('连接器 id') }, ['id']), a => withOrg(a, o => {
        const c = resolveApi(String(a.id));
        if (!c)
            return notFoundOrMismatch('API', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        if (Number(c.enabled) === 1)
            return err('enabled', '启用中的连接器须先停用再删除');
        const tasks = store.meta.prepare('SELECT id,host_schedule_id FROM tasks WHERE connector_id=?').all(String(c.id));
        const epCount = store.meta.prepare('SELECT COUNT(*) AS n FROM endpoints WHERE connector_id=?').get(String(c.id)).n;
        store.meta.prepare('DELETE FROM endpoints WHERE connector_id=?').run(String(c.id));
        store.meta.prepare('DELETE FROM tool_maps WHERE connector_id=?').run(String(c.id));
        store.meta.prepare('DELETE FROM oauth_tokens WHERE connector_id=?').run(String(c.id));
        store.meta.prepare('DELETE FROM connectors WHERE id=?').run(String(c.id));
        store.meta.prepare('DELETE FROM tasks WHERE connector_id=?').run(String(c.id));
        return ok({ deleted: c.id, endpoints_deleted: epCount,
            tasks_deleted: tasks.length, orphan_schedules: tasks.map(t => String(t.host_schedule_id)).filter(Boolean) });
    }));
    def('api_test', 'API 连接测试（有界同步 ≤30s：连通性/认证/耗时；结果持久化为最近测试）', sObj({ ...ORG_PARAM(), id: sStr('连接器 id') }, ['id']), a => withOrg(a, o => {
        const c = resolveApi(String(a.id));
        if (!c)
            return notFoundOrMismatch('API', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        return runTest(store, String(c.id));
    }));
    /* ── 端点组（2） ── */
    def('endpoint_save', '保存端点（新建/更新合一：路径/方法/参数映射/响应根/字段映射/写入目标）', sObj({
        ...ORG_PARAM(), connector_id: sStr('所属 API 连接器 id'),
        endpoint: sObj({
            id: sStr('端点 id（更新时必传；新建留空）'), name: sStr('端点名称'), method: sEnum('方法', ['GET', 'POST', 'PUT', 'DELETE']),
            path: sStr('路径（相对 Base URL，可含 {id}）'), enabled: sBool('启用'),
            params: sArr(sObj({ name: sStr('参数名'), pos: sEnum('位置', ['Query', 'Path', 'Body', 'Header']), type: sStr('类型'), def: sStr('默认值'), required: sBool('必填') }, ['name', 'pos']), '参数映射'),
            root: sStr('响应数据根路径（JSONPath，如 $.data.list）'), table: sStr('写入目标表（data.db；空=不写入）'),
            mode: sEnum('写入模式', ['insert', 'upsert']), match_key: sStr('Upsert 匹配键（列名）'),
            on_schema_mismatch: sEnum('Schema 不匹配策略', ['auto_add_column', 'error']),
            mappings: sArr(sObj({ src: sStr('源 JSONPath'), target: sStr('目标列名'), type: sEnum('类型', ['字符串', '数字', '日期时间', '布尔']), required: sBool('必填') }, ['src', 'target', 'type']), '字段映射'),
        }, ['name', 'path'], 'endpoint 对象'),
    }, ['connector_id', 'endpoint']), a => withOrg(a, o => {
        const c = resolveApi(String(a.connector_id));
        if (!c)
            return notFoundOrMismatch('API', String(a.connector_id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const ep = a.endpoint;
        if (!ep || !ep.name || !ep.path)
            return err('invalid_args', 'endpoint.name 与 endpoint.path 必填');
        // H6：mappings.target / match_key 标识符白名单（与 store 层双重把关）
        const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
        for (const m of (Array.isArray(ep.mappings) ? ep.mappings : [])) {
            if (m.target && !ident.test(String(m.target)))
                return err('invalid_args', '字段映射目标列名非法：' + JSON.stringify(m.target));
        }
        if (ep.match_key && !ident.test(String(ep.match_key)))
            return err('invalid_args', '匹配键非法：' + JSON.stringify(ep.match_key));
        const exist = ep.id ? store.meta.prepare('SELECT id FROM endpoints WHERE id=? AND connector_id=?').get(String(ep.id), String(c.id)) : undefined;
        if (exist) {
            store.meta.prepare(`UPDATE endpoints SET name=?,method=?,path=?,params=?,root=?,table_name=?,mode=?,match_key=?,mappings=?,enabled=?,on_schema_mismatch=? WHERE id=?`)
                .run(String(ep.name), String(ep.method ?? 'GET'), String(ep.path), JSON.stringify(ep.params ?? []), String(ep.root ?? ''), String(ep.table ?? ''), String(ep.mode ?? 'insert'), String(ep.match_key ?? ''), JSON.stringify(ep.mappings ?? []), ep.enabled === false ? 0 : 1, String(ep.on_schema_mismatch ?? 'auto_add_column'), String(ep.id));
            return ok({ connector_id: c.id, endpoint_id: String(ep.id) });
        }
        const id = 'i-' + Date.now().toString(36);
        store.meta.prepare(`INSERT INTO endpoints(id,connector_id,name,method,path,params,root,table_name,mode,match_key,mappings,enabled,on_schema_mismatch)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(id, String(c.id), String(ep.name), String(ep.method ?? 'GET'), String(ep.path), JSON.stringify(ep.params ?? []), String(ep.root ?? ''), String(ep.table ?? ''), String(ep.mode ?? 'insert'), String(ep.match_key ?? ''), JSON.stringify(ep.mappings ?? []), ep.enabled === false ? 0 : 1, String(ep.on_schema_mismatch ?? 'auto_add_column'));
        return ok({ connector_id: c.id, endpoint_id: id });
    }));
    def('endpoint_delete', '删除端点', sObj({ ...ORG_PARAM(), connector_id: sStr('所属连接器 id'), endpoint_id: sStr('端点 id') }, ['connector_id', 'endpoint_id']), a => withOrg(a, o => {
        const c = resolveApi(String(a.connector_id));
        if (!c)
            return notFoundOrMismatch('API', String(a.connector_id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const n = store.meta.prepare('DELETE FROM endpoints WHERE id=? AND connector_id=?').run(String(a.endpoint_id), String(c.id)).changes;
        return n ? ok({ deleted: a.endpoint_id }) : err('not_found', '端点不存在');
    }));
    /* ── MCP 连接器组（6） ── */
    def('mcp_create', '新建 MCP Server 连接器（默认停用；transport=stdio/sse/http）', sObj({
        ...ORG_PARAM(), name: sStr('Server 名称（组织内唯一）'), desc: sStr('描述'),
        transport: sEnum('传输方式', ['stdio', 'sse', 'http']),
        command: sStr('stdio 启动命令'), args: sArr(sStr('参数'), '启动参数'), workdir: sStr('工作目录'),
        url: sStr('SSE/HTTP Server URL'), headers: sArr(sArr(sStr('值'), '键值对'), '请求头'),
        session_timeout: sNum('会话超时秒（默认 60）'),
        env: sArr(sObj({ k: sStr('变量名'), v: sStr('值'), secret: sBool('密钥类（脱敏展示）') }, ['k', 'v']), '环境变量'),
        quota_enabled: sBool('配额限流开关（§15.1，默认关）'), quota_limit: sNum('窗口内最大调用次数（0=不限）'), quota_window: sEnum('配额窗口', ['day', 'hour']),
    }, ['name', 'transport']), a => withOrg(a, o => {
        const name = String(a.name ?? '').trim();
        const transport = String(a.transport);
        if (!name || name.length > 50)
            return err('invalid_args', 'name 必填且 ≤50 字符');
        if (!['stdio', 'sse', 'http'].includes(transport))
            return err('invalid_args', 'transport 须为 stdio|sse|http');
        if (transport !== 'stdio' && !/^https?:\/\/.+/.test(String(a.url ?? '')))
            return err('invalid_args', 'URL 须以 http(s):// 开头');
        const dup = store.meta.prepare('SELECT id FROM connectors WHERE org_id=? AND name=?').get(o, name);
        if (dup)
            return err('duplicate', '名称已存在');
        const id = 'm-' + Date.now().toString(36);
        const quotaWin = String(a.quota_window ?? 'day') === 'hour' ? 'hour' : 'day';
        store.meta.prepare(`INSERT INTO connectors(id,org_id,kind,name,desc,transport,command,args,workdir,url,headers,session_timeout,env,enabled,created_at,quota_enabled,quota_limit,quota_window)
      VALUES(?,?, 'MCP', ?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)`)
            .run(id, o, name, String(a.desc ?? '').slice(0, 200), transport, String(a.command ?? ''), JSON.stringify(Array.isArray(a.args) ? a.args : []), String(a.workdir ?? ''), String(a.url ?? ''), JSON.stringify(Array.isArray(a.headers) ? a.headers : []), Number(a.session_timeout ?? 60), JSON.stringify(Array.isArray(a.env) ? a.env : []), Date.now(), a.quota_enabled ? 1 : 0, Math.max(0, Math.round(Number(a.quota_limit ?? 0))), quotaWin);
        return ok({ id, name, enabled: false, note: '新建默认停用，请先 mcp_test' });
    }));
    def('mcp_list', '列出当前组织的 MCP Server（keyword 模糊）', sObj({ ...ORG_PARAM(), keyword: sStr('关键词') }), a => withOrg(a, o => {
        const kw = String(a.keyword ?? '').toLowerCase();
        const rows = store.meta.prepare("SELECT * FROM connectors WHERE org_id=? AND kind='MCP' ORDER BY created_at").all(o)
            .filter(r => !kw || (`${r.name}${r.desc}`).toLowerCase().includes(kw));
        return ok({ items: rows.map(x => rowsToMcp(x, store)), total: rows.length });
    }));
    def('mcp_info', 'MCP Server 详情（含已发现工具与映射）', sObj({ ...ORG_PARAM(), id: sStr('连接器 id') }, ['id']), a => withOrg(a, o => {
        const c = resolveMcp(String(a.id));
        if (!c)
            return notFoundOrMismatch('MCP', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const tools = store.meta.prepare('SELECT * FROM tool_maps WHERE connector_id=?').all(String(c.id))
            .map(t => ({ name: t.name, desc: t.desc, checked: Number(t.checked) === 1, mapping: t.mapping, invalid: Number(t.invalid) === 1,
            schema: JSON.parse(String(t.schema ?? '{}')), param_map: JSON.parse(String(t.param_map ?? '[]')),
            root: t.root, table: t.table_name, mode: t.mode, match_key: t.match_key, mappings: JSON.parse(String(t.mappings ?? '[]')),
            on_schema_mismatch: String(t.on_schema_mismatch ?? 'auto_add_column'),
            paramMap: JSON.parse(String(t.param_map ?? '[]')), matchKey: t.match_key }));
        return ok({ connector: rowsToMcp(c, store), tools });
    }));
    def('mcp_update', '更新 MCP Server（name/desc/command/args/workdir/url/headers/env/session_timeout/enabled/配额）', sObj({
        ...ORG_PARAM(), id: sStr('连接器 id'), name: sStr('名称'), desc: sStr('描述'), command: sStr('启动命令'),
        args: sArr(sStr('参数'), '启动参数'), workdir: sStr('工作目录'), url: sStr('Server URL'),
        headers: sArr(sArr(sStr('值'), '键值对'), '请求头'),
        env: sArr(sObj({ k: sStr('变量名'), v: sStr('值'), secret: sBool('密钥类') }, ['k', 'v']), '环境变量（v 留空=不修改该项密钥）'),
        session_timeout: sNum('会话超时秒'), enabled: sBool('启用/停用'),
        quota_enabled: sBool('配额限流开关'), quota_limit: sNum('窗口内最大调用次数（0=不限）'), quota_window: sEnum('配额窗口', ['day', 'hour']),
    }, ['id']), a => withOrg(a, o => {
        const c = resolveMcp(String(a.id));
        if (!c)
            return notFoundOrMismatch('MCP', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const sets = [];
        const vals = [];
        const put = (col, v) => { sets.push(`${col}=?`); vals.push(v); };
        if (a.name !== undefined)
            put('name', String(a.name));
        if (a.desc !== undefined)
            put('desc', String(a.desc));
        if (a.command !== undefined)
            put('command', String(a.command));
        if (a.args !== undefined)
            put('args', JSON.stringify(a.args));
        if (a.workdir !== undefined)
            put('workdir', String(a.workdir));
        if (a.url !== undefined)
            put('url', String(a.url));
        if (a.headers !== undefined)
            put('headers', JSON.stringify(a.headers));
        if (a.session_timeout !== undefined)
            put('session_timeout', Number(a.session_timeout));
        if (a.quota_enabled !== undefined)
            put('quota_enabled', a.quota_enabled ? 1 : 0);
        if (a.quota_limit !== undefined)
            put('quota_limit', Math.max(0, Math.round(Number(a.quota_limit))));
        if (a.quota_window !== undefined)
            put('quota_window', String(a.quota_window) === 'hour' ? 'hour' : 'day');
        if (a.env !== undefined && Array.isArray(a.env)) {
            const old = JSON.parse(String(c.env ?? '[]'));
            const merged = a.env.map(e => {
                // H4：留空或哨兵 '••••' 均保留旧密钥
                if (e.secret && (e.v === '' || e.v == null || e.v === '••••')) {
                    const prev = old.find(x => x.k === e.k);
                    if (prev)
                        return prev;
                }
                return e;
            });
            put('env', JSON.stringify(merged));
        }
        if (a.enabled !== undefined)
            put('enabled', a.enabled ? 1 : 0);
        if (sets.length)
            store.meta.prepare(`UPDATE connectors SET ${sets.join(',')} WHERE id=?`).run(...vals, String(c.id));
        closeUpstream(String(c.id)).catch(() => { });
        const after = resolveMcp(String(c.id));
        return ok({ id: c.id, enabled: Number(after.enabled) === 1 });
    }));
    def('mcp_delete', '删除 MCP Server（须先停用；级联删除工具映射与其采集任务定义）', sObj({ ...ORG_PARAM(), id: sStr('连接器 id') }, ['id']), a => withOrg(a, o => {
        const c = resolveMcp(String(a.id));
        if (!c)
            return notFoundOrMismatch('MCP', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        if (Number(c.enabled) === 1)
            return err('enabled', '启用中的连接器须先停用再删除');
        const checked = store.meta.prepare('SELECT checked FROM tool_maps WHERE connector_id=?').all(String(c.id))
            .filter(t => Number(t.checked) === 1).length;
        const tasks = store.meta.prepare('SELECT id,host_schedule_id FROM tasks WHERE connector_id=?').all(String(c.id));
        store.meta.prepare('DELETE FROM tool_maps WHERE connector_id=?').run(String(c.id));
        store.meta.prepare('DELETE FROM connectors WHERE id=?').run(String(c.id));
        store.meta.prepare('DELETE FROM tasks WHERE connector_id=?').run(String(c.id));
        closeUpstream(String(c.id)).catch(() => { });
        return ok({ deleted: c.id, tool_mappings_deleted: checked, tasks_deleted: tasks.length,
            orphan_schedules: tasks.map(t => String(t.host_schedule_id)).filter(Boolean) });
    }));
    def('mcp_test', 'MCP Server 连接测试（有界同步 ≤30s：连接/初始化握手；stdio/SSE/HTTP）', sObj({ ...ORG_PARAM(), id: sStr('连接器 id') }, ['id']), a => withOrg(a, o => {
        const c = resolveMcp(String(a.id));
        if (!c)
            return notFoundOrMismatch('MCP', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        return runTest(store, String(c.id));
    }));
    /* ── MCP 工具组（2） ── */
    def('mcp_tools_refresh', '发现/刷新上游 MCP 工具清单（须先 mcp_test 通过；Schema 变化保留映射）', sObj({ ...ORG_PARAM(), id: sStr('连接器 id') }, ['id']), a => withOrg(a, o => {
        const c = resolveMcp(String(a.id));
        if (!c)
            return notFoundOrMismatch('MCP', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        try {
            return refreshTools(store, String(c.id));
        }
        catch (e) {
            return err(e.code ?? 'untested', String(e.message ?? e));
        }
    }));
    def('mcp_tool_map', '保存工具勾选与映射（param_map 参数映射 / root / table / mode / match_key / mappings 字段映射；失效工具取消勾选后映射复位）', sObj({
        ...ORG_PARAM(), id: sStr('连接器 id'), tool: sStr('工具名'),
        checked: sBool('勾选（对模型与采集任务可见）'),
        param_map: sArr(sObj({ name: sStr('参数名'), source: sEnum('来源', ['fixed', 'expr', 'runtime']), value: sStr('值/表达式') }, ['name', 'source']), '参数映射'),
        root: sStr('响应根路径'), table: sStr('写入目标表'), mode: sEnum('写入模式', ['insert', 'upsert']),
        match_key: sStr('Upsert 匹配键'),
        on_schema_mismatch: sEnum('Schema 不匹配策略', ['auto_add_column', 'error']),
        mappings: sArr(sObj({ src: sStr('源 JSONPath'), target: sStr('目标列名'), type: sEnum('类型', ['字符串', '数字', '日期时间', '布尔']), required: sBool('必填') }, ['src', 'target', 'type']), '字段映射'),
    }, ['id', 'tool']), a => withOrg(a, o => {
        const c = resolveMcp(String(a.id));
        if (!c)
            return notFoundOrMismatch('MCP', String(a.id));
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const t = store.meta.prepare('SELECT * FROM tool_maps WHERE connector_id=? AND name=?').get(String(c.id), String(a.tool));
        if (!t)
            return err('not_found', '工具不存在（可先 mcp_tools_refresh 发现）');
        const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
        for (const m of (Array.isArray(a.mappings) ? a.mappings : [])) {
            if (m.target && !ident.test(String(m.target)))
                return err('invalid_args', '字段映射目标列名非法：' + JSON.stringify(m.target));
        }
        if (a.match_key && !ident.test(String(a.match_key)))
            return err('invalid_args', '匹配键非法：' + JSON.stringify(a.match_key));
        const sets = [];
        const vals = [];
        const put = (col, v) => { sets.push(`${col}=?`); vals.push(v); };
        if (a.checked !== undefined)
            put('checked', a.checked ? 1 : 0);
        if (a.param_map !== undefined)
            put('param_map', JSON.stringify(a.param_map));
        if (a.root !== undefined)
            put('root', String(a.root));
        if (a.table !== undefined)
            put('table_name', String(a.table));
        if (a.mode !== undefined)
            put('mode', String(a.mode));
        if (a.match_key !== undefined)
            put('match_key', String(a.match_key));
        if (a.on_schema_mismatch !== undefined)
            put('on_schema_mismatch', String(a.on_schema_mismatch) === 'error' ? 'error' : 'auto_add_column');
        if (a.mappings !== undefined)
            put('mappings', JSON.stringify(a.mappings));
        if (sets.length)
            store.meta.prepare(`UPDATE tool_maps SET ${sets.join(',')} WHERE connector_id=? AND name=?`).run(...vals, String(c.id), String(a.tool));
        let mapping = String(t.mapping);
        const nowChecked = a.checked !== undefined ? a.checked : Number(t.checked) === 1;
        if (mapping === 'invalid' && !nowChecked)
            mapping = 'none';
        else if (a.mappings?.length || a.param_map?.length) {
            const tbl = a.table !== undefined ? String(a.table) : String(t.table_name ?? '');
            mapping = tbl && ((a.mappings ?? []).length || (a.param_map ?? []).length) ? 'configured' : mapping;
        }
        store.meta.prepare('UPDATE tool_maps SET mapping=? WHERE connector_id=? AND name=?').run(mapping, String(c.id), String(a.tool));
        return ok({ id: c.id, tool: a.tool, checked: nowChecked, mapping });
    }));
    /* ── 采集任务组（4） ── */
    def('task_create', '新建采集任务（出参 host_schedule_request 已对齐宿主 schedule_create：time_zone 必带 IANA、title ≤120、every_seconds≥60、恰一个选择器键）', sObj({
        ...ORG_PARAM(), name: sStr('任务名称'), connector_id: sStr('连接器 id'), target: sStr('端点 id（API）或工具名（MCP）'),
        schedule: sObj({
            type: sEnum('调度类型', ['daily', 'weekly', 'every', 'cron']), time: sStr('HH:mm(:ss)'),
            weekdays: sArr(sNum('ISO 周一=1..周日=7'), 'weekly 专用'), seconds: sNum('every 专用（≥60）'), expr: sStr('cron 5 段表达式'),
        }, ['type'], '调度定义'),
        time_zone: sStr('调度时区（IANA；默认 Asia/Shanghai）'), enabled: sBool('默认启用'),
    }, ['name', 'connector_id', 'target', 'schedule']), a => withOrg(a, o => {
        const name = String(a.name ?? '').trim();
        const cid = String(a.connector_id ?? '');
        const target = String(a.target ?? '');
        if (!name || !cid || !target)
            return err('invalid_args', 'name / connector_id / target 必填');
        const c = store.meta.prepare('SELECT * FROM connectors WHERE id=?').get(cid);
        if (!c)
            return err('not_found', '连接器不存在');
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const sched = a.schedule;
        const spec = {
            type: String(sched.type),
            time: sched.time ? String(sched.time) : undefined,
            weekdays: sched.weekdays,
            seconds: sched.seconds != null ? Number(sched.seconds) : undefined,
            expr: sched.expr ? String(sched.expr) : undefined,
        };
        const req = buildHostScheduleRequest(name, 'PENDING', spec, String(a.time_zone ?? 'Asia/Shanghai'));
        if (!req.ok)
            return err(req.error.code, req.error.message);
        const id = 'T-' + pad(store.nextCounter('task'), 3);
        const finalReq = buildHostScheduleRequest(name, id, spec, String(a.time_zone ?? 'Asia/Shanghai'));
        if (!finalReq.ok)
            return err(finalReq.error.code, finalReq.error.message);
        store.meta.prepare(`INSERT INTO tasks(id,org_id,name,kind,connector_id,target,schedule,time_zone,enabled,host_schedule_id) VALUES(?,?,?,?,?,?,?,?,?, '')`)
            .run(id, o, name, String(c.kind), cid, target, JSON.stringify(spec), resolveIanaTz(String(a.time_zone ?? 'Asia/Shanghai')), a.enabled === false ? 0 : 1);
        return ok({ task: rowToTask(store.meta.prepare('SELECT * FROM tasks WHERE id=?').get(id), store),
            host_schedule_request: { title: finalReq.title, prompt: finalReq.prompt, ...finalReq.selector },
            note: '请把 host_schedule_request 原样作为宿主 schedule_create 的 arguments 调用，拿到 ScheduleId 后 task_update 回填' });
    }));
    def('task_list', '列出当前组织的采集任务（kind 可选过滤）', sObj({ ...ORG_PARAM(), kind: sEnum('任务类型', ['API', 'MCP']) }), a => withOrg(a, o => {
        const kind = a.kind ? String(a.kind) : '';
        const rows = store.meta.prepare(`SELECT * FROM tasks WHERE org_id=? ${kind ? 'AND kind=?' : ''} ORDER BY id`).all(...(kind ? [o, kind] : [o]))
            .map(t => rowToTask(t, store));
        return ok({ items: rows, total: rows.length,
            unbound_enabled: rows.filter(t => t.enabled && !t.host_schedule_id).length });
    }));
    def('task_update', '更新任务（name/schedule/time_zone/enabled/host_schedule_id 回填绑定）', sObj({
        ...ORG_PARAM(), id: sStr('任务 id'), name: sStr('名称'), schedule: sObj({}, [], '调度定义（同 task_create.schedule）'),
        time_zone: sStr('调度时区（IANA）'), enabled: sBool('启用/停用'), host_schedule_id: sStr('宿主 ScheduleId 回填（空串=解绑）'),
    }, ['id']), a => withOrg(a, o => {
        const t = store.meta.prepare('SELECT * FROM tasks WHERE id=?').get(String(a.id));
        if (!t)
            return err('not_found', '任务不存在');
        if (String(t.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const sets = [];
        const vals = [];
        const put = (col, v) => { sets.push(`${col}=?`); vals.push(v); };
        let schedSpec = null;
        if (a.name !== undefined)
            put('name', String(a.name));
        if (a.schedule !== undefined) {
            // M3：更新路径复用与创建一致的校验管线（失败即报错，不再静默入库）
            schedSpec = a.schedule;
            const probe = buildHostScheduleRequest(String(t.name), String(t.id), schedSpec, String(a.time_zone ?? t.time_zone ?? 'Asia/Shanghai'));
            if (!probe.ok)
                return err(probe.error.code, probe.error.message);
            put('schedule', JSON.stringify(schedSpec));
        }
        if (a.time_zone !== undefined)
            put('time_zone', resolveIanaTz(String(a.time_zone)));
        if (a.enabled !== undefined)
            put('enabled', a.enabled ? 1 : 0);
        if (a.host_schedule_id !== undefined)
            put('host_schedule_id', String(a.host_schedule_id));
        if (sets.length)
            store.meta.prepare(`UPDATE tasks SET ${sets.join(',')} WHERE id=?`).run(...vals, String(t.id));
        const after = store.meta.prepare('SELECT * FROM tasks WHERE id=?').get(String(t.id));
        let hostReq = null;
        if (schedSpec) {
            const r = buildHostScheduleRequest(String(after.name), String(after.id), schedSpec, String(after.time_zone));
            if (r.ok)
                hostReq = { title: r.title, prompt: r.prompt, ...r.selector };
        }
        return ok({ task: rowToTask(after, store), ...(hostReq ? { host_schedule_request: hostReq } : {}) });
    }));
    def('task_delete', '删除采集任务（已绑宿主定时则警示孤儿定时，提示用 schedule_delete 清理）', sObj({ ...ORG_PARAM(), id: sStr('任务 id') }, ['id']), a => withOrg(a, o => {
        const t = store.meta.prepare('SELECT * FROM tasks WHERE id=?').get(String(a.id));
        if (!t)
            return err('not_found', '任务不存在');
        if (String(t.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        store.meta.prepare('DELETE FROM tasks WHERE id=?').run(String(t.id));
        return ok({ deleted: t.id, host_schedule_id: t.host_schedule_id || null,
            note: t.host_schedule_id ? '该任务已绑定宿主定时，请用 schedule_delete 清理孤儿定时' : '未绑定定时，无孤儿风险' });
    }));
    /* ── 调用执行组（2，异步） ── */
    def('call_start', '发起调用（异步秒回 call_id；task_id 或 connector_id+target；dry_run 试跑不写入；params 提供调用时参数/运行时参数）', sObj({
        ...ORG_PARAM(), task_id: sStr('按采集任务发起（连接器/目标取任务定义；触发=定时投递）'),
        connector_id: sStr('连接器 id'), target: sStr('端点 id 或工具名'), dry_run: sBool('试跑（不写入目标表）'),
        params: sObj({}, [], '调用参数：覆盖参数映射中的默认值；runtime 来源参数由此提供'),
    }), a => withOrg(a, o => {
        let cid = a.connector_id ? String(a.connector_id) : '';
        let target = a.target ? String(a.target) : '';
        let trigger = '模型调用';
        let taskId;
        if (a.task_id) {
            const t = store.meta.prepare('SELECT * FROM tasks WHERE id=?').get(String(a.task_id));
            if (!t)
                return err('not_found', '任务不存在');
            if (String(t.org_id) !== o)
                return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
            cid = String(t.connector_id);
            target = String(t.target);
            trigger = '定时投递';
            taskId = String(t.id);
            const c = store.meta.prepare('SELECT * FROM connectors WHERE id=?').get(cid);
            if (c && String(c.kind) === 'API') {
                const ep = store.meta.prepare('SELECT name FROM endpoints WHERE id=?').get(target);
                if (ep)
                    target = String(ep.name);
            }
            store.meta.prepare('UPDATE tasks SET last_run=? WHERE id=?').run(Date.now(), taskId);
        }
        if (!cid || !target)
            return err('invalid_args', '需要 task_id 或 connector_id + target');
        const c = store.meta.prepare('SELECT * FROM connectors WHERE id=?').get(cid);
        if (!c)
            return err('not_found', '连接器不存在');
        if (String(c.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        if (a.dry_run)
            trigger = '手动试调用';
        const spec = { org: o, connectorId: cid, target, dry: !!a.dry_run, trigger, task: taskId ? { id: taskId, lastRunMs: Date.now() } : undefined,
            params: (a.params && typeof a.params === 'object') ? a.params : undefined };
        const callId = beginCall(store, spec);
        void engineRun(store, spec, callId).then(res => {
            store.meta.prepare('UPDATE ops SET done=1,result=? WHERE call_id=?').run(JSON.stringify(res), callId);
        }).catch(e => {
            const failRes = { ok: true, status: 'failed', call_id: callId, duration_ms: 0, error: { code: 'internal', message: String(e.message ?? e) } };
            store.meta.prepare('UPDATE ops SET done=1,result=? WHERE call_id=?').run(JSON.stringify(failRes), callId);
        });
        return ok({ call_id: callId, status: 'running', note: '已受理，请用 call_status 轮询至终态' });
    }));
    def('call_status', '轮询调用状态（running/completed/failed/rejected；含进度 phase 与耗时；org_id 校验归属）', sObj({ ...ORG_PARAM(), call_id: sStr('call_start 返回的 call_id') }, ['call_id']), a => withOrg(a, o => {
        const row = store.meta.prepare('SELECT * FROM ops WHERE call_id=?').get(String(a.call_id));
        if (!row)
            return err('not_found', 'call_id 不存在或已过期');
        const spec = JSON.parse(String(row.spec ?? '{}'));
        if ((spec.org ?? 'org_default') !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        if (Number(row.done) === 1) {
            const res = JSON.parse(String(row.result ?? '{}'));
            return res;
        }
        const elapsed = Date.now() - Number(row.t0);
        const phase = ['排队', '请求已发出', '响应到达', '解析与映射', '数据校验', '写入目标表'];
        return ok({ call_id: a.call_id, status: 'running', phase: phase[Math.min(5, Math.floor(elapsed / 4000))],
            progress: Math.min(96, Math.round(elapsed / 6000)), elapsed_ms: elapsed, retries: 0 });
    }));
    /* ── 日志组（3） ── */
    def('list_logs', '筛选调用日志（分页 page_size≤50；出参 stats 为当前筛选聚合；ts_display 按 tz）', sObj({
        ...ORG_PARAM(), keyword: sStr('关键词（接口/摘要/日志 ID/call_id）'), type: sEnum('类型', ['API', 'MCP']),
        connector_id: sStr('连接器 id'), status: sEnum('状态', ['success', 'fail', 'rejected']),
        from: sNum('起始时间戳 ms'), to: sNum('结束时间戳 ms'), page: sNum('页码（默认 1）'), page_size: sNum('每页（默认 20，上限 50）'),
        tz: sStr('显示时区（IANA，默认 UTC）'),
    }), a => withOrg(a, o => {
        const kw = String(a.keyword ?? '').toLowerCase();
        const from = a.from != null ? Number(a.from) : 0;
        const to = a.to != null ? Number(a.to) : Number.MAX_SAFE_INTEGER;
        const page = Math.max(1, Number(a.page ?? 1));
        const size = Math.min(50, Math.max(1, Number(a.page_size ?? 20)));
        let list = store.meta.prepare('SELECT * FROM call_logs WHERE org_id=? AND ts>=? AND ts<=? ORDER BY ts DESC').all(o, from, to)
            .filter(l => (!a.type || String(l.type) === a.type)
            && (!a.connector_id || String(l.connector_id) === a.connector_id)
            && (!a.status || String(l.status) === a.status)
            && (!kw || `${l.iface}${l.req_summary}${l.res_summary}${l.id}${l.call_id}`.toLowerCase().includes(kw)));
        const stats = { success: 0, fail: 0, rejected: 0 };
        for (const l of list) {
            if (l.status === 'success')
                stats.success++;
            else if (l.status === 'fail')
                stats.fail++;
            else
                stats.rejected++;
        }
        const tz = resolveIanaTz(String(a.tz ?? 'UTC'));
        return ok({ items: list.slice((page - 1) * size, page * size).map(l => rowToLog(l, tz)),
            total: list.length, page, page_size: size, stats });
    }));
    def('log_info', '日志详情（含 6 节点处理链路 + 请求/响应详情，密钥已脱敏）', sObj({ ...ORG_PARAM(), id: sStr('日志 id'), tz: sStr('显示时区（IANA，默认 UTC）') }, ['id']), a => withOrg(a, o => {
        const l = store.meta.prepare('SELECT * FROM call_logs WHERE id=?').get(String(a.id));
        if (!l)
            return err('not_found', '日志不存在');
        if (String(l.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        return ok({ log: rowToLog(l, resolveIanaTz(String(a.tz ?? 'UTC')), true) });
    }));
    def('export_logs', '按筛选导出 CSV 至 exports 目录（≤10000 条；返回绝对路径；时间列按 tz 渲染；kind=audit 导出操作审计并支持 source/object_type/action 筛选）', sObj({
        ...ORG_PARAM(), keyword: sStr('关键词'), type: sEnum('类型', ['API', 'MCP']), connector_id: sStr('连接器 id'),
        status: sEnum('状态', ['success', 'fail', 'rejected']), from: sNum('起始 ms'), to: sNum('结束 ms'), tz: sStr('时间列时区（IANA，默认 UTC）'),
        kind: sEnum('导出对象', ['call', 'audit']),
        source: sEnum('审计来源筛选（kind=audit）', ['panel', 'command', 'tool']),
        object_type: sStr('审计对象类型筛选（kind=audit）'), action: sStr('审计动作筛选（kind=audit）'),
    }), a => withOrg(a, async (o) => {
        const kw = String(a.keyword ?? '').toLowerCase();
        const from = a.from != null ? Number(a.from) : 0;
        const to = a.to != null ? Number(a.to) : Number.MAX_SAFE_INTEGER;
        const tz = resolveIanaTz(String(a.tz ?? 'UTC'));
        const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        // v0.3.0 §15.2：审计 tab 复用 export_logs 通道按当前筛选导出 CSV
        if (String(a.kind ?? 'call') === 'audit') {
            const source = String(a.source ?? '');
            const rows = store.meta.prepare("SELECT * FROM audit_log WHERE org_id IN (?, '*') AND ts>=? AND ts<=? ORDER BY ts DESC").all(o, from, to)
                .filter(r => (!source || String(r.source) === source)
                && (!a.object_type || String(r.object_type) === a.object_type)
                && (!a.action || String(r.action) === a.action)
                && (!kw || `${r.object_id}${r.summary}${r.actor}`.toLowerCase().includes(kw)));
            if (rows.length > 10000)
                return err('too_many', `筛选结果 ${rows.length} 条超过单次导出上限 10000，请缩小时间范围或增加筛选条件`);
            const header = 'audit_id,ts,ts_display,org_id,source,actor,object_type,object_id,action,summary';
            const lines = rows.map(r => [r.id, r.ts, fmtTs(Number(r.ts), tz), r.org_id, r.source, r.actor, r.object_type, r.object_id, r.action, r.summary].map(esc).join(','));
            const file = store.paths.exportsDir + `/audit-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.csv`;
            const fs = await import('node:fs');
            fs.writeFileSync(file, '\uFEFF' + header + '\n' + lines.join('\n'), 'utf8');
            return ok({ path: file, count: rows.length, note: '审计 CSV 已写入本机 exports 目录（时间列时区 ' + tz + '）' });
        }
        const list = store.meta.prepare('SELECT * FROM call_logs WHERE org_id=? AND ts>=? AND ts<=? ORDER BY ts DESC').all(o, from, to)
            .filter(l => (!a.type || String(l.type) === a.type)
            && (!a.connector_id || String(l.connector_id) === a.connector_id)
            && (!a.status || String(l.status) === a.status)
            && (!kw || `${l.iface}${l.req_summary}${l.res_summary}${l.id}${l.call_id}`.toLowerCase().includes(kw)));
        if (list.length > 10000)
            return err('too_many', `筛选结果 ${list.length} 条超过单次导出上限 10000，请缩小时间范围或增加筛选条件`);
        const header = 'log_id,call_id,ts,ts_display,connector_id,iface,type,trigger,duration_ms,status,retries,rows_written,req_summary,res_summary,ticket,category';
        const lines = list.map(l => [l.id, l.call_id, l.ts, fmtTs(Number(l.ts), tz), l.connector_id, l.iface, l.type, l.trigger, l.duration, l.status,
            l.retries, l.rows_written, l.req_summary, l.res_summary, l.ticket, l.category].map(esc).join(','));
        const file = store.paths.exportsDir + `/logs-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}.csv`;
        const fs = await import('node:fs');
        fs.writeFileSync(file, '\uFEFF' + header + '\n' + lines.join('\n'), 'utf8');
        return ok({ path: file, count: list.length, note: 'CSV 已写入本机 exports 目录（时间列时区 ' + tz + '）' });
    }));
    /* ── 异常组（4） ── */
    def('list_exceptions', '列出异常工单（默认过滤已解决/已忽略；按级别+最近发生排序；出参 counts 统计）', sObj({
        ...ORG_PARAM(), status: sEnum('按状态', ['pending', 'processing', 'resolved', 'ignored']), all: sBool('包含已解决/已忽略'),
    }), a => withOrg(a, o => {
        const status = a.status ? String(a.status) : '';
        let rows = store.meta.prepare(`SELECT * FROM tickets WHERE org_id=? ${status ? 'AND status=?' : ''} ORDER BY last DESC`).all(...(status ? [o, status] : [o]));
        if (!status && !a.all)
            rows = rows.filter(t => t.status !== 'resolved' && t.status !== 'ignored');
        const lv = { high: 0, mid: 1, low: 2 };
        rows.sort((x, y) => (lv[String(x.level)] ?? 3) - (lv[String(y.level)] ?? 3) || Number(y.last) - Number(x.last));
        const counts = (st) => store.meta.prepare('SELECT COUNT(*) AS n FROM tickets WHERE org_id=? AND status=?').get(o, st).n;
        const resolvedToday = store.meta.prepare("SELECT COUNT(*) AS n FROM tickets WHERE org_id=? AND status='resolved' AND last>=?").get(o, zonedDayStart(Date.now(), 'Asia/Shanghai')).n;
        return ok({ items: rows.map(rowToTicket), total: rows.length,
            counts: { pending: counts('pending'), processing: counts('processing'), resolved_today: resolvedToday, ignored: counts('ignored') } });
    }));
    def('exception_info', '工单详情（含完整错误、关联日志、重试记录、处理历史）', sObj({ ...ORG_PARAM(), id: sStr('工单 id') }, ['id']), a => withOrg(a, o => {
        const t = store.meta.prepare('SELECT * FROM tickets WHERE id=?').get(String(a.id));
        if (!t)
            return err('not_found', '工单不存在');
        if (String(t.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        return ok({ ticket: rowToTicket(t) });
    }));
    def('exception_update', '工单流转（action=claim|resolve|ignore|reopen|level；resolve/ignore 必填 note）', sObj({
        ...ORG_PARAM(), id: sStr('工单 id'), action: sEnum('动作', ['claim', 'resolve', 'ignore', 'reopen', 'level']),
        note: sStr('处理备注（resolve/ignore 必填）'), level: sEnum('级别', ['high', 'mid', 'low']),
    }, ['id', 'action']), a => withOrg(a, o => {
        const t = store.meta.prepare('SELECT * FROM tickets WHERE id=?').get(String(a.id));
        if (!t)
            return err('not_found', '工单不存在');
        if (String(t.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const act = String(a.action);
        const note = String(a.note ?? '');
        // L9：状态机校验（claim 仅 pending；resolve/ignore 仅 pending/processing；reopen 仅 resolved/ignored）
        const st = String(t.status);
        if (act === 'claim' && st !== 'pending')
            return err('invalid_state', `仅待处理工单可认领（当前 ${st}）`);
        if ((act === 'resolve' || act === 'ignore') && !(st === 'pending' || st === 'processing'))
            return err('invalid_state', `仅待处理/处理中工单可解决或忽略（当前 ${st}）`);
        if (act === 'reopen' && !(st === 'resolved' || st === 'ignored'))
            return err('invalid_state', `仅已解决/已忽略工单可重开（当前 ${st}）`);
        if ((act === 'resolve' || act === 'ignore') && !note.trim())
            return err('note_required', '请填写处理备注');
        const time = Date.now();
        const history = JSON.parse(String(t.history ?? '[]'));
        if (act === 'claim') {
            store.meta.prepare("UPDATE tickets SET status='processing', assignee='管理员' WHERE id=?").run(String(t.id));
            history.push({ time, actor: '管理员', action: '认领', note });
        }
        else if (act === 'resolve') {
            store.meta.prepare("UPDATE tickets SET status='resolved', note=?, last=? WHERE id=?").run(note, time, String(t.id));
            history.push({ time, actor: '管理员', action: '标记解决', note });
        }
        else if (act === 'ignore') {
            store.meta.prepare("UPDATE tickets SET status='ignored', note=?, last=? WHERE id=?").run(note, time, String(t.id));
            history.push({ time, actor: '管理员', action: '忽略', note });
        }
        else if (act === 'reopen') {
            store.meta.prepare("UPDATE tickets SET status='pending', assignee='' WHERE id=?").run(String(t.id));
            history.push({ time, actor: '管理员', action: '重新打开', note });
        }
        else if (act === 'level') {
            if (!a.level)
                return err('invalid_args', 'level 调整需要 level 参数');
            store.meta.prepare('UPDATE tickets SET level=? WHERE id=?').run(String(a.level), String(t.id));
            history.push({ time, actor: '管理员', action: '调整级别', note: '级别调整为 ' + String(a.level) });
        }
        else
            return err('invalid_args', 'action 须为 claim|resolve|ignore|reopen|level');
        store.meta.prepare('UPDATE tickets SET history=? WHERE id=?').run(JSON.stringify(history), String(t.id));
        const after = store.meta.prepare('SELECT * FROM tickets WHERE id=?').get(String(t.id));
        return ok({ ticket_id: t.id, status: after.status });
    }));
    def('exception_retry', '异常重试（异步秒回 call_id；连接器停用需 allow_disabled=true 临时放行）', sObj({
        ...ORG_PARAM(), id: sStr('工单 id'), allow_disabled: sBool('停用连接器临时放行确认'),
    }, ['id']), a => withOrg(a, o => {
        const t = store.meta.prepare('SELECT * FROM tickets WHERE id=?').get(String(a.id));
        if (!t)
            return err('not_found', '工单不存在');
        if (String(t.org_id) !== o)
            return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
        const c = store.meta.prepare('SELECT * FROM connectors WHERE id=?').get(String(t.connector_id));
        if (c && Number(c.enabled) !== 1 && !a.allow_disabled) {
            return err('disabled_confirm', '连接器已停用，重试将临时放行本次调用，请确认（allow_disabled=true）');
        }
        const spec = { org: o, connectorId: String(t.connector_id), target: String(t.iface), dry: false, trigger: '异常重试', ticketId: String(t.id), allowDisabled: !!a.allow_disabled };
        const callId = beginCall(store, spec);
        void engineRun(store, spec, callId).then(res => {
            store.meta.prepare('UPDATE ops SET done=1,result=? WHERE call_id=?').run(JSON.stringify(res), callId);
        }).catch(e => {
            const failRes = { ok: true, status: 'failed', call_id: callId, duration_ms: 0, error: { code: 'internal', message: String(e.message ?? e) } };
            store.meta.prepare('UPDATE ops SET done=1,result=? WHERE call_id=?').run(JSON.stringify(failRes), callId);
        });
        return ok({ call_id: callId, ticket_id: String(t.id), status: 'running', note: '已受理，请用 call_status 轮询至终态' });
    }));
    /* ── 设置与告警组（2） ── */
    def('alert_rules', '告警规则管理（action=list|save|delete；list 同时返回最近告警事件）', sObj({
        ...ORG_PARAM(), action: sEnum('动作', ['list', 'save', 'delete']),
        rule: sObj({ id: sStr('规则 id（更新时必传）'), name: sStr('规则名称'), metric: sEnum('指标', ['失败率', '异常数', '超时数']),
            scope: sArr(sStr('连接器 id'), '作用范围（空=全部）'), window: sNum('统计窗口分钟'), threshold: sNum('阈值'),
            extra: sStr('附加条件说明'), channels: sArr(sStr('渠道 id 或 panel'), '通知渠道（渠道 id 来自 alert_channels；panel=仅面板提示）'), silence: sNum('静默期分钟'), enabled: sBool('启用') }, [], 'save 专用'),
        id: sStr('delete 专用：规则 id'),
    }, ['action']), a => withOrg(a, o => {
        const act = String(a.action ?? 'list');
        if (act === 'list') {
            const rules = store.meta.prepare('SELECT * FROM alert_rules WHERE org_id=?').all(o)
                .map(r => ({ id: r.id, org_id: r.org_id, name: r.name, metric: r.metric, scope: JSON.parse(String(r.scope ?? '[]')),
                window: r.window, threshold: r.threshold, extra: r.extra, channels: JSON.parse(String(r.channels ?? '[]')), silence: r.silence, enabled: Number(r.enabled) === 1 }));
            const events = store.meta.prepare('SELECT * FROM alert_events WHERE org_id=? ORDER BY ts DESC LIMIT 20').all(o)
                .map(e => ({ time: e.ts, rule: e.rule, desc: e.desc, ticket: e.ticket }));
            return ok({ rules, events });
        }
        if (act === 'save') {
            const r = (a.rule ?? {});
            if (!r.name)
                return err('invalid_args', 'rule.name 必填');
            const exist = r.id ? store.meta.prepare('SELECT * FROM alert_rules WHERE id=?').get(String(r.id)) : undefined;
            if (exist) {
                if (String(exist.org_id) !== o)
                    return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
                store.meta.prepare(`UPDATE alert_rules SET name=?,metric=?,scope=?,window=?,threshold=?,extra=?,channels=?,silence=?,enabled=? WHERE id=?`)
                    .run(String(r.name), String(r.metric ?? '失败率'), JSON.stringify(r.scope ?? []), Number(r.window ?? 15), Number(r.threshold ?? 20), String(r.extra ?? ''), JSON.stringify(r.channels && r.channels.length ? r.channels : ['panel']), Number(r.silence ?? 15), r.enabled === false ? 0 : 1, String(r.id));
                return ok({ rule_id: r.id });
            }
            const id = 'r-' + Date.now().toString(36);
            store.meta.prepare('INSERT INTO alert_rules(id,org_id,name,metric,scope,window,threshold,extra,channels,silence,enabled) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
                .run(id, o, String(r.name), String(r.metric ?? '失败率'), JSON.stringify(r.scope ?? []), Number(r.window ?? 15), Number(r.threshold ?? 20), String(r.extra ?? ''), JSON.stringify(r.channels && r.channels.length ? r.channels : ['panel']), Number(r.silence ?? 15), r.enabled === false ? 0 : 1);
            return ok({ rule_id: id });
        }
        if (act === 'delete') {
            const r = store.meta.prepare('SELECT * FROM alert_rules WHERE id=?').get(String(a.id));
            if (!r)
                return err('not_found', '规则不存在');
            if (String(r.org_id) !== o)
                return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
            store.meta.prepare('DELETE FROM alert_rules WHERE id=?').run(String(a.id));
            return ok({ deleted: a.id });
        }
        return err('invalid_args', 'action 须为 list|save|delete');
    }));
    def('plugin_settings', '插件设置（action=get|set；默认值/保留策略/组织级配额/Webhook 重试/审计保留；出参 version/meta_db_path 等只读信息）', sObj({
        action: sEnum('动作', ['get', 'set']),
        apiTimeout: sNum('API 默认超时 ms'), apiRetries: sNum('API 默认重试'), apiStrategy: sEnum('API 默认策略', ['fixed', 'exp']),
        mcpRetries: sNum('MCP 默认重试'), logDays: sNum('日志保留天数（7/30/90/180）'), payloadDays: sNum('报文保留天数（3/7/14）'),
        org_quota_enabled: sBool('组织级全局每日配额开关（§15.1，默认关）'), org_quota_limit: sNum('组织内全部连接器合计每日上限（0=不限）'),
        quota_scope_api: sBool('配额计数覆盖 API 调用（默认 true）'), quota_scope_mcp: sBool('配额计数覆盖 MCP 调用（默认 true）'),
        webhook_max_retries: sNum('Webhook 重试次数（0–5，默认 3）'), webhook_backoff: sEnum('Webhook 退避策略', ['fixed', 'exp']),
        outbox_sent_days: sNum('outbox sent 行保留天数（3/7/14，0=不清理，默认 7）'), outbox_failed_days: sNum('outbox 非 sent 行保留天数（7/30/90，0=不清理，默认 30）'),
        audit_retention_days: sNum('审计保留天数（30/90/180/365，默认 90；合规留痕，调低前请确认合规要求）'),
    }, ['action']), a => {
        void DEFAULT_ORG;
        if (String(a.action ?? 'get') === 'set') {
            // R3/M4：值归一 + 白名单校验——布尔归一 '1'/'0'；数字字符串先数字化再过白名单；非法值拒绝而非落库
            const numV = (v) => (typeof v === 'number' ? v : (/^\d+$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN));
            const bool01 = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? '1' : '0');
            const bad = (k, v, rule) => {
                throw Object.assign(new Error(`设置项 ${k} 非法值：${JSON.stringify(v ?? null)}（要求 ${rule}）`), { code: 'invalid_args' });
            };
            const validators = {
                apiTimeout: v => { const n = Math.round(numV(v)); return Number.isFinite(n) && n >= 1000 && n <= 120000 ? String(n) : bad('apiTimeout', v, '1000–120000 整数 ms'); },
                apiRetries: v => { const n = Math.round(numV(v)); return Number.isFinite(n) && n >= 0 && n <= 5 ? String(n) : bad('apiRetries', v, '0–5 整数'); },
                apiStrategy: v => (v === 'fixed' || v === 'exp' ? String(v) : bad('apiStrategy', v, 'fixed|exp')),
                mcpRetries: v => { const n = Math.round(numV(v)); return Number.isFinite(n) && n >= 0 && n <= 5 ? String(n) : bad('mcpRetries', v, '0–5 整数'); },
                logDays: v => { const n = numV(v); return [7, 30, 90, 180].includes(n) ? String(n) : bad('logDays', v, '7|30|90|180'); },
                payloadDays: v => { const n = numV(v); return [3, 7, 14].includes(n) ? String(n) : bad('payloadDays', v, '3|7|14'); },
                org_quota_enabled: v => bool01(v),
                org_quota_limit: v => { const n = Math.round(numV(v)); return Number.isFinite(n) && n >= 0 ? String(n) : bad('org_quota_limit', v, '≥0 整数'); },
                quota_scope_api: v => bool01(v),
                quota_scope_mcp: v => bool01(v),
                webhook_max_retries: v => { const n = Math.round(numV(v)); return Number.isFinite(n) && n >= 0 && n <= 5 ? String(n) : bad('webhook_max_retries', v, '0–5 整数'); },
                webhook_backoff: v => (v === 'fixed' || v === 'exp' ? String(v) : bad('webhook_backoff', v, 'fixed|exp')),
                outbox_sent_days: v => { const n = numV(v); return [0, 3, 7, 14].includes(n) ? String(n) : bad('outbox_sent_days', v, '0|3|7|14（0=不清理）'); },
                outbox_failed_days: v => { const n = numV(v); return [0, 7, 30, 90].includes(n) ? String(n) : bad('outbox_failed_days', v, '0|7|30|90（0=不清理）'); },
                audit_retention_days: v => { const n = numV(v); return [30, 90, 180, 365].includes(n) ? String(n) : bad('audit_retention_days', v, '30|90|180|365'); },
            };
            try {
                // 两阶段：先全量校验，再统一写入（避免首个键生效、后续键非法导致的部分写入）
                const updates = [];
                for (const k of Object.keys(validators)) {
                    if (a[k] !== undefined)
                        updates.push([k, validators[k](a[k])]);
                }
                for (const [k, val] of updates)
                    store.setSetting(k, val);
            }
            catch (e) {
                if (e.code === 'invalid_args')
                    return err('invalid_args', e.message);
                throw e;
            }
            store.pruneExpired();
        }
        const settings = store.getSettings();
        return ok({ settings, orgs: orgList(store).map(o => ({ id: o.id, name: o.name, name_en: o.name_en, slug: o.slug, status: o.status, locked: Number(o.locked) === 1, created_at: o.created_at })),
            tables: tableCatalog(store), timezones: TZLIST,
            version: VERSION, tools: 39,
            meta_db_path: store.paths.metaDb, data_db_path: store.paths.dataDb, exports_dir: store.paths.exportsDir });
    });
    /* ---------- v0.2.0 目标表管理组（3） ---------- */
    def('target_table_list', '列出 data.db 目标表（表名/行数/列结构；不含插件内部表）', sObj({ ...ORG_PARAM() }), a => {
        void a;
        return ok({ tables: tableCatalog(store).map(tb => ({
                name: tb.name, label: tb.label, pk: tb.pk, fields: tb.fields,
                rows: store.data.prepare(`SELECT COUNT(*) AS n FROM "${tb.name}"`).get().n,
            })) });
    });
    def('target_table_save', '新建目标表（表名+列定义；列名/表名走标识符白名单；已存在且列兼容时幂等返回）', sObj({
        ...ORG_PARAM(), table: sStr('表名（标识符）'),
        columns: sArr(sObj({ name: sStr('列名（标识符）'), type: sEnum('类型', ['字符串', '数字', '日期时间', '布尔']) }, ['name', 'type']), '列定义'),
        match_key: sStr('主键/匹配键（可选，建 UNIQUE 索引）'),
    }, ['table', 'columns']), a => {
        const table = String(a.table ?? '');
        const cols = (Array.isArray(a.columns) ? a.columns : []);
        const matchKey = String(a.match_key ?? '');
        try {
            store.ensureDataTable(table, cols.map(c => ({ name: String(c.name), type: String(c.type ?? '字符串') })), matchKey);
        }
        catch (e) {
            return err('invalid_identifier', String(e.message ?? e));
        }
        return ok({ table, columns: cols.length, match_key: matchKey || null,
            rows: store.data.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n });
    });
    def('target_table_delete', '删除空目标表（非空拒绝；破坏性操作，模型面须先经宿主 ask_user_question 确认）', sObj({
        ...ORG_PARAM(), table: sStr('表名'), force: sBool('强制删除非空表（仅面板确认流使用）'),
    }, ['table']), a => {
        const table = String(a.table ?? '');
        // M7：标识符白名单
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table))
            return err('invalid_identifier', '表名非法：' + JSON.stringify(table));
        try {
            const n = store.data.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n;
            if (n > 0 && !a.force)
                return err('not_empty', `表 ${table} 含 ${n} 行数据，拒绝删除（force=true 仅限面板确认流）`);
            store.data.exec(`DROP TABLE IF EXISTS "${table}"`);
            return ok({ deleted: table, rows_dropped: n });
        }
        catch (e) {
            return err('invalid_identifier', String(e.message ?? e));
        }
    });
    /* ---------- v0.2.0 告警渠道组（1） ---------- */
    def('alert_channels', '告警通知渠道管理（action=list|save|delete|test|redeliver；Webhook/SMTP；密钥只存本机 meta.db 并脱敏出参）', sObj({
        ...ORG_PARAM(), action: sEnum('动作', ['list', 'save', 'delete', 'test', 'redeliver']),
        channel: sObj({
            id: sStr('渠道 id（更新必传）'), type: sEnum('类型', ['webhook', 'smtp']), name: sStr('名称'),
            url: sStr('Webhook URL'), secret_header_name: sStr('密钥头名（可选）'), secret_header_value: sStr('密钥头值（留空/••••=不修改）'),
            host: sStr('SMTP host'), port: sNum('SMTP port（默认 25；TLS 加密建议 465）'), username: sStr('SMTP 用户名'), password: sStr('SMTP 密码（留空/••••=不修改）'),
            encryption: sEnum('SMTP 加密（§15.3-3）', ['none', 'starttls', 'tls']), auth_method: sEnum('SMTP 认证方式', ['plain', 'login', 'none']),
            from: sStr('发件人地址'), to: sStr('收件人（逗号分隔）'), enabled: sBool('启用'),
        }, [], 'save/test 专用：webhook 用 url+secret_header_*；smtp 用 host/port/encryption/auth_method/username/password/from/to'),
        id: sStr('渠道 id（delete/redeliver）'), outbox_id: sStr('redeliver：待重试记录 id'),
    }, ['action']), a => withOrg(a, async (o) => {
        const act = String(a.action ?? 'list');
        const maskCh = (c) => {
            const cfg = JSON.parse(String(c.config ?? '{}'));
            if (cfg.secret_header_value)
                cfg.secret_header_value = '••••';
            if (cfg.password)
                cfg.password = '••••';
            return { id: c.id, org_id: c.org_id, type: c.type, name: c.name, config: cfg, enabled: Number(c.enabled) === 1, created_at: c.created_at };
        };
        if (act === 'list') {
            const channels = store.meta.prepare('SELECT * FROM channels WHERE org_id=? ORDER BY created_at').all(o).map(maskCh);
            const outbox = store.meta.prepare('SELECT * FROM channel_outbox WHERE org_id=? ORDER BY ts DESC LIMIT 20').all(o)
                .map(x => ({ id: x.id, ts: x.ts, channel_id: x.channel_id, rule: x.rule, ticket: x.ticket, status: x.status, attempts: x.attempts, error: x.error,
                payload: x.payload ? x.payload.slice(0, 160) : '' }));
            return ok({ channels, outbox });
        }
        if (act === 'save' || act === 'test') {
            const payload = (a.channel ?? {});
            const type = String(payload.type ?? 'webhook');
            if (!['webhook', 'smtp'].includes(type))
                return err('invalid_args', 'type 须为 webhook|smtp');
            let id = String(payload.id ?? '');
            let base = {};
            if (id) {
                const exist = store.meta.prepare('SELECT * FROM channels WHERE id=?').get(id);
                if (!exist)
                    return err('not_found', '渠道不存在');
                if (String(exist.org_id) !== o)
                    return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
                base = JSON.parse(String(exist.config ?? '{}'));
            }
            const merge = (k, secret = false) => {
                const v = payload[k];
                if (v !== undefined && v !== '' && v !== '••••')
                    base[k] = v;
                // L2: 新建时无值不写入该键（不存 '••••' 字面）
            };
            if (type === 'webhook') {
                merge('url');
                merge('secret_header_name');
                merge('secret_header_value', true);
                if (!base.url)
                    return err('invalid_args', 'Webhook URL 必填');
            }
            else {
                ['host', 'username', 'from', 'to'].forEach(k => merge(k));
                merge('password', true);
                base.port = Number(payload.port ?? base.port ?? 25);
                if (!base.host || !base.from || !base.to)
                    return err('invalid_args', 'SMTP host/from/to 必填');
                // v0.3.0 §15.3-3：加密/认证方式（非密钥配置，缺省保留旧值/明文+PLAIN）
                base.encryption = ['starttls', 'tls'].includes(String(payload.encryption)) ? String(payload.encryption) : (payload.encryption === 'none' ? 'none' : String(base.encryption ?? 'none'));
                base.auth_method = ['login', 'none'].includes(String(payload.auth_method)) ? String(payload.auth_method) : (payload.auth_method === 'plain' ? 'plain' : String(base.auth_method ?? 'plain'));
            }
            // R3/N2a：入库前 CRLF 注入校验（外发字段含换行即拒绝；历史脏数据再次保存同样被拦）
            const crlfField = ['url', 'secret_header_name', 'secret_header_value', 'host', 'username', 'from', 'to']
                .find(k => typeof base[k] === 'string' && /[\r\n]/.test(base[k]));
            if (crlfField)
                return err('invalid_args', `渠道字段 ${crlfField} 含换行符（CRLF 注入拒绝）`);
            if (!id) {
                id = 'ch-' + Date.now().toString(36);
                store.meta.prepare('INSERT INTO channels(id,org_id,type,name,config,enabled,created_at) VALUES(?,?,?,?,?,1,?)')
                    .run(id, o, type, String(payload.name ?? (type === 'webhook' ? 'Webhook 渠道' : 'SMTP 渠道')), JSON.stringify(base), Date.now());
            }
            else {
                if (payload.name !== undefined) {
                    // L2：enabled 仅在显式传入时才更新（缺省保留旧值）
                    if (payload.enabled !== undefined) {
                        store.meta.prepare('UPDATE channels SET name=?, config=?, enabled=? WHERE id=?')
                            .run(String(payload.name ?? ''), JSON.stringify(base), payload.enabled ? 1 : 0, id);
                    }
                    else {
                        store.meta.prepare('UPDATE channels SET name=?, config=? WHERE id=?')
                            .run(String(payload.name ?? ''), JSON.stringify(base), id);
                    }
                }
                else {
                    store.meta.prepare('UPDATE channels SET config=? WHERE id=?').run(JSON.stringify(base), id);
                }
            }
            if (act === 'test') {
                // v0.2.0：连通性测试=真实发送测试消息（有界 ≤30s）
                return await testChannelDelivery(store, o, id, JSON.stringify({ text: 'M10 AI Connector 渠道连通性测试', ts: Date.now(), test: true }));
            }
            return ok({ channel_id: id });
        }
        if (act === 'delete') {
            const exist = store.meta.prepare('SELECT * FROM channels WHERE id=?').get(String(a.id));
            if (!exist)
                return err('not_found', '渠道不存在');
            if (String(exist.org_id) !== o)
                return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
            store.meta.prepare('DELETE FROM channels WHERE id=?').run(String(a.id));
            // §15.3-1：删除后 outbox 关联未终态行保留并标 failed（error 注明「渠道已删除」，不可再投）
            const marked = store.meta.prepare("UPDATE channel_outbox SET status='failed', error='渠道已删除' WHERE channel_id=? AND status IN ('pending','delivering')").run(String(a.id)).changes;
            return ok({ deleted: a.id, outbox_marked_failed: marked });
        }
        if (act === 'redeliver') {
            const row = store.meta.prepare('SELECT * FROM channel_outbox WHERE id=?').get(String(a.outbox_id));
            if (!row)
                return err('not_found', '待重试记录不存在');
            if (String(row.org_id) !== o)
                return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
            import("./execute.js").then(m => m.deliverOutbox(store, String(a.outbox_id))).catch(function () { });
            return ok({ redeliver: a.outbox_id, note: '已受理重试（pending/failed 立即投递；滞留 delivering 超 2 分钟自动恢复重投），稍后经 list 查看状态' });
        }
        return err('invalid_args', 'action 须为 list|save|delete|test|redeliver');
    }));
    /* ---------- v0.2.0 宿主对账（1） ---------- */
    def('schedule_reconcile', '宿主定时绑定对账：传入宿主 schedule_list 返回的 ScheduleId 清单，比对本地已绑定任务；发现绑定丢失可标记并生成待处理工单', sObj({
        ...ORG_PARAM(), host_schedules: sArr(sStr('宿主 ScheduleId'), '宿主 schedule_list 出参中的 id 清单'),
        generate_ticket: sBool('为绑定丢失任务生成待处理工单'),
    }, ['host_schedules']), a => withOrg(a, o => {
        const hostIds = (Array.isArray(a.host_schedules) ? a.host_schedules : []).map(String);
        const hostSet = new Set(hostIds);
        const bound = store.meta.prepare("SELECT * FROM tasks WHERE org_id=? AND enabled=1 AND host_schedule_id<>''").all(o)
            .map(t => ({ task_id: String(t.id), name: String(t.name), host_schedule_id: String(t.host_schedule_id) }));
        const lost = bound.filter(t => !hostSet.has(t.host_schedule_id));
        for (const t of lost)
            store.meta.prepare('UPDATE tasks SET bind_lost=1 WHERE id=?').run(t.task_id);
        for (const t of bound)
            if (!lost.includes(t))
                store.meta.prepare('UPDATE tasks SET bind_lost=0 WHERE id=?').run(t.task_id);
        const tickets = [];
        if (a.generate_ticket) {
            for (const t of lost) {
                // M1：幂等——检查是否已有同 task_id 的 pending/processing 绑定丢失工单
                // R3：task_id 存于 iface 列（INSERT 中 connector_id 为 '—'），查询列必须对位 iface=?
                const existing = store.meta.prepare(`SELECT id FROM tickets WHERE org_id=? AND iface=? AND category='绑定丢失' AND status IN ('pending','processing') LIMIT 1`)
                    .get(o, t.task_id);
                if (existing) {
                    tickets.push(String(existing.id));
                    continue;
                }
                // C2：对账开单复用按日计数器（与自动开单同序列，消除 UNIQUE 冲突）
                const ts = Date.now();
                const dk = new Date(ts).toISOString().slice(0, 10).replace(/-/g, '');
                const tid = 'EX-' + dk + '-' + pad(store.nextCounter('tk_' + dk), 3);
                store.meta.prepare(`INSERT INTO tickets(id,org_id,category,level,status,connector_id,iface,type,summary,error_full,first,last,count,assignee,note,related_logs,retries,history)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
                    .run(tid, o, '绑定丢失', 'high', 'pending', '—', t.task_id, 'SCHEDULE', `任务 ${t.task_id}（${t.name}）的宿主定时 ${t.host_schedule_id} 已丢失，采集将停摆`, `宿主 schedule_list 中不存在 ${t.host_schedule_id}。可能原因：会话归档删除定时（任务须在常驻会话创建）。修复：重新 task_create 出参 → schedule_create → task_update 回填。`, ts, ts, 1, '', '', '[]', '[]', JSON.stringify([{ time: ts, actor: '系统', action: '创建工单', note: '绑定对账自动开单' }]));
                tickets.push(tid);
            }
        }
        return ok({ bound: bound.length, lost, tickets, bind_lost_marked: lost.length,
            note: '任务须在常驻工作会话中创建：投递回到创建会话，会话归档会删除其定时任务' });
    }));
    /* ---------- 内部 op（不进 tools/list；仅面板同源路由白名单可用，范式 LOCAL_OPS 先例） ---------- */
    def('dashboard_stats', '面板聚合出参（P1 统计/趋势/健康/最近异常/告警事件/配额用量/组织清单；只读聚合，模型可用于巡检简报）', sObj({
        ...ORG_PARAM(), tz: sStr('显示时区 IANA（默认 Asia/Shanghai）'),
    }), a => {
        const o = org(a);
        const tz = resolveIanaTz(String(a.tz ?? 'Asia/Shanghai'));
        const now = Date.now();
        const dayStart = zonedDayStart(now, tz);
        const today = store.meta.prepare('SELECT * FROM call_logs WHERE org_id=? AND ts>=? ORDER BY ts').all(o, dayStart);
        const stat = { total: today.length, ok: 0, fail: 0, rej: 0, api: 0, mcp: 0, durSum: 0 };
        for (const l of today) {
            if (l.status === 'success') {
                stat.ok++;
                stat.durSum += Number(l.duration);
            }
            else if (l.status === 'fail')
                stat.fail++;
            else
                stat.rej++;
            if (l.type === 'API')
                stat.api++;
            else
                stat.mcp++;
        }
        const yesterdayFrom = dayStart - 86400000;
        const yesterdaySame = yesterdayFrom + (now - dayStart);
        const yN = store.meta.prepare('SELECT COUNT(*) AS n FROM call_logs WHERE org_id=? AND ts>=? AND ts<=?').get(o, yesterdayFrom, yesterdaySame).n;
        const counts = (sql, ...v) => store.meta.prepare(sql).get(...v).n;
        // v0.3.0 §15.1：成功率分母不含 rejected（rejected=未发起实际请求，配额/停用同语义）
        const realCalls = stat.ok + stat.fail;
        const stats = {
            total: stat.total, ok: stat.ok, fail: stat.fail, rej: stat.rej, api: stat.api, mcp: stat.mcp,
            rate: realCalls ? +(stat.ok / realCalls * 100).toFixed(2) : 100,
            avgDur: stat.ok ? Math.round(stat.durSum / stat.ok) : 0,
            pending: counts("SELECT COUNT(*) AS n FROM tickets WHERE org_id=? AND status='pending'", o),
            processing: counts("SELECT COUNT(*) AS n FROM tickets WHERE org_id=? AND status='processing'", o),
            newToday: counts('SELECT COUNT(*) AS n FROM tickets WHERE org_id=? AND first>=?', o, dayStart),
            apiEnabled: counts("SELECT COUNT(*) AS n FROM connectors WHERE org_id=? AND kind='API' AND enabled=1", o),
            mcpEnabled: counts("SELECT COUNT(*) AS n FROM connectors WHERE org_id=? AND kind='MCP' AND enabled=1", o),
            unboundTasks: counts("SELECT COUNT(*) AS n FROM tasks WHERE org_id=? AND enabled=1 AND (host_schedule_id='' OR bind_lost=1)", o),
            yesterdaySame: yN,
        };
        const bucketStats = (buckets) => buckets.map(b => {
            const rows = store.meta.prepare('SELECT status, COUNT(*) AS n FROM call_logs WHERE org_id=? AND ts>=? AND ts<? GROUP BY status').all(o, b.from, b.to);
            const agg = { ok: 0, fail: 0, rej: 0 };
            for (const r of rows) {
                if (r.status === 'success')
                    agg.ok += r.n;
                else if (r.status === 'fail')
                    agg.fail += r.n;
                else
                    agg.rej += r.n;
            }
            return { label: b.label, ...agg };
        });
        const health = store.meta.prepare('SELECT * FROM connectors WHERE org_id=? ORDER BY kind, name').all(o)
            .map(c => {
            const tl = store.meta.prepare('SELECT status, COUNT(*) AS n FROM call_logs WHERE org_id=? AND connector_id=? AND ts>=? GROUP BY status').all(o, String(c.id), dayStart);
            let n = 0, okN = 0, rejN = 0;
            for (const r of tl) {
                n += r.n;
                if (r.status === 'success')
                    okN += r.n;
                else if (r.status === 'rejected')
                    rejN += r.n;
            }
            const bad = counts("SELECT COUNT(*) AS n FROM tickets WHERE org_id=? AND connector_id=? AND status IN ('pending','processing')", o, String(c.id));
            // R3 顺手：健康行成功率分母剔除 rejected（与 P1 顶部成功率同口径）
            const realN = n - rejN;
            return { id: c.id, kind: c.kind, name: c.name, desc: c.desc, enabled: Number(c.enabled) === 1,
                today: n, rate: realN ? +(okN / realN * 100).toFixed(1) : null, abnormal: bad > 0 };
        })
            .sort((x, y) => (y.abnormal ? 1 : 0) - (x.abnormal ? 1 : 0) || y.today - x.today)
            .filter(h => h.enabled || h.today > 0);
        const recent = store.meta.prepare("SELECT * FROM tickets WHERE org_id=? AND status IN ('pending','processing') ORDER BY last DESC LIMIT 5").all(o)
            .map(rowToTicket);
        const alerts = store.meta.prepare('SELECT * FROM alert_events WHERE org_id=? ORDER BY ts DESC LIMIT 5').all(o)
            .map(e => ({ time: e.ts, rule: e.rule, desc: e.desc, ticket: e.ticket }));
        // v0.3.0 §15.1：quota 聚合（P1 健康行尾用量徽标 + P6 组织级卡数据源）；R3/M2：used 含每次实际请求（COUNT+SUM(retries)）
        const s = store.getSettings();
        const usedRow = (cid, from) => (cid
            ? store.meta.prepare("SELECT COUNT(*) AS n, IFNULL(SUM(retries),0) AS r FROM call_logs WHERE org_id=? AND connector_id=? AND ts>=? AND status!='rejected'").get(o, cid, from)
            : store.meta.prepare("SELECT COUNT(*) AS n, IFNULL(SUM(retries),0) AS r FROM call_logs WHERE org_id=? AND ts>=? AND status!='rejected'").get(o, from));
        const orgB = quotaWindowBounds('day', now);
        const orgUsedRow = usedRow(null, orgB.from);
        const orgQuota = {
            enabled: Number(s.org_quota_enabled ?? 0) === 1,
            limit: Number(s.org_quota_limit ?? 0),
            used: Number(orgUsedRow.n) + Number(orgUsedRow.r ?? 0),
            reset_at: orgB.resetAt,
        };
        const quotaConns = store.meta.prepare('SELECT id,name,kind,quota_enabled,quota_limit,quota_window FROM connectors WHERE org_id=? AND quota_enabled=1 AND quota_limit>0').all(o)
            .map(c => {
            const w = String(c.quota_window ?? 'day') === 'hour' ? 'hour' : 'day';
            const b = quotaWindowBounds(w, now);
            const uRow = usedRow(String(c.id), b.from);
            const used = Number(uRow.n) + Number(uRow.r ?? 0);
            const limit = Number(c.quota_limit ?? 0);
            return { connector_id: c.id, name: c.name, kind: c.kind, limit, window: w, used, reset_at: b.resetAt, percent: limit ? Math.min(100, Math.round(used / limit * 100)) : 0 };
        });
        return ok({ stats, tz, tz_offset: tzOffsetLabel(now, tz), now, day_start: dayStart,
            trend24h: bucketStats(hourlyBuckets(dayStart, now, tz)), trend7d: bucketStats(dailyBuckets(now, tz, 7)),
            health, recent_exceptions: recent, alerts, tables: tableCatalog(store), timezones: TZLIST,
            quota: { org: orgQuota, connectors: quotaConns },
            orgs: orgList(store).map(x => ({ id: x.id, name: x.name, name_en: x.name_en, slug: x.slug, status: x.status, locked: Number(x.locked) === 1, created_at: x.created_at })),
            version: VERSION, tools: 39, meta_db_path: store.paths.metaDb, data_db_path: store.paths.dataDb, exports_dir: store.paths.exportsDir,
            settings: store.getSettings() });
    }); // R5：internal op 转正——宿主 0.3.0 按 tools/list 网关校验，internal 面板 op 不可达；dashboard_stats 只读聚合转模型可见
    /* ---------- 组织管理（P6；经内部 op 由面板使用，同 route-only 先例） ---------- */
    def('org_admin', '组织管理（list|create|update|disable|enable|delete；org_default 锁定；仅空组织可删；删除/停用等破坏性动作须先经宿主 ask_user_question 确认）', sObj({
        ...ORG_PARAM(), action: sEnum('动作', ['list', 'create', 'update', 'disable', 'enable', 'delete']),
        org: sObj({ id: sStr('组织 id'), name: sStr('名称'), name_en: sStr('英文名'), slug: sStr('slug（唯一，创建后不可改）'), enabled: sBool('启用') }, [], 'create/update 载荷'),
        id: sStr('目标组织 id（disable/enable/delete/update）'),
    }, ['action']), a => {
        const cur = org(a);
        const act = String(a.action ?? 'list');
        if (act === 'list')
            return ok({ orgs: orgList(store).map(o => ({ id: o.id, name: o.name, name_en: o.name_en, slug: o.slug, status: o.status, locked: Number(o.locked) === 1, created_at: o.created_at,
                    connectors: store.meta.prepare('SELECT COUNT(*) AS n FROM connectors WHERE org_id=?').get(String(o.id)).n })) });
        if (act === 'create') {
            const payload = (a.org ?? {});
            const name = String(payload.name ?? '').trim();
            const slug = String(payload.slug ?? '').trim();
            if (!name)
                return err('invalid_args', '组织名称必填');
            if (!/^[a-z][a-z0-9-]{1,31}$/.test(slug))
                return err('invalid_args', 'slug 须为 2–32 位小写字母/数字/连字符，字母开头');
            if (orgList(store).some(x => x.slug === slug))
                return err('duplicate', 'slug 已存在（唯一）');
            const id = 'org_' + Date.now().toString(36);
            store.meta.prepare('INSERT INTO orgs(id,name,name_en,slug,status,locked,created_at) VALUES(?,?,?,?,?,0,?)')
                .run(id, name, String(payload.name_en ?? ''), slug, payload.enabled === true ? 'enabled' : 'disabled', Date.now());
            return ok({ org_id: id });
        }
        const id = String(a.id ?? a.org?.id ?? '');
        const target = store.meta.prepare('SELECT * FROM orgs WHERE id=?').get(id);
        if (!target)
            return err('not_found', '组织不存在');
        if (Number(target.locked) === 1 || id === DEFAULT_ORG)
            return err('locked', '默认组织不可停用/删除');
        if (act === 'update') {
            const payload = (a.org ?? {});
            if (payload.name !== undefined) {
                const nameEn = payload.name_en !== undefined ? String(payload.name_en) : String(target.name_en ?? '');
                store.meta.prepare('UPDATE orgs SET name=?, name_en=? WHERE id=?').run(String(payload.name), nameEn, id);
            }
            return ok({ org_id: id });
        }
        if (act === 'disable' || act === 'enable') {
            const nConn = countsConn(id);
            void nConn;
            store.meta.prepare('UPDATE orgs SET status=? WHERE id=?').run(act === 'enable' ? 'enabled' : 'disabled', id);
            return ok({ org_id: id, status: act === 'enable' ? 'enabled' : 'disabled' });
        }
        if (act === 'delete') {
            const nConn = countsConn(id);
            const nLogs = store.meta.prepare('SELECT COUNT(*) AS n FROM call_logs WHERE org_id=?').get(id).n;
            const nTasks = store.meta.prepare('SELECT COUNT(*) AS n FROM tasks WHERE org_id=?').get(id).n;
            const nTk = store.meta.prepare('SELECT COUNT(*) AS n FROM tickets WHERE org_id=?').get(id).n;
            if (nConn || nLogs || nTasks || nTk)
                return err('not_empty', `非空组织不可删除：含 ${nConn} 连接器、${nLogs} 日志、${nTasks} 任务、${nTk} 工单`);
            store.meta.prepare('DELETE FROM orgs WHERE id=?').run(id);
            return ok({ deleted: id });
        }
        return err('invalid_args', '未知 action');
        function countsConn(oid) { return store.meta.prepare('SELECT COUNT(*) AS n FROM connectors WHERE org_id=?').get(oid).n; }
    }); // R5：org_admin 转正（宿主网关同上）；破坏性动作（delete/disable）沿用 preset 确认纪律
    void pickPath;
    /* ══════════ v0.3.0 §15.2 操作审计 ══════════
       事件范围：配置变更类（连接器/端点/工具映射/任务/渠道/规则/组织增删改与启停、目标表删除、设置修改、force 类）；
       仅记录成功变更；调用数据流由 call_logs 承载（call_start 不审计）。actor 如实标注：面板=账号 name（glue 注入）、命令/工具=model。 */
    const AUDIT_SECRET_FIELD = /^(token|password|keyValue|clientSecret|secret_header_value|secret)$/i;
    const clipV = (v) => {
        if (v === undefined || v === null)
            return '—';
        const s = typeof v === 'string' ? v : JSON.stringify(v);
        return s.length > 60 ? s.slice(0, 57) + '…' : s;
    };
    /** diff 构造：patch 键（嵌套 payload 一层展平为 `endpoint.name` 形式）；密钥类字段只记「已修改」，永不落明文 */
    function buildAuditDiff(before, patch) {
        const flat = [];
        for (const [k, v] of Object.entries(patch)) {
            if (v === undefined || k === 'org_id')
                continue;
            if (v && typeof v === 'object' && !Array.isArray(v)) {
                for (const [k2, v2] of Object.entries(v))
                    if (v2 !== undefined)
                        flat.push([`${k}.${k2}`, v2]);
            }
            else
                flat.push([k, v]);
        }
        return flat.map(([k, v]) => {
            const leaf = k.split('.').pop() ?? k;
            if (AUDIT_SECRET_FIELD.test(leaf) || k === 'auth_cfg' || k === 'env' || k === 'headers')
                return [k, '已修改'];
            const bv = before ? before[leaf] : undefined;
            return [k, [clipV(bv), clipV(v)]];
        });
    }
    const rowById = (table, id) => id ? store.meta.prepare(`SELECT * FROM ${table} WHERE id=?`).get(String(id)) ?? null : null;
    /** 更新类 op 的 before 快照（diff 前→后） */
    const AUDIT_BEFORE = {
        api_update: a => rowById('connectors', a.id),
        mcp_update: a => rowById('connectors', a.id),
        task_update: a => rowById('tasks', a.id),
        plugin_settings: () => store.getSettings(),
        endpoint_save: a => rowById('endpoints', a.endpoint?.id),
        mcp_tool_map: a => store.meta.prepare('SELECT * FROM tool_maps WHERE connector_id=? AND name=?').get(String(a.id), String(a.tool)) ?? null,
        alert_rules: a => rowById('alert_rules', a.rule?.id),
        alert_channels: a => (a.action === 'save' && a.channel?.id) ? rowById('channels', a.channel.id) : null,
        org_admin: a => ['update', 'enable', 'disable'].includes(String(a.action)) ? rowById('orgs', a.id) : null,
    };
    const connEnabledOnly = (a) => Object.keys(a).every(k => ['org_id', 'id', 'enabled', '__m10_audit'].includes(k));
    const AUDIT_BUILD = {
        api_create: (a, r) => ({ org_id: '', object_type: 'connector', object_id: String(r.id ?? ''), action: 'create', summary: `新建 API 连接器 ${a.name ?? ''}`, patch: {} }),
        api_update: a => ({ org_id: '', object_type: 'connector', object_id: String(a.id ?? ''), action: connEnabledOnly(a) ? (a.enabled ? 'enable' : 'disable') : 'update', summary: `更新 API 连接器 ${a.id}${a.name ? '（' + a.name + '）' : ''}`, patch: a }),
        api_delete: a => ({ org_id: '', object_type: 'connector', object_id: String(a.id ?? ''), action: 'delete', summary: `删除 API 连接器 ${a.id}`, patch: {} }),
        endpoint_save: (a, r) => { const ep = (a.endpoint ?? {}); return { org_id: '', object_type: 'endpoint', object_id: String(r.endpoint_id ?? ep.id ?? ''), action: ep.id ? 'update' : 'create', summary: `${ep.id ? '更新' : '新建'}端点 ${ep.name ?? ''}`, patch: ep }; },
        endpoint_delete: a => ({ org_id: '', object_type: 'endpoint', object_id: String(a.endpoint_id ?? ''), action: 'delete', summary: `删除端点 ${a.endpoint_id ?? ''}`, patch: {} }),
        mcp_create: (a, r) => ({ org_id: '', object_type: 'connector', object_id: String(r.id ?? ''), action: 'create', summary: `新建 MCP Server ${a.name ?? ''}`, patch: {} }),
        mcp_update: a => ({ org_id: '', object_type: 'connector', object_id: String(a.id ?? ''), action: connEnabledOnly(a) ? (a.enabled ? 'enable' : 'disable') : 'update', summary: `更新 MCP Server ${a.id}${a.name ? '（' + a.name + '）' : ''}`, patch: a }),
        mcp_delete: a => ({ org_id: '', object_type: 'connector', object_id: String(a.id ?? ''), action: 'delete', summary: `删除 MCP Server ${a.id}`, patch: {} }),
        mcp_tool_map: a => ({ org_id: '', object_type: 'tool_map', object_id: `${a.id}/${a.tool}`, action: 'update', summary: `更新工具映射 ${a.tool}`, patch: a }),
        task_create: (a, r) => ({ org_id: '', object_type: 'task', object_id: String(r.task?.task_id ?? ''), action: 'create', summary: `新建采集任务 ${a.name ?? ''}`, patch: {} }),
        task_update: a => ({ org_id: '', object_type: 'task', object_id: String(a.id ?? ''), action: connEnabledOnly(a) ? (a.enabled ? 'enable' : 'disable') : 'update', summary: `更新采集任务 ${a.id}${a.name ? '（' + a.name + '）' : ''}`, patch: a }),
        task_delete: a => ({ org_id: '', object_type: 'task', object_id: String(a.id ?? ''), action: 'delete', summary: `删除采集任务 ${a.id}`, patch: {} }),
        alert_rules: (a, r) => {
            if (String(a.action ?? 'save') === 'delete')
                return { org_id: '', object_type: 'rule', object_id: String(a.id ?? ''), action: 'delete', summary: `删除告警规则 ${a.id ?? ''}`, patch: {} };
            const rule = (a.rule ?? {});
            return { org_id: '', object_type: 'rule', object_id: String(r.rule_id ?? rule.id ?? rule.name ?? ''), action: rule.id ? 'update' : 'create', summary: `${rule.id ? '更新' : '新建'}告警规则 ${rule.name ?? ''}`, patch: rule };
        },
        org_admin: (a, r) => {
            const act = String(a.action ?? 'list');
            if (act === 'create')
                return { org_id: '', object_type: 'org', object_id: String(r.id ?? ''), action: 'create', summary: `新建组织 ${a.org?.name ?? ''}`, patch: {} };
            if (act === 'update')
                return { org_id: '', object_type: 'org', object_id: String(a.id ?? ''), action: 'update', summary: `更新组织 ${a.id}`, patch: (a.org ?? {}) };
            if (act === 'enable' || act === 'disable')
                return { org_id: '', object_type: 'org', object_id: String(a.id ?? ''), action: act, summary: `${act === 'enable' ? '启用' : '停用'}组织 ${a.id}`, patch: {} };
            if (act === 'delete')
                return { org_id: '', object_type: 'org', object_id: String(a.id ?? ''), action: 'delete', summary: `删除组织 ${a.id}`, patch: {} };
            return null;
        },
        target_table_delete: a => ({ org_id: '', object_type: 'target_table', object_id: String(a.table ?? ''), action: 'delete', summary: `删除目标表 ${a.table ?? ''}${a.force ? '（force）' : ''}`, patch: {} }),
        alert_channels: (a, r) => {
            const act = String(a.action ?? 'list');
            if (act === 'save') {
                const ch = (a.channel ?? {});
                return { org_id: '', object_type: 'channel', object_id: String(r.channel_id ?? ch.id ?? ''), action: ch.id ? 'update' : 'create', summary: `${ch.id ? '更新' : '新建'}告警渠道 ${ch.name ?? ''}（${ch.type ?? 'webhook'}）`, patch: ch };
            }
            if (act === 'delete')
                return { org_id: '', object_type: 'channel', object_id: String(a.id ?? ''), action: 'delete', summary: `删除告警渠道 ${a.id ?? ''}（outbox 未终态行已标 failed）`, patch: {} };
            if (act === 'redeliver')
                return { org_id: '', object_type: 'channel', object_id: String(a.outbox_id ?? ''), action: 'redeliver', summary: `重新投递 outbox ${a.outbox_id ?? ''}`, patch: {} };
            return null;
        },
        schedule_reconcile: (a, r) => (Number(r.bind_lost_marked ?? 0) > 0
            ? { org_id: '', object_type: 'task', object_id: 'reconcile', action: 'reconcile', summary: `宿主定时对账：丢失 ${r.bind_lost_marked}，工单 ${(r.tickets ?? []).length}`, patch: {} }
            : null),
        plugin_settings: a => {
            const patch = {};
            for (const [k, v] of Object.entries(a))
                if (k !== 'action' && k !== 'org_id' && v !== undefined)
                    patch[k] = v;
            return { org_id: '*', object_type: 'setting', object_id: 'plugin_settings', action: 'update', summary: `修改插件设置：${Object.keys(patch).join(', ')}`, patch };
        },
        exception_retry: a => (a.allow_disabled ? { org_id: '', object_type: 'ticket', object_id: String(a.id ?? ''), action: 'force_retry', summary: `停用连接器重试放行：工单 ${a.id ?? ''}`, patch: {} } : null),
    };
    function readAuditMarker(args) {
        const m = args['__m10_audit'];
        if (m && typeof m === 'object') {
            const src = String(m.source ?? 'tool');
            return { source: ['panel', 'command', 'tool'].includes(src) ? src : 'tool', actor: String(m.actor ?? 'model').slice(0, 80) };
        }
        return { source: 'tool', actor: 'model' }; // 外部 stdio server 拿不到会话身份，不臆造（§15.2）
    }
    function writeAudit(spec, marker, before, orgSnap) {
        const ts = Date.now();
        const dk = dayKey(ts);
        const id = 'AUD-' + dk + '-' + pad(store.nextCounter('aud_' + dk), 6);
        // R3 顺手：org 归属用 dispatch 入口的 org 快照（spec.org_id 显式优先；消除闭包 orgCurrent 的跨 op 陈旧值）
        store.meta.prepare('INSERT INTO audit_log(id,ts,org_id,source,actor,object_type,object_id,action,summary,diff) VALUES(?,?,?,?,?,?,?,?,?,?)')
            .run(id, ts, spec.org_id || orgSnap, marker.source, marker.actor, spec.object_type, String(spec.object_id).slice(0, 120), spec.action, String(spec.summary).slice(0, 200), JSON.stringify(buildAuditDiff(before, spec.patch)));
    }
    /* ---------- v0.3.0 审计检索（1，只读不进 WRITE_OPS） ---------- */
    def('audit_list', '操作审计检索（只读；筛选组织/时间范围/来源/对象类型/动作/关键词；分页 page_size≤50；出参形状同 list_logs）', sObj({
        ...ORG_PARAM(), from: sNum('起始时间戳 ms'), to: sNum('结束时间戳 ms'),
        source: sEnum('来源', ['panel', 'command', 'tool']),
        object_type: sStr('对象类型（connector/endpoint/task/tool_map/channel/rule/org/target_table/setting/ticket）'),
        action: sStr('动作（create/update/delete/enable/disable/force_retry/redeliver/reconcile）'),
        keyword: sStr('关键词（对象 id/摘要/操作者）'), page: sNum('页码（默认 1）'), page_size: sNum('每页（默认 20，上限 50）'),
        tz: sStr('显示时区（IANA，默认 UTC）'),
    }), a => withOrg(a, o => {
        const from = a.from != null ? Number(a.from) : 0;
        const to = a.to != null ? Number(a.to) : Number.MAX_SAFE_INTEGER;
        const page = Math.max(1, Number(a.page ?? 1));
        const size = Math.min(50, Math.max(1, Number(a.page_size ?? 20)));
        const kw = String(a.keyword ?? '').toLowerCase();
        // 插件级设置变更记 org_id='*'，对全部组织可见（§15.2）
        const rows = store.meta.prepare("SELECT * FROM audit_log WHERE org_id IN (?, '*') AND ts>=? AND ts<=? ORDER BY ts DESC").all(o, from, to)
            .filter(r => (!a.source || String(r.source) === a.source)
            && (!a.object_type || String(r.object_type) === a.object_type)
            && (!a.action || String(r.action) === a.action)
            && (!kw || `${r.object_id}${r.summary}${r.actor}`.toLowerCase().includes(kw)));
        const tz = resolveIanaTz(String(a.tz ?? 'UTC'));
        return ok({ items: rows.slice((page - 1) * size, page * size).map(r => ({
                id: r.id, ts: r.ts, ts_display: fmtTs(Number(r.ts), tz), org_id: r.org_id, source: r.source, actor: r.actor,
                object_type: r.object_type, object_id: r.object_id, action: r.action, summary: r.summary,
                diff: JSON.parse(String(r.diff ?? '[]')),
                orgId: r.org_id, objectType: r.object_type, objectId: r.object_id,
            })), total: rows.length, page, page_size: size });
    }));
    /* ---------- dispatch ---------- */
    // M9：仅写操作串行（保单写入者语义）；只读查询与有界同步测试并行，避免队头阻塞
    const WRITE_OPS = new Set(['api_create', 'api_update', 'api_delete', 'endpoint_save', 'endpoint_delete',
        'mcp_create', 'mcp_update', 'mcp_delete', 'mcp_tool_map',
        'task_create', 'task_update', 'task_delete', 'call_start', 'exception_retry',
        'exception_update', 'alert_rules', 'org_admin', 'plugin_settings',
        'target_table_save', 'target_table_delete', 'alert_channels', 'schedule_reconcile']);
    let queue = Promise.resolve();
    const dispatch = (name, args) => {
        if (!WRITE_OPS.has(name))
            return dispatchInner(name, args);
        // §15.2：before 快照（更新类 op 的 diff 前→后）与 org 归属快照在变更前取值（R3：消除 orgCurrent 竞态）
        let before = null;
        const orgSnap = org(args ?? {});
        try {
            before = AUDIT_BEFORE[name] ? AUDIT_BEFORE[name](args ?? {}) : null;
        }
        catch { /* 快照失败不影响业务 */ }
        const run = queue.then(() => dispatchInner(name, args)).then(resp => {
            // §15.2：仅记录成功变更；审计失败不影响业务结果（埋点在 WRITE_OPS 串行队列内）
            try {
                const resJson = JSON.parse(resp.content[0]?.text ?? '{}');
                if (resJson && resJson.ok !== false) {
                    const build = AUDIT_BUILD[name];
                    const spec = build ? build(args ?? {}, resJson) : null;
                    if (spec)
                        writeAudit(spec, readAuditMarker(args ?? {}), before, orgSnap);
                }
            }
            catch { /* 审计失败静默 */ }
            return resp;
        });
        queue = run.catch(() => { });
        return run;
    };
    const dispatchInner = async (name, args) => {
        const tool = tools.find(t => t.name === name);
        if (!tool) {
            return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { code: 'not_whitelisted', message: `op 不在白名单（恰 39 个工具）：${name}` } }) }], isError: true };
        }
        try {
            const res = await tool.handler(args ?? {});
            const text = JSON.stringify(res);
            return { content: [{ type: 'text', text }], isError: res && res.ok === false ? true : undefined };
        }
        catch (e) {
            const msg = String(e.message ?? e);
            return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { code: e.code ?? 'internal', message: msg } }) }], isError: true };
        }
    };
    return { tools, dispatch };
}
import { pad } from "./common.js";
/* v0.2.0：渠道连通性测试（发送测试消息；密钥不入返回） */
async function testChannelDelivery(store, org, channelId, payload) {
    const ch = store.meta.prepare('SELECT * FROM channels WHERE id=?').get(channelId);
    if (!ch)
        return err('not_found', '渠道不存在');
    if (String(ch.org_id) !== org)
        return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
    const cfg = JSON.parse(String(ch.config ?? '{}'));
    if (String(ch.type) === 'webhook') {
        const headers = { 'content-type': 'application/json' };
        if (cfg.secret_header_name && cfg.secret_header_value)
            headers[String(cfg.secret_header_name)] = String(cfg.secret_header_value);
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 30000);
        try {
            const resp = await fetch(String(cfg.url ?? ''), { method: 'POST', headers, body: payload, signal: ctl.signal });
            return resp.ok
                ? ok({ channel_id: channelId, status: 'sent', detail: 'HTTP ' + resp.status })
                : err('delivery_failed', '测试消息发送失败：HTTP ' + resp.status);
        }
        catch (e) {
            return err('delivery_failed', '测试消息发送失败：' + String(e.message ?? e));
        }
        finally {
            clearTimeout(timer);
        }
    }
    const { smtpSend } = await import("./smtp.js");
    const r = await smtpSend({
        host: String(cfg.host ?? ''), port: Number(cfg.port ?? 25),
        username: cfg.username ? String(cfg.username) : undefined,
        password: cfg.password ? String(cfg.password) : undefined,
        encryption: cfg.encryption === 'starttls' || cfg.encryption === 'tls' ? cfg.encryption : undefined,
        authMethod: cfg.auth_method === 'login' || cfg.auth_method === 'none' ? cfg.auth_method : undefined,
        from: String(cfg.from ?? ''), to: String(cfg.to ?? '').split(/[,;\s]+/).filter(Boolean),
        subject: 'M10 AI Connector 渠道连通性测试', text: payload,
    });
    return r.ok
        ? ok({ channel_id: channelId, status: 'sent', detail: 'SMTP 会话完成' })
        : err('delivery_failed', '测试邮件发送失败：' + (r.error?.message ?? ''));
}
