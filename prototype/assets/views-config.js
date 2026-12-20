/* ============================================================
   M10 AI Connector 原型 · P2 API 配置 / P3 MCP 配置（共享引擎）
   子 tab：连接器 / 采集任务 · Modal 640 · Drawer 380
   试调用 / 试跑：call_start 秒回 call_id → call_status 1s 轮询
   ============================================================ */
(function () {
  'use strict';
  var h = function (s) { return U.h(s); };
  var AUTH_LABEL = { none: '无认证', apikey: 'API Key', bearer: 'Bearer Token', basic: 'Basic', oauth2: 'OAuth2' };
  var WD = ['日', '一', '二', '三', '四', '五', '六'];

  function schedText(sc) {
    if (sc.type === 'daily') return '每天 ' + sc.time.slice(0, 5);
    if (sc.type === 'weekly') return '每周' + sc.weekdays.map(function (d) { return WD[d]; }).join('、') + ' ' + sc.time.slice(0, 5);
    if (sc.type === 'every') return '每 ' + (sc.seconds >= 60 ? sc.seconds / 60 + ' 分钟' : sc.seconds + ' 秒');
    return 'cron: ' + sc.expr;
  }
  function targetName(x) {
    var f = findConnector(x.connectorId);
    if (!f) return x.target;
    if (x.kind === 'API') { var n = x.target; f.c.interfaces.forEach(function (i) { if (i.id === x.target) n = i.name; }); return n; }
    return x.target;
  }
  function testBadge(c) {
    if (!c.lastTest) return '<span class="badge info">未测试</span>';
    return c.lastTest.ok ? '<span class="badge ok">通过</span> <span class="faint" style="font-size:12px">' + U.fmtMs(c.lastTest.cost) + '</span>'
      : '<span class="badge danger">失败</span> <span class="faint" style="font-size:12px">' + h(c.lastTest.category || '') + '</span>';
  }

  function renderConfig(host, kind, payload) {
    var isApi = kind === 'API';
    var sh = panelShell(isApi ? 'api' : 'mcp');
    host.appendChild(sh.root);
    var body = sh.body;
    var state = { tab: (payload && payload.tab) || 'conn', kw: '' };
    var cancels = [];
    function track(c) { cancels.push(c); }
    var subTabs = U.el('<div class="row" style="gap:8px;margin-bottom:12px">' +
      '<div class="seg"><button class="seg-btn' + (state.tab === 'conn' ? ' active' : '') + '" data-t="conn">连接器</button>' +
      '<button class="seg-btn' + (state.tab === 'tasks' ? ' active' : '') + '" data-t="tasks">采集任务</button></div>' +
      '<span class="grow"></span><input class="input" style="max-width:240px" placeholder="搜索名称 / 描述…" value="' + h(state.kw) + '">' +
      '<button class="btn btn-primary" data-a="new">＋ 新建' + (state.tab === 'conn' ? '连接器' : '任务') + '</button></div>');
    body.appendChild(subTabs);
    var listHost = U.el('<div></div>');
    body.appendChild(listHost);
    var searchInput = subTabs.querySelector('input');
    searchInput.addEventListener('input', function () { state.kw = this.value; renderList(); });
    subTabs.querySelectorAll('.seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        state.tab = b.dataset.t;
        subTabs.querySelectorAll('.seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
        subTabs.querySelector('[data-a=new]').textContent = '＋ 新建' + (state.tab === 'conn' ? '连接器' : '任务');
        renderList();
      });
    });
    subTabs.querySelector('[data-a=new]').addEventListener('click', function () {
      if (state.tab === 'conn') connectorForm(null); else taskForm(null);
    });

    function conns() {
      var arr = isApi ? DB.api : DB.mcp;
      var kw = state.kw.toLowerCase();
      return arr.filter(function (c) { return !kw || (c.name + c.desc + (c.baseUrl || c.url || c.command || '')).toLowerCase().indexOf(kw) >= 0; });
    }

    /* ---------- 连接器列表 ---------- */
    function renderConnList() {
      listHost.innerHTML = '';
      var arr = conns();
      if (!arr.length) { listHost.innerHTML = U.empty('没有匹配的连接器', '点击右上角「新建连接器」开始接入'); return; }
      var card = U.el('<div class="card" style="padding:0"><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
        '<th>名称</th>' + (isApi ? '<th>Base URL</th><th>认证</th><th class="num">端点</th>' : '<th>传输</th><th>命令 / URL</th><th class="num">工具（勾选/全部）</th>') +
        '<th>最近测试</th><th>状态</th><th style="width:220px">操作</th></tr></thead><tbody></tbody></table></div></div>');
      var tb = card.querySelector('tbody');
      arr.forEach(function (c) {
        var tr = U.el('<tr class="clickable">' +
          '<td><b>' + h(c.name) + '</b><div class="cell-sub ellipsis" style="max-width:220px">' + h(c.desc) + '</div></td>' +
          (isApi
            ? '<td class="mono ellipsis" style="max-width:200px">' + h(c.baseUrl) + '</td><td>' + h(AUTH_LABEL[c.auth]) + '</td><td class="num">' + c.interfaces.length + '</td>'
            : '<td><span class="badge info">' + h(c.transport) + '</span></td><td class="mono ellipsis" style="max-width:200px">' + h(c.transport === 'stdio' ? c.command + ' ' + (c.args || []).join(' ') : c.url) + '</td><td class="num">' + c.tools.filter(function (x) { return x.checked; }).length + '/' + c.tools.length + '</td>') +
          '<td>' + testBadge(c) + '</td>' +
          '<td>' + (c.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge info">停用</span>') + '</td>' +
          '<td><button class="btn btn-sm" data-a="test">测试</button> <button class="btn btn-sm" data-a="toggle">' + (c.enabled ? '停用' : '启用') + '</button> <button class="btn btn-sm" data-a="edit">编辑</button> <button class="btn btn-sm" data-a="del" style="color:var(--dsw-alias-error, #d54941)">删除</button></td></tr>');
        tr.addEventListener('click', function (e) { if (!e.target.closest('button')) openDrawer(c); });
        tr.querySelector('[data-a=test]').addEventListener('click', function () { runTest(c, this); });
        tr.querySelector('[data-a=toggle]').addEventListener('click', function () { toggleConn(c); });
        tr.querySelector('[data-a=edit]').addEventListener('click', function () { connectorForm(c); });
        tr.querySelector('[data-a=del]').addEventListener('click', function () { delConn(c); });
        tb.appendChild(tr);
      });
      listHost.appendChild(card);
      var tip = U.el('<div class="faint" style="font-size:12px;margin-top:8px">点击行查看详情抽屉（端点 / 工具映射 / 试调用）。启用中的连接器不可直接删除。</div>');
      listHost.appendChild(tip);
    }

    function toggleConn(c) {
      var tool = isApi ? 'api_update' : 'mcp_update';
      if (c.enabled) {
        U.confirm({ title: '停用「' + c.name + '」？', text: '停用后，定时投递与模型调用将被拒绝（已拒绝日志留痕）；进行中任务不受影响。', confirmText: '停用' })
          .then(function (yes) {
            if (!yes) return;
            var r = execTool(tool, { id: c.id, enabled: false });
            if (r.ok) { U.toast('已停用「' + c.name + '」'); renderList(); } else U.toast(r.error.message, true);
          });
      } else {
        var r = execTool(tool, { id: c.id, enabled: true });
        if (r.ok) { U.toast('已启用「' + c.name + '」' + (!c.lastTest || !c.lastTest.ok ? '（建议先通过连接测试）' : '')); renderList(); }
        else U.toast(r.error.message, true);
      }
    }
    function delConn(c) {
      var tasks = DB.tasks.filter(function (x) { return x.connectorId === c.id; });
      var bound = tasks.filter(function (x) { return x.hostScheduleId; });
      U.confirm({
        title: '删除「' + c.name + '」？', danger: true, confirmText: '删除',
        text: isApi ? ('将删除连接器及其 ' + c.interfaces.length + ' 个端点配置；历史日志与工单保留。') : ('将删除连接器及其 ' + c.tools.filter(function (x) { return x.checked; }).length + ' 个工具映射；历史日志与工单保留。'),
        disableConfirm: c.enabled,
        warnHtml: c.enabled ? '该连接器处于<b>启用中</b>，请先停用再删除。' :
          (tasks.length ? ('关联 ' + tasks.length + ' 个采集任务将一并删除' + (bound.length ? '；其中 ' + bound.length + ' 个已绑定宿主定时，删除后成为<b>孤儿定时</b>，请在宿主侧 schedule_delete 清理：' + bound.map(function (x) { return '<span class="mono">' + h(x.hostScheduleId) + '</span>'; }).join('、') : '') + '。') : ''),
      }).then(function (yes) {
        if (!yes) return;
        var r = execTool(isApi ? 'api_delete' : 'mcp_delete', { id: c.id });
        if (r.ok) { U.toast('已删除「' + c.name + '」' + (r.orphan_schedules.length ? '（注意清理孤儿定时）' : '')); renderList(); }
        else U.toast(r.error.message, true);
      });
    }
    function runTest(c, btn, resultHost) {
      var restore = U.busy(btn, '测试中…');
      setTimeout(function () {
        restore();
        var r = execTool(isApi ? 'api_test' : 'mcp_test', { id: c.id });
        if (resultHost) showTestResult(resultHost, c, r);
        if (r.ok && r.result.ok) U.toast('「' + c.name + '」连接测试通过 · ' + U.fmtMs(r.result.cost));
        else U.toast('「' + c.name + '」测试失败：' + (r.result ? r.result.category : r.error.message), true);
        renderList();
      }, 900);
    }
    function showTestResult(hostEl, c, r) {
      hostEl.innerHTML = '';
      if (!r.ok) { hostEl.appendChild(U.errCard(r.error.message)); return; }
      var t = r.result;
      if (t.ok) {
        hostEl.appendChild(U.el('<div class="ok-card">✓ 连接测试通过 · 耗时 ' + U.fmtMs(t.cost) +
          (t.server ? '<div class="sub" style="margin-top:4px">Server：' + h(t.server) + ' · 协议 ' + h(t.protocol) + '</div>' : '') + '</div>'));
      } else {
        hostEl.appendChild(U.el('<div class="err-card"><div class="err-title">✗ 测试失败 · ' + h(t.category) + '</div>' +
          '<div class="mono" style="font-size:12px;margin:6px 0;white-space:pre-wrap">' + h(t.msg) + '</div>' +
          '<div class="sub">建议：' + h(t.advice) + '</div></div>'));
      }
    }

    /* ---------- 连接器表单（Modal 640） ---------- */
    function connectorForm(c) {
      var isNew = !c;
      var dirty = false;
      var form = U.el('<div class="form-grid"></div>');
      function fld(label, req, inner, wide) {
        var f = U.el('<div class="field' + (wide ? ' wide' : '') + '"><div class="label' + (req ? ' req' : '') + '">' + label + '</div></div>');
        f.appendChild(inner);
        form.appendChild(f);
        return inner;
      }
      var nameI = fld('名称', true, U.el('<input class="input" value="' + h(c ? c.name : '') + '" placeholder="如：CRM 客户系统">'));
      var descI = fld('描述', false, U.el('<input class="input" value="' + h(c ? c.desc : '') + '" placeholder="用途说明（可选）">'));
      var urlI, authSel, authHost, timeoutI, retriesI, strategyI, fixedI, headersHost;
      var cmdI, argsI, workdirI, transportSeg, sessI, envHost;
      if (isApi) {
        urlI = fld('Base URL', true, U.el('<input class="input mono" value="' + h(c ? c.baseUrl : '') + '" placeholder="https://api.example.com">'), true);
        authSel = fld('认证方式', false, U.el('<select class="select">' + Object.keys(AUTH_LABEL).map(function (k) {
          return '<option value="' + k + '"' + (c && c.auth === k ? ' selected' : '') + '>' + AUTH_LABEL[k] + '</option>';
        }).join('') + '</select>'));
        var authField = U.el('<div class="field wide"><div class="label">认证参数<span class="faint" style="font-weight:400">（密钥留空 = 不修改）</span></div><div class="embed-panel"></div></div>');
        authHost = authField.querySelector('.embed-panel');
        form.appendChild(authField);
        timeoutI = fld('超时（ms）', false, U.el('<input class="input" type="number" value="' + (c ? c.timeout : DB.settings.apiTimeout) + '">'));
        retriesI = fld('自动重试次数', false, U.el('<input class="input" type="number" min="0" max="5" value="' + (c ? c.retries : DB.settings.apiRetries) + '">'));
        strategyI = fld('重试策略', false, U.el('<select class="select"><option value="exp"' + (c && c.strategy === 'exp' ? ' selected' : '') + '>指数退避</option><option value="fixed"' + (c && c.strategy === 'fixed' ? ' selected' : '') + '>固定间隔</option></select>'));
        fixedI = fld('固定间隔（秒）', false, U.el('<input class="input" type="number" min="1" value="' + (c ? c.fixedInterval : 1) + '">'));
        var hf = U.el('<div class="field wide"><div class="label">公共请求头</div><div></div></div>');
        headersHost = hf.querySelector('div:last-child');
        form.appendChild(hf);
      } else {
        transportSeg = fld('传输方式', true, U.el('<div class="seg">' + ['stdio', 'sse', 'http'].map(function (k) {
          return '<button type="button" class="seg-btn' + ((c ? c.transport : 'stdio') === k ? ' active' : '') + '" data-tr="' + k + '">' + (k === 'http' ? 'Streamable HTTP' : k.toUpperCase()) + '</button>';
        }).join('') + '</div>'), true);
        cmdI = fld('启动命令', true, U.el('<input class="input mono" value="' + h(c ? c.command : '') + '" placeholder="npx / uvx / node …">'));
        argsI = fld('参数（空格分隔）', false, U.el('<input class="input mono" value="' + h(c ? (c.args || []).join(' ') : '') + '" placeholder="-y @modelcontextprotocol/server-filesystem /data">'), true);
        workdirI = fld('工作目录', false, U.el('<input class="input mono" value="' + h(c ? c.workdir : '') + '" placeholder="可留空">'));
        urlI = fld('Server URL', true, U.el('<input class="input mono" value="' + h(c ? c.url : '') + '" placeholder="https://server.example.com/mcp">'), true);
        sessI = fld('会话超时（秒）', false, U.el('<input class="input" type="number" min="5" value="' + (c ? c.sessionTimeout : 60) + '">'));
        var hf2 = U.el('<div class="field wide"><div class="label">请求头（远程传输）</div><div></div></div>');
        headersHost = hf2.querySelector('div:last-child');
        form.appendChild(hf2);
        var ef = U.el('<div class="field wide"><div class="label">环境变量<span class="faint" style="font-weight:400">（勾选「密钥」的值脱敏展示，留空 = 不修改）</span></div><div></div></div>');
        envHost = ef.querySelector('div:last-child');
        form.appendChild(ef);
      }
      var headersKv = U.kvRows(headersHost, c ? c.headers : []);
      var envKv = !isApi ? U.kvRows(envHost, (c ? c.env : []).map(function (e) { return [e.k, e.secret ? '' : e.v, e.secret]; }), { secretCol: true, kPh: '变量名', vPh: '值（密钥留空不改）' }) : null;

      function renderAuth() {
        if (!isApi) return;
        var a = authSel.value, cfg = c ? c.authCfg : {};
        authHost.innerHTML = '';
        var g = U.el('<div class="form-grid"></div>');
        function af(label, key, ph, secret, wide) {
          var f = U.el('<div class="field' + (wide ? ' wide' : '') + '"><div class="label">' + label + '</div><input class="input' + (secret ? ' mono' : '') + '" data-ak="' + key + '" placeholder="' + h(ph || '') + '"' + (secret ? ' type="password"' : '') + ' value="' + h(secret ? '' : (cfg[key] || '')) + '"></div>');
          g.appendChild(f);
        }
        if (a === 'none') g.innerHTML = '<div class="faint" style="font-size:12px">无需认证参数。</div>';
        if (a === 'apikey') { af('Key 名称', 'keyName', 'X-API-Key'); af('Key 值' + (c ? '（留空不改）' : ''), 'keyValue', '', true); }
        if (a === 'bearer') af('Token' + (c ? '（留空不改）' : ''), 'token', '', true, true);
        if (a === 'basic') { af('用户名', 'username', ''); af('密码' + (c ? '（留空不改）' : ''), 'password', '', true); }
        if (a === 'oauth2') { af('Token URL', 'tokenUrl', 'https://…/oauth/token', false, true); af('Client ID', 'clientId', ''); af('Client Secret' + (c ? '（留空不改）' : ''), 'clientSecret', '', true); af('Scope', 'scope', '可留空'); }
        if (a === 'apikey') {
          var inj = U.el('<div class="field"><div class="label">注入位置</div><select class="select" data-ak="inject"><option value="header"' + (cfg.inject !== 'query' ? ' selected' : '') + '>Header</option><option value="query"' + (cfg.inject === 'query' ? ' selected' : '') + '>Query</option></select></div>');
          g.appendChild(inj);
        }
        authHost.appendChild(g);
        authHost.querySelectorAll('input,select').forEach(function (i) { i.addEventListener('input', function () { dirty = true; }); });
      }
      function renderTransport() {
        if (isApi) return;
        var tr = transportSeg.querySelector('.active').dataset.tr;
        var stdio = tr === 'stdio';
        [cmdI, argsI, workdirI].forEach(function (i) { i.closest('.field').style.display = stdio ? '' : 'none'; });
        urlI.closest('.field').style.display = stdio ? 'none' : '';
        headersHost.closest('.field').style.display = stdio ? 'none' : '';
      }
      if (isApi) { authSel.addEventListener('change', function () { dirty = true; renderAuth(); }); renderAuth(); }
      else {
        transportSeg.querySelectorAll('.seg-btn').forEach(function (b) {
          b.addEventListener('click', function () {
            transportSeg.querySelectorAll('.seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
            dirty = true; renderTransport();
          });
        });
        renderTransport();
      }
      form.querySelectorAll('input,select').forEach(function (i) { i.addEventListener('input', function () { dirty = true; }); });
      U.bindBlur(nameI, U.req('名称'));
      if (isApi) U.bindBlur(urlI, U.urlCheck);

      var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
      var cancelB = U.el('<button class="btn">取消</button>');
      var saveB = U.el('<button class="btn btn-primary">' + (isNew ? '创建（默认停用）' : '保存') + '</button>');
      foot.appendChild(cancelB); foot.appendChild(saveB);
      var L = U.modal({ title: (isNew ? '新建 ' : '编辑 ') + kind + ' 连接器', body: form, foot: foot, dirty: function () { return dirty; } });
      cancelB.addEventListener('click', function () { L.close(); });
      saveB.addEventListener('click', function () {
        var pairs = [{ input: nameI, check: U.req('名称') }];
        if (isApi) pairs.push({ input: urlI, check: U.urlCheck });
        else {
          var tr = transportSeg.querySelector('.active').dataset.tr;
          if (tr === 'stdio') pairs.push({ input: cmdI, check: U.req('启动命令') });
          else pairs.push({ input: urlI, check: U.urlCheck });
        }
        if (!U.validateAll(pairs)) return;
        var args = { name: nameI.value.trim(), desc: descI.value.trim(), headers: headersKv.get() };
        var r;
        if (isApi) {
          args.base_url = urlI.value.trim(); args.auth = authSel.value;
          args.timeout = Number(timeoutI.value) || 10000; args.retries = Number(retriesI.value) || 0;
          args.strategy = strategyI.value; args.fixedInterval = Number(fixedI.value) || 1;
          var cfg = {};
          authHost.querySelectorAll('[data-ak]').forEach(function (i) { if (i.value !== '') cfg[i.dataset.ak] = i.value; });
          args.auth_cfg = cfg;
          if (isNew && args.auth === 'apikey' && !cfg.keyValue) { U.toast('新建 API Key 认证须填写 Key 值', true); return; }
          if (isNew && args.auth === 'bearer' && !cfg.token) { U.toast('新建 Bearer 认证须填写 Token', true); return; }
          r = isNew ? execTool('api_create', args) : execTool('api_update', Object.assign({ id: c.id }, args));
        } else {
          var tr2 = transportSeg.querySelector('.active').dataset.tr;
          args.transport = tr2;
          if (tr2 === 'stdio') { args.command = cmdI.value.trim(); args.args = argsI.value.trim() ? argsI.value.trim().split(/\s+/) : []; args.workdir = workdirI.value.trim(); }
          else { args.url = urlI.value.trim(); args.sessionTimeout = Number(sessI.value) || 60; }
          args.env = envKv.get().map(function (e) {
            if (e.secret && e.v === '' && c) { var old = (c.env || []).filter(function (x) { return x.k === e.k; })[0]; if (old) e.v = old.v; }
            return e;
          });
          if (isNew) r = execTool('mcp_create', args);
          else { if (tr2 !== c.transport) args.transport = tr2; r = execTool('mcp_update', Object.assign({ id: c.id }, args)); }
        }
        if (!r.ok) { U.toast(r.error.message, true); return; }
        U.toast(isNew ? '已创建「' + args.name + '」（默认停用，请先测试）' : '已保存「' + args.name + '」');
        dirty = false; L.close(true); renderList();
      });
    }

    /* ---------- 详情抽屉（380） ---------- */
    function openDrawer(c) {
      var bodyEl = U.el('<div></div>');
      var L = U.drawer({ title: c.name, body: bodyEl });
      function fill() {
        bodyEl.innerHTML = '';
        var dl = U.el('<dl class="dl">' +
          '<dt>状态</dt><dd>' + (c.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge info">停用</span>') + '</dd>' +
          '<dt>描述</dt><dd>' + h(c.desc || '—') + '</dd>' +
          (isApi
            ? '<dt>Base URL</dt><dd class="mono">' + h(c.baseUrl) + '</dd><dt>认证</dt><dd>' + h(AUTH_LABEL[c.auth]) + '（密钥已脱敏 ••••）</dd><dt>超时 / 重试</dt><dd>' + U.fmtMs(c.timeout) + ' · ' + c.retries + ' 次（' + (c.strategy === 'exp' ? '指数退避' : '固定 ' + c.fixedInterval + 's') + '）</dd>'
            : '<dt>传输</dt><dd>' + h(c.transport) + '</dd><dt>' + (c.transport === 'stdio' ? '命令' : 'URL') + '</dt><dd class="mono" style="word-break:break-all">' + h(c.transport === 'stdio' ? c.command + ' ' + (c.args || []).join(' ') : c.url) + '</dd><dt>会话超时</dt><dd>' + c.sessionTimeout + 's</dd>') +
          '<dt>最近测试</dt><dd>' + testBadge(c) + (c.lastTest ? ' <span class="faint" style="font-size:12px">' + U.fmtShort(c.lastTest.time) + '</span>' : '') + '</dd>' +
          '</dl>');
        bodyEl.appendChild(dl);
        var testHost = U.el('<div style="margin:8px 0"></div>');
        bodyEl.appendChild(testHost);
        if (c.lastTest && !c.lastTest.ok) showTestResult(testHost, c, { ok: true, result: c.lastTest });
        var ops = U.el('<div class="row" style="gap:8px;margin:10px 0;flex-wrap:wrap">' +
          '<button class="btn btn-sm" data-a="test">连接测试</button>' +
          '<button class="btn btn-sm" data-a="edit">编辑配置</button>' +
          (!isApi ? '<button class="btn btn-sm" data-a="refresh">发现工具</button>' : '') +
          '<button class="btn btn-sm" data-a="toggle">' + (c.enabled ? '停用' : '启用') + '</button></div>');
        ops.querySelector('[data-a=test]').addEventListener('click', function () { runTest(c, this, testHost); fillSoon(); });
        ops.querySelector('[data-a=edit]').addEventListener('click', function () { connectorForm(c); });
        ops.querySelector('[data-a=toggle]').addEventListener('click', function () { toggleConn(c); L.close(true); });
        if (!isApi) ops.querySelector('[data-a=refresh]').addEventListener('click', function () {
          var restore = U.busy(this, '发现中…');
          var btn = this;
          setTimeout(function () {
            restore();
            var r = execTool('mcp_tools_refresh', { id: c.id });
            if (r.ok) { U.toast('工具发现完成：' + r.total + ' 个'); fill(); }
            else U.toast(r.error.message, true);
          }, 800);
        });
        bodyEl.appendChild(ops);

        /* 端点 / 工具清单 */
        var cap = U.el('<div class="card-title" style="margin-top:6px">' + (isApi ? '端点（' + c.interfaces.length + '）' : '工具（勾选 ' + c.tools.filter(function (x) { return x.checked; }).length + '/' + c.tools.length + '）') +
          '<span class="spacer"></span>' + (isApi ? '<button class="btn btn-sm" data-a="add-ep">＋ 端点</button>' : '') + '</div>');
        bodyEl.appendChild(cap);
        if (isApi) {
          cap.querySelector('[data-a=add-ep]').addEventListener('click', function () { endpointForm(c, null, fill); });
          if (!c.interfaces.length) bodyEl.appendChild(U.el(U.empty('尚未配置端点')));
          c.interfaces.forEach(function (ep) {
            var row = U.el('<div class="list-row"><span class="grow ellipsis"><b>' + h(ep.name) + '</b> ' + (ep.enabled ? '' : '<span class="badge info">停用</span>') +
              '<div class="cell-sub mono ellipsis">' + h(ep.method + ' ' + ep.path) + (ep.table ? ' → ' + h(ep.table) + '（' + ep.mode + '）' : ' · 不写入') + '</div></span>' +
              '<button class="btn btn-sm" data-a="ep-edit">编辑</button><button class="btn btn-sm" data-a="ep-del" style="color:var(--dsw-alias-error, #d54941)">删除</button></div>');
            row.querySelector('[data-a=ep-edit]').addEventListener('click', function () { endpointForm(c, ep, fill); });
            row.querySelector('[data-a=ep-del]').addEventListener('click', function () {
              U.confirm({ title: '删除端点「' + ep.name + '」？', text: '引用该端点的任务将无法执行；历史日志保留。', danger: true, confirmText: '删除' }).then(function (yes) {
                if (!yes) return;
                var r = execTool('endpoint_delete', { connector_id: c.id, endpoint_id: ep.id });
                if (r.ok) { U.toast('端点已删除'); fill(); renderList(); } else U.toast(r.error.message, true);
              });
            });
            bodyEl.appendChild(row);
          });
        } else {
          if (!c.tools.length) bodyEl.appendChild(U.el(U.empty('尚未发现工具', '先通过连接测试，再点击「发现工具」')));
          c.tools.forEach(function (tl) {
            var row = U.el('<div class="list-row' + (tl.mapping === 'invalid' ? '" style="opacity:.6' : '') + '"><span class="grow ellipsis">' +
              '<label class="check"><input type="checkbox"' + (tl.checked ? ' checked' : '') + (tl.mapping === 'invalid' ? ' disabled' : '') + '> <b class="mono">' + h(tl.name) + '</b></label>' +
              (tl.mapping === 'invalid' ? ' <span class="badge danger">已失效</span>' : (tl.mapping === 'configured' ? ' <span class="badge ok">已配置</span>' : (tl.checked ? ' <span class="badge warn">未配置映射</span>' : ''))) +
              '<div class="cell-sub ellipsis">' + h(tl.desc) + (tl.table ? ' → ' + h(tl.table) + '（' + tl.mode + '）' : '') + '</div></span>' +
              '<button class="btn btn-sm" data-a="map"' + (tl.mapping === 'invalid' ? ' disabled' : '') + '>映射</button></div>');
            row.querySelector('input').addEventListener('change', function () {
              var r = execTool('mcp_tool_map', { id: c.id, tool: tl.name, checked: this.checked });
              if (r.ok) { U.toast((this.checked ? '已勾选 ' : '已取消 ') + tl.name); fill(); renderList(); } else U.toast(r.error.message, true);
            });
            row.querySelector('[data-a=map]').addEventListener('click', function () { toolMapForm(c, tl, fill); });
            bodyEl.appendChild(row);
          });
          var invalid = c.tools.filter(function (x) { return x.mapping === 'invalid'; });
          if (invalid.length) bodyEl.appendChild(U.el('<div class="warn-card" style="margin-top:8px">⚠ ' + invalid.length + ' 个已勾选工具在服务端消失（' + invalid.map(function (x) { return h(x.name); }).join('、') + '）。取消勾选可清除失效标记。</div>'));
        }

        /* 试调用（异步演示） */
        var targets = isApi ? c.interfaces.filter(function (x) { return x.enabled; }).map(function (x) { return x.name; })
          : c.tools.filter(function (x) { return x.checked && x.mapping !== 'invalid'; }).map(function (x) { return x.name; });
        if (targets.length) {
          var tryCard = U.el('<div class="embed-panel" style="margin-top:12px"><div class="card-title">试调用（call_start → call_status）</div>' +
            '<div class="row" style="gap:8px"><select class="select" style="flex:1">' + targets.map(function (n) { return '<option>' + h(n) + '</option>'; }).join('') + '</select>' +
            '<label class="check" style="white-space:nowrap"><input type="checkbox" checked>dry_run</label></div>' +
            '<div class="row" style="margin-top:8px"><button class="btn btn-primary btn-sm" data-a="try">▶ 发起试调用</button></div>' +
            '<div class="try-result" style="margin-top:8px"></div></div>');
          var resultHost = tryCard.querySelector('.try-result');
          tryCard.querySelector('[data-a=try]').addEventListener('click', function () {
            var target = tryCard.querySelector('select').value;
            var dry = tryCard.querySelector('input[type=checkbox]').checked;
            var r = execTool('call_start', { connector_id: c.id, target: target, dry_run: dry });
            if (!r.ok) { U.toast(r.error.message, true); return; }
            var btn = this, restore = U.busy(btn, '执行中…');
            resultHost.innerHTML = '<div class="sub">已受理 call_id=<span class="mono">' + h(r.call_id) + '</span> · 轮询中（1s）</div>' +
              '<div class="progress-track" style="margin-top:6px"><div class="progress-bar" style="width:2%"></div></div>' +
              '<div class="faint" style="font-size:12px;margin-top:4px" data-a="phase">阶段：排队</div>';
            var bar = resultHost.querySelector('.progress-bar'), phase = resultHost.querySelector('[data-a=phase]');
            var cancel = U.poll(function () {
              var st = callStatus(r.call_id);
              if (st.status === 'running') {
                bar.style.width = st.progress + '%';
                phase.textContent = '阶段：' + st.phase + ' · 已耗时 ' + U.num(st.elapsed_ms) + 'ms';
                return st;
              }
              restore();
              bar.style.width = '100%';
              bar.classList.add(st.status === 'completed' ? 'done' : 'fail');
              phase.textContent = '阶段：终态 ' + st.status;
              var res = U.el('<div style="margin-top:8px">' +
                '<div class="row" style="gap:8px">' + U.statusBadge(st.status) + '<span class="sub">耗时 ' + U.fmtMs(st.duration_ms) + ' · 重试 ' + (st.retries || 0) + '</span></div>' +
                (st.status === 'completed' ? '<div class="sub" style="margin-top:4px">' + (st.dry_run ? 'dry_run 预览成功，未写入数据表' : '写入 ' + (st.rows_written != null ? st.rows_written + ' 行' : '—') + (st.table ? ' → ' + h(st.table) : '')) + '</div>' : '') +
                (st.error ? '<div class="sub text-danger" style="margin-top:4px">' + h(st.error.message) + (st.ticket_id ? ' · 工单 ' + h(st.ticket_id) : '') + '</div>' : '') +
                '<div class="faint mono" style="font-size:12px;margin-top:4px">日志 ' + h(st.log_id || '—') + '</div></div>');
              resultHost.appendChild(res);
              if (st.status === 'completed') U.toast('试调用完成 · ' + U.fmtMs(st.duration_ms));
              else if (st.status === 'rejected') U.toast('调用被拒绝：连接器停用', true);
              else U.toast('试调用失败：' + (st.error ? st.error.message : ''), true);
              renderList();
              return st;
            }, function (st) { return st.status !== 'running'; }, 1000, 600);
            track(cancel);
          });
          bodyEl.appendChild(tryCard);
        }
      }
      function fillSoon() { setTimeout(function () { if (!L.closed) fill(); }, 950); }
      fill();
      return L;
    }

    /* ---------- 端点表单（API，Modal 640 嵌套） ---------- */
    function endpointForm(c, ep, onSaved) {
      var isNew = !ep;
      var dirty = false;
      var form = U.el('<div class="form-grid">' +
        '<div class="field"><div class="label req">端点名称</div><input class="input" data-k="name" value="' + h(ep ? ep.name : '') + '" placeholder="如：获取客户列表"></div>' +
        '<div class="field"><div class="label">方法</div><select class="select" data-k="method">' + ['GET', 'POST', 'PUT', 'DELETE'].map(function (m) { return '<option' + (ep && ep.method === m ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select></div>' +
        '<div class="field wide"><div class="label req">路径</div><input class="input mono" data-k="path" value="' + h(ep ? ep.path : '') + '" placeholder="/api/v1/customers/{id}"></div>' +
        '<div class="field wide"><div class="label">参数（名称 / 位置 / 默认值）</div><div data-a="params"></div></div>' +
        '<div class="field"><div class="label">响应数据根路径</div><input class="input mono" data-k="root" value="' + h(ep ? ep.root : '') + '" placeholder="$.data.list"></div>' +
        '<div class="field"><div class="label">写入目标表</div><select class="select" data-k="table"><option value="">不写入（仅预览）</option>' +
        TABLES.map(function (t) { return '<option value="' + t.name + '"' + (ep && ep.table === t.name ? ' selected' : '') + '>' + h(t.label) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><div class="label">写入模式</div><select class="select" data-k="mode"><option value="insert"' + (ep && ep.mode === 'insert' ? ' selected' : '') + '>追加插入</option><option value="upsert"' + (ep && ep.mode === 'upsert' ? ' selected' : '') + '>Upsert（按匹配键）</option></select></div>' +
        '<div class="field"><div class="label">匹配键（Upsert 必填）</div><input class="input mono" data-k="matchKey" value="' + h(ep ? ep.matchKey : '') + '" placeholder="主键字段，如 customer_id"></div>' +
        '<div class="field wide"><div class="label">字段映射（源 JSONPath → 目标字段）</div><div data-a="maps"></div></div>' +
        '<div class="field wide"><label class="check"><input type="checkbox" data-k="enabled"' + (!ep || ep.enabled ? ' checked' : '') + '>启用该端点</label></div>' +
        '</div>');
      var paramsHost = form.querySelector('[data-a=params]'), mapsHost = form.querySelector('[data-a=maps]');
      /* 参数行 */
      var params = (ep ? ep.params : []).map(function (p) { return { name: p.name, pos: p.pos, def: p.def }; });
      function renderParams() {
        paramsHost.innerHTML = '';
        params.forEach(function (p, i) {
          var row = U.el('<div class="kv-row"><input class="input" placeholder="参数名" value="' + h(p.name) + '">' +
            '<select class="select" style="max-width:90px">' + ['Query', 'Path', 'Body', 'Header'].map(function (x) { return '<option' + (p.pos === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select>' +
            '<input class="input" placeholder="默认值" value="' + h(p.def) + '"><button class="kv-del btn btn-sm">×</button></div>');
          var ins = row.querySelectorAll('input');
          ins[0].addEventListener('input', function () { p.name = this.value; dirty = true; });
          ins[1].addEventListener('input', function () { p.def = this.value; dirty = true; });
          row.querySelector('select').addEventListener('change', function () { p.pos = this.value; dirty = true; });
          row.querySelector('.kv-del').addEventListener('click', function () { params.splice(i, 1); renderParams(); dirty = true; });
          paramsHost.appendChild(row);
        });
        var add = U.el('<button class="btn btn-sm">＋ 参数</button>');
        add.addEventListener('click', function () { params.push({ name: '', pos: 'Query', def: '' }); renderParams(); dirty = true; });
        paramsHost.appendChild(add);
      }
      /* 映射行 */
      var maps = (ep ? ep.mappings : []).map(function (m) { return Object.assign({}, m); });
      function renderMaps() {
        mapsHost.innerHTML = '';
        maps.forEach(function (m, i) {
          var row = U.el('<div class="kv-row"><input class="input mono" placeholder="$.field" value="' + h(m.src) + '">' +
            '<input class="input mono" placeholder="目标字段" value="' + h(m.target) + '">' +
            '<select class="select" style="max-width:96px">' + ['字符串', '数字', '日期时间', '布尔'].map(function (x) { return '<option' + (m.type === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select>' +
            '<label class="check" style="white-space:nowrap"><input type="checkbox"' + (m.required ? ' checked' : '') + '>必填</label>' +
            '<button class="kv-del btn btn-sm">×</button></div>');
          var ins = row.querySelectorAll('input.input');
          ins[0].addEventListener('input', function () { m.src = this.value; dirty = true; });
          ins[1].addEventListener('input', function () { m.target = this.value; dirty = true; });
          row.querySelector('select').addEventListener('change', function () { m.type = this.value; dirty = true; });
          row.querySelector('input[type=checkbox]').addEventListener('change', function () { m.required = this.checked; dirty = true; });
          row.querySelector('.kv-del').addEventListener('click', function () { maps.splice(i, 1); renderMaps(); dirty = true; });
          mapsHost.appendChild(row);
        });
        var add = U.el('<button class="btn btn-sm">＋ 映射</button>');
        add.addEventListener('click', function () { maps.push({ src: '', target: '', type: '字符串', required: false }); renderMaps(); dirty = true; });
        mapsHost.appendChild(add);
      }
      renderParams(); renderMaps();
      form.querySelectorAll('[data-k]').forEach(function (i) { i.addEventListener('input', function () { dirty = true; }); });
      var tableSel = form.querySelector('[data-k=table]'), modeSel = form.querySelector('[data-k=mode]'), mkI = form.querySelector('[data-k=matchKey]');
      function syncMode() {
        var hasTable = !!tableSel.value;
        modeSel.closest('.field').style.display = hasTable ? '' : 'none';
        mkI.closest('.field').style.display = hasTable && modeSel.value === 'upsert' ? '' : 'none';
        mapsHost.closest('.field').style.display = hasTable ? '' : 'none';
        if (hasTable && !mkI.value) {
          var t = TABLES.filter(function (x) { return x.name === tableSel.value; })[0];
          if (t) mkI.value = t.pk;
        }
      }
      tableSel.addEventListener('change', syncMode); modeSel.addEventListener('change', syncMode); syncMode();
      var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
      var cancelB = U.el('<button class="btn">取消</button>');
      var saveB = U.el('<button class="btn btn-primary">' + (isNew ? '添加端点' : '保存端点') + '</button>');
      foot.appendChild(cancelB); foot.appendChild(saveB);
      var L = U.modal({ title: (isNew ? '新建端点 · ' : '编辑端点 · ') + c.name, body: form, foot: foot, dirty: function () { return dirty; } });
      cancelB.addEventListener('click', function () { L.close(); });
      saveB.addEventListener('click', function () {
        var nameI = form.querySelector('[data-k=name]'), pathI = form.querySelector('[data-k=path]');
        if (!U.validateAll([{ input: nameI, check: U.req('端点名称') }, { input: pathI, check: U.req('路径') }])) return;
        if (tableSel.value && modeSel.value === 'upsert' && !mkI.value.trim()) { U.setErr(mkI, 'Upsert 模式必须指定匹配键'); mkI.scrollIntoView({ block: 'center' }); return; }
        if (tableSel.value && !maps.filter(function (m) { return m.src && m.target; }).length) { U.toast('写入目标表须至少配置一条字段映射', true); return; }
        var payload = { id: ep ? ep.id : undefined, name: nameI.value.trim(), method: form.querySelector('[data-k=method]').value,
          path: pathI.value.trim(), params: params.filter(function (p) { return p.name.trim(); }),
          root: form.querySelector('[data-k=root]').value.trim(), table: tableSel.value, mode: modeSel.value,
          matchKey: mkI.value.trim(), mappings: maps.filter(function (m) { return m.src && m.target; }),
          enabled: form.querySelector('[data-k=enabled]').checked };
        var r = execTool('endpoint_save', { connector_id: c.id, endpoint: payload });
        if (!r.ok) { U.toast(r.error.message, true); return; }
        U.toast(isNew ? '端点已添加' : '端点已保存');
        dirty = false; L.close(true); if (onSaved) onSaved(); renderList();
      });
    }

    /* ---------- MCP 工具映射表单 ---------- */
    function toolMapForm(c, tl, onSaved) {
      var dirty = false;
      var form = U.el('<div>' +
        '<div class="sub" style="margin-bottom:10px"><b class="mono">' + h(tl.name) + '</b> — ' + h(tl.desc) + '</div>' +
        '<div class="card-title">参数取值（inputSchema）</div><div data-a="pm"></div>' +
        '<div class="form-grid" style="margin-top:10px">' +
        '<div class="field"><div class="label">数据根路径</div><input class="input mono" data-k="root" value="' + h(tl.root) + '" placeholder="$.items"></div>' +
        '<div class="field"><div class="label">写入目标表</div><select class="select" data-k="table"><option value="">不写入（仅预览）</option>' +
        TABLES.map(function (t) { return '<option value="' + t.name + '"' + (tl.table === t.name ? ' selected' : '') + '>' + h(t.label) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><div class="label">写入模式</div><select class="select" data-k="mode"><option value="insert"' + (tl.mode === 'insert' ? ' selected' : '') + '>追加插入</option><option value="upsert"' + (tl.mode === 'upsert' ? ' selected' : '') + '>Upsert</option></select></div>' +
        '<div class="field"><div class="label">匹配键</div><input class="input mono" data-k="matchKey" value="' + h(tl.matchKey) + '"></div>' +
        '<div class="field wide"><div class="label">字段映射</div><div data-a="maps"></div></div>' +
        '</div></div>');
      var pmHost = form.querySelector('[data-a=pm]');
      var pm = (tl.schema || []).map(function (sc) {
        var ex = (tl.paramMap || []).filter(function (p) { return p.name === sc.name; })[0];
        return { name: sc.name, required: sc.required, desc: sc.desc, source: ex ? ex.source : 'runtime', value: ex ? ex.value : '' };
      });
      function renderPm() {
        pmHost.innerHTML = '';
        if (!pm.length) pmHost.innerHTML = '<div class="faint" style="font-size:12px">该工具无参数。</div>';
        pm.forEach(function (p) {
          var row = U.el('<div class="kv-row"><span class="mono" style="min-width:90px;font-size:12px">' + h(p.name) + (p.required ? ' <span class="text-danger">*</span>' : '') + '</span>' +
            '<select class="select" style="max-width:110px">' + [['fixed', '固定值'], ['expr', '表达式'], ['runtime', '运行时传入']].map(function (x) { return '<option value="' + x[0] + '"' + (p.source === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>' +
            '<input class="input" placeholder="' + h(p.desc || '值') + '" value="' + h(p.value) + '"' + (p.source === 'runtime' ? ' disabled' : '') + '></div>');
          row.querySelector('select').addEventListener('change', function () { p.source = this.value; dirty = true; renderPm(); });
          row.querySelector('input').addEventListener('input', function () { p.value = this.value; dirty = true; });
          pmHost.appendChild(row);
        });
      }
      renderPm();
      var mapsHost = form.querySelector('[data-a=maps]');
      var maps = (tl.mappings || []).map(function (m) { return Object.assign({}, m); });
      function renderMaps() {
        mapsHost.innerHTML = '';
        maps.forEach(function (m, i) {
          var row = U.el('<div class="kv-row"><input class="input mono" placeholder="$.field" value="' + h(m.src) + '"><input class="input mono" placeholder="目标字段" value="' + h(m.target) + '">' +
            '<select class="select" style="max-width:96px">' + ['字符串', '数字', '日期时间', '布尔'].map(function (x) { return '<option' + (m.type === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select>' +
            '<button class="kv-del btn btn-sm">×</button></div>');
          var ins = row.querySelectorAll('input');
          ins[0].addEventListener('input', function () { m.src = this.value; dirty = true; });
          ins[1].addEventListener('input', function () { m.target = this.value; dirty = true; });
          row.querySelector('select').addEventListener('change', function () { m.type = this.value; dirty = true; });
          row.querySelector('.kv-del').addEventListener('click', function () { maps.splice(i, 1); renderMaps(); dirty = true; });
          mapsHost.appendChild(row);
        });
        var add = U.el('<button class="btn btn-sm">＋ 映射</button>');
        add.addEventListener('click', function () { maps.push({ src: '', target: '', type: '字符串', required: false }); renderMaps(); dirty = true; });
        mapsHost.appendChild(add);
      }
      renderMaps();
      form.querySelectorAll('[data-k]').forEach(function (i) { i.addEventListener('input', function () { dirty = true; }); });
      var tableSel = form.querySelector('[data-k=table]'), modeSel = form.querySelector('[data-k=mode]'), mkI = form.querySelector('[data-k=matchKey]');
      function syncMode() {
        var hasTable = !!tableSel.value;
        modeSel.closest('.field').style.display = hasTable ? '' : 'none';
        mkI.closest('.field').style.display = hasTable && modeSel.value === 'upsert' ? '' : 'none';
        mapsHost.closest('.field').style.display = hasTable ? '' : 'none';
        if (hasTable && !mkI.value) { var t = TABLES.filter(function (x) { return x.name === tableSel.value; })[0]; if (t) mkI.value = t.pk; }
      }
      tableSel.addEventListener('change', syncMode); modeSel.addEventListener('change', syncMode); syncMode();
      var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
      var cancelB = U.el('<button class="btn">取消</button>');
      var saveB = U.el('<button class="btn btn-primary">保存映射</button>');
      foot.appendChild(cancelB); foot.appendChild(saveB);
      var L = U.modal({ title: '工具映射 · ' + tl.name, body: form, foot: foot, dirty: function () { return dirty; } });
      cancelB.addEventListener('click', function () { L.close(); });
      saveB.addEventListener('click', function () {
        var reqMissing = pm.filter(function (p) { return p.required && p.source !== 'runtime' && !String(p.value).trim(); });
        if (reqMissing.length) { U.toast('必填参数须有固定值 / 表达式，或改为运行时传入：' + reqMissing.map(function (p) { return p.name; }).join('、'), true); return; }
        if (tableSel.value && modeSel.value === 'upsert' && !mkI.value.trim()) { U.setErr(mkI, 'Upsert 模式必须指定匹配键'); return; }
        if (tableSel.value && !maps.filter(function (m) { return m.src && m.target; }).length) { U.toast('写入目标表须至少配置一条字段映射', true); return; }
        var r = execTool('mcp_tool_map', { id: c.id, tool: tl.name, checked: true,
          paramMap: pm.filter(function (p) { return p.source !== 'runtime' || p.value; }).map(function (p) { return { name: p.name, source: p.source, value: p.value }; }),
          root: form.querySelector('[data-k=root]').value.trim(), table: tableSel.value, mode: modeSel.value,
          matchKey: mkI.value.trim(), mappings: maps.filter(function (m) { return m.src && m.target; }) });
        if (!r.ok) { U.toast(r.error.message, true); return; }
        U.toast('工具映射已保存');
        dirty = false; L.close(true); if (onSaved) onSaved(); renderList();
      });
    }

    /* ---------- 采集任务 ---------- */
    function renderTaskList() {
      listHost.innerHTML = '';
      var kw = state.kw.toLowerCase();
      var arr = DB.tasks.filter(function (x) { return x.kind === kind && (!kw || (x.name + x.connectorId + x.target).toLowerCase().indexOf(kw) >= 0); });
      var unbound = arr.filter(function (x) { return x.enabled && !x.hostScheduleId; });
      if (unbound.length) {
        listHost.appendChild(U.el('<div class="warn-card" style="margin-bottom:12px">⚠ ' + unbound.length + ' 个启用任务<b>定时未绑定</b>：任务定义已保存，但宿主定时未创建，不会按计划执行。点击「去会话绑定」完成闭环。</div>'));
      }
      if (!arr.length) { listHost.innerHTML += U.empty('暂无' + kind + '采集任务', '新建任务后将生成 host_schedule_request，交由宿主创建定时'); return; }
      var card = U.el('<div class="card" style="padding:0"><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
        '<th>任务</th><th>连接器 · 目标</th><th>计划</th><th>定时绑定</th><th>最近执行</th><th>状态</th><th style="width:250px">操作</th></tr></thead><tbody></tbody></table></div></div>');
      var tb = card.querySelector('tbody');
      arr.forEach(function (x) {
        var f = findConnector(x.connectorId);
        var tr = U.el('<tr>' +
          '<td><b>' + h(x.name) + '</b><div class="cell-sub mono">' + h(x.id) + ' · ' + h(x.tz) + '</div></td>' +
          '<td class="ellipsis" style="max-width:180px">' + h(f ? f.c.name : x.connectorId) + '<div class="cell-sub">' + h(targetName(x)) + '</div></td>' +
          '<td>' + h(schedText(x.schedule)) + '</td>' +
          '<td>' + (x.hostScheduleId ? '<span class="badge ok">已绑定</span> <span class="mono" style="font-size:12px">' + h(x.hostScheduleId) + '</span>' : (x.enabled ? '<span class="badge warn">⚠ 未绑定</span>' : '<span class="badge info">未绑定</span>')) + '</td>' +
          '<td>' + (x.lastRun ? U.fmtShort(x.lastRun) + ' ' + (x.lastOk ? '<span class="badge ok">成功</span>' : '<span class="badge danger">失败</span>') : '<span class="faint">未执行</span>') + '</td>' +
          '<td>' + (x.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge info">停用</span>') + '</td>' +
          '<td><button class="btn btn-sm" data-a="run">试跑</button> ' +
          (!x.hostScheduleId ? '<button class="btn btn-sm btn-primary" data-a="bind">去会话绑定</button> ' : '') +
          '<button class="btn btn-sm" data-a="toggle">' + (x.enabled ? '停用' : '启用') + '</button> <button class="btn btn-sm" data-a="edit">编辑</button> <button class="btn btn-sm" data-a="del" style="color:var(--dsw-alias-error, #d54941)">删除</button></td></tr>');
        tr.querySelector('[data-a=run]').addEventListener('click', function () { runTask(x); });
        if (!x.hostScheduleId) tr.querySelector('[data-a=bind]').addEventListener('click', function () { bindModal(x); });
        tr.querySelector('[data-a=toggle]').addEventListener('click', function () {
          var r = execTool('task_update', { id: x.id, enabled: !x.enabled });
          if (r.ok) {
            U.toast(!x.enabled ? '任务已启用' + (!x.hostScheduleId ? '（⚠ 定时仍未绑定，不会执行）' : '') : '任务已停用（宿主定时请自行暂停）');
            renderList();
          } else U.toast(r.error.message, true);
        });
        tr.querySelector('[data-a=edit]').addEventListener('click', function () { taskForm(x); });
        tr.querySelector('[data-a=del]').addEventListener('click', function () {
          U.confirm({ title: '删除任务「' + x.name + '」？', danger: true, confirmText: '删除',
            text: '任务定义将从插件删除；历史日志保留。',
            warnHtml: x.hostScheduleId ? '该任务已绑定宿主定时 <span class="mono">' + h(x.hostScheduleId) + '</span>，删除后成为<b>孤儿定时</b>，请在宿主侧 schedule_delete 清理。' : '' })
            .then(function (yes) {
              if (!yes) return;
              var r = execTool('task_delete', { id: x.id });
              if (r.ok) { U.toast('任务已删除' + (r.host_schedule_id ? '（注意清理孤儿定时 ' + r.host_schedule_id + '）' : '')); renderList(); }
              else U.toast(r.error.message, true);
            });
        });
        tb.appendChild(tr);
      });
      listHost.appendChild(card);
    }

    function bindModal(x) {
      var req = execTool('task_update', { id: x.id }).host_schedule_request;
      var bodyEl = U.el('<div><div class="sub" style="margin-bottom:10px">任务定义已保存。请把以下 <span class="mono">host_schedule_request</span> 原样作为宿主 <span class="mono">schedule_create</span> 的 arguments，创建成功后将 ScheduleId 回填（task_update）。</div></div>');
      bodyEl.appendChild(U.codeBlock('host_schedule_request', JSON.stringify(req, null, 2), true));
      var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
      var copyB = U.el('<button class="btn">复制请求 JSON</button>');
      var goB = U.el('<button class="btn btn-primary">去会话绑定 →</button>');
      foot.appendChild(copyB); foot.appendChild(goB);
      var L = U.modal({ title: '绑定宿主定时 · ' + x.name, body: bodyEl, foot: foot });
      copyB.addEventListener('click', function () { U.copy(JSON.stringify(req, null, 2), '请求 JSON 已复制'); });
      goB.addEventListener('click', function () {
        L.close(true);
        var okGo = U.bridge('schedule', { kind: 'schedule', taskId: x.id, request: req,
          prompt: '请调用 schedule_create 创建定时任务，参数：' + JSON.stringify(req) + '。成功后调用 task_update 把 ScheduleId 回填到任务 ' + x.id + '。' });
        if (okGo) U.toast('已跳转模拟会话，按提示完成 schedule_create → 回填');
      });
    }

    function runTask(x) {
      var r = execTool('call_start', { task_id: x.id });
      if (!r.ok) { U.toast(r.error.message, true); return; }
      var bodyEl = U.el('<div><div class="sub">任务 <b>' + h(x.name) + '</b> · call_id=<span class="mono">' + h(r.call_id) + '</span></div>' +
        '<div class="progress-track" style="margin-top:10px"><div class="progress-bar" style="width:2%"></div></div>' +
        '<div class="faint" style="font-size:12px;margin-top:6px" data-a="phase">阶段：排队 · 轮询中（1s）</div><div data-a="res"></div></div>');
      var L = U.modal({ title: '试跑任务（异步）', body: bodyEl });
      var bar = bodyEl.querySelector('.progress-bar'), phase = bodyEl.querySelector('[data-a=phase]'), resHost = bodyEl.querySelector('[data-a=res]');
      var cancel = U.poll(function () {
        var st = callStatus(r.call_id);
        if (st.status === 'running') {
          bar.style.width = st.progress + '%';
          phase.textContent = '阶段：' + st.phase + ' · 已耗时 ' + U.num(st.elapsed_ms) + 'ms';
          return st;
        }
        bar.style.width = '100%'; bar.classList.add(st.status === 'completed' ? 'done' : 'fail');
        phase.textContent = '终态：' + st.status;
        resHost.innerHTML = '<div style="margin-top:10px"><div class="row" style="gap:8px">' + U.statusBadge(st.status) + '<span class="sub">耗时 ' + U.fmtMs(st.duration_ms) + '</span></div>' +
          (st.status === 'completed' ? '<div class="sub" style="margin-top:4px">写入 ' + (st.rows_written != null ? st.rows_written + ' 行' : '—') + (st.table ? ' → ' + h(st.table) : '') + ' · 日志 <span class="mono">' + h(st.log_id) + '</span></div>' : '') +
          (st.error ? '<div class="sub text-danger" style="margin-top:4px">' + h(st.error.message) + '</div>' : '') + '</div>';
        x.lastOk = st.status === 'completed'; saveDB();
        if (st.status === 'completed') U.toast('任务试跑完成'); else U.toast('任务试跑' + (st.status === 'rejected' ? '被拒绝' : '失败'), true);
        renderList();
        return st;
      }, function (st) { return st.status !== 'running'; }, 1000, 600);
      track(cancel);
      var oldClose = L.close;
      L.close = function (force) { if (force) cancel(); oldClose(force); };
    }

    function taskForm(x) {
      var isNew = !x;
      var dirty = false;
      var pool = (isApi ? DB.api : DB.mcp);
      var form = U.el('<div class="form-grid">' +
        '<div class="field wide"><div class="label req">任务名称</div><input class="input" data-k="name" value="' + h(x ? x.name : '') + '" placeholder="如：CRM 客户每日同步"></div>' +
        '<div class="field"><div class="label req">连接器</div><select class="select" data-k="conn">' +
        pool.map(function (c) { return '<option value="' + c.id + '"' + (x && x.connectorId === c.id ? ' selected' : '') + '>' + h(c.name) + (c.enabled ? '' : '（停用）') + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><div class="label req">目标（端点 / 工具）</div><select class="select" data-k="target"></select></div>' +
        '<div class="field"><div class="label">计划类型</div><select class="select" data-k="stype">' +
        [['daily', '每天'], ['weekly', '每周'], ['every', '固定间隔'], ['cron', 'cron 表达式']].map(function (s) { return '<option value="' + s[0] + '"' + (x && x.schedule.type === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></div>' +
        '<div class="field" data-f="time"><div class="label">时间（HH:MM:SS）</div><input class="input mono" data-k="time" value="' + h(x && x.schedule.time ? x.schedule.time : '08:00:00') + '"></div>' +
        '<div class="field" data-f="weekdays"><div class="label">星期</div><div class="row" style="gap:6px;flex-wrap:wrap">' +
        WD.map(function (w, i) { return '<label class="check"><input type="checkbox" data-wd="' + i + '"' + (x && x.schedule.weekdays && x.schedule.weekdays.indexOf(i) >= 0 ? ' checked' : '') + '>' + w + '</label>'; }).join('') + '</div></div>' +
        '<div class="field" data-f="every"><div class="label">间隔（秒，≥60）</div><input class="input" type="number" min="60" data-k="seconds" value="' + (x && x.schedule.seconds ? x.schedule.seconds : 300) + '"></div>' +
        '<div class="field" data-f="cron"><div class="label">cron（分 时 日 月 周）</div><input class="input mono" data-k="expr" value="' + h(x && x.schedule.expr ? x.schedule.expr : '0 8 * * *') + '"></div>' +
        '<div class="field"><div class="label">时区</div><input class="input" value="Asia/Shanghai" disabled></div>' +
        '<div class="field wide"><label class="check"><input type="checkbox" data-k="enabled"' + (!x || x.enabled ? ' checked' : '') + '>启用任务</label></div>' +
        '</div>');
      var connSel = form.querySelector('[data-k=conn]'), targetSel = form.querySelector('[data-k=target]'), stypeSel = form.querySelector('[data-k=stype]');
      function fillTargets() {
        var c = pool.filter(function (y) { return y.id === connSel.value; })[0];
        targetSel.innerHTML = '';
        if (!c) return;
        var opts = isApi ? c.interfaces.filter(function (i) { return i.enabled; }).map(function (i) { return [i.id, i.name]; })
          : c.tools.filter(function (t) { return t.checked && t.mapping !== 'invalid'; }).map(function (t) { return [t.name, t.name]; });
        targetSel.innerHTML = opts.map(function (o) { return '<option value="' + h(o[0]) + '"' + (x && x.target === o[0] ? ' selected' : '') + '>' + h(o[1]) + '</option>'; }).join('');
        if (!opts.length) targetSel.innerHTML = '<option value="">（无可用目标，先配置端点/工具）</option>';
      }
      function syncSched() {
        var ty = stypeSel.value;
        form.querySelector('[data-f=time]').style.display = (ty === 'daily' || ty === 'weekly') ? '' : 'none';
        form.querySelector('[data-f=weekdays]').style.display = ty === 'weekly' ? '' : 'none';
        form.querySelector('[data-f=every]').style.display = ty === 'every' ? '' : 'none';
        form.querySelector('[data-f=cron]').style.display = ty === 'cron' ? '' : 'none';
      }
      connSel.addEventListener('change', function () { dirty = true; fillTargets(); });
      stypeSel.addEventListener('change', function () { dirty = true; syncSched(); });
      form.querySelectorAll('input,select').forEach(function (i) { i.addEventListener('input', function () { dirty = true; }); });
      fillTargets(); syncSched();
      var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
      var cancelB = U.el('<button class="btn">取消</button>');
      var saveB = U.el('<button class="btn btn-primary">' + (isNew ? '创建任务' : '保存任务') + '</button>');
      foot.appendChild(cancelB); foot.appendChild(saveB);
      var L = U.modal({ title: (isNew ? '新建采集任务 · ' : '编辑任务 · ') + kind, body: form, foot: foot, dirty: function () { return dirty; } });
      cancelB.addEventListener('click', function () { L.close(); });
      saveB.addEventListener('click', function () {
        var nameI = form.querySelector('[data-k=name]');
        if (!U.validateAll([{ input: nameI, check: U.req('任务名称') }])) return;
        if (!targetSel.value) { U.toast('该连接器没有可用目标，请先配置端点 / 勾选工具', true); return; }
        var ty = stypeSel.value, sc = { type: ty };
        if (ty === 'daily' || ty === 'weekly') {
          var tv = form.querySelector('[data-k=time]').value.trim();
          if (!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(tv)) { U.setErr(form.querySelector('[data-k=time]'), '格式须为 HH:MM:SS'); return; }
          sc.time = tv;
          if (ty === 'weekly') {
            sc.weekdays = [];
            form.querySelectorAll('[data-wd]').forEach(function (cb) { if (cb.checked) sc.weekdays.push(Number(cb.dataset.wd)); });
            if (!sc.weekdays.length) { U.toast('每周计划须至少选择一个星期', true); return; }
          }
        } else if (ty === 'every') {
          sc.seconds = Number(form.querySelector('[data-k=seconds]').value);
          if (!(sc.seconds >= 60)) { U.setErr(form.querySelector('[data-k=seconds]'), '间隔须 ≥ 60 秒'); return; }
        } else {
          sc.expr = form.querySelector('[data-k=expr]').value.trim();
          if (sc.expr.split(/\s+/).length !== 5) { U.setErr(form.querySelector('[data-k=expr]'), 'cron 须为 5 段（分 时 日 月 周）'); return; }
        }
        var r;
        if (isNew) r = execTool('task_create', { name: nameI.value.trim(), connector_id: connSel.value, target: targetSel.value, schedule: sc, enabled: form.querySelector('[data-k=enabled]').checked });
        else r = execTool('task_update', { id: x.id, name: nameI.value.trim(), schedule: sc, enabled: form.querySelector('[data-k=enabled]').checked });
        if (!r.ok) { U.toast(r.error.message, true); return; }
        dirty = false; L.close(true); renderList();
        if (isNew) {
          U.toast('任务已创建（⚠ 定时未绑定）');
          bindModal(findTask(r.task.task_id));
        } else U.toast('任务已保存' + (r.task.schedule && !r.task.host_schedule_id ? '' : ''));
      });
    }

    function renderList() { if (state.tab === 'conn') renderConnList(); else renderTaskList(); }
    renderList();
    if (payload && payload.create) { if (state.tab === 'conn') connectorForm(null); }
    if (payload && payload.open) {
      var f = findConnector(payload.open);
      if (f) openDrawer(f.c);
    }
    return function cleanup() { cancels.forEach(function (c) { try { c(); } catch (e) {} }); };
  }

  VIEWS.api = { title: 'M10 AI Connector · API 配置', render: function (host, payload) { return renderConfig(host, 'API', payload); } };
  VIEWS.mcp = { title: 'M10 AI Connector · MCP 配置', render: function (host, payload) { return renderConfig(host, 'MCP', payload); } };
})();