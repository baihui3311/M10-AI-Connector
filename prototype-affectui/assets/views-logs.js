/* ============================================================
   P4 调用日志 — 组合筛选 / 分页 / 导出 / 详情抽屉（链路 + 请求响应）
   v2.1：日志限当前组织 · 时间按所选时区渲染 · 全键 i18n
   ============================================================ */
(function () {
  'use strict';
  var h = AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  function rangeBounds(key) {
    var start = AUI.dayStart(NOW);
    if (key === 'today') return { from: start, to: Infinity };
    if (key === '3d') return { from: start - 2 * 86400000, to: Infinity };
    return { from: start - 6 * 86400000, to: Infinity };
  }

  function logDrawer(log) {
    var res = execTool('log_info', { id: log.id });
    if (!res.ok) { AUI.toast(res.error.message, 'danger'); return; }
    var d = res.detail;
    var f = findConnector(log.connectorId);
    var reqSections = [
      { label: t('p4.reqHeaders'), code: d.headers.reduce(function (o, x) { o[x[0]] = x[1]; return o; }, {}) }
    ];
    if (d.body) reqSections.push({ label: t('p4.reqBody'), code: d.body });
    var body = h('div', { style: 'display:grid;gap:14px' },
      AUI.kv([
        [t('p4.logId'), h('span', { class: 'mono', text: log.id })],
        ['call_id', h('span', { class: 'mono', text: log.call_id })],
        [t('p4.time'), h('span', { class: 'mono', title: AUI.tzName(), text: AUI.date(log.ts) + ' ' + AUI.ms(log.ts) + '（' + AUI.tzName() + '）' })],
        [t('p4.conn'), f ? AUI.button(f.c.name, { variant: 'ghost', onClick: function () { APP.goto(f.type === 'API' ? 'api' : 'mcp', { open: f.c.id }); } }) : log.connectorId],
        [t('p4.iface'), h('span', { class: 'mono', text: log.iface })],
        [t('p4.trigger'), log.trigger],
        [t('p4.status'), AUI.statusBadge(log.status)],
        [t('p4.duration'), h('span', { class: log.duration > 3000 ? 'warn' : 'num', text: AUI.fmt(log.duration) + 'ms' })],
        [t('p4.retries'), t('p4.retriesN', { n: log.retries })],
        [t('p4.rows'), log.status === 'success' ? (log.rows != null ? t('p4.rowsN', { n: AUI.fmt(log.rows) }) : t('p4.rowsNone')) : '—'],
        log.ticket ? [t('p4.ticket'), AUI.button(log.ticket, { variant: 'ghost', onClick: function () { APP.goto('exceptions', { open: log.ticket }); } })] : null
      ]),
      h('div', { style: 'display:grid;gap:8px' },
        AUI.sectionTitle(t('p4.pipeline')),
        AUI.pipeline(d.pipeline, t)),
      AUI.tcl({
        name: log.type === 'API' ? d.method + ' ' + d.url : 'tools/call · ' + log.iface,
        icon: 'api', open: true, summary: t('p4.request'),
        statusText: log.type,
        sections: reqSections.concat([{ label: d.isApi ? 'URL' : t('p4.transportAddr'), code: d.url, plain: true }])
      }),
      AUI.tcl({
        name: t('p4.response'), icon: 'file', open: true,
        summary: d.isApi ? 'HTTP ' + d.respCode : (log.status === 'success' ? 'isError: false' : 'isError / ' + t('p4.error')),
        status: log.status === 'fail' ? 'error' : 'ok',
        statusText: log.status === 'success' ? t('common.st.success') : (log.status === 'rejected' ? t('common.st.rejected') : t('common.st.fail')),
        error: log.status === 'fail' ? log.resSummary : null,
        sections: [{ label: t('p4.respBody'), code: d.respBody, scroll: true }]
      }));
    return AUI.drawer({
      title: t('p4.drawerTitle'), subtitle: log.iface + ' · ' + (f ? f.c.name : log.connectorId),
      width: 'wide', body: body,
      footer: h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
        AUI.button(t('p4.copyCallId'), { icon: 'copy', onClick: function () { AUI.copy(log.call_id, t('p4.callIdCopied')); } }),
        log.ticket ? AUI.button(t('p4.viewTicket'), { icon: 'exceptions', onClick: function () { APP.goto('exceptions', { open: log.ticket }); } }) : null)
    });
  }

  function render(main, payload) {
    var state = {
      range: 'today', type: '', connector: (payload && payload.connector) || '', status: (payload && payload.status) || '',
      kw: '', page: 1
    };
    var mount = h('div');
    var tableWrap = h('div');
    var pgnWrap = h('div');
    var statsBar = h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' });

    function query() {
      var b = rangeBounds(state.range);
      return { keyword: state.kw, type: state.type, connector_id: state.connector, status: state.status, from: b.from, to: b.to };
    }
    function drawTable() {
      var res = execTool('list_logs', Object.assign(query(), { page: state.page, page_size: 20 }));
      statsBar.innerHTML = '';
      statsBar.appendChild(AUI.badge(t('p4.statOk', { n: AUI.fmt(res.stats.success) }), 'success', { dot: true }));
      statsBar.appendChild(AUI.badge(t('p4.statFail', { n: AUI.fmt(res.stats.fail) }), 'danger', { dot: true }));
      statsBar.appendChild(AUI.badge(t('p4.statRej', { n: AUI.fmt(res.stats.rejected) }), 'neutral', { dot: true }));
      tableWrap.innerHTML = '';
      if (!res.items.length) {
        tableWrap.appendChild(AUI.empty({ title: t('p4.emptyTitle'), text: t('p4.emptyText') }));
      } else {
        tableWrap.appendChild(AUI.table({
          columns: [
            { label: t('p4.col.time'), class: 'num', width: '128px', render: function (l) { return h('span', { class: 'mono', title: AUI.full(l.ts) + '（' + AUI.tzName() + '）', text: AUI.full(l.ts) }); } },
            { label: t('p4.col.connIface'), render: function (l) {
              var f = findConnector(l.connectorId);
              return h('div', { class: 'cell-main' },
                h('span', { class: 'cell-title', text: f ? f.c.name : l.connectorId }),
                h('span', { class: 'cell-sub mono', text: l.iface }));
            } },
            { label: t('p4.col.type'), width: '64px', render: function (l) { return AUI.badge(l.type, l.type === 'API' ? 'info' : 'purple', { size: 'sm' }); } },
            { label: t('p4.col.trigger'), width: '90px', render: function (l) { return l.trigger; } },
            { label: t('p4.col.duration'), class: 'num', width: '84px', render: function (l) {
              return h('span', { class: l.duration > 3000 ? 'warn' : null, text: AUI.fmt(l.duration) + 'ms' });
            } },
            { label: t('p4.col.rows'), class: 'num', width: '64px', render: function (l) { return l.status === 'success' && l.rows != null ? AUI.fmt(l.rows) : '—'; } },
            { label: t('p4.col.status'), width: '88px', render: function (l) { return AUI.statusBadge(l.status); } },
            { label: t('p4.col.summary'), render: function (l) { return h('span', { class: 'cell-sub', title: l.resSummary, text: l.resSummary }); } }
          ],
          rows: res.items,
          onRowClick: function (l) { logDrawer(l); }
        }));
      }
      pgnWrap.innerHTML = '';
      pgnWrap.appendChild(AUI.pagination({ page: res.page, total: res.total, pageSize: 20, onChange: function (p) { state.page = p; drawTable(); } }));
    }

    var rangeSel = AUI.select({ options: [['today', t('p4.range.today')], ['3d', t('p4.range.3d')], ['7d', t('p4.range.7d')]], value: state.range, onChange: function (v) { state.range = v; state.page = 1; drawTable(); } });
    var typeSel = AUI.select({ options: [['', t('p4.allTypes')], ['API', 'API'], ['MCP', 'MCP']], value: state.type, onChange: function (v) { state.type = v; state.page = 1; drawTable(); } });
    var connSel = AUI.select({
      options: [['', t('p4.allSources')]].concat(
        DB.api.filter(function (c) { return (c.orgId || 'org_default') === CTX().org; }).map(function (c) { return [c.id, c.name + '（API）']; }),
        DB.mcp.filter(function (c) { return (c.orgId || 'org_default') === CTX().org; }).map(function (c) { return [c.id, c.name + '（MCP）']; })),
      value: state.connector, onChange: function (v) { state.connector = v; state.page = 1; drawTable(); }
    });
    var statusSel = AUI.select({ options: [['', t('common.allStates')], ['success', t('common.st.success')], ['fail', t('common.st.fail')], ['rejected', t('common.st.rejected')]], value: state.status, onChange: function (v) { state.status = v; state.page = 1; drawTable(); } });
    var kwTf = AUI.textField({ placeholder: t('p4.searchPh'), value: state.kw, onInput: function (v) { state.kw = v; state.page = 1; drawTable(); } });

    var exportBtn = AUI.button(t('p4.export'), { icon: 'download', onClick: function () {
      var r = execTool('export_logs', query());
      if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
      AUI.dialog({
        title: t('p4.exportDone'), size: 'sm',
        body: h('div', { style: 'display:grid;gap:10px' },
          AUI.result('success', t('p4.exported', { n: AUI.fmt(r.count) }), t('p4.exportNote', { tz: AUI.tzName() })),
          h('div', { class: 'mono', style: 'font-size:12px;word-break:break-all;padding:8px 10px;border-radius:var(--aui-radius);background:var(--aui-subtle)', text: r.path })),
        buttons: [
          { label: t('p4.copyPath'), icon: 'copy', onClick: function () { AUI.copy(r.path, t('p4.pathCopied')); } },
          { label: t('common.close'), variant: 'primary' }
        ]
      });
    } });

    drawTable();
    mount.appendChild(AUI.shell({
      title: t('p4.title'),
      subtitle: t('p4.subtitle'),
      actions: exportBtn,
      filters: AUI.filterBar([
        { label: t('p4.f.range'), control: rangeSel.root },
        { label: t('p4.f.type'), control: typeSel.root },
        { label: t('p4.f.source'), control: connSel.root },
        { label: t('p4.f.status'), control: statusSel.root },
        { label: t('p4.f.keyword'), control: kwTf.root, span: 2 }
      ]),
      body: AUI.panel({
        title: t('p4.listTitle'), toolbar: statsBar, body: tableWrap, footer: pgnWrap
      }),
      footer: h('span', { text: t('p4.foot', { logDays: DB.settings.logDays, payloadDays: DB.settings.payloadDays, tz: AUI.tzName() }) })
    }));
    if (payload && payload.open) {
      var l = findLog(payload.open);
      if (l && (l.orgId || 'org_default') === CTX().org) logDrawer(l);
    }
    return mount;
  }

  VIEWS.logs = { label: function () { return t('nav.logs'); }, icon: 'logs', render: render };
})();