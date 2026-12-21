/* demo-seed：向 AI_CONNECTOR_HOME（默认 %LOCALAPPDATA%\dsh-ai-connector，可 --home=覆盖）写入面板演示数据。
   幂等：同名连接器/组织/任务/规则/工单已存在则跳过；日志以 call_id 前缀 C-DEMO- 判重整体跳过。
   纪律：本脚本不含任何 reset/清库逻辑；不修改保留策略；运行前须停止宿主实例（单写入者）。
   用法：node scripts/demo-seed.mjs [--home=<绝对路径>] */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for (const a of process.argv.slice(2)) if (a.startsWith('--home=')) process.env.AI_CONNECTOR_HOME = a.slice(7);
const { Store } = await import(pathToFileURL(path.join(root, 'dist', 'store.js')).href);

const DAY = 86400000;
const now = Date.now();
const dayKey = (ts) => new Date(ts).toISOString().slice(0, 10).replace(/-/g, '');
let seq = 9000;
const nextCall = () => 'C-DEMO-' + (seq++);        // 9000 段自增，不与真实 counter 撞号
const nextLog = () => 'LOG-DEMO-' + String(seq).padStart(6, '0');

const store = new Store();
const m = store.meta;
const exists = (sql, ...v) => !!m.prepare(sql).get(...(v.length ? v : []));
const rnd = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/* ---------- 组织（幂等 by id） ---------- */
if (!exists('SELECT id FROM orgs WHERE id=?', 'org_demo_sub')) {
  m.prepare("INSERT INTO orgs(id,name,name_en,slug,status,locked,created_at) VALUES('org_demo_sub','演示子公司','Demo Subsidiary','demo-sub','enabled',0,?)").run(now - 8 * DAY);
  console.log('[seed] org + org_demo_sub');
} else console.log('[seed] org org_demo_sub 已存在，跳过');

/* ---------- 连接器（幂等 by name；10 个：API 5 + MCP 5；9 启用 + 1 停用示例） ---------- */
const CONNS = [
  { id: 'c-demo-crm', org: 'org_default', kind: 'API', name: 'CRM 客户系统', desc: '客户主数据与订单同步（演示：默认停用示例连接器）', base: 'https://demo-crm.example.com', auth: 'apikey', cfg: { keyName: 'X-Api-Key', keyValue: 'demo-key-***', inject: 'header' }, enabled: 0, quota: [1, 100, 'day'] },
  { id: 'c-demo-erp', org: 'org_default', kind: 'API', name: 'ERP 中间台', desc: '库存与采购单据中间台接口（演示）', base: 'https://demo-erp.example.com', auth: 'bearer', cfg: { token: 'demo-bearer-***' }, enabled: 1 },
  { id: 'c-demo-logi', org: 'org_default', kind: 'API', name: '物流查询', desc: '运单轨迹与时效查询（演示：配额 danger 徽标示例）', base: 'https://demo-logi.example.com', auth: 'none', cfg: {}, enabled: 1, quota: [1, 33, 'day'] },
  { id: 'c-demo-ticket', org: 'org_default', kind: 'API', name: '工单同步', desc: '工单双向同步通道（演示）', base: 'https://demo-ticket.example.com', auth: 'basic', cfg: { username: 'demo', password: 'demo-***' }, enabled: 1 },
  { id: 'm-demo-kb', org: 'org_default', kind: 'MCP', name: '知识库检索 Server', desc: '企业知识库语义检索与摘要（演示）', transport: 'stdio', command: 'node', args: '["demo/kb-server.js"]', enabled: 1 },
  { id: 'm-demo-dw', org: 'org_default', kind: 'MCP', name: '数据仓库', desc: '数仓 SQL 查询与表结构元数据（演示）', transport: 'stdio', command: 'node', args: '["demo/dw-server.js"]', enabled: 1 },
  { id: 'c-demo-push', org: 'org_demo_sub', kind: 'API', name: '消息推送 Bot', desc: '站内信/企微消息推送（演示：配额 warn 徽标示例）', base: 'https://demo-push.example.com', auth: 'none', cfg: {}, enabled: 1, quota: [1, 26, 'day'] },
  { id: 'm-demo-cal', org: 'org_demo_sub', kind: 'MCP', name: '日历助手', desc: '日程查询与会议安排（演示）', transport: 'stdio', command: 'node', args: '["demo/cal-server.js"]', enabled: 1 },
  { id: 'm-demo-code', org: 'org_demo_sub', kind: 'MCP', name: '代码检索', desc: '仓库代码语义搜索（演示）', transport: 'stdio', command: 'node', args: '["demo/code-server.js"]', enabled: 1 },
  { id: 'm-demo-report', org: 'org_demo_sub', kind: 'MCP', name: '报表生成器', desc: '经营报表渲染与订阅（演示）', transport: 'stdio', command: 'node', args: '["demo/report-server.js"]', enabled: 1 },
];
const connByName = {};
let connAdded = 0;
for (const c of CONNS) {
  if (exists('SELECT id FROM connectors WHERE name=? AND org_id=?', c.name, c.org)) { connByName[c.name] = m.prepare('SELECT id FROM connectors WHERE name=? AND org_id=?').get(c.name, c.org).id; continue; }
  const common = [c.id, c.org, c.kind, c.name, c.desc, c.base || '', c.auth || 'none',
    JSON.stringify(c.cfg || {}), '[]', 10000, 2, 'exp', 1, '', '', '[]', '', '', '', '[]',
    Number(c.enabled), JSON.stringify(Number(c.enabled) ? { ok: true, time: now - DAY, cost: rnd(80, 400) } : { ok: false, time: now - DAY, cost: 999, category: '连接失败', msg: '演示：停用示例连接器' }), now - 6 * DAY,
    c.quota ? c.quota[0] : 0, c.quota ? c.quota[1] : 0, c.quota ? c.quota[2] : 'day'];
  m.prepare(`INSERT INTO connectors(id,org_id,kind,name,desc,base_url,auth,auth_cfg,headers,timeout,retries,strategy,fixed_interval,transport,command,args,workdir,url,session_timeout,env,enabled,last_test,created_at,quota_enabled,quota_limit,quota_window)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...common);
  connByName[c.name] = c.id;
  connAdded++;
}
console.log('[seed] connectors 新增', connAdded, '/ 共', CONNS.length);

/* ---------- 端点与工具映射（幂等 by connector+name；每连接器 2–3 个） ---------- */
const EP_BY_CONN = {};
const ENDPOINTS = {
  'c-demo-crm': [['客户列表', 'GET', '/customers', '{\"page\":{\"pos\":\"Query\",\"def\":\"1\"}}'], ['客户详情', 'GET', '/customers/{id}', '{}'], ['订单同步', 'POST', '/orders/sync', '{}']],
  'c-demo-erp': [['库存查询', 'GET', '/stock', '{\"sku\":{\"pos\":\"Query\",\"def\":\"\"}}'], ['采购单', 'GET', '/purchases', '{}']],
  'c-demo-logi': [['运单查询', 'GET', '/waybills', '{\"no\":{\"pos\":\"Query\",\"def\":\"\"}}'], ['轨迹', 'GET', '/tracks', '{}']],
  'c-demo-ticket': [['工单列表', 'GET', '/tickets', '{}'], ['创建工单', 'POST', '/tickets', '{}']],
  'c-demo-push': [['发送消息', 'POST', '/send', '{}'], ['模板列表', 'GET', '/templates', '{}']],
};
let epAdded = 0;
for (const [cid, eps] of Object.entries(ENDPOINTS)) {
  EP_BY_CONN[cid] = [];
  for (const [name, method, p, params] of eps) {
    if (exists('SELECT id FROM endpoints WHERE connector_id=? AND name=?', cid, name)) { EP_BY_CONN[cid].push(name); continue; }
    m.prepare('INSERT INTO endpoints(id,connector_id,name,method,path,params,root,table_name,mode,match_key,mappings,enabled,on_schema_mismatch) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run('i-demo-' + Math.random().toString(36).slice(2, 8), cid, name, method, p, params, '$.data', '', 'insert', '', '[]', 1, 'auto_add_column');
    EP_BY_CONN[cid].push(name);
    epAdded++;
  }
}
const TOOL_BY_CONN = {};
const TOOLS = {
  'm-demo-kb': [['search', '语义检索知识条目'], ['summarize', '条目摘要生成'], ['ingest', '文档入库']],
  'm-demo-dw': [['query', '只读 SQL 查询'], ['tables', '表结构元数据']],
  'm-demo-cal': [['list_events', '日程列表'], ['create_event', '创建日程']],
  'm-demo-code': [['search_code', '代码语义搜索'], ['read_file', '文件内容读取']],
  'm-demo-report': [['render', '渲染报表'], ['schedule', '订阅计划'], ['list', '报表清单']],
};
let toolAdded = 0;
for (const [cid, tools] of Object.entries(TOOLS)) {
  TOOL_BY_CONN[cid] = [];
  for (const [name, desc] of tools) {
    if (exists('SELECT 1 FROM tool_maps WHERE connector_id=? AND name=?', cid, name)) { TOOL_BY_CONN[cid].push(name); continue; }
    m.prepare('INSERT INTO tool_maps(connector_id,name,desc,checked,mapping,invalid,schema,param_map,root,table_name,mode,match_key,mappings) VALUES(?,?,?,1,?,0,?,?,?,?,?,?,?)')
      .run(cid, name, desc, 'none', '{}', '[]', '', '', 'insert', '', '[]');
    TOOL_BY_CONN[cid].push(name);
    toolAdded++;
  }
}
console.log('[seed] endpoints 新增', epAdded, '| tool_maps 新增', toolAdded);

/* ---------- 采集任务（6：绑定 2 + 未绑定 4；两组织分布） ---------- */
const TASKS = [
  ['t-demo-1', 'org_default', '客户订单日同步', 'API', 'c-demo-erp', '库存查询', { type: 'daily', time: '07:30:00' }, 'Asia/Shanghai', 'SCH-DEMO-9A01'],
  ['t-demo-2', 'org_default', '运单轨迹巡检', 'API', 'c-demo-logi', '轨迹', { type: 'every', seconds: 3600 }, 'Asia/Shanghai', 'SCH-DEMO-9A02'],
  ['t-demo-3', 'org_default', '客户列表日拉取', 'API', 'c-demo-crm', '客户列表', { type: 'daily', time: '06:00:00' }, 'Asia/Shanghai', ''],
  ['t-demo-4', 'org_default', '工单双向同步', 'API', 'c-demo-ticket', '工单列表', { type: 'cron', expr: '0 */4 * * *' }, 'Asia/Shanghai', ''],
  ['t-demo-5', 'org_demo_sub', '知识条目日采集', 'MCP', 'm-demo-kb', 'search', { type: 'daily', time: '08:00:00' }, 'Asia/Shanghai', ''],
  ['t-demo-6', 'org_demo_sub', '日程早报', 'MCP', 'm-demo-cal', 'list_events', { type: 'daily', time: '08:30:00' }, 'Asia/Shanghai', ''],
];
let taskAdded = 0;
for (const [id, org, name, kind, cid, target, sched, tz, hostSid] of TASKS) {
  if (exists('SELECT id FROM tasks WHERE id=?', id)) continue;
  m.prepare('INSERT INTO tasks(id,org_id,name,kind,connector_id,target,schedule,time_zone,enabled,host_schedule_id,last_run,last_ok) VALUES(?,?,?,?,?,?,?,?,1,?,?,?)')
    .run(id, org, name, kind, cid, target, JSON.stringify(sched), tz, hostSid, hostSid ? now - 2 * DAY : null, hostSid ? 1 : null);
  taskAdded++;
}
console.log('[seed] tasks 新增', taskAdded, '/ 共 6（绑定 2 + 未绑定 4）');

/* ---------- 告警规则（3） ---------- */
const RULES = [
  ['r-demo-1', 'org_default', '演示-异常即时告警', '异常数', '[]', 15, 1, '["面板与命令提示"]', 15],
  ['r-demo-2', 'org_default', '演示-失败率看门', '失败率', JSON.stringify(['c-demo-erp']), 15, 50, '[]', 30],
  ['r-demo-3', 'org_demo_sub', '演示-子公司异常告警', '异常数', '[]', 15, 1, '["面板与命令提示"]', 15],
];
let ruleAdded = 0;
for (const [id, org, name, metric, scope, win, thr, channels, silence] of RULES) {
  if (exists('SELECT id FROM alert_rules WHERE name=? AND org_id=?', name, org)) continue;
  m.prepare('INSERT INTO alert_rules(id,org_id,name,metric,scope,window,threshold,extra,channels,silence,enabled) VALUES(?,?,?,?,?,?,?,?,?,?,1)')
    .run(id, org, name, metric, scope, win, thr, '', channels, silence);
  ruleAdded++;
}
console.log('[seed] rules 新增', ruleAdded, '/ 共 3');

/* ---------- 异常工单（6：pending 2 / processing 1 / resolved 2 / ignored 1；两组织） ---------- */
const TICKETS = [
  ['EX-DEMO-9001', 'org_default', '认证失败', 'high', 'pending', 'c-demo-erp', '库存查询', 'API', 'ERP 中间台 · 库存查询 认证失败：Bearer Token 已轮换（演示工单）', '演示数据：401 Unauthorized。修复：api_update 更新 token 后 exception_retry。', 4],
  ['EX-DEMO-9002', 'org_default', '连接失败', 'high', 'pending', 'c-demo-logi', '运单查询', 'API', '物流查询 · 运单查询 连接失败：对端 5 分钟内不可达（演示工单）', '演示数据：ECONNREFUSED。修复：确认对端后 exception_retry。', 2],
  ['EX-DEMO-9003', 'org_default', '数据校验失败', 'mid', 'processing', 'c-demo-ticket', '工单列表', 'API', '工单同步 · 工单列表 字段映射类型不匹配（演示工单）', '演示数据：amount 无法转换为数字。', 1],
  ['EX-DEMO-9004', 'org_default', '超时', 'mid', 'resolved', 'c-demo-erp', '采购单', 'API', 'ERP 中间台 · 采购单 读取超时（演示工单，已解决）', '演示数据：已调大超时并重试成功。', 3],
  ['EX-DEMO-9005', 'org_demo_sub', '数据校验失败', 'low', 'ignored', 'm-demo-report', 'render', 'MCP', '报表生成器 · render 空行忽略（演示工单，已知可接受）', '演示数据：action=ignore，备注已填。', 1],
  ['EX-DEMO-9006', 'org_demo_sub', '连接失败', 'high', 'resolved', 'm-demo-code', 'search_code', 'MCP', '代码检索 · search_code 上游重启（演示工单，已解决）', '演示数据：上游恢复后重试成功。', 2],
];
let tkAdded = 0;
for (const [id, org, cat, level, status, cid, iface, type, summary, errFull, count] of TICKETS) {
  if (exists('SELECT id FROM tickets WHERE id=?', id)) continue;
  const hist = JSON.stringify([{ time: now - DAY, actor: '系统', action: status === 'resolved' || status === 'ignored' ? '创建并闭环（演示）' : '创建工单（演示）', note: 'demo-seed 演示工单' }]);
  m.prepare(`INSERT INTO tickets(id,org_id,category,level,status,connector_id,iface,type,summary,error_full,first,last,count,assignee,note,related_logs,retries,history)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, org, cat, level, status, cid, iface, type, summary, errFull, now - 2 * DAY, now - 3600000, count,
      status === 'processing' ? 'admin' : '', status === 'ignored' ? '演示备注：已知可接受' : '', '[]', '[]', hist);
  tkAdded++;
}
console.log('[seed] tickets 新增', tkAdded, '/ 共 6（pending 2 → 侧栏徽标 2）');

/* ---------- 调用日志（≥500 条近 7 天；success ≥95%；两组织分布；C-DEMO 段不撞号） ---------- */
if (exists("SELECT id FROM call_logs WHERE call_id LIKE 'C-DEMO-%' LIMIT 1")) {
  console.log('[seed] call_logs 已存在（C-DEMO-*），跳过（幂等）');
} else {
  const dayStartToday = new Date(); dayStartToday.setHours(0, 0, 0, 0);
  const t0 = dayStartToday.getTime();
  // [天偏移, 该日总数, fail 数, rejected 数]；今日 160 / 昨日 130 / D-2..D-6 各 46 → 520
  const PLAN = [[0, 160, 6, 4], [1, 130, 5, 0], [2, 46, 2, 0], [3, 46, 2, 0], [4, 46, 2, 0], [5, 46, 2, 0], [6, 46, 2, 0]];
  // 连接器权重：按启用连接器加权（org_default 70% / 子公司 30%）；消息推送今日固定 25 条（quota warn 徽标）
  const WEIGHTS = [
    ['c-demo-erp', 'org_default', 'API', 14], ['c-demo-logi', 'org_default', 'API', 16],
    ['c-demo-ticket', 'org_default', 'API', 10], ['m-demo-kb', 'org_default', 'MCP', 10],
    ['m-demo-dw', 'org_default', 'MCP', 8], ['c-demo-crm', 'org_default', 'API', 0],
    ['c-demo-push', 'org_demo_sub', 'API', 12], ['m-demo-cal', 'org_demo_sub', 'MCP', 6],
    ['m-demo-code', 'org_demo_sub', 'MCP', 5], ['m-demo-report', 'org_demo_sub', 'MCP', 5],
  ];
  const IFACE = {
    'c-demo-erp': ['库存查询', '采购单'], 'c-demo-logi': ['运单查询', '轨迹'], 'c-demo-ticket': ['工单列表', '创建工单'],
    'm-demo-kb': ['search', 'summarize'], 'm-demo-dw': ['query', 'tables'], 'c-demo-push': ['发送消息', '模板列表'],
    'm-demo-cal': ['list_events', 'create_event'], 'm-demo-code': ['search_code', 'read_file'], 'm-demo-report': ['render', 'schedule'],
  };
  const TRIGGERS = ['模型调用', '定时投递', '手动试调用'];
  const insLog = m.prepare(`INSERT INTO call_logs(id,org_id,ts,call_id,connector_id,iface,type,trigger,duration,status,retries,rows_written,req_summary,res_summary,ticket,category,pipeline,request,response)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let total = 0, succ = 0, fail = 0, rej = 0;
  const quotaTargets = {}; // 连接器 → 今日非 rejected 计数（验证徽标用）
  for (const [dayOffset, count, fails, rejects] of PLAN) {
    const base = t0 - dayOffset * DAY;
    // 每日按权重比例精确分配（R5 修正：round-robin 归一；权重 0（停用 CRM）自然为 0，不再中断子公司分配）
    const alloc = WEIGHTS.map(() => 0);
    const totalW = WEIGHTS.reduce((a, x) => a + x[3], 0);
    let accW = 0;
    WEIGHTS.forEach((x, wi) => { alloc[wi] = Math.floor(count * x[3] / totalW); accW += alloc[wi]; });
    let top = 0;
    while (accW < count) { alloc[top % WEIGHTS.length]++; accW++; top++; }
    // 消息推送今日精确 25 条（quota 30 → 83% warn）
    if (dayOffset === 0) {
      const pushIdx = WEIGHTS.findIndex(w => w[0] === 'c-demo-push');
      const overBy = alloc[pushIdx] - 25;
      if (overBy > 0) { // 把多余条数挪到物流
        const logiIdx = WEIGHTS.findIndex(w => w[0] === 'c-demo-logi');
        alloc[pushIdx] -= overBy; alloc[logiIdx] += overBy;
      }
    }
    let fi = 0, ri = 0;
    for (let wi = 0; wi < WEIGHTS.length; wi++) {
      const [cid, org, type, ] = WEIGHTS[wi];
      const ifaces = IFACE[cid];
      for (let k = 0; k < alloc[wi]; k++) {
        const ts = base + rnd(0, DAY - 60000);
        const isFail = fi < fails && Math.random() < 0.5 && k > alloc[wi] / 3; // 失败散布在后半段
        const isRej = !isFail && ri < rejects && Math.random() < 0.3;
        const status = isFail ? 'fail' : isRej ? 'rejected' : 'success';
        if (status === 'fail') fi++;
        if (status === 'rejected') ri++;
        const retries = status === 'success' ? 0 : rnd(0, 2);
        const iface = pick(ifaces);
        const duration = status === 'success' ? rnd(60, 2400) : status === 'fail' ? rnd(800, 6000) : 2;
        const rows = status === 'success' && type === 'API' && Math.random() < 0.6 ? rnd(1, 50) : null;
        const callId = nextCall();
        insLog.run(nextLog(), org, ts, callId, cid, iface, type, pick(TRIGGERS), duration, status, retries, rows,
          iface + ' · 参数已脱敏', status === 'success' ? 'HTTP 200 · 已按映射处理' : (status === 'rejected' ? '已拒绝 · 原因：连接器停用/配额' : '失败 · 详情见分类'),
          '', status === 'rejected' ? (Math.random() < 0.5 ? 'quota_exceeded' : '') : (status === 'fail' ? pick(['连接失败', '认证失败', '超时']) : ''),
          '[]', null, null);
        total++;
        if (status === 'success') succ++;
        else if (status === 'fail') fail++;
        else rej++;
        if (dayOffset === 0 && status !== 'rejected') quotaTargets[cid] = (quotaTargets[cid] || 0) + 1 + retries;
      }
    }
  }
  console.log(`[seed] call_logs 写入 ${total}（success ${succ} ≈ ${(succ / total * 100).toFixed(1)}% / fail ${fail} / rejected ${rej}；近 7 天分布，今日 ${PLAN[0][1]} 条环比为正）`);
  console.log('[seed] 今日非 rejected 用量（quota 徽标）：', JSON.stringify(quotaTargets), '——消息推送 limit 30 → warn 徽标');
}

store.close();
console.log('[seed] done（未执行任何清理/重置；保留策略未改动）');
