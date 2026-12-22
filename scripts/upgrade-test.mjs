/* upgrade-test：升级安全防回归（R9）——用旧版本 schema 形状手工构造库，验证：
   1) 当前 store 打开后样本数据全部保留、新列补齐且默认值正确、新结构（audit_log/quota 列）就位、PRAGMA user_version 落位；
   2) 重复打开（二次实例化）幂等无副作用（数据不变、版本不变）。
   运行：node scripts/upgrade-test.mjs（随 npm run smoke 链执行）。无任何清库逻辑。 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for (const a of process.argv.slice(2)) if (a.startsWith('--home=')) process.env.AI_CONNECTOR_HOME = a.slice(7);
const home = fs.mkdtempSync(path.join(path.dirname(root), 'upgrade-test-'));
process.env.AI_CONNECTOR_HOME = home;

let passed = 0, failed = 0;
const ok = (c, name, extra) => { if (c) { passed++; console.log('  ✓', name); } else { failed++; console.error('  ✗', name, extra ?? ''); } };

/* ---- 构造 v0.3.3 形状旧库（关键里程碑：无 quota_* / claimed_at / audit_log / 总部改名）----
   v0.3.3 时的结构 = CREATE 基础表 + bind_lost/on_schema_mismatch 列（0.2.x 起）+ 无 0.3.5 增量。
   org_default 为旧默认名「总部默认组织」（验证占位改名迁移）。样本数据代表升级前用户资产。 */
import { DatabaseSync } from 'node:sqlite';
const legacy = new DatabaseSync(path.join(home, 'meta.db'));
legacy.exec(`
  CREATE TABLE orgs(id TEXT PRIMARY KEY, name TEXT NOT NULL, name_en TEXT DEFAULT '', slug TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'enabled', locked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
  CREATE TABLE connectors(id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', kind TEXT NOT NULL,
    name TEXT NOT NULL, desc TEXT DEFAULT '', base_url TEXT DEFAULT '', auth TEXT DEFAULT 'none',
    auth_cfg TEXT DEFAULT '{}', headers TEXT DEFAULT '[]', timeout INTEGER DEFAULT 10000,
    retries INTEGER DEFAULT 2, strategy TEXT DEFAULT 'exp', fixed_interval INTEGER DEFAULT 1,
    transport TEXT DEFAULT '', command TEXT DEFAULT '', args TEXT DEFAULT '[]', workdir TEXT DEFAULT '',
    url TEXT DEFAULT '', session_timeout INTEGER DEFAULT 60, env TEXT DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 0, last_test TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE endpoints(id TEXT PRIMARY KEY, connector_id TEXT NOT NULL, name TEXT NOT NULL, method TEXT DEFAULT 'GET',
    path TEXT NOT NULL, params TEXT DEFAULT '[]', root TEXT DEFAULT '', table_name TEXT DEFAULT '',
    mode TEXT DEFAULT 'insert', match_key TEXT DEFAULT '', mappings TEXT DEFAULT '[]', enabled INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE tool_maps(connector_id TEXT NOT NULL, name TEXT NOT NULL, desc TEXT DEFAULT '', checked INTEGER NOT NULL DEFAULT 0,
    mapping TEXT DEFAULT 'none', invalid INTEGER NOT NULL DEFAULT 0, schema TEXT DEFAULT '[]',
    param_map TEXT DEFAULT '[]', root TEXT DEFAULT '', table_name TEXT DEFAULT '', mode TEXT DEFAULT 'insert',
    match_key TEXT DEFAULT '', mappings TEXT DEFAULT '[]', PRIMARY KEY(connector_id, name));
  CREATE TABLE tasks(id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', name TEXT NOT NULL, kind TEXT NOT NULL,
    connector_id TEXT NOT NULL, target TEXT NOT NULL, schedule TEXT NOT NULL, time_zone TEXT DEFAULT 'Asia/Shanghai',
    enabled INTEGER NOT NULL DEFAULT 1, host_schedule_id TEXT DEFAULT '', last_run INTEGER, last_ok INTEGER);
  CREATE TABLE call_logs(id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', ts INTEGER NOT NULL, call_id TEXT NOT NULL,
    connector_id TEXT NOT NULL, iface TEXT NOT NULL, type TEXT NOT NULL, trigger TEXT NOT NULL,
    duration INTEGER NOT NULL, status TEXT NOT NULL, retries INTEGER DEFAULT 0, rows_written INTEGER,
    req_summary TEXT DEFAULT '', res_summary TEXT DEFAULT '', ticket TEXT DEFAULT '', category TEXT DEFAULT '',
    pipeline TEXT DEFAULT '[]', request TEXT, response TEXT);
  CREATE TABLE tickets(id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', category TEXT NOT NULL, level TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', connector_id TEXT NOT NULL, iface TEXT NOT NULL, type TEXT NOT NULL,
    summary TEXT NOT NULL, error_full TEXT DEFAULT '', first INTEGER NOT NULL, last INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 1, assignee TEXT DEFAULT '', note TEXT DEFAULT '',
    related_logs TEXT DEFAULT '[]', retries TEXT DEFAULT '[]', history TEXT DEFAULT '[]');
  CREATE TABLE alert_rules(id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', name TEXT NOT NULL, metric TEXT NOT NULL,
    scope TEXT DEFAULT '[]', window INTEGER NOT NULL DEFAULT 15, threshold REAL NOT NULL, extra TEXT DEFAULT '',
    channels TEXT DEFAULT '["面板与命令提示"]', silence INTEGER DEFAULT 15, enabled INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE alert_events(ts INTEGER NOT NULL, org_id TEXT NOT NULL, rule TEXT NOT NULL, desc TEXT NOT NULL, ticket TEXT DEFAULT '');
  CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE counters(key TEXT PRIMARY KEY, value INTEGER NOT NULL);
  CREATE TABLE ops(call_id TEXT PRIMARY KEY, spec TEXT NOT NULL, t0 INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, result TEXT);
  CREATE TABLE channels(id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', type TEXT NOT NULL,
    name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
  CREATE TABLE channel_outbox(id TEXT PRIMARY KEY, org_id TEXT NOT NULL DEFAULT 'org_default', ts INTEGER NOT NULL,
    channel_id TEXT NOT NULL, rule TEXT NOT NULL, payload TEXT NOT NULL, ticket TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, error TEXT DEFAULT '');
`);
const T0 = Date.now() - 3 * 86400000;
legacy.prepare("INSERT INTO orgs(id,name,name_en,slug,status,locked,created_at) VALUES('org_default','总部默认组织','HQ Default','org_default','enabled',1,?)").run(T0);
legacy.prepare(`INSERT INTO connectors(id,org_id,kind,name,desc,base_url,auth,auth_cfg,headers,timeout,retries,strategy,fixed_interval,transport,command,args,workdir,url,session_timeout,env,enabled,last_test,created_at)
  VALUES('c-legacy-1','org_default','API','老库客户连接器','升级前样本','https://legacy.example.com','none','{}','[]',10000,2,'exp',1,'','','[]','','',60,'[]',1,NULL,?)`).run(T0);
legacy.prepare(`INSERT INTO endpoints(id,connector_id,name,method,path,params,root,table_name,mode,match_key,mappings,enabled)
  VALUES('i-legacy-1','c-legacy-1','样本端点','GET','/items','[]','','','insert','','[]',1)`).run();
legacy.prepare("INSERT INTO tasks(id,org_id,name,kind,connector_id,target,schedule,time_zone,enabled,host_schedule_id) VALUES('tk-legacy-1','org_default','升级前任务','API','c-legacy-1','样本端点','{}','Asia/Shanghai',1,'')").run();
legacy.prepare("INSERT INTO channel_outbox(id,org_id,ts,channel_id,rule,payload,ticket,status,attempts,error) VALUES('ob-legacy-1','org_default',?,'ch-x','r','{}','','pending',0,'')").run(T0);
legacy.prepare("INSERT INTO call_logs(id,org_id,ts,call_id,connector_id,iface,type,trigger,duration,status,retries) VALUES('LOG-LEGACY-1','org_default',?,'C-LEGACY-1','c-legacy-1','样本端点','API','模型调用',120,'success',0)").run(T0);
legacy.prepare("INSERT INTO tickets(id,org_id,category,level,status,connector_id,iface,type,summary,error_full,first,last,count) VALUES('EX-LEGACY-1','org_default','连接失败','high','pending','c-legacy-1','样本端点','API','升级前工单','x',?,?,1)").run(T0, T0);
legacy.prepare("INSERT INTO settings(key,value) VALUES('apiTimeout','10000')").run();
legacy.close();
console.log('[upgrade-test] v0.3.3 形状旧库构造完成（样本：1 连接器/1 端点/1 任务 bind_lost=1/1 工单/1 日志/1 outbox 行 + 旧默认组织名）');

/* ---- 第一次打开：迁移执行 + 断言 ---- */
const { Store } = await import(pathToFileURL(path.join(root, 'dist', 'store.js')).href);
const store = new Store();
const m = store.meta;
const uv1 = Number(m.prepare('PRAGMA user_version').get().user_version);
ok(uv1 === 2, `迁移后 PRAGMA user_version = 2（实际 ${uv1}）`);
const conn = m.prepare("SELECT * FROM connectors WHERE id='c-legacy-1'").get();
ok(!!conn && conn.name === '老库客户连接器', '样本连接器数据保留');
ok(Number(conn.quota_enabled) === 0 && Number(conn.quota_limit) === 0 && conn.quota_window === 'day', 'quota 三列已补齐且默认值正确');
const task = m.prepare("SELECT bind_lost FROM tasks WHERE id='tk-legacy-1'").get();
ok(task && Number(task.bind_lost) === 0, '样本任务保留且新列 bind_lost 默认值正确（0）');
const outbox = m.prepare("SELECT claimed_at,status FROM channel_outbox WHERE id='ob-legacy-1'").get();
ok(outbox && Number(outbox.claimed_at) === 0 && outbox.status === 'pending', 'outbox 样本保留且 claimed_at 默认 0');
const org = m.prepare("SELECT name,name_en FROM orgs WHERE id='org_default'").get();
ok(org && org.name === '总部' && org.name_en === 'HQ', '旧默认占位组织迁移改名为「总部/HQ」');
ok(!!m.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='audit_log'").get(), 'audit_log 新结构就位');
const logs = m.prepare('SELECT COUNT(*) AS n FROM call_logs').get();
ok(Number(logs.n) === 1, '调用日志样本保留');
const tk = m.prepare("SELECT status FROM tickets WHERE id='EX-LEGACY-1'").get();
ok(tk && tk.status === 'pending', '工单样本保留');

/* ---- 第二次打开：幂等无副作用 ---- */
store.close();
const store2 = new Store();
const uv2 = Number(store2.meta.prepare('PRAGMA user_version').get().user_version);
ok(uv2 === 2, `重复打开 user_version 不变（${uv2}）`);
const conn2 = store2.meta.prepare("SELECT * FROM connectors WHERE id='c-legacy-1'").get();
ok(!!conn2 && conn2.name === '老库客户连接器' && Number(conn2.quota_enabled) === 0, '重复打开数据无副作用（连接器样本不变）');
const org2 = store2.meta.prepare("SELECT name FROM orgs WHERE id='org_default'").get();
ok(org2 && org2.name === '总部', '重复打开组织名稳定');
const logN2 = store2.meta.prepare('SELECT COUNT(*) AS n FROM call_logs').get();
ok(Number(logN2.n) === 1, '重复打开日志行数不变（幂等）');
store2.close();

fs.rmSync(home, { recursive: true, force: true });
console.log(`\nupgrade-test：${passed} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
