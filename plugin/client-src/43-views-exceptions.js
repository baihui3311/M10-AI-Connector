/* ============================================================
   P5 异常与告警（client 版）：工单流转 + 重试（异步）+ 告警规则
   ============================================================ */
(function () {
  'use strict';

  var NS = window.__M10_AIC__; // R2/L13：段内从 window 取 NS（vm contextify quirk 兜底）
  var h = window.AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  var CATS = ['认证失败', '连接失败', '超时', '数据校验失败', '写入失败'];
  var LEVELS = [['high', 'p5.lv.high'], ['mid', 'p5.lv.mid'], ['low', 'p5.lv.low']];

  /* ---------- 处理备注（解决 / 忽略必填） ---------- */
  function noteDialog(action, ticket, after) {
    var ta = window.AUI.textField({ textarea: true, placeholder: action === 'resolve' ? t('p5.notePhResolve') : t('p5.notePhIgnore') });
    ta.input.rows = 3;
    var fld = window.AUI.field({ label: t('p5.noteLabel'), required: true, hint: t('p5.noteHint') }, ta.root);
    window.AUI.dialog({
      title: (action === 'resolve' ? t('p5.resolve') : t('p5.ignore')) + ' · ' + ticket.id,
      desc: ticket.summary, size: 'sm',
      body: fld.root,
      buttons: [
        { label: t('common.cancel') },
        { label: action === 'resolve' ? t('p5.resolve') : t('p5.ignoreConfirm'), variant: 'primary', onClick: function (d) {
          if (!ta.input.value.trim()) { fld.setError(t('err.noteRequired')); ta.input.focus(); return; }
          execTool('exception_update', { org_id: window.CTX().org, id: ticket.id, action: action, note: ta.input.value.trim() }).then(function (r) {
            if (!r.ok) { fld.setError(r.error.message); return; }
            window.AUI.toast(action === 'resolve' ? t('toast.resolved') : t('toast.ignored'), 'success');
            d.close(); window.APP.refreshMirror().then(function(){ if (after) after(); });
          });
        } }
      ]
    });
  }

  /* ---------- 重试（停用连接器需临时放行确认） ---------- */
  function retryTicket(ticket, after) {
    function start(allow) {
      execTool('exception_retry', { org_id: window.CTX().org, id: ticket.id, allow_disabled: allow }).then(function (r) {
        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
        window.RUN.runDialog({
          title: t('p5.retryTitle', { iface: ticket.iface }),
          desc: t('p5.retryDesc', { cid: r.call_id, allow: allow ? t('p5.retryAllowed') : '' }),
          callId: r.call_id,
          onDone: after,
          extraButtons: function (res) {
            if (res.status !== 'completed') return [];
            return [{ label: t('p5.resolveAfterRetry'), variant: 'primary', icon: 'check', onClick: function (d) {
              d.close();
              execTool('exception_info', { org_id: window.CTX().org, id: ticket.id }).then(function (x) {
                noteDialog('resolve', x.ok ? x.ticket : ticket, after);
              });
            } }];
          }
        });
      });
    }
    var f = findConnector(ticket.connectorId);
    if (f && !f.c.enabled) {
      window.AUI.confirm({
        title: t('p5.disabledTitle'),
        desc: t('p5.disabledDesc', { name: f.c.name }),
        confirmLabel: t('p5.allowAndRetry'),
        onConfirm: function () { start(true); }
      });
    } else start(false);
  }

  /* ---------- 工单详情抽屉 ---------- */
  function ticketDrawer(ticket, draw) {
    var drawer;
    function refresh() {
      drawer.close();
      draw();
      var tk = findTicket(ticket.id);
      if (tk) ticketDrawer(tk, draw);
      window.APP.refreshBadges();
    }
    var f = findConnector(ticket.connectorId);
    var levelSel = window.AUI.select({ options: LEVELS.map(function (x) { return [x[0], t(x[1])]; }), value: ticket.level, size: 'sm', onChange: function (v) {
      execTool('exception_update', { org_id: window.CTX().org, id: ticket.id, action: 'level', level: v }).then(function (r) {
        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
        window.AUI.toast(t('toast.levelChanged', { level: t({ high: 'p5.lv.high', mid: 'p5.lv.mid', low: 'p5.lv.low' })[v] }), 'success');
        refresh();
      });
    } });
    var body = h('div', { style: 'display:grid;gap:14px' },
      window.AUI.skeletonBlock(6));

    var drawerHandle = window.AUI.drawer({
      title: ticket.id, subtitle: ticket.category + ' · ' + (f ? f.c.name : ticket.connectorId),
      body: body, footer: h('div', {})
    });
    drawer = drawerHandle;

    // 详情 + 关联日志（逐条 log_info，最近 6 条）
    var relatedIds = (ticket.related_logs || ticket.relatedLogs || []).slice(-6).reverse();
    var logFetches = relatedIds.map(function (id) { return execTool('log_info', { org_id: window.CTX().org, id: id, tz: window.CTX().tz }).catch(function () { return null; }); });
    Promise.all(logFetches).then(function (logs) {
      var related = relatedIds.map(function (id, i) {
        var l = logs[i] && logs[i].ok ? logs[i].log : null;
        if (!l) return null;
        return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { window.APP.goto('logs', { open: id }); } },
          h('span', { class: 'rowlist__main' },
            h('span', { class: 'rowlist__title mono', style: 'font-size:12px', text: id }),
            h('span', { class: 'rowlist__sub', text: l.res_summary || l.resSummary || '' })),
          h('span', { class: 'rowlist__meta' }, window.AUI.statusBadge(l.status), window.AUI.rel(l.ts, Date.now())));
      }).filter(Boolean);
      var history = h('ul', { class: 'timeline' }, (ticket.history || []).map(function (ev) {
        return h('li', { class: 'timeline__item', 'data-state': 'info' },
          h('span', { class: 'timeline__dot', 'aria-hidden': 'true' }),
          h('div', { class: 'timeline__main' },
            h('div', { class: 'timeline__title' }, ev.action + ' · ' + ev.actor, h('span', { class: 'timeline__ms', title: window.AUI.full(ev.time) + '（' + window.AUI.tzName() + '）', text: window.AUI.full(ev.time) })),
            ev.note ? h('div', { class: 'timeline__note', text: ev.note }) : null));
      }));
      body.innerHTML = '';
      body.appendChild(h('div', { style: 'display:grid;gap:14px' },
        window.AUI.kv([
          [t('p5.ticketId'), h('span', { class: 'mono', text: ticket.id })],
          [t('p5.catLevel'), h('span', { style: 'display:inline-flex;gap:6px;align-items:center' }, ticket.category, window.AUI.levelBadge(ticket.level), levelSel.root)],
          [t('p4.status'), window.AUI.statusBadge(ticket.status)],
          [t('p4.conn'), f ? window.AUI.button(f.c.name, { variant: 'ghost', onClick: function () { window.APP.goto(ticket.type === 'API' ? 'api' : 'mcp', { open: ticket.connectorId }); } }) : ticket.connectorId],
          [ticket.type === 'API' ? t('task.f.endpoint') : t('task.f.tool'), h('span', { class: 'mono', text: ticket.iface })],
          [t('p5.firstLast'), h('span', { class: 'num', title: window.AUI.tzName(), text: window.AUI.full(ticket.first) + ' / ' + window.AUI.full(ticket.last) })],
          [t('p5.count'), t('p5.countVal', { n: ticket.count })],
          [t('p5.assignee'), ticket.assignee || '—'],
          ticket.note ? [t('p5.noteCol'), ticket.note] : null
        ]),
        h('p', { style: 'margin:0;font-size:13px;color:var(--aui-ink);line-height:1.6', text: ticket.summary }),
        window.AUI.tcl({
          name: t('p5.errorDetail'), icon: 'exceptions', open: true, summary: ticket.category,
          status: 'error', statusText: t('common.st.fail'),
          sections: [{ label: t('p5.errorFull'), code: ticket.error_full || ticket.errorFull, plain: true, scroll: true }]
        }),
        related.length ? h('div', { style: 'display:grid;gap:8px' }, window.AUI.sectionTitle(t('p5.related', { n: related.length })), h('div', { class: 'rowlist' }, related)) : null,
        (ticket.retries || []).length ? h('div', { style: 'display:grid;gap:8px' }, window.AUI.sectionTitle(t('p5.retries')), h('div', { class: 'rowlist' }, (ticket.retries || []).map(function (r) {
          return h('div', { class: 'rowlist__row', style: 'cursor:default' },
            h('span', { class: 'rowlist__main' },
              h('span', { class: 'rowlist__title', style: 'font-size:12.5px', text: r.kind + ' · ' + window.AUI.full(r.time) }),
              r.logId ? h('span', { class: 'rowlist__sub mono', text: r.logId }) : null),
            h('span', { class: 'rowlist__meta' }, r.result === 'success' ? window.AUI.badge(t('common.st.success'), 'success', { size: 'sm' }) : window.AUI.badge(t('common.st.fail'), 'danger', { size: 'sm' })));
        }))) : null,
        h('div', { style: 'display:grid;gap:8px' }, window.AUI.sectionTitle(t('p5.history')), history)));

      var actions = [];
      if (ticket.status === 'pending') {
        actions.push(window.AUI.button(t('p5.claim'), { variant: 'primary', icon: 'check', onClick: function () {
          execTool('exception_update', { org_id: window.CTX().org, id: ticket.id, action: 'claim' }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            window.AUI.toast(t('toast.claimed'), 'success'); window.APP.refreshMirror().then(refresh);
          });
        } }));
      }
      if (ticket.status === 'pending' || ticket.status === 'processing') {
        actions.push(window.AUI.button(t('p5.retry'), { icon: 'refresh', onClick: function () { retryTicket(findTicket(ticket.id) || ticket, refresh); } }));
        actions.push(window.AUI.button(t('p5.resolve'), { variant: ticket.status === 'processing' ? 'primary' : 'secondary', icon: 'check', onClick: function () { noteDialog('resolve', ticket, refresh); } }));
        actions.push(window.AUI.button(t('p5.ignore'), { variant: 'ghost', onClick: function () { noteDialog('ignore', ticket, refresh); } }));
      }
      if (ticket.status === 'resolved' || ticket.status === 'ignored') {
        actions.push(window.AUI.button(t('p5.reopen'), { icon: 'refresh', onClick: function () {
          execTool('exception_update', { org_id: window.CTX().org, id: ticket.id, action: 'reopen' }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            window.AUI.toast(t('toast.reopened'), 'warning'); window.APP.refreshMirror().then(refresh);
          });
        } }));
        actions.push(window.AUI.button(t('p5.retry'), { icon: 'play', onClick: function () { retryTicket(ticket, refresh); } }));
      }
      drawerHandle.setFooter(h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, actions));
      window.APP.refreshBadges();
    });
    return drawerHandle;
  }

  /* ---------- 告警规则 ---------- */
  function ruleDialog(rule, draw) {
    var nameF = window.AUI.field({ label: t('p5.ruleName'), required: true }, window.AUI.textField({ value: rule ? rule.name : '', placeholder: t('p5.ruleNamePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var metricSel = window.AUI.select({ options: [['失败率', t('p5.mRate')], ['异常数', t('p5.mExceptions')], ['超时数', t('p5.mTimeouts')]], value: rule ? rule.metric : '失败率' });
    var winTf = window.AUI.textField({ value: rule ? rule.window : 15, type: 'number', min: 1 });
    var thrTf = window.AUI.textField({ value: rule ? rule.threshold : 20, type: 'number', min: 1 });
    var extraTf = window.AUI.textField({ value: rule ? rule.extra : '', placeholder: t('p5.extraPh') });
    var silenceTf = window.AUI.textField({ value: rule ? rule.silence : 15, type: 'number', min: 0 });
    var scopeWrap = h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' });
    var scopeChecks = [];
    (window.DB.api || []).concat(window.DB.mcp || []).forEach(function (c) {
      var cb = h('input', { type: 'checkbox', checked: rule && (rule.scope || []).indexOf(c.id) >= 0, style: 'accent-color:var(--aui-info)' });
      scopeChecks.push({ id: c.id, cb: cb });
      scopeWrap.appendChild(h('label', { style: 'display:inline-flex;align-items:center;gap:4px;font-size:12.5px;color:var(--aui-ink)' }, cb, c.name));
    });
    var chWrap = h('div', { style: 'display:grid;gap:6px' },
      h('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--aui-ink)' },
        h('input', { type: 'checkbox', checked: true, disabled: true, style: 'accent-color:var(--aui-info)' }), t('p5.chPanel'), window.AUI.badge(t('p5.chDefault'), 'neutral', { size: 'sm' })),
      h('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--aui-muted)' },
        h('input', { type: 'checkbox', disabled: true }), t('p5.chEmail'), window.AUI.badge(t('p5.phase2'), 'neutral', { size: 'sm' })),
      h('label', { style: 'display:inline-flex;align-items:center;gap:6px;font-size:13px;color:var(--aui-muted)' },
        h('input', { type: 'checkbox', disabled: true }), 'Webhook', window.AUI.badge(t('p5.phase2'), 'neutral', { size: 'sm' })));
    var enabled = window.AUI.switch({ checked: rule ? rule.enabled : true, label: t('p5.ruleEnable') });
    window.AUI.dialog({
      title: rule ? t('p5.ruleEditTitle', { name: rule.name }) : t('p5.ruleNewTitle'),
      body: h('div', { class: 'form-grid' }, nameF.root,
        h('div', { class: 'form-grid', 'data-cols': '2' },
          window.AUI.field({ label: t('p5.metric') }, metricSel.root).root,
          window.AUI.field({ label: t('p5.window') }, winTf.root).root,
          window.AUI.field({ label: t('p5.threshold'), hint: t('p5.thresholdHint') }, thrTf.root).root,
          window.AUI.field({ label: t('p5.extra') }, extraTf.root).root),
        window.AUI.field({ label: t('p5.scope'), hint: t('p5.scopeHint') }, scopeWrap).root,
        h('div', { class: 'form-grid', 'data-cols': '2' },
          window.AUI.field({ label: t('p5.channels') }, chWrap).root,
          window.AUI.field({ label: t('p5.silence'), hint: t('p5.silenceHint') }, silenceTf.root).root),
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
            // L3：渠道存稳定枚举（显示层翻译），避免数据随界面语言漂移
            extra: extraTf.input.value.trim(), channels: ['panel'],
            silence: Math.max(0, Number(silenceTf.input.value) || 0), enabled: enabled.input.checked
          };
          if (rule) payload.id = rule.id;
          execTool('alert_rules', { org_id: window.CTX().org, action: 'save', rule: payload }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            window.AUI.toast(t('toast.ruleSaved'), 'success'); d.close(); draw();
          });
        } }
      ]
    });
  }

  function rulesTab(draw) {
    var wrap = h('div', { style: 'display:grid;gap:12px' });
    wrap.appendChild(window.AUI.skeletonBlock(4));
    execTool('alert_rules', { org_id: window.CTX().org, action: 'list' }).then(function (res) {
      wrap.innerHTML = '';
      var cards = (res.rules || []).map(function (r) {
        var sw = window.AUI.switch({ checked: r.enabled, size: 'sm', ariaLabel: t('p5.ruleEnable') + ' ' + r.name, onChange: function (on) {
          execTool('alert_rules', { org_id: window.CTX().org, action: 'save', rule: Object.assign({}, r, { enabled: on }) }).then(function () {
            window.AUI.toast(on ? t('toast.ruleOn') : t('toast.ruleOff'), on ? 'success' : 'warning');
            draw();
          });
        } });
        var scopeText = (r.scope && r.scope.length)
          ? r.scope.map(function (id) { var f = findConnector(id); return f ? f.c.name : id; }).join('、')
          : t('p5.scopeAll');
        return window.AUI.card({
          title: r.name,
          desc: t('p5.ruleDesc', { win: r.window, metric: r.metric, thr: r.threshold, unit: r.metric === '失败率' ? '%' : t('p5.unitCount'), extra: r.extra ? ' ' + r.extra : '' }),
          action: sw.root,
          body: h('div', { style: 'display:grid;gap:6px;font-size:12.5px;color:var(--aui-muted)' },
            h('span', {}, t('p5.scope') + t('p5.colon'), h('span', { style: 'color:var(--aui-ink)', text: scopeText })),
            h('span', { style: 'display:flex;gap:6px;align-items:center;flex-wrap:wrap' }, t('p5.channels') + t('p5.colon'),
              (r.channels || []).map(function (ch) { return window.AUI.badge(ch === 'panel' ? t('p5.chPanel') : ch, 'info', { size: 'sm' }); }),
              window.AUI.badge(t('p5.emailWebhookPhase2'), 'neutral', { size: 'sm' }),
              h('span', { text: ' · ' + t('p5.silenceShort', { n: r.silence }) }))),
          foot: h('div', { style: 'display:flex;gap:6px;justify-content:flex-end' },
            window.AUI.button(t('common.edit'), { variant: 'ghost', icon: 'edit', onClick: function () { ruleDialog(r, draw); } }),
            window.AUI.button(t('common.delete'), { variant: 'ghost', icon: 'trash', onClick: function () {
              window.AUI.confirm({
                title: t('p5.ruleDelTitle', { name: r.name }), desc: t('p5.ruleDelDesc'),
                confirmLabel: t('common.delete'), danger: true,
                onConfirm: function () {
                  execTool('alert_rules', { org_id: window.CTX().org, action: 'delete', id: r.id }).then(function () {
                    window.AUI.toast(t('toast.ruleDeleted'), 'success'); draw();
                  });
                }
              });
            } }))
        });
      });
      var events = h('div', { class: 'rowlist' }, (res.events || []).map(function (ev) {
        return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { window.APP.goto('exceptions', { open: ev.ticket }); } },
          h('span', { class: 'rowlist__main' },
            h('span', { class: 'rowlist__title', style: 'font-size:12.5px', text: ev.desc }),
            h('span', { class: 'rowlist__sub', text: ev.rule })),
          h('span', { class: 'rowlist__meta' }, h('span', { class: 'mono', title: window.AUI.full(ev.time) + '（' + window.AUI.tzName() + '）', text: window.AUI.hms(ev.time) })));
      }));
      wrap.appendChild(h('div', { style: 'display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))' }, cards));
      wrap.appendChild(window.AUI.panel({
        title: t('p5.eventsTitle'), subtitle: t('p5.eventsSub'),
        actions: window.AUI.button(t('p5.ruleNew'), { variant: 'primary', icon: 'plus', onClick: function () { ruleDialog(null, draw); } }),
        body: events.length ? events : window.AUI.empty({ title: t('p5.eventsEmpty'), bare: true, icon: 'check' })
      }));
    });
    return wrap;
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
      var seg = window.AUI.seg({
        items: [{ key: 'tickets', label: t('p5.tab.tickets'), count: (window.DASH && window.DASH.stats ? window.DASH.stats.pending + window.DASH.stats.processing : 0) }, { key: 'rules', label: t('p5.tab.rules'), count: (window.DB.rules || []).length }],
        active: state.tab, onChange: function (k) { state.tab = k; draw(); }
      });
      var cardsWrap = h('div', { class: 'stat-grid' });
      var counts = { pending: 0, processing: 0, resolved_today: 0, ignored: 0 };
      function renderCards() {
        cardsWrap.innerHTML = '';
        cardsWrap.appendChild(h('div', { class: 'stat-grid' },
          // L2：口径取服务端 counts（resolved_today 以服务端日界为准）
          [[t('p5.stPending'), counts.pending, 'warning'], [t('p5.stProcessing'), counts.processing, null], [t('p5.stResolvedToday'), counts.resolved_today, null], [t('p5.stIgnored'), counts.ignored, null]].map(function (x) {
            return window.AUI.card({ body: h('div', { style: 'display:grid;gap:6px' },
              h('div', { class: 'stat__label', text: x[0] }),
              h('div', { class: 'stat__value', 'data-tone': x[2], text: String(x[1]) })) });
          })));
      }
      renderCards();
      var body;
      if (state.tab === 'rules') {
        body = rulesTab(draw);
      } else {
        var listWrap = h('div', { style: 'display:grid;gap:12px' });
        var statusSel = window.AUI.select({ options: [['', t('p5.openDefault')], ['pending', t('common.st.pending')], ['processing', t('common.st.processing')], ['resolved', t('common.st.resolved')], ['ignored', t('common.st.ignored')], ['all', t('p5.allStatuses')]], value: state.status, onChange: function (v) { state.status = v; draw(); } });
        var catSel = window.AUI.select({ options: [['', t('p5.allCats')]].concat(CATS.map(function (c) { return [c, c]; })), value: state.cat, onChange: function (v) { state.cat = v; draw(); } });
        var levelSel = window.AUI.select({ options: [['', t('p5.allLevels')]].concat(LEVELS.map(function (x) { return [x[0], t(x[1])]; })), value: state.level, onChange: function (v) { state.level = v; draw(); } });
        var tableWrap = h('div');
        var args = { org_id: window.CTX().org };
        if (state.status === 'all') args.all = true;
        else if (state.status) args.status = state.status;
        execTool('list_exceptions', args).then(function (res) {
          if (!res.ok) { window.AUI.toast(res.error.message, 'danger'); return; }
          if (res.counts) { counts = res.counts; renderCards(); }
          var items = (res.items || []).filter(function (x) {
            if (state.cat && x.category !== state.cat) return false;
            if (state.level && x.level !== state.level) return false;
            return true;
          });
          tableWrap.innerHTML = '';
          var table = items.length ? window.AUI.table({
            columns: [
              { label: t('p5.col.ticket'), class: 'mono', width: '150px', render: function (x) { return h('span', { style: 'font-size:12px', text: x.id }); } },
              { label: t('p5.col.cat'), width: '104px', render: function (x) { return x.category; } },
              { label: t('p5.col.level'), width: '60px', render: function (x) { return window.AUI.levelBadge(x.level); } },
              { label: t('p5.col.connIface'), render: function (x) {
                var f = findConnector(x.connectorId || x.connector_id);
                return h('div', { class: 'cell-main' },
                  h('span', { class: 'cell-title', text: f ? f.c.name : (x.connectorId || x.connector_id) }),
                  h('span', { class: 'cell-sub mono', text: x.iface }));
              } },
              { label: t('p5.col.summary'), render: function (x) { return h('span', { class: 'cell-sub', title: x.summary, text: x.summary }); } },
              { label: t('p5.col.count'), class: 'num', width: '56px', render: function (x) { return String(x.count); } },
              { label: t('p5.col.last'), class: 'num', width: '108px', render: function (x) { return h('span', { title: window.AUI.tzName(), text: window.AUI.full(x.last) }); } },
              { label: t('p4.col.status'), width: '88px', render: function (x) { return window.AUI.statusBadge(x.status); } },
              { label: t('p5.col.assignee'), width: '76px', render: function (x) { return x.assignee || '—'; } }
            ],
            rows: items,
            onRowClick: function (x) { ticketDrawer(x, draw); }
          }) : window.AUI.empty({ title: t('p5.emptyTitle'), text: t('p5.emptyText'), icon: 'check' });
          var c = res.counts || counts;
          listWrap.appendChild(window.AUI.panel({
            title: t('p5.panelTitle'), subtitle: t('p5.panelSub'),
            body: table,
            footer: h('span', {}, t('p5.foot', { total: items.length, pending: c.pending, processing: c.processing, resolved: c.resolved_today, ignored: c.ignored }))
          }));
        });
        listWrap.appendChild(window.AUI.filterBar([
          { label: t('p4.f.status'), control: statusSel.root },
          { label: t('p5.f.cat'), control: catSel.root },
          { label: t('p5.f.level'), control: levelSel.root }
        ]));
        listWrap.appendChild(tableWrap);
        body = listWrap;
      }
      return window.AUI.shell({
        title: t('p5.title'),
        subtitle: t('p5.subtitle'),
        actions: seg.root,
        body: [cardsWrap, body].filter(Boolean),
        footer: h('span', { text: t('p5.footRule') })
      });
    }
    draw();
    if (payload && payload.open) {
      var tk = findTicket(payload.open);
      if (tk) ticketDrawer(tk, draw);
    }
    return mount;
  }

  window.VIEWS.exceptions = { label: function () { return t('nav.exceptions'); }, icon: 'exceptions', render: render };
})();