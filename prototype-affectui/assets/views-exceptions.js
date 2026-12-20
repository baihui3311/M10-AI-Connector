/* ============================================================
   P5 异常与告警 — 工单流转（认领/解决/忽略/重开/重试）+ 告警规则
   v2.1：工单与规则限当前组织 · 全键 i18n · 时间随所选时区
   ============================================================ */
(function () {
  'use strict';
  var h = AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  var CATS = ['认证失败', '连接失败', '超时', '数据校验失败', '写入失败'];
  var LEVELS = [['high', 'p5.lv.high'], ['mid', 'p5.lv.mid'], ['low', 'p5.lv.low']];

  /* ---------- 处理备注（解决 / 忽略必填） ---------- */
  function noteDialog(action, ticket, after) {
    var ta = AUI.textField({ textarea: true, placeholder: action === 'resolve' ? t('p5.notePhResolve') : t('p5.notePhIgnore') });
    ta.input.rows = 3;
    var fld = AUI.field({ label: t('p5.noteLabel'), required: true, hint: t('p5.noteHint') }, ta.root);
    AUI.dialog({
      title: (action === 'resolve' ? t('p5.resolve') : t('p5.ignore')) + ' · ' + ticket.id,
      desc: ticket.summary, size: 'sm',
      body: fld.root,
      buttons: [
        { label: t('common.cancel') },
        { label: action === 'resolve' ? t('p5.resolve') : t('p5.ignoreConfirm'), variant: 'primary', onClick: function (d) {
          if (!ta.input.value.trim()) { fld.setError(t('err.noteRequired')); ta.input.focus(); return; }
          var r = execTool('exception_update', { id: ticket.id, action: action, note: ta.input.value.trim() });
          if (!r.ok) { fld.setError(r.error.message); return; }
          AUI.toast(action === 'resolve' ? t('toast.resolved') : t('toast.ignored'), 'success');
          d.close(); if (after) after();
        } }
      ]
    });
  }

  /* ---------- 重试（停用连接器需临时放行确认） ---------- */
  function retryTicket(ticket, after) {
    function start(allow) {
      var r = execTool('exception_retry', { id: ticket.id, allow_disabled: allow });
      if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
      RUN.runDialog({
        title: t('p5.retryTitle', { iface: ticket.iface }),
        desc: t('p5.retryDesc', { cid: r.call_id, allow: allow ? t('p5.retryAllowed') : '' }),
        callId: r.call_id,
        onDone: after,
        extraButtons: function (res) {
          if (res.status !== 'completed') return [];
          return [{ label: t('p5.resolveAfterRetry'), variant: 'primary', icon: 'check', onClick: function (d) {
            d.close();
            noteDialog('resolve', findTicket(ticket.id), after);
          } }];
        }
      });
    }
    var f = findConnector(ticket.connectorId);
    if (f && !f.c.enabled) {
      AUI.confirm({
        title: t('p5.disabledTitle'),
        desc: t('p5.disabledDesc', { name: f.c.name }),
        confirmLabel: t('p5.allowAndRetry'),
        onConfirm: function () { start(true); }
      });
    } else start(false);
  }

  /* ---------- 工单详情抽屉 ---------- */
  function ticketDrawer(ticket, draw) {
    var f = findConnector(ticket.connectorId);
    var drawer;
    function refresh() {
      drawer.close();
      draw();
      var tk = findTicket(ticket.id);
      if (tk) ticketDrawer(tk, draw);
      APP.refreshBadges();
    }
    var levelSel = AUI.select({ options: LEVELS.map(function (x) { return [x[0], t(x[1])]; }), value: ticket.level, size: 'sm', onChange: function (v) {
      execTool('exception_update', { id: ticket.id, action: 'level', level: v });
      AUI.toast(t('toast.levelChanged', { level: t({ high: 'p5.lv.high', mid: 'p5.lv.mid', low: 'p5.lv.low' })[v] }), 'success');
      refresh();
    } });
    var related = (ticket.relatedLogs || []).slice(-6).reverse().map(function (id) {
      var l = findLog(id);
      if (!l) return null;
      return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { APP.goto('logs', { open: id }); } },
        h('span', { class: 'rowlist__main' },
          h('span', { class: 'rowlist__title mono', style: 'font-size:12px', text: id }),
          h('span', { class: 'rowlist__sub', text: l.resSummary })),
        h('span', { class: 'rowlist__meta' }, AUI.statusBadge(l.status), AUI.rel(l.ts, NOW)));
    }).filter(Boolean);
    var retryRows = ticket.retries.map(function (r) {
      return h('div', { class: 'rowlist__row', style: 'cursor:default' },
        h('span', { class: 'rowlist__main' },
          h('span', { class: 'rowlist__title', style: 'font-size:12.5px', text: r.kind + ' · ' + AUI.full(r.time) }),
          r.logId ? h('span', { class: 'rowlist__sub mono', text: r.logId }) : null),
        h('span', { class: 'rowlist__meta' }, r.result === 'success' ? AUI.badge(t('common.st.success'), 'success', { size: 'sm' }) : AUI.badge(t('common.st.fail'), 'danger', { size: 'sm' })));
    });
    var history = h('ul', { class: 'timeline' }, ticket.history.map(function (ev) {
      return h('li', { class: 'timeline__item', 'data-state': 'info' },
        h('span', { class: 'timeline__dot', 'aria-hidden': 'true' }),
        h('div', { class: 'timeline__main' },
          h('div', { class: 'timeline__title' }, ev.action + ' · ' + ev.actor, h('span', { class: 'timeline__ms', title: AUI.full(ev.time) + '（' + AUI.tzName() + '）', text: AUI.full(ev.time) })),
          ev.note ? h('div', { class: 'timeline__note', text: ev.note }) : null));
    }));
    var body = h('div', { style: 'display:grid;gap:14px' },
      AUI.kv([
        [t('p5.ticketId'), h('span', { class: 'mono', text: ticket.id })],
        [t('p5.catLevel'), h('span', { style: 'display:inline-flex;gap:6px;align-items:center' }, ticket.category, AUI.levelBadge(ticket.level), levelSel.root)],
        [t('p4.status'), AUI.statusBadge(ticket.status)],
        [t('p4.conn'), f ? AUI.button(f.c.name, { variant: 'ghost', onClick: function () { APP.goto(ticket.type === 'API' ? 'api' : 'mcp', { open: ticket.connectorId }); } }) : ticket.connectorId],
        [ticket.type === 'API' ? t('task.f.endpoint') : t('task.f.tool'), h('span', { class: 'mono', text: ticket.iface })],
        [t('p5.firstLast'), h('span', { class: 'num', title: AUI.tzName(), text: AUI.full(ticket.first) + ' / ' + AUI.full(ticket.last) })],
        [t('p5.count'), t('p5.countVal', { n: ticket.count })],
        [t('p5.assignee'), ticket.assignee || '—'],
        ticket.note ? [t('p5.noteCol'), ticket.note] : null
      ]),
      h('p', { style: 'margin:0;font-size:13px;color:var(--aui-ink);line-height:1.6', text: ticket.summary }),
      AUI.tcl({
        name: t('p5.errorDetail'), icon: 'exceptions', open: true, summary: ticket.category,
        status: 'error', statusText: t('common.st.fail'),
        sections: [{ label: t('p5.errorFull'), code: ticket.errorFull, plain: true, scroll: true }]
      }),
      related.length ? h('div', { style: 'display:grid;gap:8px' }, AUI.sectionTitle(t('p5.related', { n: related.length })), h('div', { class: 'rowlist' }, related)) : null,
      retryRows.length ? h('div', { style: 'display:grid;gap:8px' }, AUI.sectionTitle(t('p5.retries')), h('div', { class: 'rowlist' }, retryRows)) : null,
      h('div', { style: 'display:grid;gap:8px' }, AUI.sectionTitle(t('p5.history')), history));

    var actions = [];
    if (ticket.status === 'pending') {
      actions.push(AUI.button(t('p5.claim'), { variant: 'primary', icon: 'check', onClick: function () {
        execTool('exception_update', { id: ticket.id, action: 'claim' });
        AUI.toast(t('toast.claimed'), 'success'); refresh();
      } }));
    }
    if (ticket.status === 'pending' || ticket.status === 'processing') {
      actions.push(AUI.button(t('p5.retry'), { icon: 'refresh', onClick: function () { retryTicket(findTicket(ticket.id), refresh); } }));
      actions.push(AUI.button(t('p5.resolve'), { variant: ticket.status === 'processing' ? 'primary' : 'secondary', icon: 'check', onClick: function () { noteDialog('resolve', findTicket(ticket.id), refresh); } }));
      actions.push(AUI.button(t('p5.ignore'), { variant: 'ghost', onClick: function () { noteDialog('ignore', findTicket(ticket.id), refresh); } }));
    }
    if (ticket.status === 'resolved' || ticket.status === 'ignored') {
      actions.push(AUI.button(t('p5.reopen'), { icon: 'refresh', onClick: function () {
        execTool('exception_update', { id: ticket.id, action: 'reopen' });
        AUI.toast(t('toast.reopened'), 'warning'); refresh();
      } }));
      actions.push(AUI.button(t('p5.retry'), { icon: 'play', onClick: function () { retryTicket(findTicket(ticket.id), refresh); } }));
    }
    drawer = AUI.drawer({
      title: ticket.id, subtitle: ticket.category + ' · ' + (f ? f.c.name : ticket.connectorId),
      body: body,
      footer: h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, actions)
    });
    return drawer;
  }

  /* ---------- 告警规则 ---------- */
  function ruleDialog(rule, draw) {
    var nameF = AUI.field({ label: t('p5.ruleName'), required: true }, AUI.textField({ value: rule ? rule.name : '', placeholder: t('p5.ruleNamePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var metricSel = AUI.select({ options: [['失败率', t('p5.mRate')], ['异常数', t('p5.mExceptions')], ['超时数', t('p5.mTimeouts')]], value: rule ? rule.metric : '失败率' });
    var winTf = AUI.textField({ value: rule ? rule.window : 15, type: 'number', min: 1 });
    var thrTf = AUI.textField({ value: rule ? rule.threshold : 20, type: 'number', min: 1 });
    var extraTf = AUI.textField({ value: rule ? rule.extra : '', placeholder: t('p5.extraPh') });
    var silenceTf = AUI.textField({ value: rule ? rule.silence : 15, type: 'number', min: 0 });
    var scopeWrap = h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' });
    var scopeChecks = [];
    DB.api.concat(DB.mcp).filter(function (c) { return (c.orgId || 'org_default') === CTX().org; }).forEach(function (c) {
      var cb = h('input', { type: 'checkbox', checked: rule && (rule.scope || []).indexOf(c.id) >= 0, style: 'accent-color:var(--aui-info)' });
      scopeChecks.push({ id: c.id, cb: cb });
      scopeWrap.appendChild(h('label', { style: 'display:inline-flex;align-items:center;gap:4px;font-size:12.5px;color:var(--aui-ink)' }, cb, c.name));
    });
    var chWrap = h('div', { style: 'display:grid;gap:6px' },
      h('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--aui-ink)' },
        h('input', { type: 'checkbox', checked: true, disabled: true, style: 'accent-color:var(--aui-info)' }), t('p5.chPanel'), AUI.badge(t('p5.chDefault'), 'neutral', { size: 'sm' })),
      h('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--aui-muted)' },
        h('input', { type: 'checkbox', disabled: true }), t('p5.chEmail'), AUI.badge(t('p5.phase2'), 'neutral', { size: 'sm' })),
      h('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--aui-muted)' },
        h('input', { type: 'checkbox', disabled: true }), 'Webhook', AUI.badge(t('p5.phase2'), 'neutral', { size: 'sm' })));
    var enabled = AUI.switch({ checked: rule ? rule.enabled : true, label: t('p5.ruleEnable') });
    AUI.dialog({
      title: rule ? t('p5.ruleEditTitle', { name: rule.name }) : t('p5.ruleNewTitle'),
      body: h('div', { class: 'form-grid' }, nameF.root,
        h('div', { class: 'form-grid', 'data-cols': '2' },
          AUI.field({ label: t('p5.metric') }, metricSel.root).root,
          AUI.field({ label: t('p5.window') }, winTf.root).root,
          AUI.field({ label: t('p5.threshold'), hint: t('p5.thresholdHint') }, thrTf.root).root,
          AUI.field({ label: t('p5.extra') }, extraTf.root).root),
        AUI.field({ label: t('p5.scope'), hint: t('p5.scopeHint') }, scopeWrap).root,
        h('div', { class: 'form-grid', 'data-cols': '2' },
          AUI.field({ label: t('p5.channels') }, chWrap).root,
          AUI.field({ label: t('p5.silence'), hint: t('p5.silenceHint') }, silenceTf.root).root),
        enabled.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('p5.ruleSave'), variant: 'primary', onClick: function (d) {
          if (!nameInput.value.trim()) { nameF.setError(t('err.ruleName')); return; }
          var payload = {
            name: nameInput.value.trim(), metric: metricSel.select.value,
            scope: scopeChecks.filter(function (x) { return x.cb.checked; }).map(function (x) { return x.id; }),
            window: Math.max(1, Number(winTf.input.value) || 15),
            threshold: Math.max(1, Number(thrTf.input.value) || 20),
            extra: extraTf.input.value.trim(), channels: [t('p5.chPanel')],
            silence: Math.max(0, Number(silenceTf.input.value) || 0), enabled: enabled.input.checked
          };
          if (rule) payload.id = rule.id;
          var r = execTool('alert_rules', { action: 'save', rule: payload });
          if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
          AUI.toast(t('toast.ruleSaved'), 'success'); d.close(); draw();
        } }
      ]
    });
  }

  function rulesTab(draw) {
    var res = execTool('alert_rules', { action: 'list' });
    var cards = res.rules.map(function (r) {
      var sw = AUI.switch({ checked: r.enabled, size: 'sm', ariaLabel: t('p5.ruleEnable') + ' ' + r.name, onChange: function (on) {
        execTool('alert_rules', { action: 'save', rule: Object.assign({}, r, { enabled: on }) });
        AUI.toast(on ? t('toast.ruleOn') : t('toast.ruleOff'), on ? 'success' : 'warning');
        draw();
      } });
      var scopeText = (r.scope && r.scope.length)
        ? r.scope.map(function (id) { var f = findConnector(id); return f ? f.c.name : id; }).join('、')
        : t('p5.scopeAll');
      return AUI.card({
        title: r.name,
        desc: t('p5.ruleDesc', { win: r.window, metric: r.metric, thr: r.threshold, unit: r.metric === '失败率' ? '%' : t('p5.unitCount'), extra: r.extra ? ' ' + r.extra : '' }),
        action: sw.root,
        body: h('div', { style: 'display:grid;gap:6px;font-size:12.5px;color:var(--aui-muted)' },
          h('span', {}, t('p5.scope') + t('p5.colon'), h('span', { style: 'color:var(--aui-ink)', text: scopeText })),
          h('span', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, t('p5.channels') + t('p5.colon'),
            r.channels.map(function (ch) { return AUI.badge(ch, 'info', { size: 'sm' }); }),
            AUI.badge(t('p5.emailWebhookPhase2'), 'neutral', { size: 'sm' }),
            h('span', { text: ' · ' + t('p5.silenceShort', { n: r.silence }) }))),
        foot: h('div', { style: 'display:flex;gap:6px;justify-content:flex-end' },
          AUI.button(t('common.edit'), { variant: 'ghost', icon: 'edit', onClick: function () { ruleDialog(r, draw); } }),
          AUI.button(t('common.delete'), { variant: 'ghost', icon: 'trash', onClick: function () {
            AUI.confirm({
              title: t('p5.ruleDelTitle', { name: r.name }), desc: t('p5.ruleDelDesc'),
              confirmLabel: t('common.delete'), danger: true,
              onConfirm: function () {
                execTool('alert_rules', { action: 'delete', id: r.id });
                AUI.toast(t('toast.ruleDeleted'), 'success'); draw();
              }
            });
          } }))
      });
    });
    var events = h('div', { class: 'rowlist' }, res.events.map(function (ev) {
      return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { APP.goto('exceptions', { open: ev.ticket }); } },
        h('span', { class: 'rowlist__main' },
          h('span', { class: 'rowlist__title', style: 'font-size:12.5px', text: ev.desc }),
          h('span', { class: 'rowlist__sub', text: ev.rule })),
        h('span', { class: 'rowlist__meta' }, h('span', { class: 'mono', title: AUI.full(ev.time) + '（' + AUI.tzName() + '）', text: AUI.hms(ev.time) })));
    }));
    return h('div', { style: 'display:grid;gap:12px' },
      h('div', { style: 'display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))' }, cards),
      AUI.panel({
        title: t('p5.eventsTitle'), subtitle: t('p5.eventsSub'),
        actions: AUI.button(t('p5.ruleNew'), { variant: 'primary', icon: 'plus', onClick: function () { ruleDialog(null, draw); } }),
        body: events.length ? events : AUI.empty({ title: t('p5.eventsEmpty'), bare: true, icon: 'check' })
      }));
  }

  /* ---------- 主渲染 ---------- */
  function render(main, payload) {
    var state = { tab: 'tickets', status: '', cat: '', level: '' };
    var mount = h('div');
    function draw() {
      mount.innerHTML = '';
      mount.appendChild(build());
    }
    function build() {
      var counts = execTool('list_exceptions', { all: true }).counts;
      var cards = h('div', { class: 'stat-grid' },
        [[t('p5.stPending'), counts.pending, 'warning'], [t('p5.stProcessing'), counts.processing, null], [t('p5.stResolvedToday'), counts.resolved_today, null], [t('p5.stIgnored'), counts.ignored, null]].map(function (x) {
          return AUI.card({ body: h('div', { style: 'display:grid;gap:6px' },
            h('div', { class: 'stat__label', text: x[0] }),
            h('div', { class: 'stat__value', 'data-tone': x[2], text: String(x[1]) })) });
        }));
      var latest = execTool('alert_rules', { action: 'list' }).events[0];
      var alertBanner = latest ? AUI.banner({
        tone: 'danger', icon: 'alert',
        text: h('span', {}, h('b', { text: AUI.hm(latest.time) }), ' ' + latest.rule + ' · ' + latest.desc),
        action: AUI.button(t('p5.viewTicketBtn'), { size: 'sm', onClick: function () { APP.goto('exceptions', { open: latest.ticket }); } })
      }) : null;
      var seg = AUI.seg({
        items: [{ key: 'tickets', label: t('p5.tab.tickets'), count: counts.pending + counts.processing }, { key: 'rules', label: t('p5.tab.rules'), count: DB.rules.filter(function (r) { return (r.orgId || 'org_default') === CTX().org; }).length }],
        active: state.tab, onChange: function (k) { state.tab = k; draw(); }
      });
      var body;
      if (state.tab === 'rules') {
        body = rulesTab(draw);
      } else {
        var res = execTool('list_exceptions', {
          status: state.status === 'all' ? '' : state.status,
          all: state.status === 'all'
        });
        var items = res.items.filter(function (x) {
          if (state.cat && x.category !== state.cat) return false;
          if (state.level && x.level !== state.level) return false;
          return true;
        });
        var statusSel = AUI.select({ options: [['', t('p5.openDefault')], ['pending', t('common.st.pending')], ['processing', t('common.st.processing')], ['resolved', t('common.st.resolved')], ['ignored', t('common.st.ignored')], ['all', t('p5.allStatuses')]], value: state.status, onChange: function (v) { state.status = v; draw(); } });
        var catSel = AUI.select({ options: [['', t('p5.allCats')]].concat(CATS.map(function (c) { return [c, c]; })), value: state.cat, onChange: function (v) { state.cat = v; draw(); } });
        var levelSel = AUI.select({ options: [['', t('p5.allLevels')]].concat(LEVELS.map(function (x) { return [x[0], t(x[1])]; })), value: state.level, onChange: function (v) { state.level = v; draw(); } });
        var table = items.length ? AUI.table({
          columns: [
            { label: t('p5.col.ticket'), class: 'mono', width: '150px', render: function (x) { return h('span', { style: 'font-size:12px', text: x.id }); } },
            { label: t('p5.col.cat'), width: '104px', render: function (x) { return x.category; } },
            { label: t('p5.col.level'), width: '60px', render: function (x) { return AUI.levelBadge(x.level); } },
            { label: t('p5.col.connIface'), render: function (x) {
              var f = findConnector(x.connectorId);
              return h('div', { class: 'cell-main' },
                h('span', { class: 'cell-title', text: f ? f.c.name : x.connectorId }),
                h('span', { class: 'cell-sub mono', text: x.iface }));
            } },
            { label: t('p5.col.summary'), render: function (x) { return h('span', { class: 'cell-sub', title: x.summary, text: x.summary }); } },
            { label: t('p5.col.count'), class: 'num', width: '56px', render: function (x) { return String(x.count); } },
            { label: t('p5.col.last'), class: 'num', width: '108px', render: function (x) { return h('span', { title: AUI.full(x.last) + '（' + AUI.tzName() + '）', text: AUI.full(x.last) }); } },
            { label: t('p4.col.status'), width: '88px', render: function (x) { return AUI.statusBadge(x.status); } },
            { label: t('p5.col.assignee'), width: '76px', render: function (x) { return x.assignee || '—'; } }
          ],
          rows: items,
          onRowClick: function (x) { ticketDrawer(x, draw); }
        }) : AUI.empty({ title: t('p5.emptyTitle'), text: t('p5.emptyText'), icon: 'check' });
        body = h('div', { style: 'display:grid;gap:12px' },
          AUI.filterBar([
            { label: t('p4.f.status'), control: statusSel.root },
            { label: t('p5.f.cat'), control: catSel.root },
            { label: t('p5.f.level'), control: levelSel.root }
          ]),
          AUI.panel({
            title: t('p5.panelTitle'), subtitle: t('p5.panelSub'),
            body: table,
            footer: h('span', {}, t('p5.foot', { total: items.length, pending: counts.pending, processing: counts.processing, resolved: counts.resolved_today, ignored: counts.ignored }))
          }));
      }
      return AUI.shell({
        title: t('p5.title'),
        subtitle: t('p5.subtitle'),
        actions: seg.root,
        body: [cards, alertBanner, body].filter(Boolean),
        footer: h('span', { text: t('p5.footRule') })
      });
    }
    draw();
    if (payload && payload.open) {
      var tk = findTicket(payload.open);
      if (tk && (tk.orgId || 'org_default') === CTX().org) ticketDrawer(tk, draw);
    }
    return mount;
  }

  VIEWS.exceptions = { label: function () { return t('nav.exceptions'); }, icon: 'exceptions', render: render };
})();