/* node:sqlite 存储层：meta.db + data.db（单写入者：仅 server 进程打开） */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { resolveIanaTz } from "./tz.js";
/** 数据目录解析（0.4.9 平台惯例化）：AI_CONNECTOR_HOME 显式指定时优先（现状保留，跨平台迁移入口）；
 *  win32 → %LOCALAPPDATA%\dsh-ai-connector（与 0.4.8 及之前逐字符一致，已有 Windows 用户数据不受影响）；
 *  darwin → ~/Library/Application Support/dsh-ai-connector；linux → $XDG_DATA_HOME（回退 ~/.local/share）。
 *  旧版在 macOS/Linux 回退出 $HOME/AppData/Local（Windows 风格，能工作但非平台惯例）。platform/env 参数仅供单测注入。 */
export function resolveDataHome(platform = process.platform, env = process.env) {
    if (env.AI_CONNECTOR_HOME)
        return env.AI_CONNECTOR_HOME;
    const homeDir = env.HOME || env.USERPROFILE || '.';
    if (platform === 'win32') {
        return path.join(env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'), 'dsh-ai-connector');
    }
    if (platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', 'dsh-ai-connector');
    }
    // linux 及其他 POSIX：XDG Base Directory 惯例
    return path.join(env.XDG_DATA_HOME || path.join(homeDir, '.local', 'share'), 'dsh-ai-connector');
}
export function resolvePaths() {
    const home = resolveDataHome();
    fs.mkdirSync(home, { recursive: true });
    const exportsDir = path.join(home, 'exports');
    fs.mkdirSync(exportsDir, { recursive: true });
    return { home, metaDb: path.join(home, 'meta.db'), dataDb: path.join(home, 'data.db'), exportsDir };
}
export const DEFAULT_ORG = 'org_default';
export class Store {
    // node:sqlite 成员 any 化：StatementSync 绑定参数类型 SQLInputValue 收窄过严，正确性由 smoke 承担回归
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    meta;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    data;
    paths;
    lastClean = '';
    constructor() {
        this.paths = resolvePaths();
        this.meta = new DatabaseSync(this.paths.metaDb);
        this.data = new DatabaseSync(this.paths.dataDb);
        this.meta.exec('PRAGMA journal_mode = WAL;');
        this.data.exec('PRAGMA journal_mode = WAL;');
        this.migrate();
        this.recover();
        this.pruneExpired();
    }
    /** 幂等执行 DDL：仅吞「列/对象已存在」类错误，其余照抛（R9：版本化迁移内使用） */
    tryExec(sql) {
        try {
            this.meta.exec(sql);
        }
        catch (e) {
            const msg = String(e.message ?? e);
            if (/already exists|duplicate column/i.test(msg))
                return;
            throw e;
        }
    }
    migrate() {
        const m = this.meta;
        m.exec(`
      CREATE TABLE IF NOT EXISTS orgs(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, name_en TEXT DEFAULT '', slug TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL DEFAULT 'enabled', locked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS connectors(
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', kind TEXT NOT NULL,
        name TEXT NOT NULL, desc TEXT DEFAULT '', base_url TEXT DEFAULT '', auth TEXT DEFAULT 'none',
        auth_cfg TEXT DEFAULT '{}', headers TEXT DEFAULT '[]', timeout INTEGER DEFAULT 10000,
        retries INTEGER DEFAULT 2, strategy TEXT DEFAULT 'exp', fixed_interval INTEGER DEFAULT 1,
        transport TEXT DEFAULT '', command TEXT DEFAULT '', args TEXT DEFAULT '[]', workdir TEXT DEFAULT '',
        url TEXT DEFAULT '', session_timeout INTEGER DEFAULT 60, env TEXT DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 0, last_test TEXT, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS endpoints(
        id TEXT PRIMARY KEY, connector_id TEXT NOT NULL, name TEXT NOT NULL, method TEXT DEFAULT 'GET',
        path TEXT NOT NULL, params TEXT DEFAULT '[]', root TEXT DEFAULT '', table_name TEXT DEFAULT '',
        mode TEXT DEFAULT 'insert', match_key TEXT DEFAULT '', mappings TEXT DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS ix_endpoints_conn ON endpoints(connector_id);
      CREATE TABLE IF NOT EXISTS tool_maps(
        connector_id TEXT NOT NULL, name TEXT NOT NULL, desc TEXT DEFAULT '', checked INTEGER NOT NULL DEFAULT 0,
        mapping TEXT DEFAULT 'none', invalid INTEGER NOT NULL DEFAULT 0, schema TEXT DEFAULT '[]',
        param_map TEXT DEFAULT '[]', root TEXT DEFAULT '', table_name TEXT DEFAULT '', mode TEXT DEFAULT 'insert',
        match_key TEXT DEFAULT '', mappings TEXT DEFAULT '[]',
        PRIMARY KEY(connector_id, name)
      );
      CREATE TABLE IF NOT EXISTS tasks(
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', name TEXT NOT NULL, kind TEXT NOT NULL,
        connector_id TEXT NOT NULL, target TEXT NOT NULL, schedule TEXT NOT NULL, time_zone TEXT DEFAULT 'Asia/Shanghai',
        enabled INTEGER NOT NULL DEFAULT 1, host_schedule_id TEXT DEFAULT '', last_run INTEGER, last_ok INTEGER
      );
      CREATE TABLE IF NOT EXISTS call_logs(
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', ts INTEGER NOT NULL, call_id TEXT NOT NULL,
        connector_id TEXT NOT NULL, iface TEXT NOT NULL, type TEXT NOT NULL, trigger TEXT NOT NULL,
        duration INTEGER NOT NULL, status TEXT NOT NULL, retries INTEGER DEFAULT 0, rows_written INTEGER,
        req_summary TEXT DEFAULT '', res_summary TEXT DEFAULT '', ticket TEXT DEFAULT '', category TEXT DEFAULT '',
        pipeline TEXT DEFAULT '[]', request TEXT, response TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_logs_ts ON call_logs(org_id, ts DESC);
      CREATE TABLE IF NOT EXISTS tickets(
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', category TEXT NOT NULL, level TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending', connector_id TEXT NOT NULL, iface TEXT NOT NULL, type TEXT NOT NULL,
        summary TEXT NOT NULL, error_full TEXT DEFAULT '', first INTEGER NOT NULL, last INTEGER NOT NULL,
        count INTEGER NOT NULL DEFAULT 1, assignee TEXT DEFAULT '', note TEXT DEFAULT '',
        related_logs TEXT DEFAULT '[]', retries TEXT DEFAULT '[]', history TEXT DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS alert_rules(
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', name TEXT NOT NULL, metric TEXT NOT NULL,
        scope TEXT DEFAULT '[]', window INTEGER NOT NULL DEFAULT 15, threshold REAL NOT NULL, extra TEXT DEFAULT '',
        channels TEXT DEFAULT '["面板与命令提示"]', silence INTEGER DEFAULT 15, enabled INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS alert_events(
        ts INTEGER NOT NULL, org_id TEXT NOT NULL, rule TEXT NOT NULL, desc TEXT NOT NULL, ticket TEXT DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS oauth_tokens(
        connector_id TEXT PRIMARY KEY, access_token TEXT NOT NULL, expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS channels(
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', type TEXT NOT NULL,
        name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS channel_outbox(
        id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', ts INTEGER NOT NULL,
        channel_id TEXT NOT NULL, rule TEXT NOT NULL, payload TEXT NOT NULL, ticket TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, error TEXT DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS counters(key TEXT PRIMARY KEY, value INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS ops(call_id TEXT PRIMARY KEY, spec TEXT NOT NULL, t0 INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, result TEXT);
      CREATE TABLE IF NOT EXISTS audit_log(
        id TEXT PRIMARY KEY, ts INTEGER NOT NULL, org_id TEXT NOT NULL, source TEXT NOT NULL,
        actor TEXT NOT NULL, object_type TEXT NOT NULL, object_id TEXT DEFAULT '',
        action TEXT NOT NULL, summary TEXT DEFAULT '', diff TEXT DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS ix_audit_ts ON audit_log(org_id, ts DESC);
    `);
        // 默认组织（首组织不可停用/删除；默认显示名：总部）
        if (!m.prepare('SELECT id FROM orgs WHERE id=?').get(DEFAULT_ORG)) {
            m.prepare('INSERT INTO orgs(id,name,name_en,slug,status,locked,created_at) VALUES(?,?,?,?,?,?,?)')
                .run(DEFAULT_ORG, '总部', 'HQ', 'org_default', 'enabled', 1, Date.now());
        }
        else {
            // 迁移安全（R8）：仅当现有 org_default 名称仍是旧默认占位时才改为「总部」；用户自定义名不动。
            // 占位集合含历史默认「总部默认组织/HQ Default」与早期占位「默认组织/Default Org」/空。
            const legacyDefaults = ['总部默认组织', 'HQ Default', '默认组织', 'Default Org', ''];
            const cur = m.prepare('SELECT name,name_en FROM orgs WHERE id=?').get(DEFAULT_ORG);
            if (cur && legacyDefaults.includes(String(cur.name))) {
                m.prepare('UPDATE orgs SET name=?, name_en=? WHERE id=?').run('总部', 'HQ', DEFAULT_ORG);
            }
        }
        // ── R9 显式 schema 版本管理（硬保证：迭代升级只迁移字段，绝不替换/清空数据库）──
        // 开发约定：所有未来字段/结构变更必须作为新步骤追加到 MIGRATIONS 数组尾部（每步幂等、版本号递增），
        // 禁止在数组之外直接 ALTER/CREATE 结构变更；新装库由上方 CREATE 全量建表后同样从 user_version=0
        // 顺序执行补列步骤（幂等），并落 user_version=SCHEMA_VERSION。
        const SCHEMA_VERSION = 2;
        const MIGRATIONS = [
            { version: 1, name: '增量列：tasks.bind_lost / endpoints.on_schema_mismatch / tool_maps.on_schema_mismatch / channel_outbox.claimed_at', up: () => {
                    this.tryExec("ALTER TABLE tasks ADD COLUMN bind_lost INTEGER NOT NULL DEFAULT 0");
                    this.tryExec("ALTER TABLE endpoints ADD COLUMN on_schema_mismatch TEXT NOT NULL DEFAULT 'auto_add_column'");
                    this.tryExec("ALTER TABLE tool_maps ADD COLUMN on_schema_mismatch TEXT NOT NULL DEFAULT 'auto_add_column'");
                    this.tryExec("ALTER TABLE channel_outbox ADD COLUMN claimed_at INTEGER NOT NULL DEFAULT 0");
                } },
            { version: 2, name: '增量列：connectors.quota_enabled / quota_limit / quota_window（§15.1）', up: () => {
                    this.tryExec("ALTER TABLE connectors ADD COLUMN quota_enabled INTEGER NOT NULL DEFAULT 0");
                    this.tryExec("ALTER TABLE connectors ADD COLUMN quota_limit INTEGER NOT NULL DEFAULT 0");
                    this.tryExec("ALTER TABLE connectors ADD COLUMN quota_window TEXT NOT NULL DEFAULT 'day'");
                } },
        ];
        const currentVersion = Number(m.prepare('PRAGMA user_version').get()?.user_version ?? 0);
        if (currentVersion > SCHEMA_VERSION) {
            throw new Error('[ai-connector] 数据库 schema 版本（' + currentVersion + '）高于当前插件（' + SCHEMA_VERSION + '）——请先升级插件再启动，避免旧代码写入新库。数据未丢失。');
        }
        for (const step of MIGRATIONS) {
            if (step.version <= currentVersion)
                continue;
            try {
                step.up();
                m.exec('PRAGMA user_version = ' + step.version); // 步骤级落盘：中断后重启可从断点续迁
            }
            catch (e) {
                throw new Error('[ai-connector] 数据库迁移失败（step v' + step.version + ': ' + step.name + '）：' + String(e.message ?? e) + '——数据未丢失；回退到上一版本插件可继续使用（新增列对旧代码透明）。');
            }
        }
        // 默认设置
        const defaults = [
            ['apiTimeout', '10000'], ['apiRetries', '2'], ['apiStrategy', 'exp'], ['mcpRetries', '1'],
            ['testCap', '30'], ['logDays', '30'], ['payloadDays', '7'], ['lastClean', ''], ['cleaned', '0'],
            // v0.3.0（§15）：组织级配额 / Webhook 重试 / outbox 保留 / 审计保留
            ['org_quota_enabled', '0'], ['org_quota_limit', '0'], ['quota_scope_api', '1'], ['quota_scope_mcp', '1'],
            ['webhook_max_retries', '3'], ['webhook_backoff', 'exp'],
            ['outbox_sent_days', '7'], ['outbox_failed_days', '30'], ['audit_retention_days', '90'],
        ];
        const ins = m.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
        for (const [k, v] of defaults)
            ins.run(k, v);
    }
    /** 启动恢复：running 态操作登记 interrupted、清操作锁（范式 recover 同款） */
    recover() {
        try {
            const rows = this.meta.prepare("SELECT call_id,spec FROM ops WHERE done=0").all();
            for (const r of rows) {
                const spec = JSON.parse(String(r.spec ?? '{}'));
                const result = { ok: true, status: 'failed', call_id: r.call_id, duration_ms: 0,
                    error: { code: 'interrupted', message: '服务重启，操作被登记为 interrupted' }, ...(spec.dry ? {} : {}) };
                this.meta.prepare('UPDATE ops SET done=1,result=? WHERE call_id=?').run(JSON.stringify(result), String(r.call_id));
            }
        }
        catch { /* ops 表缺失无害 */ }
    }
    getSetting(key, fallback) {
        const r = this.meta.prepare('SELECT value FROM settings WHERE key=?').get(key);
        return r ? String(r.value) : fallback;
    }
    setSetting(key, value) {
        this.meta.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
    }
    getSettings() {
        const out = {};
        const rows = this.meta.prepare('SELECT key,value FROM settings').all();
        for (const r of rows) {
            const k = String(r.key), v = String(r.value);
            out[k] = /^\d+$/.test(v) ? Number(v) : v;
        }
        if (!out.lastClean)
            out.lastClean = '';
        return out;
    }
    nextCounter(key) {
        const tx = this.meta;
        tx.prepare('INSERT INTO counters(key,value) VALUES(?,0) ON CONFLICT(key) DO NOTHING').run(key);
        tx.prepare('UPDATE counters SET value=value+1 WHERE key=?').run(key);
        const r = tx.prepare('SELECT value FROM counters WHERE key=?').get(key);
        return Number(r.value);
    }
    /** 保留策略清理：过期日志/报文/outbox/审计（server 启动与 plugin_settings set 后调用） */
    pruneExpired() {
        const logDays = Number(this.getSetting('logDays', '30')) || 30;
        const payloadDays = Number(this.getSetting('payloadDays', '7')) || 7;
        const cutoff = Date.now() - logDays * 86400000;
        const pCutoff = Date.now() - payloadDays * 86400000;
        let n = 0;
        n += Number(this.meta.prepare('DELETE FROM call_logs WHERE ts < ?').run(cutoff).changes);
        this.meta.prepare('UPDATE call_logs SET request=NULL, response=NULL WHERE ts < ? AND (request IS NOT NULL OR response IS NOT NULL)').run(pCutoff);
        this.meta.prepare("DELETE FROM alert_events WHERE ts < ?").run(Date.now() - 30 * 86400000);
        // L7：异步操作记录纳入保留（保留 24h，终态才可清）
        try {
            this.meta.prepare('DELETE FROM ops WHERE done=1 AND t0 < ?').run(Date.now() - 86400000);
        }
        catch { /* 表未建无害 */ }
        // v0.3.0（§15.3-5）：outbox 保留策略——sent 按 outbox_sent_days、非 sent（pending/failed）按 outbox_failed_days，0=永不清理。
        // 非 sent 行按最后尝试时间（claimed_at，缺省回落创建 ts）；sent 行按创建 ts（≈投递完成时刻）
        try {
            const sentDays = Number(this.getSetting('outbox_sent_days', '7'));
            const failDays = Number(this.getSetting('outbox_failed_days', '30'));
            if (sentDays > 0)
                n += Number(this.meta.prepare("DELETE FROM channel_outbox WHERE status='sent' AND ts < ?").run(Date.now() - sentDays * 86400000).changes);
            if (failDays > 0)
                n += Number(this.meta.prepare("DELETE FROM channel_outbox WHERE status IN ('pending','failed') AND COALESCE(NULLIF(claimed_at,0), ts) < ?").run(Date.now() - failDays * 86400000).changes);
        }
        catch { /* 表/列未建无害 */ }
        // v0.3.0（§15.2）：审计保留（合规留痕；30/90/180/365 天，无 0 档——清零即全删故不提供）
        try {
            const auditDays = Number(this.getSetting('audit_retention_days', '90')) || 90;
            n += Number(this.meta.prepare('DELETE FROM audit_log WHERE ts < ?').run(Date.now() - auditDays * 86400000).changes);
        }
        catch { /* 表未建无害 */ }
        const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
        this.setSetting('lastClean', when);
        this.setSetting('cleaned', String(n));
        this.lastClean = when;
    }
    /** data.db 目标表：首次写入按字段映射自动建表；Upsert 匹配键建 UNIQUE 索引（§3.4） */
    ensureDataTable(table, columns, matchKey) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table))
            throw new Error('illegal table name');
        // H6：列名/匹配键标识符白名单（防 data.db SQL 注入；exec 支持多语句）
        const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
        for (const c of columns)
            if (!ident.test(c.name))
                throw new Error('illegal column name: ' + JSON.stringify(c.name));
        if (matchKey && !ident.test(matchKey))
            throw new Error('illegal match key: ' + JSON.stringify(matchKey));
        const colType = (t) => (t === '数字' || t === 'number' ? 'REAL' : t === '整数' ? 'INTEGER' : 'TEXT');
        const cols = columns.map(c => `"${c.name}" ${colType(c.type)}`).join(', ');
        this.data.exec(`CREATE TABLE IF NOT EXISTS "${table}" (${cols || '"id" TEXT'})`);
        if (matchKey) {
            const idxName = `ux_${table}_${matchKey}`;
            const exists = this.data.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name=?").get(idxName);
            if (!exists) {
                try {
                    this.data.exec(`CREATE UNIQUE INDEX "${idxName}" ON "${table}"("${matchKey}")`);
                }
                catch { /* 既有数据重复：降级为非唯一索引 */
                    this.data.exec(`CREATE INDEX "${idxName}" ON "${table}"("${matchKey}")`);
                }
            }
        }
    }
    writeRows(table, mode, matchKey, rows) {
        if (!rows.length)
            return 0;
        // H6：写路径同样过标识符白名单
        const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
        if (!ident.test(table))
            throw new Error('illegal table name');
        if (matchKey && !ident.test(matchKey))
            throw new Error('illegal match key');
        for (const c of Object.keys(rows[0]))
            if (!ident.test(c))
                throw new Error('illegal column name: ' + JSON.stringify(c));
        const cols = Object.keys(rows[0]);
        let written = 0;
        if (mode === 'upsert' && matchKey) {
            const updates = cols.filter(c => c !== matchKey).map(c => `"${c}"=excluded."${c}"`).join(', ');
            const stmt = this.data.prepare(`INSERT INTO "${table}"(${cols.map(c => `"${c}"`).join(',')}) VALUES(${cols.map(() => '?').join(',')})
         ON CONFLICT("${matchKey}") DO UPDATE SET ${updates || `"${matchKey}"=excluded."${matchKey}"`}`);
            for (const r of rows) {
                stmt.run(...cols.map(c => r[c]));
                written++;
            }
        }
        else {
            const stmt = this.data.prepare(`INSERT INTO "${table}"(${cols.map(c => `"${c}"`).join(',')}) VALUES(${cols.map(() => '?').join(',')})`);
            for (const r of rows) {
                stmt.run(...cols.map(c => r[c]));
                written++;
            }
        }
        return written;
    }
    close() {
        try {
            this.meta.close();
        }
        catch { /* ignore */ }
        try {
            this.data.close();
        }
        catch { /* ignore */ }
    }
}
/** 表结构快照（面板目标表选择与映射提示） */
export function tableCatalog(store) {
    const rows = store.data.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    return rows.map(r => {
        const name = String(r.name);
        const cols = store.data.prepare(`PRAGMA table_info("${name}")`).all();
        const pk = cols.filter(c => Number(c.pk) > 0).map(c => String(c.name)).join(',') || '';
        return { name, label: name, pk, fields: cols.map(c => ({ name: String(c.name), type: String(c.type) || 'TEXT', required: false })) };
    });
}
export function orgList(store) {
    return store.meta.prepare('SELECT * FROM orgs ORDER BY created_at').all();
}
export function ensureOrg(store, id) {
    if (id === DEFAULT_ORG)
        return;
    const exists = store.meta.prepare('SELECT id FROM orgs WHERE id=?').get(id);
    if (!exists)
        throw new Error(`org 不存在：${id}`);
}
export { resolveIanaTz };
