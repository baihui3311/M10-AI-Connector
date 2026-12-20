/* ============================================================
   M10 AI Connector · DSH 插件面板原型 · 种子数据 + 31 工具模拟引擎
   口径对账（功能稿 §2.1 / 界面稿 §10.10）：
   今日 1,284 = 成功 1,266 + 失败 15 + 已拒绝 3；成功率 98.6%
   待处理异常 3 · 今日新增 5 · 启用任务定时未绑定 2
   面板/命令/工具三面全部经 execTool（模拟同源白名单路由 31 op）
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 运行上下文（org / tz；i18n.js、app.js 按持久化覆写） ---------- */
  window.__CTX__ = window.__CTX__ || (function () {
    var tz = 'UTC';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) {}
    return { org: 'org_default', locale: 'zh', tz: tz };
  })();
  window.CTX = function () { return window.__CTX__; };
  function CTX() { return window.__CTX__; }
  function orgId(x) { return x.orgId || 'org_default'; }
  window.orgId = orgId;

  var NOW = new Date('2026-12-19T14:30:00').getTime();
  window.NOW = NOW;
  function t(s) { return new Date(s).getTime(); }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var x = Math.imul(a ^ (a >>> 15), 1 | a);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
  function dayKey(ms) { var d = new Date(ms); return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()); }

  /* ---------- 目标数据表（data.db 自动建表示意） ---------- */
  window.TABLES = [
    { name: 'customers', label: '客户表 customers', pk: 'customer_id', fields: [
      { name: 'customer_id', type: '字符串', required: true }, { name: 'name', type: '字符串', required: true },
      { name: 'phone', type: '字符串', required: false }, { name: 'level', type: '字符串', required: false },
      { name: 'updated_at', type: '日期时间', required: false }] },
    { name: 'orders', label: '订单表 orders', pk: 'order_no', fields: [
      { name: 'order_no', type: '字符串', required: true }, { name: 'customer_id', type: '字符串', required: true },
      { name: 'amount', type: '数字', required: true }, { name: 'status', type: '字符串', required: false },
      { name: 'ordered_at', type: '日期时间', required: false }] },
    { name: 'approvals', label: '审批单表 approvals', pk: 'approval_no', fields: [
      { name: 'approval_no', type: '字符串', required: true }, { name: 'title', type: '字符串', required: true },
      { name: 'applicant', type: '字符串', required: false }, { name: 'status', type: '字符串', required: false },
      { name: 'submitted_at', type: '日期时间', required: false }] }
  ];
  window.SAMPLE_ROWS = {
    customers: [
      { customer_id: 'C-1024', name: '杭州云启科技有限公司', phone: '138****2211', level: 'VIP', updated_at: '2026-12-19 13:58:00' },
      { customer_id: 'C-1077', name: '苏州恒达制造', phone: '137****8845', level: '普通', updated_at: '2026-12-19 13:52:00' },
      { customer_id: 'C-1102', name: '上海澜舟贸易', phone: '150****3320', level: 'VIP', updated_at: '2026-12-19 13:47:00' }
    ],
    orders: [
      { order_no: 'SO-20261219-008', customer_id: 'C-1024', amount: 12800.00, status: 'paid', ordered_at: '2026-12-19 10:21:00' },
      { order_no: 'SO-20261219-011', customer_id: 'C-1077', amount: 5600.50, status: 'pending', ordered_at: '2026-12-19 11:05:00' },
      { order_no: 'SO-20261219-015', customer_id: 'C-1102', amount: 23400.00, status: 'paid', ordered_at: '2026-12-19 12:40:00' }
    ],
    approvals: [
      { approval_no: 'AP-20261218-021', title: '差旅报销申请', applicant: '王敏', status: 'approved', submitted_at: '2026-12-18 16:02:00' },
      { approval_no: 'AP-20261219-003', title: '采购申请-办公设备', applicant: '李强', status: 'pending', submitted_at: '2026-12-19 09:15:00' }
    ]
  };

  /* ---------- 默认数据 ---------- */
  /* 组织主数据（功能稿 §14.1）：org_default 首组织不可停用/删除；subsidiary 示例组织（种子 ≥2 组织） */
  var DEFAULTS = {
    orgs: [
      { id: 'org_default', name: '总部默认组织', nameEn: 'HQ Default', slug: 'org_default', status: 'enabled', locked: true, createdAt: t('2026-11-01T09:00:00') },
      { id: 'org_subsidiary', name: '子公司（示例）', nameEn: 'Subsidiary (demo)', slug: 'subsidiary', status: 'enabled', createdAt: t('2026-12-10T15:20:00') }
    ],
    api: [
      { id: 'c-crm', name: 'CRM 客户系统', desc: '同步客户主数据与跟进记录，写入客户表', baseUrl: 'https://crm.example.com',
        auth: 'bearer', authCfg: { token: 'crm-token-8f21' }, headers: [['Content-Type', 'application/json']],
        timeout: 10000, retries: 2, strategy: 'exp', fixedInterval: 1, enabled: true,
        lastTest: { ok: true, time: t('2026-12-19T12:28:00'), cost: 356 },
        interfaces: [
          { id: 'i-crm-1', name: '获取客户列表', method: 'GET', path: '/api/v1/customers', enabled: true,
            params: [{ name: 'page', pos: 'Query', type: '数字', def: '1', required: false }, { name: 'size', pos: 'Query', type: '数字', def: '50', required: false }],
            root: '$.data.list', table: 'customers', mode: 'upsert', matchKey: 'customer_id',
            mappings: [
              { src: '$.id', target: 'customer_id', type: '字符串', required: true },
              { src: '$.name', target: 'name', type: '字符串', required: true },
              { src: '$.mobile', target: 'phone', type: '字符串', required: false },
              { src: '$.grade', target: 'level', type: '字符串', required: false },
              { src: '$.updatedAt', target: 'updated_at', type: '日期时间', required: false }] },
          { id: 'i-crm-2', name: '获取客户详情', method: 'GET', path: '/api/v1/customers/{id}', enabled: true,
            params: [{ name: 'id', pos: 'Path', type: '字符串', def: 'C-1024', required: true }],
            root: '$.data', table: 'customers', mode: 'upsert', matchKey: 'customer_id',
            mappings: [{ src: '$.id', target: 'customer_id', type: '字符串', required: true }, { src: '$.name', target: 'name', type: '字符串', required: true }] },
          { id: 'i-crm-3', name: '同步客户联系人', method: 'POST', path: '/api/v1/contacts/sync', enabled: true,
            params: [{ name: 'batch', pos: 'Body', type: '字符串', def: 'daily', required: false }],
            root: '$.data.list', table: 'customers', mode: 'insert', matchKey: '',
            mappings: [{ src: '$.cid', target: 'customer_id', type: '字符串', required: true }, { src: '$.cname', target: 'name', type: '字符串', required: true }] },
          { id: 'i-crm-4', name: '获取跟进记录', method: 'GET', path: '/api/v1/follow-ups', enabled: true,
            params: [{ name: 'days', pos: 'Query', type: '数字', def: '7', required: false }],
            root: '$.data.list', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'c-erp', name: 'ERP 订单接口', desc: '拉取订单与发货数据，Upsert 写入订单表', baseUrl: 'https://erp.internal.example.com:8443',
        auth: 'apikey', authCfg: { keyName: 'X-API-Key', keyValue: 'erp-key-3d97', inject: 'header' }, headers: [['Content-Type', 'application/json']],
        timeout: 15000, retries: 2, strategy: 'exp', fixedInterval: 1, enabled: true,
        lastTest: { ok: true, time: t('2026-12-19T13:55:00'), cost: 412 },
        interfaces: [
          { id: 'i-erp-1', name: '获取订单列表', method: 'GET', path: '/open/api/orders', enabled: true,
            params: [{ name: 'status', pos: 'Query', type: '字符串', def: 'paid', required: false }, { name: 'page', pos: 'Query', type: '数字', def: '1', required: false }],
            root: '$.data.list', table: 'orders', mode: 'upsert', matchKey: 'order_no',
            mappings: [
              { src: '$.orderNo', target: 'order_no', type: '字符串', required: true },
              { src: '$.customerId', target: 'customer_id', type: '字符串', required: true },
              { src: '$.totalAmount', target: 'amount', type: '数字', required: true },
              { src: '$.state', target: 'status', type: '字符串', required: false },
              { src: '$.createdAt', target: 'ordered_at', type: '日期时间', required: false }] },
          { id: 'i-erp-2', name: '获取订单详情', method: 'GET', path: '/open/api/orders/{id}', enabled: true,
            params: [{ name: 'id', pos: 'Path', type: '字符串', def: 'SO-20261219-008', required: true }],
            root: '$.data', table: 'orders', mode: 'upsert', matchKey: 'order_no',
            mappings: [{ src: '$.orderNo', target: 'order_no', type: '字符串', required: true }, { src: '$.customerId', target: 'customer_id', type: '字符串', required: true }, { src: '$.totalAmount', target: 'amount', type: '数字', required: true }] },
          { id: 'i-erp-3', name: '推送发货状态', method: 'POST', path: '/open/api/shipments', enabled: true,
            params: [{ name: 'orderNo', pos: 'Body', type: '字符串', def: 'SO-20261219-008', required: true }, { name: 'state', pos: 'Body', type: '字符串', def: 'shipped', required: true }],
            root: '', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'c-oa', name: 'OA 审批', desc: '汇聚审批实例到审批单表（OAuth2 客户端凭证）', baseUrl: 'https://oa.example.com',
        auth: 'oauth2', authCfg: { tokenUrl: 'https://oa.example.com/oauth/token', clientId: 'uap-client', clientSecret: 'oa-secret-77aa', scope: 'approval.read' },
        headers: [], timeout: 10000, retries: 2, strategy: 'fixed', fixedInterval: 3, enabled: true,
        lastTest: { ok: true, time: t('2026-12-19T13:10:00'), cost: 505 },
        interfaces: [
          { id: 'i-oa-1', name: '获取审批实例', method: 'GET', path: '/api/approvals', enabled: true,
            params: [{ name: 'since', pos: 'Query', type: '字符串', def: '2026-12-18', required: false }],
            root: '$.data.list', table: 'approvals', mode: 'upsert', matchKey: 'approval_no',
            mappings: [
              { src: '$.no', target: 'approval_no', type: '字符串', required: true },
              { src: '$.subject', target: 'title', type: '字符串', required: true },
              { src: '$.creator', target: 'applicant', type: '字符串', required: false },
              { src: '$.result', target: 'status', type: '字符串', required: false },
              { src: '$.submitTime', target: 'submitted_at', type: '日期时间', required: false }] },
          { id: 'i-oa-2', name: '获取审批模板', method: 'GET', path: '/api/templates', enabled: true,
            params: [], root: '$.data', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'c-logi', name: '物流查询', desc: '第三方物流轨迹与运费估算（Key 待更换）', baseUrl: 'https://api.logistics-example.com',
        auth: 'apikey', authCfg: { keyName: 'api_key', keyValue: 'logi-key-old', inject: 'query' }, headers: [],
        timeout: 8000, retries: 1, strategy: 'fixed', fixedInterval: 3, enabled: false,
        lastTest: { ok: false, time: t('2026-12-19T14:05:00'), cost: 238, category: '认证失败', msg: 'HTTP 401 · {"error":"invalid_api_key","message":"API key 已失效"}', advice: '请检查 API Key 是否过期或被回收，更新后重新测试' },
        interfaces: [
          { id: 'i-logi-1', name: '轨迹查询', method: 'GET', path: '/v2/tracks', enabled: true,
            params: [{ name: 'waybill', pos: 'Query', type: '字符串', def: 'SF1358824460', required: true }],
            root: '$.data', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { id: 'i-logi-2', name: '运费估算', method: 'POST', path: '/v2/quote', enabled: false,
            params: [{ name: 'weight', pos: 'Body', type: '数字', def: '2.5', required: true }],
            root: '', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'c-weather', name: '天气服务', desc: '公开天气数据，用于园区大屏（暂未启用）', baseUrl: 'https://api.weather-example.com',
        auth: 'none', authCfg: {}, headers: [], timeout: 5000, retries: 1, strategy: 'fixed', fixedInterval: 1, enabled: false,
        lastTest: null,
        interfaces: [
          { id: 'i-weather-1', name: '实时天气', method: 'GET', path: '/v3/now', enabled: true,
            params: [{ name: 'city', pos: 'Query', type: '字符串', def: '330100', required: true }],
            root: '$.now', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'c-sub-hr', orgId: 'org_subsidiary', name: '子公司考勤 API', desc: '子公司考勤与排班数据（示例组织）', baseUrl: 'https://hr.subsidiary.example.com',
        auth: 'apikey', authCfg: { keyName: 'X-API-Key', keyValue: 'sub-key-01a', inject: 'header' }, headers: [],
        timeout: 10000, retries: 2, strategy: 'exp', fixedInterval: 1, enabled: true,
        lastTest: { ok: true, time: t('2026-12-19T09:40:00'), cost: 298 },
        interfaces: [
          { id: 'i-sub-1', name: '获取考勤记录', method: 'GET', path: '/api/attendance', enabled: true,
            params: [{ name: 'date', pos: 'Query', type: '字符串', def: '2026-12-19', required: false }],
            root: '$.data.list', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] }
    ],

    mcp: [
      { id: 'm-fs', name: '文件系统 Server', desc: '读写共享数据目录 /data，stdio 子进程', transport: 'stdio',
        command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/data'], workdir: '/opt/uap',
        url: '', headers: [], sessionTimeout: 60, env: [{ k: 'LOG_LEVEL', v: 'info', secret: false }],
        enabled: true, lastTest: { ok: true, time: t('2026-12-19T12:40:00'), cost: 620, server: 'filesystem-server 1.4.2', protocol: '2025-06-18' },
        discoveredAt: t('2026-12-19T12:41:00'),
        tools: [
          { name: 'read_file', desc: '读取指定路径文件的完整内容', checked: true, mapping: 'configured',
            schema: [{ name: 'path', type: 'string', required: true, desc: '文件绝对路径' }],
            paramMap: [{ name: 'path', source: 'fixed', value: '/data/inbox/orders.json' }],
            root: '$.items', table: 'orders', mode: 'upsert', matchKey: 'order_no',
            mappings: [{ src: '$.order_no', target: 'order_no', type: '字符串', required: true }, { src: '$.customer_id', target: 'customer_id', type: '字符串', required: true }, { src: '$.amount', target: 'amount', type: '数字', required: true }] },
          { name: 'list_directory', desc: '列出目录下的文件与子目录', checked: true, mapping: 'configured',
            schema: [{ name: 'path', type: 'string', required: true, desc: '目录绝对路径' }],
            paramMap: [{ name: 'path', source: 'fixed', value: '/data/inbox' }], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'search_files', desc: '按通配符模式递归搜索文件', checked: true, mapping: 'configured',
            schema: [{ name: 'pattern', type: 'string', required: true, desc: '通配符模式' }, { name: 'path', type: 'string', required: false, desc: '起始目录' }],
            paramMap: [{ name: 'pattern', source: 'fixed', value: '*.json' }, { name: 'path', source: 'fixed', value: '/data' }], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'get_file_info', desc: '获取文件大小、修改时间等元信息', checked: true, mapping: 'configured',
            schema: [{ name: 'path', type: 'string', required: true, desc: '文件绝对路径' }],
            paramMap: [{ name: 'path', source: 'runtime', value: '' }], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'watch_directory', desc: '监听目录变更（服务端已下线该工具）', checked: true, mapping: 'invalid',
            schema: [{ name: 'path', type: 'string', required: true, desc: '目录绝对路径' }],
            paramMap: [{ name: 'path', source: 'fixed', value: '/data/inbox' }], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'write_file', desc: '写入或覆盖文件内容', checked: false, mapping: 'none',
            schema: [{ name: 'path', type: 'string', required: true, desc: '文件绝对路径' }, { name: 'content', type: 'string', required: true, desc: '写入内容' }],
            paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'move_file', desc: '移动或重命名文件', checked: false, mapping: 'none',
            schema: [{ name: 'source', type: 'string', required: true, desc: '源路径' }, { name: 'destination', type: 'string', required: true, desc: '目标路径' }],
            paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'm-db', name: '数据库查询 Server', desc: '只读查询业务库，凭证经环境变量注入', transport: 'stdio',
        command: 'uvx', args: ['mcp-server-postgres'], workdir: '', url: '', headers: [], sessionTimeout: 60,
        env: [{ k: 'DB_CONNECTION', v: 'postgres://readonly:pw@10.0.0.8:5432/biz', secret: true }],
        enabled: true, lastTest: { ok: true, time: t('2026-12-19T14:20:00'), cost: 488, server: 'postgres-mcp 0.9.0', protocol: '2025-06-18' },
        discoveredAt: t('2026-12-19T14:21:00'),
        tools: [
          { name: 'query_orders', desc: '按状态查询订单记录（JSON 返回）', checked: true, mapping: 'configured',
            schema: [{ name: 'status', type: 'string', required: true, desc: '订单状态：paid/pending/shipped' }, { name: 'limit', type: 'number', required: false, desc: '返回条数上限' }, { name: 'since', type: 'string', required: false, desc: '起始日期 YYYY-MM-DD' }],
            paramMap: [{ name: 'status', source: 'fixed', value: 'paid' }, { name: 'limit', source: 'fixed', value: '50' }, { name: 'since', source: 'expr', value: '${today-1d}' }],
            root: '$.items', table: 'orders', mode: 'upsert', matchKey: 'order_no',
            mappings: [{ src: '$.order_no', target: 'order_no', type: '字符串', required: true }, { src: '$.customer_id', target: 'customer_id', type: '字符串', required: true }, { src: '$.amount', target: 'amount', type: '数字', required: true }, { src: '$.ordered_at', target: 'ordered_at', type: '日期时间', required: false }] },
          { name: 'list_tables', desc: '列出可访问的数据表', checked: true, mapping: 'configured',
            schema: [{ name: 'schema', type: 'string', required: false, desc: 'Schema 名，默认 public' }],
            paramMap: [{ name: 'schema', source: 'fixed', value: 'public' }], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'describe_table', desc: '查看表结构定义', checked: false, mapping: 'none',
            schema: [{ name: 'table', type: 'string', required: true, desc: '表名' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'export_csv', desc: '导出查询结果为 CSV 文件', checked: false, mapping: 'none',
            schema: [{ name: 'sql', type: 'string', required: true, desc: '只读 SQL' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'm-kb', name: '知识库检索 Server', desc: '企业知识库语义检索（Streamable HTTP）', transport: 'http',
        command: '', args: [], workdir: '', url: 'https://kb.example.com/mcp', headers: [['X-Tenant', 'uap']], sessionTimeout: 60,
        env: [{ k: 'API_TOKEN', v: 'kb-token-5521', secret: true }],
        enabled: true, lastTest: { ok: true, time: t('2026-12-19T13:25:00'), cost: 351, server: 'kb-search 2.1.0', protocol: '2025-06-18' },
        discoveredAt: t('2026-12-19T13:26:00'),
        tools: [
          { name: 'search_docs', desc: '语义检索知识库文档片段', checked: true, mapping: 'configured',
            schema: [{ name: 'query', type: 'string', required: true, desc: '检索关键词或问题' }, { name: 'top_k', type: 'number', required: false, desc: '返回条数' }, { name: 'space', type: 'string', required: false, desc: '知识空间 ID' }],
            paramMap: [{ name: 'query', source: 'runtime', value: '' }, { name: 'top_k', source: 'fixed', value: '5' }], root: '$.items', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'get_doc', desc: '按文档 ID 获取全文', checked: true, mapping: 'none',
            schema: [{ name: 'doc_id', type: 'string', required: true, desc: '文档 ID' }],
            paramMap: [{ name: 'doc_id', source: 'runtime', value: '' }], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'list_spaces', desc: '列出全部知识空间', checked: false, mapping: 'none',
            schema: [], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'm-ops', name: '远程运维 Server', desc: '主机探活与运维脚本（SSE，网络待修复）', transport: 'sse',
        command: '', args: [], workdir: '', url: 'https://ops.example.com/sse', headers: [], sessionTimeout: 60,
        env: [{ k: 'OPS_TOKEN', v: 'ops-token-9902', secret: true }],
        enabled: false, lastTest: { ok: false, time: t('2026-12-19T14:22:00'), cost: 3000, category: '连接失败', msg: 'SSE 连接被拒绝：connect ECONNREFUSED 10.20.3.15:443', advice: '请确认 Server URL 与网络策略（防火墙 / 白名单）后重测' },
        discoveredAt: t('2026-12-17T10:00:00'),
        tools: [
          { name: 'ping_host', desc: '探测目标主机连通性与延迟', checked: true, mapping: 'configured',
            schema: [{ name: 'host', type: 'string', required: true, desc: '主机名或 IP' }, { name: 'count', type: 'number', required: false, desc: '探测次数' }],
            paramMap: [{ name: 'host', source: 'fixed', value: '10.20.3.15' }, { name: 'count', source: 'fixed', value: '3' }], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'run_script', desc: '执行预置运维脚本', checked: false, mapping: 'none',
            schema: [{ name: 'script', type: 'string', required: true, desc: '脚本名' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'tail_log', desc: '查看服务日志尾部', checked: false, mapping: 'none',
            schema: [{ name: 'service', type: 'string', required: true, desc: '服务名' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'restart_service', desc: '重启指定服务', checked: false, mapping: 'none',
            schema: [{ name: 'service', type: 'string', required: true, desc: '服务名' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'disk_usage', desc: '查看磁盘使用情况', checked: false, mapping: 'none',
            schema: [{ name: 'host', type: 'string', required: true, desc: '主机名或 IP' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] },
      { id: 'm-sub-wiki', orgId: 'org_subsidiary', name: '子公司 Wiki Server', desc: '子团队知识库检索（示例组织）', transport: 'http',
        command: '', args: [], workdir: '', url: 'https://wiki.subsidiary.example.com/mcp', headers: [], sessionTimeout: 60,
        env: [], enabled: true, lastTest: { ok: true, time: t('2026-12-19T10:05:00'), cost: 340, server: 'wiki-mcp 0.4.1', protocol: '2025-06-18' },
        discoveredAt: t('2026-12-19T10:06:00'),
        tools: [
          { name: 'search_wiki', desc: '检索子团队知识库文档', checked: true, mapping: 'none',
            schema: [{ name: 'query', type: 'string', required: true, desc: '检索词' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] },
          { name: 'get_page', desc: '按 ID 获取页面全文', checked: false, mapping: 'none',
            schema: [{ name: 'page_id', type: 'string', required: true, desc: '页面 ID' }], paramMap: [], root: '', table: '', mode: 'insert', matchKey: '', mappings: [] }
        ] }
    ],

    tickets: [
      { id: 'EX-20261219-001', category: '认证失败', level: 'high', status: 'pending', connectorId: 'c-crm', iface: '获取客户列表', type: 'API',
        summary: 'HTTP 401 · invalid_token：Bearer Token 已过期，客户列表同步中断',
        errorFull: 'GET https://crm.example.com/api/v1/customers?page=1&size=50\nHTTP/1.1 401 Unauthorized\nWWW-Authenticate: Bearer error="invalid_token", error_description="The access token expired"\n\n{"error":"invalid_token","error_description":"The access token expired","request_id":"req-9f2c81"}\n\n判定：认证失败（401），按策略不自动重试。建议前往 API 配置更新 Bearer Token 并通过连接测试。',
        first: t('2026-12-19T13:05:12'), last: t('2026-12-19T14:12:08'), count: 5, assignee: '', note: '',
        relatedLogs: [], retries: [],
        history: [{ time: t('2026-12-19T13:05:12'), actor: '系统', action: '创建工单', note: '首次失败自动创建；30 分钟窗口内同类失败聚合计数' }] },
      { id: 'EX-20261219-002', category: '连接失败', level: 'high', status: 'pending', connectorId: 'm-ops', iface: 'ping_host', type: 'MCP',
        summary: 'SSE 连接被拒绝：connect ECONNREFUSED 10.20.3.15:443',
        errorFull: 'MCP transport: SSE\nGET https://ops.example.com/sse\nError: connect ECONNREFUSED 10.20.3.15:443\n    at TCPConnectWrap.afterConnect [as oncomplete] (net.js:1495:16)\n\n自动重试 ×1 仍失败。判定：连接失败（网络不可达 / 连接拒绝）。连接器当前处于停用状态。',
        first: t('2026-12-19T13:20:31'), last: t('2026-12-19T14:05:44'), count: 3, assignee: '', note: '',
        relatedLogs: [], retries: [],
        history: [{ time: t('2026-12-19T13:20:31'), actor: '系统', action: '创建工单', note: '自动重试耗尽后生成工单' }] },
      { id: 'EX-20261219-003', category: '写入失败', level: 'high', status: 'processing', connectorId: 'c-erp', iface: '获取订单列表', type: 'API',
        summary: '目标表约束冲突：orders 主键 order_no 重复（写入模式=追加插入时触发）',
        errorFull: '写入目标表 orders 失败：\nERROR: duplicate key value violates unique constraint "orders_pkey"\n  Detail: Key (order_no)=(SO-20261219-008) already exists.\n\n出错记录：{"orderNo":"SO-20261219-008","customerId":"C-1024","totalAmount":12800.00}\n建议：将该接口写入模式调整为 Upsert（匹配键 order_no）。',
        first: t('2026-12-19T11:40:22'), last: t('2026-12-19T13:58:37'), count: 2, assignee: '管理员', note: '',
        relatedLogs: [], retries: [],
        history: [
          { time: t('2026-12-19T11:40:22'), actor: '系统', action: '创建工单', note: '' },
          { time: t('2026-12-19T13:30:00'), actor: '管理员', action: '认领', note: '排查写入模式配置' }] },
      { id: 'EX-20261219-004', category: '超时', level: 'mid', status: 'pending', connectorId: 'm-kb', iface: 'search_docs', type: 'MCP',
        summary: '工具调用超时：60s 内未返回结果（会话超时阈值 60s）',
        errorFull: 'tools/call search_docs {"query":"季度经营复盘","top_k":5}\nError: MCP call timed out after 60000ms (session timeout)\n\n自动重试 ×1 仍超时。判定：超时。建议检查 Server 负载或调大会话超时。',
        first: t('2026-12-19T13:50:10'), last: t('2026-12-19T14:20:41'), count: 3, assignee: '', note: '',
        relatedLogs: [], retries: [],
        history: [{ time: t('2026-12-19T13:50:10'), actor: '系统', action: '创建工单', note: '' }] },
      { id: 'EX-20261219-005', category: '数据校验失败', level: 'mid', status: 'resolved', connectorId: 'c-erp', iface: '获取订单详情', type: 'API',
        summary: '必填字段缺失：$.customerId 在第 2 条记录中为空，校验失败',
        errorFull: '响应解析成功（$.data），字段映射校验失败：\n  - 记录 #2：必填目标字段 customer_id 的源 $.customerId 值为 null\n原始片段：{"orderNo":"SO-20261219-011","customerId":null,"totalAmount":5600.50}\n\n判定：数据校验失败，不自动重试。',
        first: t('2026-12-19T10:15:02'), last: t('2026-12-19T10:16:44'), count: 2, assignee: '管理员', note: '已联系 ERP 侧补齐 customerId 字段，重试验证通过。',
        relatedLogs: [], retries: [{ time: t('2026-12-19T10:38:00'), kind: '手动重试', result: 'success', logId: '' }],
        history: [
          { time: t('2026-12-19T10:15:02'), actor: '系统', action: '创建工单', note: '' },
          { time: t('2026-12-19T10:20:00'), actor: '管理员', action: '认领', note: '' },
          { time: t('2026-12-19T10:40:00'), actor: '管理员', action: '标记解决', note: '已联系 ERP 侧补齐 customerId 字段，重试验证通过。' }] },
      { id: 'EX-20261218-006', category: '数据校验失败', level: 'mid', status: 'resolved', connectorId: 'm-db', iface: 'query_orders', type: 'MCP',
        summary: '工具执行错误（isError: true）：column "state" does not exist',
        errorFull: 'tools/call query_orders → content[0].text:\n{"isError":true,"message":"ERROR: column \\"state\\" does not exist\\nHint: perhaps you meant \\"status\\"."}\n\n判定：工具执行错误，并入「数据校验失败」大类（子类：工具错误）。',
        first: t('2026-12-18T16:40:12'), last: t('2026-12-18T16:40:12'), count: 1, assignee: '管理员', note: '修正查询列名 state → status，次日验证通过。',
        relatedLogs: [], retries: [],
        history: [
          { time: t('2026-12-18T16:40:12'), actor: '系统', action: '创建工单', note: '' },
          { time: t('2026-12-18T17:05:00'), actor: '管理员', action: '认领', note: '' },
          { time: t('2026-12-19T09:10:00'), actor: '管理员', action: '标记解决', note: '修正查询列名 state → status，次日验证通过。' }] },
      { id: 'EX-20261218-007', category: '连接失败', level: 'high', status: 'resolved', connectorId: 'c-logi', iface: '轨迹查询', type: 'API',
        summary: 'DNS 解析失败：getaddrinfo ENOTFOUND api.logistics-example.com',
        errorFull: 'GET https://api.logistics-example.com/v2/tracks?waybill=SF1358824460\nError: getaddrinfo ENOTFOUND api.logistics-example.com\n\n自动重试 ×1 仍失败。判定：连接失败（DNS 不可达）。',
        first: t('2026-12-18T10:05:00'), last: t('2026-12-18T10:20:00'), count: 2, assignee: '管理员', note: '内网 DNS 缓存污染，刷新后恢复；连接器暂改停用待 Key 更换。',
        relatedLogs: [], retries: [],
        history: [
          { time: t('2026-12-18T10:05:00'), actor: '系统', action: '创建工单', note: '' },
          { time: t('2026-12-18T10:30:00'), actor: '管理员', action: '认领', note: '' },
          { time: t('2026-12-19T08:30:00'), actor: '管理员', action: '标记解决', note: '内网 DNS 缓存污染，刷新后恢复；连接器暂改停用待 Key 更换。' }] },
      { id: 'EX-20261218-008', category: '超时', level: 'mid', status: 'resolved', connectorId: 'c-weather', iface: '实时天气', type: 'API',
        summary: '请求超时：超过 5000ms 阈值，重试 1 次后仍失败',
        errorFull: 'GET https://api.weather-example.com/v3/now?city=330100\nError: timeout of 5000ms exceeded\n\n自动重试 ×1（固定间隔 1s）仍超时。判定：超时。',
        first: t('2026-12-18T09:12:00'), last: t('2026-12-18T09:15:00'), count: 2, assignee: '管理员', note: '第三方服务早高峰限流，已错峰调度；连接器暂停用。',
        relatedLogs: [], retries: [],
        history: [
          { time: t('2026-12-18T09:12:00'), actor: '系统', action: '创建工单', note: '' },
          { time: t('2026-12-18T09:20:00'), actor: '管理员', action: '认领', note: '' },
          { time: t('2026-12-19T09:45:00'), actor: '管理员', action: '标记解决', note: '第三方服务早高峰限流，已错峰调度；连接器暂停用。' }] },
      { id: 'EX-20261217-009', category: '认证失败', level: 'low', status: 'ignored', connectorId: 'm-ops', iface: 'ping_host', type: 'MCP',
        summary: 'MCP 鉴权错误：403 sandbox_rate_limited（沙箱环境已知限流）',
        errorFull: 'SSE https://ops.example.com/sse\nHTTP/1.1 403 Forbidden\n{"error":"sandbox_rate_limited","message":"Sandbox environment quota exceeded"}\n\n判定：认证失败（鉴权错误），不自动重试。',
        first: t('2026-12-17T11:20:00'), last: t('2026-12-17T11:24:00'), count: 2, assignee: '管理员', note: '第三方沙箱环境限流，属已知可接受失败，正式环境切换后自动消除。',
        relatedLogs: [], retries: [],
        history: [
          { time: t('2026-12-17T11:20:00'), actor: '系统', action: '创建工单', note: '' },
          { time: t('2026-12-17T14:00:00'), actor: '管理员', action: '忽略', note: '第三方沙箱环境限流，属已知可接受失败，正式环境切换后自动消除。' }] },
      { id: 'EX-SUB-001', orgId: 'org_subsidiary', category: '数据校验失败', level: 'mid', status: 'pending', connectorId: 'c-sub-hr', iface: '获取考勤记录', type: 'API',
        summary: '必填字段缺失：$.emp_id 在部分记录中为空，校验失败',
        errorFull: 'GET https://hr.subsidiary.example.com/api/attendance?date=2026-12-19\nHTTP/1.1 200 OK\n响应解析成功（$.data.list），字段映射校验失败：\n  - 记录 #7：必填目标字段 emp_id 的源 $.emp_id 值为 null\n\n判定：数据校验失败，不自动重试。',
        first: t('2026-12-19T11:20:00'), last: t('2026-12-19T11:20:00'), count: 1, assignee: '', note: '',
        relatedLogs: [], retries: [],
        history: [{ time: t('2026-12-19T11:20:00'), actor: '系统', action: '创建工单', note: '' }] }
    ],

    /* 采集任务（功能稿 §5）：恰 2 个启用任务未绑定 host_schedule_id */
    tasks: [
      { id: 'T-001', name: 'CRM 客户每日同步', kind: 'API', connectorId: 'c-crm', target: 'i-crm-1',
        schedule: { type: 'daily', time: '08:30:00' }, tz: 'Asia/Shanghai', enabled: true, hostScheduleId: 'SCH-7f21',
        lastRun: t('2026-12-19T08:30:05'), lastOk: true },
      { id: 'T-002', name: 'ERP 订单增量拉取', kind: 'API', connectorId: 'c-erp', target: 'i-erp-1',
        schedule: { type: 'every', seconds: 300 }, tz: 'Asia/Shanghai', enabled: true, hostScheduleId: 'SCH-3d97',
        lastRun: t('2026-12-19T14:25:00'), lastOk: true },
      { id: 'T-003', name: 'OA 审批每日汇聚', kind: 'API', connectorId: 'c-oa', target: 'i-oa-1',
        schedule: { type: 'daily', time: '18:00:00' }, tz: 'Asia/Shanghai', enabled: true, hostScheduleId: '',
        lastRun: null, lastOk: null },
      { id: 'T-004', name: '订单库对账查询', kind: 'MCP', connectorId: 'm-db', target: 'query_orders',
        schedule: { type: 'daily', time: '07:00:00' }, tz: 'Asia/Shanghai', enabled: true, hostScheduleId: '',
        lastRun: null, lastOk: null },
      { id: 'T-005', name: '共享目录订单文件采集', kind: 'MCP', connectorId: 'm-fs', target: 'read_file',
        schedule: { type: 'weekly', weekdays: [1, 3, 5], time: '09:00:00' }, tz: 'Asia/Shanghai', enabled: false, hostScheduleId: '',
        lastRun: t('2026-12-17T09:00:03'), lastOk: true },
      { id: 'T-006', name: '知识库周报检索', kind: 'MCP', connectorId: 'm-kb', target: 'search_docs',
        schedule: { type: 'cron', expr: '0 6 * * 1' }, tz: 'Asia/Shanghai', enabled: false, hostScheduleId: 'SCH-9a44',
        lastRun: t('2026-12-15T06:00:02'), lastOk: true },
      { id: 'T-201', orgId: 'org_subsidiary', name: '考勤记录每日采集', kind: 'API', connectorId: 'c-sub-hr', target: 'i-sub-1',
        schedule: { type: 'daily', time: '07:30:00' }, tz: 'Asia/Shanghai', enabled: false, hostScheduleId: '',
        lastRun: null, lastOk: null }
    ],

    rules: [
      { id: 'r-1', name: '全局失败率告警', metric: '失败率', scope: [], window: 15, threshold: 20, extra: '且调用量 ≥ 10',
        channels: ['面板与命令提示'], silence: 15, enabled: true },
      { id: 'r-2', name: '高危异常即时告警', metric: '异常数', scope: [], window: 5, threshold: 1, extra: '级别=高 的异常新增即记告警事件',
        channels: ['面板与命令提示'], silence: 15, enabled: true }
    ],

    settings: {
      apiTimeout: 10000, apiRetries: 2, apiStrategy: 'exp', mcpRetries: 1, testCap: 30,
      logDays: 30, payloadDays: 7, lastClean: '2026-12-19 03:00', cleaned: 2140
    },
    extraLogs: []
  };

  /* ---------- 会话级持久化（affectUI 版独立键；v2 = v2.1 org/时区结构） ---------- */
  var KEY = 'm10-affectui-db-v2';
  function load() {
    try {
      var raw = sessionStorage.getItem(KEY);
      if (raw) {
        var db = JSON.parse(raw);
        if (db && db.__v === 2) return migrate(db);
      }
      try { sessionStorage.removeItem('m10-affectui-db-v1'); } catch (e) {}
    } catch (e) { /* 回落默认 */ }
    return migrate(JSON.parse(JSON.stringify(DEFAULTS)));
  }
  /* v2.1 迁移：orgs 主数据补齐 + 业务行 orgId 回填（幂等，零损失） */
  function migrate(db) {
    db.__v = 2;
    if (!db.orgs || !db.orgs.length) db.orgs = JSON.parse(JSON.stringify(DEFAULTS.orgs));
    ['api', 'mcp', 'tasks', 'tickets', 'rules'].forEach(function (k) {
      (db[k] || []).forEach(function (x) { if (!x.orgId) x.orgId = 'org_default'; });
    });
    (db.extraLogs || []).forEach(function (l) { if (!l.orgId) l.orgId = 'org_default'; });
    return db;
  }
  window.DB = load();
  window.saveDB = function () { try { sessionStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) { /* 仅内存态 */ } };
  window.resetDB = function () { try { sessionStorage.removeItem(KEY); } catch (e) {} location.reload(); };

  window.findConnector = function (id) {
    var i;
    for (i = 0; i < DB.api.length; i++) if (DB.api[i].id === id) return { c: DB.api[i], type: 'API' };
    for (i = 0; i < DB.mcp.length; i++) if (DB.mcp[i].id === id) return { c: DB.mcp[i], type: 'MCP' };
    return null;
  };
  window.findConnectorByName = function (s) {
    if (!s) return null;
    var f = findConnector(s); if (f) return f;
    var all = DB.api.map(function (c) { return { c: c, type: 'API' }; }).concat(DB.mcp.map(function (c) { return { c: c, type: 'MCP' }; }));
    for (var i = 0; i < all.length; i++) if (all[i].c.name === s) return all[i];
    for (i = 0; i < all.length; i++) if (all[i].c.name.indexOf(s) >= 0) return all[i];
    return null;
  };
  window.findTicket = function (id) { for (var i = 0; i < DB.tickets.length; i++) if (DB.tickets[i].id === id) return DB.tickets[i]; return null; };
  window.findTask = function (id) { for (var i = 0; i < DB.tasks.length; i++) if (DB.tasks[i].id === id) return DB.tasks[i]; return null; };

  /* ---------- 调用日志生成（确定性种子） ---------- */
  var rng = mulberry32(20261219);
  var LOGS = [];
  function enabledApiIfaces() {
    var out = [];
    DEFAULTS.api.forEach(function (c) { if (!c.enabled) return; c.interfaces.forEach(function (f) { if (f.enabled) out.push({ c: c, f: f }); }); });
    return out;
  }
  function enabledMcpTools() {
    var out = [];
    DEFAULTS.mcp.forEach(function (c) { if (!c.enabled) return; c.tools.forEach(function (tl) { if (tl.checked && tl.mapping !== 'invalid') out.push({ c: c, t: tl }); }); });
    return out;
  }
  var API_POOL = enabledApiIfaces(), MCP_POOL = enabledMcpTools();
  function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }
  function apiReqSummary(f) {
    var q = f.params.filter(function (p) { return p.pos === 'Query'; }).map(function (p) { return p.name + '=' + (p.def || '…'); }).join('&');
    return f.method + ' ' + f.path + (q ? '?' + q : '');
  }
  function mcpReqSummary(tl) {
    var args = {};
    (tl.paramMap || []).forEach(function (p) { args[p.name] = p.source !== 'runtime' ? p.value : '…'; });
    var s = tl.name + ' ' + JSON.stringify(args);
    return s.length > 200 ? s.slice(0, 197) + '…' : s;
  }
  function successRes(f) {
    if (f.table && SAMPLE_ROWS[f.table]) return '200 · {"code":0,"data":{"list":[…' + (2 + Math.floor(rng() * 15)) + ' 条],"total":' + (20 + Math.floor(rng() * 200)) + '}}';
    return '200 · {"code":0,"data":{…}}';
  }
  /* 触发方式（功能稿 §6.1 v2 口径） */
  function trigger() { var r = rng(); return r < 0.72 ? '定时投递' : (r < 0.92 ? '模型调用' : '手动试调用'); }
  function duration() { return rng() < 0.006 ? 3100 + Math.floor(rng() * 1800) : 120 + Math.floor(rng() * 560); }
  function pushLog(o) {
    LOGS.push({ id: '', call_id: '', ts: o.ts, orgId: o.orgId || 'org_default', connectorId: o.cid, iface: o.iface, type: o.type,
      trigger: o.trigger || trigger(), duration: o.duration != null ? o.duration : duration(),
      status: o.status, retries: o.retries || 0,
      rows: o.status === 'success' ? (o.rows !== undefined ? o.rows : null) : null,
      reqSummary: o.req, resSummary: o.res, ticket: o.ticket || '', category: o.category || '' });
  }
  function successLog(ts, isApi, orgIdV) {
    if (isApi && API_POOL.length) {
      var e = pick(API_POOL.filter(function (x) { return !orgIdV || orgId(x.c) === orgIdV; })) || pick(API_POOL);
      if (!orgIdV || orgId(e.c) === orgIdV) {
        pushLog({ ts: ts, orgId: orgIdV, cid: e.c.id, iface: e.f.name, type: 'API', status: 'success',
          rows: e.f.table ? 1 + Math.floor(rng() * 18) : null,
          retries: rng() < 0.02 ? 1 : 0, req: apiReqSummary(e.f), res: successRes(e.f) });
      }
    } else if (MCP_POOL.length) {
      var pool = MCP_POOL.filter(function (x) { return !orgIdV || orgId(x.c) === orgIdV; });
      var m = pool.length ? pick(pool) : null;
      if (m) pushLog({ ts: ts, orgId: orgIdV, cid: m.c.id, iface: m.t.name, type: 'MCP', status: 'success',
        rows: m.t.table ? 1 + Math.floor(rng() * 12) : null,
        retries: rng() < 0.02 ? 1 : 0, req: mcpReqSummary(m.t), res: 'isError:false · content[0].text {"items":[…]}' });
    }
  }

  var FAIL_SPEC = [
    { ticket: 'EX-20261219-001', cid: 'c-crm', iface: '获取客户列表', type: 'API', cat: '认证失败', retries: 0, dur: 236,
      times: ['2026-12-19T13:05:12.481', '2026-12-19T13:22:40.107', '2026-12-19T13:41:03.922', '2026-12-19T14:02:55.318', '2026-12-19T14:12:08.654'],
      req: 'GET /api/v1/customers?page=1&size=50', res: '401 · {"error":"invalid_token","error_description":"The access token expired"}' },
    { ticket: 'EX-20261219-002', cid: 'm-ops', iface: 'ping_host', type: 'MCP', cat: '连接失败', retries: 1, dur: 3000,
      times: ['2026-12-19T13:20:31.204', '2026-12-19T13:47:19.881', '2026-12-19T14:05:44.092'],
      req: 'ping_host {"host":"10.20.3.15","count":3}', res: 'Error · connect ECONNREFUSED 10.20.3.15:443' },
    { ticket: 'EX-20261219-003', cid: 'c-erp', iface: '获取订单列表', type: 'API', cat: '写入失败', retries: 0, dur: 842,
      times: ['2026-12-19T11:40:22.530', '2026-12-19T13:58:37.774'],
      req: 'GET /open/api/orders?status=paid&page=1', res: '200 · 写入失败：orders_pkey 冲突 (order_no)=(SO-20261219-008)' },
    { ticket: 'EX-20261219-004', cid: 'm-kb', iface: 'search_docs', type: 'MCP', cat: '超时', retries: 1, dur: 60000,
      times: ['2026-12-19T13:50:10.015', '2026-12-19T14:08:26.443', '2026-12-19T14:20:41.908'],
      req: 'search_docs {"query":"季度经营复盘","top_k":5}', res: 'Error · MCP call timed out after 60000ms' },
    { ticket: 'EX-20261219-005', cid: 'c-erp', iface: '获取订单详情', type: 'API', cat: '数据校验失败', retries: 0, dur: 517,
      times: ['2026-12-19T10:15:02.212', '2026-12-19T10:16:44.606'],
      req: 'GET /open/api/orders/SO-20261219-011', res: '200 · 校验失败：必填字段 customer_id 源值 $.customerId 为 null' },
    { ticket: 'EX-20261218-006', cid: 'm-db', iface: 'query_orders', type: 'MCP', cat: '数据校验失败', retries: 0, dur: 388,
      times: ['2026-12-18T16:40:12.331'],
      req: 'query_orders {"status":"paid","limit":50}', res: 'isError:true · column "state" does not exist' },
    { ticket: 'EX-20261218-007', cid: 'c-logi', iface: '轨迹查询', type: 'API', cat: '连接失败', retries: 1, dur: 2100,
      times: ['2026-12-18T10:05:00.412', '2026-12-18T10:20:00.156'],
      req: 'GET /v2/tracks?waybill=SF1358824460', res: 'Error · getaddrinfo ENOTFOUND api.logistics-example.com' },
    { ticket: 'EX-20261218-008', cid: 'c-weather', iface: '实时天气', type: 'API', cat: '超时', retries: 1, dur: 5000,
      times: ['2026-12-18T09:12:00.220', '2026-12-18T09:15:00.864'],
      req: 'GET /v3/now?city=330100', res: 'Error · timeout of 5000ms exceeded' },
    { ticket: 'EX-20261217-009', cid: 'm-ops', iface: 'ping_host', type: 'MCP', cat: '认证失败', retries: 0, dur: 452,
      times: ['2026-12-17T11:20:00.508', '2026-12-17T11:24:00.077'],
      req: 'ping_host {"host":"10.20.3.15","count":3}', res: '403 · {"error":"sandbox_rate_limited"}' }
  ];
  FAIL_SPEC.forEach(function (sp) {
    sp.times.forEach(function (ts) {
      pushLog({ ts: t(ts), cid: sp.cid, iface: sp.iface, type: sp.type, status: 'fail',
        retries: sp.retries, duration: sp.dur, req: sp.req, res: sp.res, ticket: sp.ticket, category: sp.cat, trigger: '定时投递' });
    });
  });
  var REJECT_SPEC = [
    { ts: '2026-12-19T09:12:30.114', cid: 'c-logi', iface: '轨迹查询', type: 'API', req: 'GET /v2/tracks?waybill=SF1358824460', trigger: '模型调用' },
    { ts: '2026-12-19T11:05:00.772', cid: 'c-weather', iface: '实时天气', type: 'API', req: 'GET /v3/now?city=330100', trigger: '定时投递' },
    { ts: '2026-12-19T12:30:45.369', cid: 'm-ops', iface: 'ping_host', type: 'MCP', req: 'ping_host {"host":"10.20.3.15"}', trigger: '模型调用' },
    { ts: '2026-12-18T15:20:00.101', cid: 'c-weather', iface: '实时天气', type: 'API', req: 'GET /v3/now?city=330100', trigger: '定时投递' },
    { ts: '2026-12-18T18:02:11.900', cid: 'm-ops', iface: 'ping_host', type: 'MCP', req: 'ping_host {"host":"10.20.3.15"}', trigger: '定时投递' },
    { ts: '2026-12-17T16:44:02.510', cid: 'm-ops', iface: 'run_script', type: 'MCP', req: 'run_script {"script":"health-check"}', trigger: '定时投递' },
    { ts: '2026-12-16T08:15:00.001', cid: 'c-weather', iface: '实时天气', type: 'API', req: 'GET /v3/now?city=330100', trigger: '定时投递' },
    { ts: '2026-12-16T20:15:00.002', cid: 'c-weather', iface: '实时天气', type: 'API', req: 'GET /v3/now?city=330100', trigger: '定时投递' },
    { ts: '2026-12-15T12:00:00.003', cid: 'c-logi', iface: '运费估算', type: 'API', req: 'POST /v2/quote', trigger: '定时投递' },
    { ts: '2026-12-13T09:00:00.004', cid: 'c-logi', iface: '轨迹查询', type: 'API', req: 'GET /v2/tracks?waybill=SF1358824460', trigger: '定时投递' }
  ];
  REJECT_SPEC.forEach(function (sp) {
    pushLog({ ts: t(sp.ts), cid: sp.cid, iface: sp.iface, type: sp.type, status: 'rejected', duration: 2,
      req: sp.req, res: '已拒绝 · 原因：连接器停用', trigger: sp.trigger });
  });

  /* ---------- 子公司（org_subsidiary）示例日志：少量成功 + 1 条失败挂 EX-SUB-001 ---------- */
  var SUB_ORG = 'org_subsidiary';
  [['2026-12-19T08:31:12.101', 'c-sub-hr', '获取考勤记录', 'API', 'GET /api/attendance?date=2026-12-19'],
   ['2026-12-19T09:02:40.220', 'c-sub-hr', '获取考勤记录', 'API', 'GET /api/attendance?date=2026-12-19'],
   ['2026-12-19T10:10:05.033', 'c-sub-hr', '获取考勤记录', 'API', 'GET /api/attendance?date=2026-12-19'],
   ['2026-12-19T11:01:48.902', 'm-sub-wiki', 'search_wiki', 'MCP', 'search_wiki {"query":"排班规则"}'],
   ['2026-12-19T12:15:22.441', 'm-sub-wiki', 'search_wiki', 'MCP', 'search_wiki {"query":"考勤异常处理"}'],
   ['2026-12-19T13:40:10.550', 'c-sub-hr', '获取考勤记录', 'API', 'GET /api/attendance?date=2026-12-19'],
   ['2026-12-18T08:30:44.118', 'c-sub-hr', '获取考勤记录', 'API', 'GET /api/attendance?date=2026-12-18'],
   ['2026-12-18T09:44:03.771', 'm-sub-wiki', 'search_wiki', 'MCP', 'search_wiki {"query":"假期政策"}'],
   ['2026-12-18T14:22:19.806', 'c-sub-hr', '获取考勤记录', 'API', 'GET /api/attendance?date=2026-12-18']
  ].forEach(function (r) {
    pushLog({ ts: t(r[0]), orgId: SUB_ORG, cid: r[1], iface: r[2], type: r[3], status: 'success',
      rows: r[3] === 'API' ? 1 + Math.floor(rng() * 9) : null, retries: 0, req: r[4], res: r[3] === 'API' ? '200 · {"code":0,"data":{"list":[…8 条]}}' : 'isError:false · content[0].text {"items":[…]}' });
  });
  pushLog({ ts: t('2026-12-19T11:20:05.318'), orgId: SUB_ORG, cid: 'c-sub-hr', iface: '获取考勤记录', type: 'API', status: 'fail',
    retries: 0, duration: 402, req: 'GET /api/attendance?date=2026-12-19',
    res: '200 · 校验失败：必填字段 emp_id 源值 $.emp_id 为 null', ticket: 'EX-SUB-001', category: '数据校验失败', trigger: '定时投递' });

  var TODAY_HOURS = [8, 6, 5, 4, 6, 10, 24, 60, 110, 150, 170, 180, 190, 196, 165]; // 合计 1284
  var DAY_BASE = new Date('2026-12-19T00:00:00').getTime();
  window.DAY_BASE = DAY_BASE;
  function hourSpecials(dayStart, h) {
    var lo = dayStart + h * 3600000, hi = lo + 3600000, n = 0;
    LOGS.forEach(function (l) { if (l.ts >= lo && l.ts < hi) n++; });
    return n;
  }
  var apiSuccessLeft = 957, mcpSuccessLeft = 309; // 1266 = API 957 + MCP 309
  TODAY_HOURS.forEach(function (count, h) {
    var need = count - hourSpecials(DAY_BASE, h);
    var apiN = h === 14 ? apiSuccessLeft : Math.min(apiSuccessLeft, Math.round(need * 957 / 1266));
    if (apiN > need) apiN = need;
    var mcpN = Math.min(mcpSuccessLeft, need - apiN);
    apiN = need - mcpN;
    if (apiN > apiSuccessLeft) { apiN = apiSuccessLeft; mcpN = need - apiN; }
    apiSuccessLeft -= apiN; mcpSuccessLeft -= mcpN;
    var lo = DAY_BASE + h * 3600000, span = h === 14 ? 1800000 : 3600000, slots = [], i;
    for (i = 0; i < apiN; i++) slots.push(true);
    for (i = 0; i < mcpN; i++) slots.push(false);
    slots.forEach(function (isApi) { successLog(lo + Math.floor(rng() * span), isApi, 'org_default'); });
  });
  var CURVE = [8, 6, 5, 4, 6, 10, 24, 60, 110, 150, 170, 180, 190, 196, 180, 170, 150, 120, 90, 60, 40, 30, 20, 12];
  var CURVE_SUM = CURVE.reduce(function (a, b) { return a + b; }, 0);
  [{ day: '2026-12-18', total: 1180 }, { day: '2026-12-17', total: 1210 }, { day: '2026-12-16', total: 1150 },
   { day: '2026-12-15', total: 980 }, { day: '2026-12-14', total: 1020 }, { day: '2026-12-13', total: 1090 }].forEach(function (d) {
    var dayStart = new Date(d.day + 'T00:00:00').getTime();
    CURVE.forEach(function (w, h) {
      var need = Math.max(0, Math.round(w / CURVE_SUM * d.total) - hourSpecials(dayStart, h));
      for (var i = 0; i < need; i++) successLog(dayStart + h * 3600000 + Math.floor(rng() * 3600000), rng() < 0.754, 'org_default');
    });
  });
  (DB.extraLogs || []).forEach(function (l) { LOGS.push(l); });

  LOGS.sort(function (a, b) { return a.ts - b.ts; });
  var seq = {}, callSeq = {};
  LOGS.forEach(function (l) {
    var k = dayKey(l.ts);
    seq[k] = (seq[k] || 0) + 1;
    l.id = 'LOG-' + k + '-' + pad(seq[k], 6);
    if (!l.call_id) { callSeq[k] = (callSeq[k] || 0) + 1; l.call_id = 'C-' + k + '-' + pad(callSeq[k], 4); }
  });
  window.LOGS = LOGS;
  window.findLog = function (id) { for (var i = 0; i < LOGS.length; i++) if (LOGS[i].id === id) return LOGS[i]; return null; };
  var logClock = 0;
  window.addLog = function (l) {
    /* 统一字段映射：入口把 cid 归一为 connectorId（与种子 pushLog 口径一致），
       保证新日志的表格列 / 连接器筛选 / 详情抽屉三处都能定位连接器；
       v2.1：日志归属产生调用时所在组织（随连接器配置） */
    if (l.cid && !l.connectorId) { l.connectorId = l.cid; delete l.cid; }
    if (!l.orgId) {
      var fc = findConnector(l.connectorId);
      l.orgId = fc ? orgId(fc.c) : CTX().org;
    }
    var ts = l.ts || (NOW + (++logClock) * 1000);
    l.ts = ts;
    var k = dayKey(ts);
    var n = LOGS.filter(function (x) { return dayKey(x.ts) === k; }).length + 1;
    l.id = 'LOG-' + k + '-' + pad(n, 6);
    if (!l.call_id) l.call_id = 'C-' + k + '-' + pad(9000 + n, 4);
    LOGS.push(l); DB.extraLogs.push(l); saveDB();
    return l;
  };

  /* 工单关联日志回填 + 自动重试记录 */
  DB.tickets.forEach(function (tk) {
    if (!tk.relatedLogs || !tk.relatedLogs.length) {
      tk.relatedLogs = LOGS.filter(function (l) { return l.ticket === tk.id; }).map(function (l) { return l.id; });
      if (!tk.retries.length) {
        var autos = { 'EX-20261219-002': 1, 'EX-20261219-004': 1, 'EX-20261218-007': 1, 'EX-20261218-008': 1 };
        var n = autos[tk.id] || 0;
        for (var i = 0; i < n; i++) tk.retries.push({ time: tk.first + 2000 * (i + 1), kind: '自动重试', result: 'fail', logId: tk.relatedLogs[0] || '' });
      }
    }
  });

  /* ---------- 统计口径（v2.1：按当前组织过滤；「今日」按所选时区 00:00 界定，存储仍为时间戳） ---------- */
  function tzDayStart() {
    var tz = CTX().tz || 'UTC';
    try {
      var f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      var p = {}, ms = Date.now();
      f.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
      var off = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute, +p.second) - ms;
      var local = new Date(NOW + off);
      var guess = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
      p = {};
      f.formatToParts(new Date(guess)).forEach(function (x) { p[x.type] = x.value; });
      var off0 = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute, +p.second) - guess;
      return guess - off0;
    } catch (e) { return DAY_BASE; }
  }
  window.tzDayStart = tzDayStart;
  window.todayLogs = function (org) {
    org = org || CTX().org;
    var start = tzDayStart();
    return LOGS.filter(function (l) { return (l.orgId || 'org_default') === org && l.ts >= start && l.ts <= NOW + logClock * 1000 + 60000; });
  };
  window.stats = function (org) {
    org = org || CTX().org;
    var tl = todayLogs(org), ok = 0, fail = 0, rej = 0, api = 0, mcp = 0, durSum = 0;
    var dayStart = tzDayStart();
    tl.forEach(function (l) {
      if (l.status === 'success') { ok++; durSum += l.duration; } else if (l.status === 'fail') fail++; else rej++;
      if (l.type === 'API') api++; else mcp++;
    });
    function inOrg(x) { return (x.orgId || 'org_default') === org; }
    return { total: tl.length, ok: ok, fail: fail, rej: rej, api: api, mcp: mcp,
      rate: tl.length ? ok / tl.length * 100 : 100, avgDur: ok ? Math.round(durSum / ok) : 0,
      pending: DB.tickets.filter(function (x) { return inOrg(x) && x.status === 'pending'; }).length,
      newToday: DB.tickets.filter(function (x) { return inOrg(x) && x.first >= dayStart; }).length,
      apiEnabled: DB.api.filter(function (c) { return inOrg(c) && c.enabled; }).length,
      mcpEnabled: DB.mcp.filter(function (c) { return inOrg(c) && c.enabled; }).length,
      unboundTasks: DB.tasks.filter(function (x) { return inOrg(x) && x.enabled && !x.hostScheduleId; }).length };
  };

  /* ---------- 日志详情合成 ---------- */
  window.buildLogDetail = function (log) {
    var found = findConnector(log.connectorId), c = found ? found.c : null, isApi = log.type === 'API';
    var iface = null, tool = null;
    if (c) {
      if (isApi) c.interfaces.forEach(function (f) { if (f.name === log.iface) iface = f; });
      else c.tools.forEach(function (tl) { if (tl.name === log.iface) tool = tl; });
    }
    var url = '', method = '', headers = [['Content-Type', 'application/json'], ['Accept', 'application/json'], ['User-Agent', 'dsh-ai-connector/0.1']];
    var body = null;
    if (isApi && c) {
      method = iface ? iface.method : 'GET';
      var path = iface ? iface.path : '/' + log.iface;
      path = path.replace('{id}', iface && iface.params[0] ? (iface.params[0].def || 'C-1024') : 'C-1024');
      var q = iface ? iface.params.filter(function (p) { return p.pos === 'Query'; }).map(function (p) { return p.name + '=' + (p.def || '1'); }).join('&') : '';
      url = c.baseUrl + path + (q ? '?' + q : '');
      if (c.auth === 'bearer') headers.push(['Authorization', 'Bearer ••••••••']);
      if (c.auth === 'apikey' && c.authCfg.inject === 'header') headers.push([c.authCfg.keyName || 'X-API-Key', '••••••••']);
      if (c.auth === 'basic') headers.push(['Authorization', 'Basic ••••••••']);
      if (c.auth === 'oauth2') headers.push(['Authorization', 'Bearer ••••••••（自动获取缓存）']);
      (c.headers || []).forEach(function (h) { if (h[0] && !headers.some(function (x) { return x[0] === h[0]; })) headers.push(h); });
      if (method === 'POST' && iface) { body = {}; iface.params.filter(function (p) { return p.pos === 'Body'; }).forEach(function (p) { body[p.name] = p.def || ''; }); }
    } else if (c) {
      method = 'tools/call';
      url = c.transport === 'stdio' ? (c.command + ' ' + (c.args || []).join(' ')) : c.url;
      headers = (c.headers || []).slice();
      (c.env || []).forEach(function (e) { if (e.secret) headers.push(['env:' + e.k, '••••••••']); });
      var args = {};
      if (tool) (tool.paramMap || []).forEach(function (p) { args[p.name] = p.source === 'runtime' ? '季度经营复盘' : p.value; });
      body = { name: log.iface, arguments: args };
    }
    var respCode = log.status === 'success' ? 200 : (log.category === '认证失败' ? (log.resSummary.indexOf('403') >= 0 ? 403 : 401) : (log.status === 'rejected' ? '—' : (log.category === '写入失败' || log.category === '数据校验失败' ? 200 : '—')));
    var respBody;
    if (log.status === 'success') {
      var tbl = iface ? iface.table : (tool ? tool.table : '');
      var rows = tbl && SAMPLE_ROWS[tbl] ? SAMPLE_ROWS[tbl] : [{ id: 1, name: '示例记录 A' }, { id: 2, name: '示例记录 B' }];
      respBody = isApi ? { code: 0, msg: 'ok', data: tbl ? { list: rows, total: rows.length } : rows }
        : { isError: false, content: [{ type: 'text', text: JSON.stringify({ items: rows }) }] };
    } else if (log.status === 'rejected') {
      respBody = { rejected: true, reason: '连接器停用', message: '调度与模型调用均被拒绝，未发起实际请求' };
    } else if (log.category === '认证失败') {
      respBody = { error: 'invalid_token', error_description: 'The access token expired', request_id: 'req-9f2c81' };
    } else if (log.category === '连接失败') {
      respBody = { error: 'connection_refused', message: log.resSummary.replace(/^Error · /, '') };
    } else if (log.category === '超时') {
      respBody = { error: 'timeout', message: log.resSummary.replace(/^Error · /, '') };
    } else if (log.category === '写入失败') {
      respBody = { code: 0, data: { list: SAMPLE_ROWS.orders }, writeError: 'duplicate key value violates unique constraint "orders_pkey"' };
    } else {
      respBody = isApi ? { code: 0, data: { orderNo: 'SO-20261219-011', customerId: null, totalAmount: 5600.50 }, validation: 'customer_id 必填源值缺失' }
        : { isError: true, content: [{ type: 'text', text: '{"message":"ERROR: column \\"state\\" does not exist"}' }] };
    }
    var stages = ['发起请求', '响应到达', '响应解析', '字段映射', '数据校验', '写入目标表'];
    var failIdx = { '连接失败': 0, '认证失败': 1, '超时': 1, '数据校验失败': 4, '写入失败': 5 }[log.category];
    var hasWrite = !!(iface ? iface.table : (tool ? tool.table : ''));
    var d = log.duration, parts = [Math.round(d * .08), Math.round(d * .62), Math.round(d * .08), Math.round(d * .07), Math.round(d * .05), Math.round(d * .10)];
    var pipeline = stages.map(function (name, i) {
      if (log.status === 'rejected') return { name: name, state: 'skip', ms: 0, note: i === 0 ? '连接器停用，调用被拒绝' : '未执行' };
      if (log.status === 'fail') {
        if (i < failIdx) return { name: name, state: 'ok', ms: parts[i] };
        if (i === failIdx) return { name: name, state: 'fail', ms: parts[i], err: log.resSummary };
        return { name: name, state: 'skip', ms: 0, note: '未执行' };
      }
      if (i === 5 && !hasWrite) return { name: name, state: 'skip', ms: 0, note: '未配置写入，跳过' };
      return { name: name, state: 'ok', ms: parts[i], note: i === 5 ? ('写入 ' + (log.rows || 0) + ' 行') : '' };
    });
    return { url: url, method: method, headers: headers, body: body, respCode: respCode, respBody: respBody, pipeline: pipeline, connector: c, isApi: isApi };
  };

  /* ---------- 告警事件（P1/P5 警示条 + 命令总览卡告警行；v2.1 按组织过滤） ---------- */
  window.ALERT_EVENTS = [
    { orgId: 'org_default', time: t('2026-12-19T14:12:10'), rule: '高危异常即时告警', desc: 'CRM 客户系统 · 认证失败（EX-20261219-001）', ticket: 'EX-20261219-001' },
    { orgId: 'org_default', time: t('2026-12-19T14:06:00'), rule: '高危异常即时告警', desc: '远程运维 Server · 连接失败（EX-20261219-002）', ticket: 'EX-20261219-002' },
    { orgId: 'org_default', time: t('2026-12-19T14:00:00'), rule: '全局失败率告警', desc: '15 分钟内失败率 21.4% ≥ 20%，调用量 42', ticket: 'EX-20261219-004' },
    { orgId: 'org_default', time: t('2026-12-19T13:58:40'), rule: '高危异常即时告警', desc: 'ERP 订单接口 · 写入失败（EX-20261219-003）', ticket: 'EX-20261219-003' },
    { orgId: 'org_default', time: t('2026-12-19T13:05:15'), rule: '高危异常即时告警', desc: 'CRM 客户系统 · 认证失败（EX-20261219-001）', ticket: 'EX-20261219-001' },
    { orgId: 'org_subsidiary', time: t('2026-12-19T11:20:30'), rule: '高危异常即时告警', desc: '子公司考勤 API · 数据校验失败（EX-SUB-001）', ticket: 'EX-SUB-001' }
  ];

  /* ============================================================
     异步 op 引擎（call_start / exception_retry 秒回 call_id）
     ============================================================ */
  /* opSeq 从 9000 起：避开种子 call_id 区间（今日 C-20261219-0001…1284），
     且与 addLog 回落编号 9000+n（n≥1285）不重叠 */
  var OPS = {}, opSeq = 9000, ticketSeq = 10;
  window.OPS = OPS;
  var PHASES = ['排队', '请求已发出', '响应到达', '解析与映射', '数据校验', '写入目标表'];
  window.startOp = function (spec) {
    var id = 'C-20261219-' + pad(opSeq++, 4);
    OPS[id] = { call_id: id, spec: spec, t0: Date.now(), dur: 3600 + Math.floor(Math.random() * 2200), done: false, result: null };
    return OPS[id];
  };
  function finalizeOp(op) {
    op.done = true;
    var sp = op.spec, f = findConnector(sp.connectorId), c = f ? f.c : null;
    var isApi = f && f.type === 'API';
    var iface = null, tool = null;
    if (c) {
      if (isApi) c.interfaces.forEach(function (x) { if (x.name === sp.target || x.id === sp.target) iface = x; });
      else c.tools.forEach(function (x) { if (x.name === sp.target) tool = x; });
    }
    var name = iface ? iface.name : (tool ? tool.name : sp.target);
    var table = iface ? iface.table : (tool ? tool.table : '');
    var base = { call_id: op.call_id, duration_ms: op.dur, connector: c ? c.name : sp.connectorId, target: name, dry_run: !!sp.dry };
    var logBase = { cid: sp.connectorId, iface: name, type: isApi ? 'API' : 'MCP', trigger: sp.trigger || (sp.kind === 'retry' ? '异常重试' : '手动试调用'), duration: op.dur, call_id: op.call_id };
    if (!c) { op.result = Object.assign(base, { ok: false, status: 'failed', error: { code: 'not_found', message: '连接器不存在' } }); return; }
    if (!c.enabled && !sp.allowDisabled) {
      var rl = addLog(Object.assign({}, logBase, { status: 'rejected', duration: 2, req: name, resSummary: '已拒绝 · 原因：连接器停用', reqSummary: name, res: '已拒绝 · 原因：连接器停用' }));
      op.result = Object.assign(base, { ok: true, status: 'rejected', log_id: rl.id, error: { code: 'disabled', message: '连接器停用，调用被拒绝' } });
      return;
    }
    var failCat = c.id === 'c-logi' ? '认证失败' : (c.id === 'm-ops' ? '连接失败' : '');
    if (failCat) {
      var msg = failCat === '认证失败' ? 'HTTP 401 · API key 已失效' : 'connect ECONNREFUSED 10.20.3.15:443';
      var fl = addLog(Object.assign({}, logBase, { status: 'fail', category: failCat, retries: isApi ? c.retries : 1,
        reqSummary: name, resSummary: (failCat === '认证失败' ? '401 · ' : 'Error · ') + msg }));
      var tk = sp.ticket ? findTicket(sp.ticket) : null;
      if (!tk) {
        tk = DB.tickets.filter(function (x) { return x.connectorId === c.id && x.iface === name && x.category === failCat && (x.status === 'pending' || x.status === 'processing'); })[0];
      }
      if (tk) {
        tk.count++; tk.last = fl.ts; tk.relatedLogs.push(fl.id);
        if (sp.kind === 'retry') tk.retries.push({ time: fl.ts, kind: '手动重试', result: 'fail', logId: fl.id });
        if (tk.status === 'resolved' || tk.status === 'ignored') { tk.status = 'pending'; tk.history.push({ time: fl.ts, actor: '系统', action: '重新打开', note: '同类再次失败自动重开' }); }
        fl.ticket = tk.id;
      }
      saveDB();
      op.result = Object.assign(base, { ok: true, status: 'failed', log_id: fl.id, ticket_id: tk ? tk.id : '', retries: logBase.retries || 0, error: { code: failCat, message: msg } });
      return;
    }
    var rows = table && SAMPLE_ROWS[table] ? SAMPLE_ROWS[table].length : (table ? 3 : null);
    var sl = addLog(Object.assign({}, logBase, { status: 'success', rows: sp.dry ? null : rows,
      reqSummary: name + (sp.dry ? '（dry_run）' : ''), resSummary: isApi ? '200 · {"code":0,"data":{…}}' : 'isError:false · content[0].text', retries: 0 }));
    if (sp.kind === 'retry' && sp.ticket) {
      var tk2 = findTicket(sp.ticket);
      if (tk2) { tk2.retries.push({ time: sl.ts, kind: '手动重试', result: 'success', logId: sl.id }); tk2.relatedLogs.push(sl.id); saveDB(); }
    }
    op.result = Object.assign(base, { ok: true, status: 'completed', log_id: sl.id, rows_written: sp.dry ? 0 : rows, table: table, retries: 0 });
  }
  window.callStatus = function (id) {
    var op = OPS[id];
    if (!op) return { ok: false, error: { code: 'not_found', message: 'call_id 不存在或已过期' } };
    var el = Date.now() - op.t0;
    if (el < op.dur && !op.done) {
      var idx = Math.min(5, Math.floor(el / op.dur * 6));
      return { ok: true, call_id: id, status: 'running', phase: PHASES[idx], phase_index: idx,
        progress: Math.min(96, Math.round(el / op.dur * 100)), elapsed_ms: el, retries: 0 };
    }
    if (!op.done) finalizeOp(op);
    return op.result;
  };

  /* ============================================================
     execTool：31 个 MCP 工具模拟（同源白名单路由的唯一入口）
     ============================================================ */
  function ok(o) { return Object.assign({ ok: true }, o || {}); }
  function err(code, message) { return { ok: false, error: { code: code, message: message } }; }
  function maskApi(c) {
    var cfg = {};
    Object.keys(c.authCfg || {}).forEach(function (k) {
      cfg[k] = /token|key|secret|password/i.test(k) && k !== 'keyName' ? '••••' : c.authCfg[k];
    });
    return { id: c.id, name: c.name, desc: c.desc, base_url: c.baseUrl, auth: c.auth, auth_cfg: cfg,
      enabled: c.enabled, timeout_ms: c.timeout, retries: c.retries, strategy: c.strategy,
      endpoints: c.interfaces.length, last_test: c.lastTest };
  }
  function maskMcp(c) {
    return { id: c.id, name: c.name, desc: c.desc, transport: c.transport, enabled: c.enabled,
      command: c.command, args: c.args, url: c.url, session_timeout_s: c.sessionTimeout,
      env: (c.env || []).map(function (e) { return { k: e.k, v: e.secret ? '••••' : e.v, secret: e.secret }; }),
      tools_checked: c.tools.filter(function (x) { return x.checked; }).length, tools_total: c.tools.length,
      discovered_at: c.discoveredAt, last_test: c.lastTest };
  }
  function resolveApi(id, org) { return DB.api.filter(function (c) { return (c.id === id || c.name === id) && (!org || orgId(c) === org); })[0]; }
  function resolveMcp(id, org) { return DB.mcp.filter(function (c) { return (c.id === id || c.name === id) && (!org || orgId(c) === org); })[0]; }
  /* org 隔离：目标存在于他组织 → org_mismatch；不存在 → not_found（功能稿 §14.1-4） */
  function orgGate(pool, id) {
    if (pool.some(function (x) { return x.id === id; })) return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
    return err('not_found', '对象不存在');
  }
  function testResult(c, isApi) {
    var time = NOW + (++logClock) * 1000;
    if (c.id === 'c-logi' || c.id === 'm-ops') {
      c.lastTest = { ok: false, time: time, cost: c.id === 'c-logi' ? 238 : 3000,
        category: c.id === 'c-logi' ? '认证失败' : '连接失败',
        msg: c.id === 'c-logi' ? 'HTTP 401 · {"error":"invalid_api_key","message":"API key 已失效"}' : 'SSE 连接被拒绝：connect ECONNREFUSED 10.20.3.15:443',
        advice: c.id === 'c-logi' ? '请检查 API Key 是否过期或被回收，更新后重新测试' : '请确认 Server URL 与网络策略（防火墙 / 白名单）后重测' };
    } else {
      var cost = 280 + Math.floor(Math.random() * 400);
      c.lastTest = isApi ? { ok: true, time: time, cost: cost }
        : { ok: true, time: time, cost: cost, server: (c.lastTest && c.lastTest.server) || (c.name + ' 1.0.0'), protocol: '2025-06-18' };
    }
    saveDB();
    return ok({ id: c.id, name: c.name, result: c.lastTest });
  }
  function filterLogs(a) {
    var kw = (a.keyword || '').toLowerCase();
    var lo = a.from || 0, hi = a.to || Infinity;
    var org = a.org_id || 'org_default';
    return LOGS.filter(function (l) {
      if ((l.orgId || 'org_default') !== org) return false;
      if (l.ts < lo || l.ts > hi) return false;
      if (a.type && l.type !== a.type) return false;
      if (a.connector_id && l.connectorId !== a.connector_id) return false;
      if (a.status && l.status !== a.status) return false;
      if (kw && (l.iface + l.reqSummary + l.resSummary + l.id + l.call_id).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (x, y) { return y.ts - x.ts; });
  }
  function taskOut(x) {
    var f = findConnector(x.connectorId);
    var targetName = x.target;
    if (f && x.kind === 'API') f.c.interfaces.forEach(function (i) { if (i.id === x.target) targetName = i.name; });
    return { task_id: x.id, name: x.name, kind: x.kind, connector: f ? f.c.name : x.connectorId, connector_id: x.connectorId,
      target: x.target, target_name: targetName, schedule: x.schedule, tz: x.tz, enabled: x.enabled,
      host_schedule_id: x.hostScheduleId, last_run: x.lastRun, last_ok: x.lastOk };
  }
  function hostScheduleRequest(x) {
    var req = { title: 'M10 AI Connector · ' + x.name, prompt: '执行 M10 AI Connector 采集任务 ' + x.id };
    if (x.schedule.type === 'daily') req.daily = { time: x.schedule.time };
    else if (x.schedule.type === 'weekly') req.weekly = { time: x.schedule.time, weekdays: x.schedule.weekdays };
    else if (x.schedule.type === 'every') req.every_seconds = x.schedule.seconds;
    else req.cron = x.schedule.expr;
    return req;
  }

  var TOOLS = {
    api_create: function (a) {
      if (!a.name || !a.base_url) return err('invalid_args', 'name 与 base_url 必填');
      var org = a.org_id || 'org_default';
      if (DB.api.some(function (c) { return orgId(c) === org && c.name === a.name; })) return err('duplicate', '名称已存在');
      var c = { id: 'c-' + Date.now(), orgId: org, name: a.name, desc: a.desc || '', baseUrl: a.base_url.replace(/\/+$/, ''),
        auth: a.auth || 'none', authCfg: a.auth_cfg || {}, headers: a.headers || [], timeout: a.timeout || DB.settings.apiTimeout,
        retries: a.retries != null ? a.retries : DB.settings.apiRetries, strategy: a.strategy || DB.settings.apiStrategy,
        fixedInterval: 1, enabled: false, lastTest: null, interfaces: [] };
      DB.api.push(c); saveDB();
      return ok({ id: c.id, name: c.name, enabled: false, note: '新建默认停用，请先 api_test' });
    },
    api_list: function (a) {
      var kw = (a.keyword || '').toLowerCase();
      var org = a.org_id || 'org_default';
      var items = DB.api.filter(function (c) { return orgId(c) === org && (!kw || (c.name + c.desc + c.baseUrl).toLowerCase().indexOf(kw) >= 0); });
      return ok({ items: items.map(maskApi), total: items.length });
    },
    api_info: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveApi(a.id, org);
      return c ? ok({ connector: maskApi(c), endpoints: c.interfaces }) : orgGate(DB.api, a.id);
    },
    api_update: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveApi(a.id, org); if (!c) return orgGate(DB.api, a.id);
      ['name', 'desc', 'timeout', 'retries', 'strategy', 'fixedInterval'].forEach(function (k) { if (a[k] !== undefined) c[k] = a[k]; });
      if (a.base_url !== undefined) c.baseUrl = a.base_url;
      if (a.auth !== undefined) c.auth = a.auth;
      if (a.auth_cfg) Object.keys(a.auth_cfg).forEach(function (k) { if (a.auth_cfg[k] !== '') c.authCfg[k] = a.auth_cfg[k]; });
      if (a.headers !== undefined) c.headers = a.headers;
      if (a.enabled !== undefined) c.enabled = !!a.enabled;
      saveDB(); return ok({ id: c.id, enabled: c.enabled });
    },
    api_delete: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveApi(a.id, org); if (!c) return orgGate(DB.api, a.id);
      if (c.enabled) return err('enabled', '启用中的连接器须先停用再删除');
      var tasks = DB.tasks.filter(function (x) { return x.connectorId === c.id; });
      DB.api = DB.api.filter(function (x) { return x !== c; });
      DB.tasks = DB.tasks.filter(function (x) { return x.connectorId !== c.id; });
      saveDB();
      return ok({ deleted: c.id, endpoints_deleted: c.interfaces.length, tasks_deleted: tasks.length,
        orphan_schedules: tasks.filter(function (x) { return x.hostScheduleId; }).map(function (x) { return x.hostScheduleId; }) });
    },
    api_test: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveApi(a.id, org);
      return c ? testResult(c, true) : orgGate(DB.api, a.id);
    },
    endpoint_save: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveApi(a.connector_id, org); if (!c) return orgGate(DB.api, a.connector_id);
      var ep = a.endpoint || {};
      if (!ep.name || !ep.path) return err('invalid_args', 'endpoint.name 与 endpoint.path 必填');
      var exist = c.interfaces.filter(function (x) { return x.id === ep.id; })[0];
      if (exist) { Object.assign(exist, ep); }
      else { ep.id = ep.id || 'i-' + Date.now(); ep.enabled = ep.enabled !== false; c.interfaces.push(ep); }
      saveDB(); return ok({ connector_id: c.id, endpoint_id: ep.id });
    },
    endpoint_delete: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveApi(a.connector_id, org); if (!c) return orgGate(DB.api, a.connector_id);
      var n = c.interfaces.length;
      c.interfaces = c.interfaces.filter(function (x) { return x.id !== a.endpoint_id; });
      if (c.interfaces.length === n) return err('not_found', '端点不存在');
      saveDB(); return ok({ deleted: a.endpoint_id });
    },
    mcp_create: function (a) {
      if (!a.name || !a.transport) return err('invalid_args', 'name 与 transport 必填');
      var org = a.org_id || 'org_default';
      if (DB.mcp.some(function (c) { return orgId(c) === org && c.name === a.name; })) return err('duplicate', '名称已存在');
      var c = { id: 'm-' + Date.now(), orgId: org, name: a.name, desc: a.desc || '', transport: a.transport,
        command: a.command || '', args: a.args || [], workdir: a.workdir || '', url: a.url || '', headers: a.headers || [],
        sessionTimeout: a.session_timeout || 60, env: a.env || [], enabled: false, lastTest: null, discoveredAt: null, tools: [] };
      DB.mcp.push(c); saveDB(); return ok({ id: c.id, enabled: false, note: '新建默认停用，请先 mcp_test' });
    },
    mcp_list: function (a) {
      var kw = (a.keyword || '').toLowerCase();
      var org = a.org_id || 'org_default';
      var items = DB.mcp.filter(function (c) { return orgId(c) === org && (!kw || (c.name + c.desc).toLowerCase().indexOf(kw) >= 0); });
      return ok({ items: items.map(maskMcp), total: items.length });
    },
    mcp_info: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveMcp(a.id, org);
      return c ? ok({ connector: maskMcp(c), tools: c.tools }) : orgGate(DB.mcp, a.id);
    },
    mcp_update: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveMcp(a.id, org); if (!c) return orgGate(DB.mcp, a.id);
      ['name', 'desc', 'command', 'args', 'workdir', 'url', 'headers', 'env', 'sessionTimeout'].forEach(function (k) { if (a[k] !== undefined) c[k] = a[k]; });
      if (a.enabled !== undefined) c.enabled = !!a.enabled;
      saveDB(); return ok({ id: c.id, enabled: c.enabled });
    },
    mcp_delete: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveMcp(a.id, org); if (!c) return orgGate(DB.mcp, a.id);
      if (c.enabled) return err('enabled', '启用中的连接器须先停用再删除');
      var checked = c.tools.filter(function (x) { return x.checked; }).length;
      var tasks = DB.tasks.filter(function (x) { return x.connectorId === c.id; });
      DB.mcp = DB.mcp.filter(function (x) { return x !== c; });
      DB.tasks = DB.tasks.filter(function (x) { return x.connectorId !== c.id; });
      saveDB();
      return ok({ deleted: c.id, tool_mappings_deleted: checked, tasks_deleted: tasks.length,
        orphan_schedules: tasks.filter(function (x) { return x.hostScheduleId; }).map(function (x) { return x.hostScheduleId; }) });
    },
    mcp_test: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveMcp(a.id, org);
      return c ? testResult(c, false) : orgGate(DB.mcp, a.id);
    },
    mcp_tools_refresh: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveMcp(a.id, org); if (!c) return orgGate(DB.mcp, a.id);
      if (!c.lastTest || !c.lastTest.ok) return err('untested', '请先通过连接测试（mcp_test）再发现工具');
      c.discoveredAt = NOW + (++logClock) * 1000; saveDB();
      return ok({ id: c.id, discovered_at: c.discoveredAt, total: c.tools.length,
        tools: c.tools.map(function (x) { return { name: x.name, desc: x.desc, checked: x.checked, mapping: x.mapping, schema: x.schema }; }) });
    },
    mcp_tool_map: function (a) {
      var org = a.org_id || 'org_default';
      var c = resolveMcp(a.id || a.connector_id, org); if (!c) return orgGate(DB.mcp, a.id || a.connector_id);
      var tl = c.tools.filter(function (x) { return x.name === a.tool; })[0];
      if (!tl) return err('not_found', '工具不存在');
      if (a.checked !== undefined) tl.checked = !!a.checked;
      ['paramMap', 'root', 'table', 'mode', 'matchKey', 'mappings'].forEach(function (k) { if (a[k] !== undefined) tl[k] = a[k]; });
      if (tl.mapping === 'invalid' && !tl.checked) tl.mapping = 'none';
      else if (a.mappings || a.paramMap) tl.mapping = (tl.table && (a.mappings || tl.mappings || []).length) || (a.paramMap || tl.paramMap || []).length ? 'configured' : tl.mapping;
      saveDB(); return ok({ id: c.id, tool: tl.name, checked: tl.checked, mapping: tl.mapping });
    },
    task_create: function (a) {
      if (!a.name || !a.connector_id || !a.target) return err('invalid_args', 'name / connector_id / target 必填');
      var org = a.org_id || 'org_default';
      var f = findConnector(a.connector_id);
      if (!f) return orgGate(DB.api.concat(DB.mcp), a.connector_id);
      if (orgId(f.c) !== org) return err('org_mismatch', '目标属于其他组织，当前组织不可见（org_mismatch）');
      var x = { id: 'T-' + pad(DB.tasks.length + 1, 3), orgId: org, name: a.name, kind: f.type, connectorId: a.connectorId || a.connector_id, target: a.target,
        schedule: a.schedule || { type: 'daily', time: '08:00:00' }, tz: a.tz || 'Asia/Shanghai', enabled: a.enabled !== false, hostScheduleId: '', lastRun: null, lastOk: null };
      DB.tasks.push(x); saveDB();
      return ok({ task: taskOut(x), host_schedule_request: hostScheduleRequest(x),
        note: '请把 host_schedule_request 原样作为宿主 schedule_create 的 arguments 调用，拿到 ScheduleId 后 task_update 回填' });
    },
    task_list: function (a) {
      var org = a.org_id || 'org_default';
      var items = DB.tasks.filter(function (x) { return orgId(x) === org && (!a.kind || x.kind === a.kind); });
      return ok({ items: items.map(taskOut), total: items.length, unbound_enabled: items.filter(function (x) { return x.enabled && !x.hostScheduleId; }).length });
    },
    task_update: function (a) {
      var org = a.org_id || 'org_default';
      var x = DB.tasks.filter(function (y) { return y.id === (a.id || a.task_id); })[0];
      if (!x) return orgGate(DB.tasks, a.id || a.task_id);
      if (orgId(x) !== org) return orgGate(DB.tasks, x.id);
      if (a.host_schedule_id !== undefined) x.hostScheduleId = a.host_schedule_id;
      if (a.enabled !== undefined) x.enabled = !!a.enabled;
      if (a.name !== undefined) x.name = a.name;
      if (a.schedule !== undefined) x.schedule = a.schedule;
      saveDB(); return ok({ task: taskOut(x), host_schedule_request: hostScheduleRequest(x) });
    },
    task_delete: function (a) {
      var org = a.org_id || 'org_default';
      var x = DB.tasks.filter(function (y) { return y.id === (a.id || a.task_id); })[0];
      if (!x) return orgGate(DB.tasks, a.id || a.task_id);
      if (orgId(x) !== org) return orgGate(DB.tasks, x.id);
      DB.tasks = DB.tasks.filter(function (y) { return y !== x; }); saveDB();
      return ok({ deleted: x.id, host_schedule_id: x.hostScheduleId || null,
        note: x.hostScheduleId ? '该任务已绑定宿主定时，请用 schedule_delete 清理孤儿定时' : '未绑定定时，无孤儿风险' });
    },
    call_start: function (a) {
      var org = a.org_id || 'org_default';
      var cid = a.connector_id, target = a.target, trigger = a.trigger || '模型调用';
      if (a.task_id) {
        var x = DB.tasks.filter(function (y) { return y.id === a.task_id; })[0];
        if (!x) return orgGate(DB.tasks, a.task_id);
        if (orgId(x) !== org) return orgGate(DB.tasks, x.id);
        cid = x.connectorId; target = x.target; trigger = '定时投递';
        var ff = findConnector(cid);
        if (ff && x.kind === 'API') ff.c.interfaces.forEach(function (i) { if (i.id === target) target = i.name; });
        x.lastRun = NOW + (++logClock) * 1000;
      }
      if (!cid || !target) return err('invalid_args', '需要 task_id 或 connector_id + target');
      var f = findConnector(cid); if (!f) return orgGate(DB.api.concat(DB.mcp), cid);
      if (orgId(f.c) !== org) return orgGate((f.type === 'API' ? DB.api : DB.mcp), f.c.id);
      if (a.dry_run) trigger = '手动试调用';
      var op = startOp({ kind: 'call', connectorId: cid, target: target, dry: !!a.dry_run, trigger: trigger, org: org });
      saveDB();
      return ok({ call_id: op.call_id, status: 'running', note: '已受理，请用 call_status 轮询至终态' });
    },
    call_status: function (a) { return callStatus(a.call_id); },
    list_logs: function (a) {
      var list = filterLogs(a || {});
      var page = a.page || 1, size = Math.min(a.page_size || 20, 50);
      var okN = 0, failN = 0, rejN = 0;
      list.forEach(function (l) { if (l.status === 'success') okN++; else if (l.status === 'fail') failN++; else rejN++; });
      return ok({ items: list.slice((page - 1) * size, page * size), total: list.length, page: page, page_size: size,
        stats: { success: okN, fail: failN, rejected: rejN } });
    },
    log_info: function (a) {
      var org = a.org_id || 'org_default';
      var l = LOGS.filter(function (x) { return x.id === (a.id || a.log_id); })[0];
      if (!l) return orgGate(LOGS.map(function (x) { return { id: x.id, orgId: x.orgId }; }), a.id || a.log_id);
      if ((l.orgId || 'org_default') !== org) return orgGate(LOGS.map(function (x) { return { id: x.id, orgId: x.orgId }; }), l.id);
      return ok({ log: l, detail: buildLogDetail(l) });
    },
    export_logs: function (a) {
      var list = filterLogs(a || {});
      if (list.length > 10000) return err('too_many', '筛选结果 ' + list.length + ' 条超过单次导出上限 10000，请缩小时间范围或增加筛选条件');
      var path = 'C:\\Users\\admin\\AppData\\Local\\dsh-ai-connector\\exports\\logs-20261219-1430.csv';
      return ok({ path: path, count: list.length, note: 'CSV 已写入本机 exports 目录（原型模拟，不产生真实文件）' });
    },
    list_exceptions: function (a) {
      var org = a.org_id || 'org_default';
      var items = DB.tickets.filter(function (x) {
        if (orgId(x) !== org) return false;
        if (a.status && x.status !== a.status) return false;
        if (!a.all && !a.status && (x.status === 'resolved' || x.status === 'ignored')) return false;
        return true;
      });
      var lv = { high: 0, mid: 1, low: 2 };
      items = items.slice().sort(function (x, y) { return lv[x.level] - lv[y.level] || y.last - x.last; });
      return ok({ items: items, total: items.length,
        counts: { pending: DB.tickets.filter(function (x) { return orgId(x) === org && x.status === 'pending'; }).length,
          processing: DB.tickets.filter(function (x) { return orgId(x) === org && x.status === 'processing'; }).length,
          resolved_today: DB.tickets.filter(function (x) { return orgId(x) === org && x.status === 'resolved' && x.last >= tzDayStart(); }).length,
          ignored: DB.tickets.filter(function (x) { return orgId(x) === org && x.status === 'ignored'; }).length } });
    },
    exception_info: function (a) {
      var org = a.org_id || 'org_default';
      var tk = findTicket(a.id || a.ticket_id);
      if (!tk) return orgGate(DB.tickets, a.id || a.ticket_id);
      if (orgId(tk) !== org) return orgGate(DB.tickets, tk.id);
      return ok({ ticket: tk });
    },
    exception_update: function (a) {
      var org = a.org_id || 'org_default';
      var tk = findTicket(a.id || a.ticket_id);
      if (!tk) return orgGate(DB.tickets, a.id || a.ticket_id);
      if (orgId(tk) !== org) return orgGate(DB.tickets, tk.id);
      var act = a.action, note = a.note || '';
      if ((act === 'resolve' || act === 'ignore') && !note.trim()) return err('note_required', '请填写处理备注');
      var time = NOW + (++logClock) * 1000;
      if (act === 'claim') { tk.status = 'processing'; tk.assignee = '管理员'; tk.history.push({ time: time, actor: '管理员', action: '认领', note: note }); }
      else if (act === 'resolve') { tk.status = 'resolved'; tk.note = note; tk.last = time; tk.history.push({ time: time, actor: '管理员', action: '标记解决', note: note }); }
      else if (act === 'ignore') { tk.status = 'ignored'; tk.note = note; tk.history.push({ time: time, actor: '管理员', action: '忽略', note: note }); }
      else if (act === 'reopen') { tk.status = 'pending'; tk.assignee = ''; tk.history.push({ time: time, actor: '管理员', action: '重新打开', note: note }); }
      else if (act === 'level') { tk.level = a.level; tk.history.push({ time: time, actor: '管理员', action: '调整级别', note: '级别调整为 ' + a.level }); }
      else return err('invalid_args', 'action 须为 claim|resolve|ignore|reopen');
      saveDB(); return ok({ ticket_id: tk.id, status: tk.status });
    },
    exception_retry: function (a) {
      var org = a.org_id || 'org_default';
      var tk = findTicket(a.id || a.ticket_id);
      if (!tk) return orgGate(DB.tickets, a.id || a.ticket_id);
      if (orgId(tk) !== org) return orgGate(DB.tickets, tk.id);
      var f = findConnector(tk.connectorId);
      if (f && !f.c.enabled && !a.allow_disabled) return err('disabled_confirm', '连接器已停用，重试将临时放行本次调用，请确认（allow_disabled=true）');
      var op = startOp({ kind: 'retry', connectorId: tk.connectorId, target: tk.iface, ticket: tk.id, allowDisabled: !!a.allow_disabled, trigger: '异常重试', org: org });
      return ok({ call_id: op.call_id, ticket_id: tk.id, status: 'running', note: '已受理，请用 call_status 轮询至终态' });
    },
    alert_rules: function (a) {
      var act = a.action || 'list';
      var org = a.org_id || 'org_default';
      if (act === 'list') return ok({ rules: DB.rules.filter(function (r) { return orgId(r) === org; }), events: ALERT_EVENTS.filter(function (e) { return orgId(e) === org; }) });
      if (act === 'save') {
        var r = a.rule || {};
        if (!r.name) return err('invalid_args', 'rule.name 必填');
        var exist = DB.rules.filter(function (x) { return x.id === r.id; })[0];
        if (exist) {
          if (orgId(exist) !== org) return orgGate(DB.rules, exist.id);
          Object.assign(exist, r);
        } else { r.id = 'r-' + Date.now(); r.orgId = org; r.enabled = r.enabled !== false; DB.rules.push(r); }
        saveDB(); return ok({ rule_id: r.id });
      }
      if (act === 'delete') {
        var target = DB.rules.filter(function (x) { return x.id === a.id; })[0];
        if (!target) return orgGate(DB.rules, a.id);
        if (orgId(target) !== org) return orgGate(DB.rules, target.id);
        DB.rules = DB.rules.filter(function (x) { return x !== target; });
        saveDB(); return ok({ deleted: a.id });
      }
      return err('invalid_args', 'action 须为 list|save|delete');
    },
    plugin_settings: function (a) {
      var act = a.action || 'get';
      if (act === 'set') {
        ['apiTimeout', 'apiRetries', 'apiStrategy', 'mcpRetries', 'logDays', 'payloadDays'].forEach(function (k) {
          if (a[k] !== undefined) DB.settings[k] = a[k];
        });
        saveDB();
      }
      return ok({ settings: DB.settings, version: '0.1.0', tools: 31,
        meta_db_path: 'C:\\Users\\admin\\AppData\\Local\\dsh-ai-connector\\meta.db',
        data_db_path: 'C:\\Users\\admin\\AppData\\Local\\dsh-ai-connector\\data.db',
        exports_dir: 'C:\\Users\\admin\\AppData\\Local\\dsh-ai-connector\\exports\\' });
    }
  };
  window.execTool = function (name, args) {
    /* v2.1 org 上下文：显式 org_id 优先；未传时按面板当前组织（CTX.org）注入（§14.1 显式参数优先/会话上下文次之） */
    args = Object.assign({ org_id: CTX().org || 'org_default' }, args || {});
    if (!TOOLS[name]) return err('not_whitelisted', 'op 不在白名单（恰 31 个工具）');
    try { return TOOLS[name](args || {}); }
    catch (e) { return err('internal', String(e && e.message || e)); }
  };
  window.TOOL_NAMES = Object.keys(TOOLS);

  /* 工具元数据（模拟器表单 + 分组清单） */
  window.TOOL_GROUPS = [
    { group: 'API 连接器组', tools: [
      { name: 'api_create', desc: '新建 API 连接器（默认停用）', args: [
        { k: 'name', label: '名称', type: 'text', ph: '如：CRM 客户系统' }, { k: 'base_url', label: 'Base URL', type: 'text', ph: 'https://api.example.com' },
        { k: 'auth', label: '认证方式', type: 'select', opts: [['none', '无'], ['apikey', 'API Key'], ['bearer', 'Bearer'], ['basic', 'Basic'], ['oauth2', 'OAuth2']], def: 'none' }] },
      { name: 'api_list', desc: '连接器列表（关键词过滤）', args: [{ k: 'keyword', label: '关键词', type: 'text', ph: '可留空' }] },
      { name: 'api_info', desc: '连接器详情 + 端点', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'api' }] },
      { name: 'api_update', desc: '更新字段 / 启停', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'api' }, { k: 'enabled', label: '启用', type: 'bool', def: true }] },
      { name: 'api_delete', desc: '删除（须先停用）', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'api' }] },
      { name: 'api_test', desc: '有界同步连接测试（≤30s）', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'api' }] }
    ] },
    { group: '端点组', tools: [
      { name: 'endpoint_save', desc: '端点新建/更新合一（含映射）', args: [
        { k: 'connector_id', label: '连接器', type: 'select', opts: 'api' },
        { k: 'endpoint', label: '端点 JSON', type: 'json', def: '{"name":"新端点","method":"GET","path":"/api/v1/items","params":[],"root":"$.data.list","table":"","mode":"insert","matchKey":"","mappings":[]}' }] },
      { name: 'endpoint_delete', desc: '删除端点', args: [{ k: 'connector_id', label: '连接器', type: 'select', opts: 'api' }, { k: 'endpoint_id', label: '端点 ID', type: 'text', ph: '如 i-crm-4' }] }
    ] },
    { group: 'MCP 连接器组', tools: [
      { name: 'mcp_create', desc: '新建 MCP 连接器（默认停用）', args: [
        { k: 'name', label: '名称', type: 'text', ph: '如：文件系统 Server' },
        { k: 'transport', label: '传输方式', type: 'select', opts: [['stdio', 'stdio'], ['sse', 'SSE'], ['http', 'Streamable HTTP']], def: 'stdio' },
        { k: 'command', label: '启动命令（stdio）', type: 'text', ph: 'npx' }] },
      { name: 'mcp_list', desc: '连接器列表', args: [{ k: 'keyword', label: '关键词', type: 'text', ph: '可留空' }] },
      { name: 'mcp_info', desc: '连接器详情 + 工具', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'mcp' }] },
      { name: 'mcp_update', desc: '更新字段 / 启停', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'mcp' }, { k: 'enabled', label: '启用', type: 'bool', def: true }] },
      { name: 'mcp_delete', desc: '删除（须先停用）', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'mcp' }] },
      { name: 'mcp_test', desc: 'initialize 握手测试', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'mcp' }] }
    ] },
    { group: 'MCP 工具组', tools: [
      { name: 'mcp_tools_refresh', desc: 'tools/list 发现工具', args: [{ k: 'id', label: '连接器', type: 'select', opts: 'mcp' }] },
      { name: 'mcp_tool_map', desc: '勾选 + 参数/写入映射', args: [
        { k: 'id', label: '连接器', type: 'select', opts: 'mcp' }, { k: 'tool', label: '工具名', type: 'text', ph: '如 read_file' },
        { k: 'checked', label: '勾选启用', type: 'bool', def: true }] }
    ] },
    { group: '采集任务组', tools: [
      { name: 'task_create', desc: '出参 host_schedule_request', args: [
        { k: 'name', label: '任务名称', type: 'text', ph: '如：CRM 客户每日同步' },
        { k: 'connector_id', label: '连接器', type: 'select', opts: 'connectors' },
        { k: 'target', label: '端点 ID / 工具名', type: 'text', ph: '如 i-crm-1 或 query_orders' },
        { k: 'schedule', label: 'schedule JSON', type: 'json', def: '{"type":"daily","time":"08:00:00"}' }] },
      { name: 'task_list', desc: '任务列表 + 未绑定计数', args: [{ k: 'kind', label: '类型', type: 'select', opts: [['', '全部'], ['API', 'API'], ['MCP', 'MCP']], def: '' }] },
      { name: 'task_update', desc: '回填绑定 / 改定义 / 启停', args: [
        { k: 'id', label: '任务', type: 'select', opts: 'tasks' },
        { k: 'host_schedule_id', label: '宿主 ScheduleId', type: 'text', ph: '如 SCH-xxxx（留空不改）' },
        { k: 'enabled', label: '启用', type: 'bool', def: true }] },
      { name: 'task_delete', desc: '删除 + 孤儿定时警示', args: [{ k: 'id', label: '任务', type: 'select', opts: 'tasks' }] }
    ] },
    { group: '调用执行组（异步）', tools: [
      { name: 'call_start', desc: '秒回 call_id（规避 60s 超时）', async: true, args: [
        { k: 'connector_id', label: '连接器', type: 'select', opts: 'connectors' },
        { k: 'target', label: '端点 / 工具名', type: 'text', ph: '如 获取客户列表 或 query_orders' },
        { k: 'dry_run', label: 'dry_run 试调用', type: 'bool', def: true },
        { k: 'task_id', label: '或任务 ID（优先）', type: 'text', ph: '可留空' }] },
      { name: 'call_status', desc: '轮询查询调用状态至终态（同步查询，非异步 op）', args: [{ k: 'call_id', label: 'call_id', type: 'text', ph: 'C-20261219-9000' }] }
    ] },
    { group: '日志组', tools: [
      { name: 'list_logs', desc: '筛选分页（每页 20，上限 50）', args: [
        { k: 'keyword', label: '关键词', type: 'text', ph: '可留空' },
        { k: 'status', label: '状态', type: 'select', opts: [['', '全部'], ['success', '成功'], ['fail', '失败'], ['rejected', '已拒绝']], def: '' },
        { k: 'page', label: '页码', type: 'number', def: 1 }] },
      { name: 'log_info', desc: '详情 + 处理链路', args: [{ k: 'id', label: '日志 ID', type: 'text', ph: 'LOG-20261219-000123' }] },
      { name: 'export_logs', desc: 'CSV 落本机返回路径', args: [
        { k: 'keyword', label: '关键词', type: 'text', ph: '可留空' },
        { k: 'status', label: '状态', type: 'select', opts: [['', '全部'], ['success', '成功'], ['fail', '失败'], ['rejected', '已拒绝']], def: '' }] }
    ] },
    { group: '异常组', tools: [
      { name: 'list_exceptions', desc: '工单列表 + 统计', args: [
        { k: 'status', label: '状态', type: 'select', opts: [['', '未解决'], ['pending', '待处理'], ['processing', '处理中'], ['resolved', '已解决'], ['ignored', '已忽略']], def: '' },
        { k: 'all', label: '含已解决/忽略', type: 'bool', def: false }] },
      { name: 'exception_info', desc: '详情 + 重试记录', args: [{ k: 'id', label: '工单', type: 'select', opts: 'tickets' }] },
      { name: 'exception_update', desc: 'claim / resolve / ignore / reopen', args: [
        { k: 'id', label: '工单', type: 'select', opts: 'tickets' },
        { k: 'action', label: '动作', type: 'select', opts: [['claim', '认领'], ['resolve', '标记解决'], ['ignore', '忽略'], ['reopen', '重新打开']], def: 'claim' },
        { k: 'note', label: '备注（解决/忽略必填）', type: 'text', ph: '' }] },
      { name: 'exception_retry', desc: '异步重试秒回 call_id', async: true, args: [
        { k: 'id', label: '工单', type: 'select', opts: 'tickets' },
        { k: 'allow_disabled', label: '停用临时放行（须确认）', type: 'bool', def: false }] }
    ] },
    { group: '设置告警组', tools: [
      { name: 'alert_rules', desc: 'action=list|save|delete', args: [
        { k: 'action', label: '动作', type: 'select', opts: [['list', 'list'], ['save', 'save'], ['delete', 'delete']], def: 'list' },
        { k: 'rule', label: '规则 JSON（save）', type: 'json', def: '{"name":"新规则","metric":"异常数","scope":[],"window":15,"threshold":3,"channels":["面板与命令提示"],"silence":15,"enabled":true}' },
        { k: 'id', label: '规则 ID（delete）', type: 'text', ph: '如 r-1' }] },
      { name: 'plugin_settings', desc: 'get/set + version + 路径', args: [
        { k: 'action', label: '动作', type: 'select', opts: [['get', 'get'], ['set', 'set']], def: 'get' },
        { k: 'logDays', label: '日志保留天数（set）', type: 'select', opts: [[30, '30'], [7, '7'], [90, '90'], [180, '180']], def: 30 }] }
    ] }
  ];
})();