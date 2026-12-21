/* ============================================================
   P4 调用日志（client 版）：list_logs 异步分页 + log_info 详情抽屉
   ============================================================ */
(function () {
  'use strict';

  var NS = window.__M10_AIC__; // R2/L13：段内从 window 取 NS（vm contextify quirk 兜底）
  var h = window.AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  // M17：时间范围对齐界面稿 §6（今日 / 近 24h / 近 3 天 / 近 7 天 / 自定义起止）
  var customRange = null;
  function rangeBounds(key) {
    var start = (window.DASH && window.DASH.day_start) || window.AUI.dayStart(Date.now());
    var now = (window.DASH && window.DASH.now) || Date.now();
    if (key === 'today') return { from: start, to: Infinity };
    if (key === '24h') return { from: now - 86400000, to: Infinity };
    if (key === '3d') return { from: start - 2 * 86400000, to: Infinity };
    if (key === '7d') return { from: start - 6 * 86400000, to: Infinity };
    if (key === 'custom' && customRange) return { from: customRange.from || 0, to: customRange.to || Infinity };
    return { from: start, to: Infinity };
  }

  function logDrawer(log) {
    execTool('log_info', { org_id: window.CTX().org, id: log.id, tz: window.CTX().tz }).then(function (res) {
      if (!res.ok) { window.AUI.toast(res.error.message, 'danger'); return; }
      var d = res.log;
      var f = findConnector(log.connector_id || log.connectorId);
      var reqSections = [
        { label: t('p4.reqHeaders'), code: ((d.request && d.request.headers) || []).reduce(function (o, x) { o[x[0]] = x[1]; return o; }, {}) }
      ];
      if (d.request && d.request.body) reqSections.push({ label: t('p4.reqBody'), code: d.request.body });
      var body = h('div', { style: 'display:grid;gap:14px' },
        window.AUI.kv([
          [t('p4.logId'), h('span', { class: 'mono', text: d.id })],
          ['call_id', h('span', { class: 'mono', text: d.call_id })],
          [t('p4.time'), h('span', { class: 'mono', title: window.AUI.tzName(), text: window.AUI.date(d.ts) + ' ' + window.AUI.ms(d.ts) + '（' + window.AUI.tzName() + '）' })],
          [t('p4.conn'), f ? window.AUI.button(f.c.name, { variant: 'ghost', onClick: function () { window.APP.goto(f.type === 'API' ? 'api' : 'mcp', { open: f.c.id }); } }) : (d.connectorId || d.connector_id)],
          [t('p4.iface'), h('span', { class: 'mono', text: d.iface })],
          [t('p4.trigger'), d.trigger],
          [t('p4.status'), window.AUI.statusBadge(d.status)],
          [t('p4.duration'), h('span', { class: d.duration > 3000 ? 'warn' : 'num', text: window.AUI.fmt(d.duration) + 'ms' })],
          [t('p4.retries'), t('p4.retriesN', { n: d.retries })],
          [t('p4.rows'), d.status === 'success' ? (d.rows_written != null || d.rowsWritten != null ? t('p4.rowsN', { n: window.AUI.fmt(d.rows_written != null ? d.rows_written : d.rowsWritten) }) : t('p4.rowsNone')) : '—'],
          d.ticket ? [t('p4.ticket'), window.AUI.button(d.ticket, { variant: 'ghost', onClick: function () { window.APP.goto('exceptions', { open: d.ticket }); } })] : null
        ]),
        h('div', { style: 'display:grid;gap:8px' },
          window.AUI.sectionTitle(t('p4.pipeline')),
          window.AUI.pipeline(d.pipeline || [])),
        window.AUI.tcl({
          name: d.type === 'API' ? ((d.request && d.request.method || '') + ' ' + ((d.request && d.request.url) || '')) : 'tools/call · ' + d.iface,
          icon: 'api', open: true, summary: t('p4.request'),
          statusText: d.type,
          sections: reqSections.concat(d.request && d.request.url ? [{ label: 'URL', code: d.request.url, plain: true }] : [])
        }),
        window.AUI.tcl({
          name: t('p4.response'), icon: 'file', open: true,
          summary: d.response && d.response.status ? 'HTTP ' + d.response.status : (d.status === 'success' ? 'isError: false' : 'isError / ' + t('p4.error')),
          status: d.status === 'fail' ? 'error' : 'ok',
          statusText: d.status === 'success' ? t('common.st.success') : (d.status === 'rejected' ? t('common.st.rejected') : t('common.st.fail')),
          error: d.status === 'fail' ? d.res_summary : null,
          sections: [{ label: t('p4.respBody'), code: d.response ? (d.response.body != null ? d.response.body : d.response) : (d.resSummary || d.res_summary || ''), scroll: true }]
        }));
      return window.AUI.drawer({
        title: t('p4.drawerTitle'), subtitle: d.iface + ' · ' + (f ? f.c.name : (d.connectorId || d.connector_id)),
        width: 'wide', body: body,
        footer: h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          window.AUI.button(t('p4.copyCallId'), { icon: 'copy', onClick: function () { window.AUI.copy(d.call_id, t('p4.callIdCopied')); } }),
          d.ticket ? window.AUI.button(t('p4.viewTicket'), { icon: 'exceptions', onClick: function () { window.APP.goto('exceptions', { open: d.ticket }); } }) : null)
      });
    });
  }

  /* ---------- v0.3.0 §15.2 审计子 tab：复用筛选卡/表格/分页/抽屉/导出组件体系 ---------- */
  function auditDrawer(row) {
    var diffEntries = Array.isArray(row.diff) ? row.diff : [];
    var diffBody = diffEntries.length ? h('div', { class: 'rowlist' }, diffEntries.map(function (d) {
      var key = d[0];
      var val = d[1];
      var text = Array.isArray(val) ? (val[0] + ' → ' + val[1]) : String(val);
      return h('div', { class: 'rowlist__row', style: 'cursor:default' },
        h('span', { class: 'rowlist__main' }, h('span', { class: 'rowlist__title mono', style: 'font-size:12px', text: key })),
        h('span', { class: 'rowlist__meta mono', style: 'font-size:12px', text: text }));
    })) : h('p', { class: 'muted', style: 'font-size:13px;margin:0', text: t('p4.audit.diffNone') });
    var body = h('div', { style: 'display:grid;gap:14px' },
      window.AUI.kv([
        [t('p4.audit.col.time'), h('span', { class: 'mono', title: window.AUI.tzName(), text: window.AUI.date(row.ts) + ' ' + window.AUI.ms(row.ts) + '（' + window.AUI.tzName() + '）' })],
        ['id', h('span', { class: 'mono', text: row.id })],
        [t('p4.audit.col.source'), t('p4.audit.src.' + (row.source || 'tool'))],
        [t('p4.audit.col.actor'), row.actor],
        [t('p4.audit.col.object'), h('span', { class: 'mono', text: (row.object_type || row.objectType || '') + ' · ' + (row.object_id || row.objectId || '') })],
        [t('p4.audit.col.action'), window.AUI.badge(row.action, row.action === 'delete' || row.action === 'force_retry' ? 'danger' : 'info', { size: 'sm' })],
        [t('p4.audit.col.summary'), h('span', { text: row.summary || '—' })]
      ]),
      window.AUI.sectionTitle(t('p4.audit.diff')), diffBody);
    return window.AUI.drawer({ title: t('p4.audit.drawerTitle'), subtitle: row.id, width: 'normal', body: body, footer: null });
  }

  function render(main, payload) {
    var state = {
      tab: (payload && payload.tab) === 'audit' ? 'audit' : 'logs',
      range: 'today', type: '', connector: (payload && payload.connector) || '', status: (payload && payload.status) || '',
      kw: '', page: 1,
      /* 审计子 tab 独立筛选状态 */
      aSource: '', aObject: '', aAction: '', aKw: '', aPage: 1
    };
    var mount = h('div');
    var tableWrap = h('div');
    var pgnWrap = h('div');
    var statsBar = h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' });
    var filtersWrap = h('div');
    var customWrapSlot = h('div');
    var drawerOpened = false;

    function query() {
      var b = rangeBounds(state.range);
      return { org_id: window.CTX().org, keyword: state.kw, type: state.type, connector_id: state.connector, status: state.status, from: b.from, to: b.to };
    }
    function auditQuery() {
      var b = rangeBounds(state.range);
      return { org_id: window.CTX().org, source: state.aSource, object_type: state.aObject, action: state.aAction, keyword: state.aKw, from: b.from, to: b.to };
    }
    function drawTable() {
      tableWrap.innerHTML = '';
      tableWrap.appendChild(window.AUI.skeletonBlock(6));
      execTool('list_logs', Object.assign(query(), { page: state.page, page_size: 20, tz: window.CTX().tz })).then(function (res) {
        if (!res.ok) { window.AUI.toast(res.error.message, 'danger'); return; }
        window.__LOG_CACHE__ = {};
        res.items.forEach(function (l) { window.__LOG_CACHE__[l.id] = l; });
        statsBar.innerHTML = '';
        statsBar.appendChild(window.AUI.badge(t('p4.statOk', { n: window.AUI.fmt(res.stats.success) }), 'success', { dot: true }));
        statsBar.appendChild(window.AUI.badge(t('p4.statFail', { n: window.AUI.fmt(res.stats.fail) }), 'danger', { dot: true }));
        statsBar.appendChild(window.AUI.badge(t('p4.statRej', { n: window.AUI.fmt(res.stats.rejected) }), 'neutral', { dot: true }));
        tableWrap.innerHTML = '';
        if (!res.items.length) {
          tableWrap.appendChild(window.AUI.empty({ title: t('p4.emptyTitle'), text: t('p4.emptyText') }));
        } else {
          tableWrap.appendChild(window.AUI.table({
            columns: [
              { label: t('p4.col.time'), class: 'num', width: '128px', render: function (l) { return h('span', { class: 'mono', title: window.AUI.tzName(), text: window.AUI.full(l.ts) }); } },
              { label: t('p4.col.connIface'), render: function (l) {
                var f = findConnector(l.connectorId || l.connector_id);
                return h('div', { class: 'cell-main' },
                  h('span', { class: 'cell-title', text: f ? f.c.name : (l.connectorId || l.connector_id) }),
                  h('span', { class: 'cell-sub mono', text: l.iface }));
              } },
              { label: t('p4.col.type'), width: '64px', render: function (l) { return window.AUI.badge(l.type, l.type === 'API' ? 'info' : 'purple', { size: 'sm' }); } },
              { label: t('p4.col.trigger'), width: '90px', render: function (l) { return l.trigger; } },
              { label: t('p4.col.duration'), class: 'num', width: '84px', render: function (l) {
                return h('span', { class: l.duration > 3000 ? 'warn' : null, text: window.AUI.fmt(l.duration) + 'ms' });
              } },
              { label: t('p4.col.rows'), class: 'num', width: '64px', render: function (l) { return l.status === 'success' && (l.rows_written != null || l.rowsWritten != null) ? window.AUI.fmt(l.rows_written != null ? l.rows_written : l.rowsWritten) : '—'; } },
              { label: t('p4.col.status'), width: '88px', render: function (l) { return window.AUI.statusBadge(l.status); } },
              { label: t('p4.col.summary'), render: function (l) { return h('span', { class: 'cell-sub', title: l.res_summary || l.resSummary, text: l.res_summary || l.resSummary }); } }
            ],
            rows: res.items,
            onRowClick: function (l) { logDrawer(l); }
          }));
        }
        pgnWrap.innerHTML = '';
        pgnWrap.appendChild(window.AUI.pagination({ page: res.page, total: res.total, pageSize: 20, onChange: function (p) { state.page = p; drawTable(); } }));
      }).catch(function (e) {
        tableWrap.innerHTML = '';
        tableWrap.appendChild(window.AUI.empty({ title: t('p4.emptyTitle'), text: String((e && e.message) || e) }));
      });
    }

    /* 审计子 tab：表格 + 分页（v0.3.0 §15.2） */
    function drawAuditTable() {
      tableWrap.innerHTML = '';
      tableWrap.appendChild(window.AUI.skeletonBlock(6));
      statsBar.innerHTML = '';
      execTool('audit_list', Object.assign(auditQuery(), { page: state.aPage, page_size: 20, tz: window.CTX().tz })).then(function (res) {
        if (!res.ok) { window.AUI.toast(res.error.message, 'danger'); return; }
        tableWrap.innerHTML = '';
        if (!res.items.length) {
          tableWrap.appendChild(window.AUI.empty({ title: t('p4.audit.emptyTitle'), text: t('p4.audit.emptyText') }));
        } else {
          tableWrap.appendChild(window.AUI.table({
            columns: [
              { label: t('p4.audit.col.time'), class: 'num', width: '128px', render: function (x) { return h('span', { class: 'mono', title: window.AUI.tzName(), text: window.AUI.full(x.ts) }); } },
              { label: t('p4.audit.col.source'), width: '64px', render: function (x) { return window.AUI.badge(t('p4.audit.src.' + (x.source || 'tool')), x.source === 'panel' ? 'info' : (x.source === 'command' ? 'purple' : 'neutral'), { size: 'sm' }); } },
              { label: t('p4.audit.col.actor'), width: '96px', render: function (x) { return x.actor; } },
              { label: t('p4.audit.col.object'), render: function (x) { return h('div', { class: 'cell-main' },
                h('span', { class: 'cell-title mono', text: (x.object_type || x.objectType || '') + ' · ' + (x.object_id || x.objectId || '') })); } },
              { label: t('p4.audit.col.action'), width: '96px', render: function (x) { return window.AUI.badge(x.action, x.action === 'delete' || x.action === 'force_retry' ? 'danger' : 'info', { size: 'sm' }); } },
              { label: t('p4.audit.col.summary'), render: function (x) { return h('span', { class: 'cell-sub', title: x.summary, text: x.summary }); } }
            ],
            rows: res.items,
            onRowClick: function (x) { auditDrawer(x); }
          }));
        }
        pgnWrap.innerHTML = '';
        pgnWrap.appendChild(window.AUI.pagination({ page: res.page, total: res.total, pageSize: 20, onChange: function (p) { state.aPage = p; drawAuditTable(); } }));
        statsBar.appendChild(window.AUI.badge(t('p4.audit.retainNote', { days: (window.DASH && window.DASH.settings || {}).audit_retention_days || 90 }), 'neutral', { size: 'sm' }));
      }).catch(function (e) {
        tableWrap.innerHTML = '';
        tableWrap.appendChild(window.AUI.empty({ title: t('p4.audit.emptyTitle'), text: String((e && e.message) || e) }));
      });
    }

    function drawAll() {
      if (state.tab === 'audit') drawAuditTable();
      else drawTable();
    }

    var rangeSel = window.AUI.select({ options: [['today', t('p4.range.today')], ['24h', t('p4.range.24h')], ['3d', t('p4.range.3d')], ['7d', t('p4.range.7d')], ['custom', t('p4.range.custom')]], value: state.range, onChange: function (v) { state.range = v; state.page = 1; state.aPage = 1; syncCustom(); drawAll(); } });
    var fromTf = window.AUI.textField({ type: 'datetime-local', size: 'sm' });
    var toTf = window.AUI.textField({ type: 'datetime-local', size: 'sm' });
    var customWrap = h('div', { style: 'display:none;grid;gap:6px;align-items:center;grid-template-columns:auto auto auto' },
      h('span', { class: 'muted', style: 'font-size:12px', text: t('p4.range.custom') }), fromTf.root, toTf.root);
    function syncCustom() {
      customWrap.style.display = state.range === 'custom' ? 'grid' : 'none';
      if (state.range === 'custom') {
        var f = fromTf.input.value ? new Date(fromTf.input.value).getTime() : 0;
        var to = toTf.input.value ? new Date(toTf.input.value).getTime() : Infinity;
        customRange = { from: f, to: to };
      }
    }
    fromTf.input.addEventListener('change', function () { syncCustom(); state.page = 1; state.aPage = 1; drawAll(); });
    toTf.input.addEventListener('change', function () { syncCustom(); state.page = 1; state.aPage = 1; drawAll(); });
    var typeSel = window.AUI.select({ options: [['', t('p4.allTypes')], ['API', 'API'], ['MCP', 'MCP']], value: state.type, onChange: function (v) { state.type = v; state.page = 1; drawTable(); } });
    var connSel = window.AUI.select({
      options: [['', t('p4.allSources')]].concat((window.DB.api || []).map(function (c) { return [c.id, c.name + '（API）']; }), (window.DB.mcp || []).map(function (c) { return [c.id, c.name + '（MCP）']; })),
      value: state.connector, onChange: function (v) { state.connector = v; state.page = 1; drawTable(); }
    });
    var statusSel = window.AUI.select({ options: [['', t('common.allStates')], ['success', t('common.st.success')], ['fail', t('common.st.fail')], ['rejected', t('common.st.rejected')]], value: state.status, onChange: function (v) { state.status = v; state.page = 1; drawTable(); } });
    var kwTimer = null;
    var kwTf = window.AUI.textField({ placeholder: t('p4.searchPh'), value: state.kw, onInput: function (v) {
      state.kw = v; state.page = 1;
      if (kwTimer) clearTimeout(kwTimer);
      kwTimer = setTimeout(drawAll, 300);
    } });
    /* 审计筛选控件（v0.3.0） */
    var aSrcSel = window.AUI.select({ options: [['', t('p4.audit.f.all')], ['panel', t('p4.audit.src.panel')], ['command', t('p4.audit.src.command')], ['tool', t('p4.audit.src.tool')]], value: state.aSource, onChange: function (v) { state.aSource = v; state.aPage = 1; drawAuditTable(); } });
    var OBJ_TYPES = ['connector', 'endpoint', 'task', 'tool_map', 'channel', 'rule', 'org', 'target_table', 'setting', 'ticket'];
    var aObjSel = window.AUI.select({ options: [['', t('p4.audit.f.all')]].concat(OBJ_TYPES.map(function (o) { return [o, o]; })), value: state.aObject, onChange: function (v) { state.aObject = v; state.aPage = 1; drawAuditTable(); } });
    var A_ACTIONS = ['create', 'update', 'delete', 'enable', 'disable', 'force_retry', 'redeliver', 'reconcile'];
    var aActSel = window.AUI.select({ options: [['', t('p4.audit.f.all')]].concat(A_ACTIONS.map(function (x) { return [x, x]; })), value: state.aAction, onChange: function (v) { state.aAction = v; state.aPage = 1; drawAuditTable(); } });
    var aKwTimer = null;
    var aKwTf = window.AUI.textField({ placeholder: t('p4.searchPh'), value: state.aKw, onInput: function (v) {
      state.aKw = v; state.aPage = 1;
      if (aKwTimer) clearTimeout(aKwTimer);
      aKwTimer = setTimeout(drawAuditTable, 300);
    } });

    var exportBtn = window.AUI.button(t('p4.export'), { icon: 'download', onClick: function () {
      execTool('export_logs', query()).then(function (r) {
        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
        window.AUI.dialog({
          title: t('p4.exportDone'), size: 'sm',
          body: h('div', { style: 'display:grid;gap:10px' },
            window.AUI.result('success', t('p4.exported', { n: window.AUI.fmt(r.count) }), t('p4.exportNote', { tz: window.AUI.tzName() })),
            h('div', { class: 'mono', style: 'font-size:12px;word-break:break-all;padding:8px 10px;border-radius:var(--aui-radius);background:var(--aui-subtle)', text: r.path })),
          buttons: [
            { label: t('p4.copyPath'), icon: 'copy', onClick: function () { window.AUI.copy(r.path, t('p4.pathCopied')); } },
            { label: t('common.close'), variant: 'primary' }
          ]
        });
      });
    } });

    /* 审计导出：复用 export_logs 通道（kind=audit） */
    var auditExportBtn = window.AUI.button(t('p4.export'), { icon: 'download', onClick: function () {
      var q = auditQuery();
      execTool('export_logs', { org_id: q.org_id, keyword: q.keyword, source: q.source, object_type: q.object_type, action: q.action, from: q.from, to: q.to, tz: window.CTX().tz, kind: 'audit' }).then(function (r) {
        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
        window.AUI.dialog({
          title: t('p4.audit.exportTitle'), size: 'sm',
          body: h('div', { style: 'display:grid;gap:10px' },
            window.AUI.result('success', t('p4.audit.exported', { n: window.AUI.fmt(r.count) }), t('p4.exportNote', { tz: window.AUI.tzName() })),
            h('div', { class: 'mono', style: 'font-size:12px;word-break:break-all;padding:8px 10px;border-radius:var(--aui-radius);background:var(--aui-subtle)', text: r.path })),
          buttons: [
            { label: t('p4.copyPath'), icon: 'copy', onClick: function () { window.AUI.copy(r.path, t('p4.pathCopied')); } },
            { label: t('common.close'), variant: 'primary' }
          ]
        });
      });
    } });

    /* 子 tab：调用日志 / 审计（v0.3.0 §15.2 承载位定案） */
    var tabSeg = window.AUI.seg({
      items: [{ key: 'logs', label: t('p4.tab.logs') }, { key: 'audit', label: t('p4.tab.audit') }],
      active: state.tab, onChange: function (k) { state.tab = k; drawBody(); }
    });

    function buildFilters() {
      filtersWrap.innerHTML = '';
      customWrapSlot.innerHTML = '';
      if (state.tab === 'audit') {
        filtersWrap.appendChild(window.AUI.filterBar([
          { label: t('p4.f.range'), control: rangeSel.root },
          { label: t('p4.audit.f.source'), control: aSrcSel.root },
          { label: t('p4.audit.f.object'), control: aObjSel.root },
          { label: t('p4.audit.f.action'), control: aActSel.root },
          { label: t('p4.f.keyword'), control: aKwTf.root, span: 2 }
        ]));
      } else {
        filtersWrap.appendChild(window.AUI.filterBar([
          { label: t('p4.f.range'), control: rangeSel.root },
          { label: t('p4.f.type'), control: typeSel.root },
          { label: t('p4.f.source'), control: connSel.root },
          { label: t('p4.f.status'), control: statusSel.root },
          { label: t('p4.f.keyword'), control: kwTf.root, span: 2 }
        ]));
        customWrapSlot.appendChild(customWrap);
      }
    }

    function drawBody() {
      buildFilters();
      actionSlot.innerHTML = '';
      actionSlot.appendChild(state.tab === 'audit' ? auditExportBtn : exportBtn);
      drawAll();
    }
    var actionSlot = h('span', { style: 'display:inline-flex;gap:8px' }, exportBtn);
    drawTable();
    mount.appendChild(window.AUI.shell({
      title: t('p4.title'),
      subtitle: t('p4.subtitle'),
      actions: h('div', { style: 'display:flex;gap:8px;align-items:center' }, tabSeg.root, actionSlot),
      filters: [filtersWrap, customWrapSlot],
      body: window.AUI.panel({
        title: t('p4.listTitle'), toolbar: statsBar, body: tableWrap, footer: pgnWrap
      }),
      footer: h('span', { text: t('p4.foot', { logDays: (window.DASH && window.DASH.settings || {}).logDays || 30, payloadDays: (window.DASH && window.DASH.settings || {}).payloadDays || 7, tz: window.AUI.tzName() }) })
    }));
    drawBody();
    if (payload && payload.open && !drawerOpened) {
      drawerOpened = true;
      logDrawer({ id: payload.open }); // logDrawer 内部经 log_info 拉取详情
    }
    return mount;
  }

  window.VIEWS.logs = { label: function () { return t('nav.logs'); }, icon: 'logs', render: render };
})();