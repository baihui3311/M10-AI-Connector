/* ============================================================
   P1 运行总览（client 版）：dashboard_stats 单点聚合驱动
   ============================================================ */
(function () {
  'use strict';

  var NS = window.__M10_AIC__; // R2/L13：段内从 window 取 NS（vm contextify quirk 兜底）
  var h = window.AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  function statCard(label, value, sub, opts) {
    opts = opts || {};
    var body = h('div', { style: 'display:grid;gap:6px' },
      h('div', { class: 'stat__label' }, opts.icon ? h('span', { style: 'display:inline-flex;color:var(--aui-muted)' }, window.AUI.icon(opts.icon, 14)) : null, label),
      h('div', { class: 'stat__value', 'data-tone': opts.tone, text: value }),
      h('div', { class: 'stat__sub' }, sub));
    return window.AUI.card({ body: body, interactive: !!opts.onClick, onClick: opts.onClick });
  }
  function legend(items) {
    return h('div', { class: 'chart-legend' }, items.map(function (it) {
      return h('span', { class: 'key' }, h('span', { class: 'swatch', style: 'background:' + it[1] }), it[0]);
    }));
  }

  function render(main, payload) {
    var mount = h('div');
    mount.appendChild(window.AUI.skeletonBlock(6));
    var refreshBtn = window.AUI.button(t('common.refresh'), { icon: 'refresh', onClick: function () {
      window.AUI.setLoading(refreshBtn, true);
      var timer = setTimeout(function () {
        window.APP.refreshMirror().then(function () { window.APP.goto('overview'); window.AUI.toast(t('toast.refreshed', { time: window.AUI.full(Date.now()) }), 'success'); });
        window.AUI.setLoading(refreshBtn, false);
      }, 200);
      window.APP.track(function () { clearTimeout(timer); });
    } });

    function draw(dash) {
      mount.innerHTML = '';
      // R5：指标字段防御性规范化——任何字段缺失/出参异常时降级显示 0/—，不再抛 TypeError 错误卡
      var s = Object.assign({
        total: 0, ok: 0, fail: 0, rej: 0, api: 0, mcp: 0, rate: 100, avgDur: 0,
        pending: 0, processing: 0, newToday: 0, apiEnabled: 0, mcpEnabled: 0, unboundTasks: 0, yesterdaySame: 0
      }, dash && dash.stats || {});
      var delta = s.yesterdaySame ? ((s.total - s.yesterdaySame) / s.yesterdaySame * 100) : 0;
      var openTickets = (dash && dash.recent_exceptions) || [];
      var highOpen = (window.DB && window.DB.tickets || []).filter(function (tk) { return tk.status !== 'resolved' && tk.status !== 'ignored'; }).filter(function (tk) { return tk.level === 'high'; }).length;
      var latestAlert = ((dash && dash.alerts) || [])[0];

      var banners = [];
      if (s.pending + s.processing > 0) {
        banners.push(window.AUI.banner({
          tone: highOpen ? 'danger' : 'warning',
          text: h('span', {}, t('p1.banner.open', { n: s.pending + s.processing }),
            highOpen ? h('span', {}, t('p1.banner.high', { n: highOpen })) : null,
            '，' + t('p1.banner.latest') + (openTickets[0] ? openTickets[0].summary.slice(0, 42) + '…' : '')),
          action: window.AUI.button(t('p1.banner.view'), { size: 'sm', onClick: function () { window.APP.goto('exceptions'); } })
        }));
      }
      if (s.unboundTasks) {
        banners.push(window.AUI.banner({
          tone: 'info', icon: 'link',
          text: h('span', {}, t('p1.banner.unbound', { n: s.unboundTasks })),
          action: window.AUI.button(t('p1.banner.goBind'), { size: 'sm', onClick: function () { window.APP.goto('api', { tab: 'tasks' }); } })
        }));
      }
      if (latestAlert) {
        banners.push(window.AUI.banner({
          tone: 'danger', icon: 'alert',
          text: h('span', {}, h('b', { text: window.AUI.hm(latestAlert.time) }), ' ' + latestAlert.rule + ' · ' + latestAlert.desc),
          action: latestAlert.ticket ? window.AUI.button(t('p5.viewTicketBtn'), { size: 'sm', onClick: function () { window.APP.goto('exceptions', { open: latestAlert.ticket }); } }) : null
        }));
      }

      var grid = h('div', { class: 'stat-grid' },
        statCard(t('p1.card.total'), window.AUI.fmt(s.total),
          h('span', {}, h('span', { class: delta >= 0 ? 'up' : 'down', text: (delta >= 0 ? '↑ ' : '↓ ') + Math.abs(delta).toFixed(1) + '%' }), ' ' + t('p1.card.vsYesterday', { n: window.AUI.fmt(s.yesterdaySame) })), { icon: 'zap' }),
        statCard(t('p1.card.rate'), s.rate.toFixed(1) + '%', t('p1.card.rateSub', { ok: window.AUI.fmt(s.ok), fail: window.AUI.fmt(s.fail), rej: window.AUI.fmt(s.rej) }), { icon: 'check' }),
        statCard(t('p1.card.dur'), window.AUI.fmt(s.avgDur) + 'ms', t('p1.card.durSub', { n: window.AUI.fmt(s.ok) }), { icon: 'clock' }),
        statCard(t('p1.card.pending'), String(s.pending), t('p1.card.pendingSub', { today: s.newToday, proc: s.processing }),
          { icon: 'exceptions', tone: s.pending ? 'warning' : null, onClick: function () { window.APP.goto('exceptions'); } }),
        statCard(t('p1.card.enabled'), String(s.apiEnabled + s.mcpEnabled), t('p1.card.enabledSub', { api: s.apiEnabled, mcp: s.mcpEnabled, unbound: s.unboundTasks }), { icon: 'api' }));

      var tip = h('div', { class: 'chart-tip', text: t('p1.tip.hover') });
      var trendBody = h('div', { style: 'display:grid;gap:8px' });
      function drawTrend(mode) {
        trendBody.innerHTML = '';
        var buckets = mode === '7d' ? (dash.trend7d || []) : (dash.trend24h || []);
        trendBody.appendChild(window.AUI.trendChart(buckets, {
          ariaLabel: mode === '7d' ? t('p1.trend.aria7d') : t('p1.trend.aria24h'),
          onHover: function (b) {
            tip.textContent = b ? (b.label + ' · ' + t('p1.legend.ok') + ' ' + window.AUI.fmt(b.ok) + ' · ' + t('p1.legend.fail') + ' ' + window.AUI.fmt(b.fail) + ' · ' + t('p1.legend.rej') + ' ' + window.AUI.fmt(b.rej) + ' · ' + t('p1.legend.total') + ' ' + window.AUI.fmt(b.ok + b.fail + b.rej))
              : (mode === '7d' ? t('p1.tip.hover7d') : t('p1.tip.hover'));
          }
        }));
        trendBody.appendChild(legend([[t('p1.legend.ok'), 'var(--aui-info)'], [t('p1.legend.fail'), 'var(--aui-red)'], [t('p1.legend.rej'), 'var(--aui-border-strong)']]));
        trendBody.appendChild(tip);
      }
      var trendSeg = window.AUI.seg({
        items: [{ key: '24h', label: t('p1.trend.24h') }, { key: '7d', label: t('p1.trend.7d') }],
        active: '24h', onChange: drawTrend
      });
      drawTrend('24h');
      var trendPanel = window.AUI.panel({ title: t('p1.trend.title'), subtitle: t('p1.trend.sub'), actions: trendSeg.root, body: trendBody });

      var pctApi = s.total ? (s.api / s.total * 100).toFixed(1) : '0.0';
      var pctMcp = s.total ? (s.mcp / s.total * 100).toFixed(1) : '0.0';
      var donutBody = h('div', { style: 'display:grid;gap:10px;align-content:start' },
        window.AUI.donutChart([
          { label: 'API', value: s.api, color: 'var(--aui-info)' },
          { label: 'MCP', value: s.mcp, color: 'var(--aui-purple)' }
        ], t('p1.donut.center')),
        legend([['API ' + window.AUI.fmt(s.api) + '（' + pctApi + '%）', 'var(--aui-info)'],
          ['MCP ' + window.AUI.fmt(s.mcp) + '（' + pctMcp + '%）', 'var(--aui-purple)']]));
      var donutPanel = window.AUI.panel({ title: t('p1.donut.title'), subtitle: t('p1.donut.sub'), body: donutBody });

      var healthRows = (dash.health || []);
      // v0.3.0 §15.1：连接器级配额用量（>80% warn、100% danger；未启用不显示）
      var quotaMap = {};
      ((dash.quota && dash.quota.connectors) || []).forEach(function (q) { quotaMap[q.connector_id] = q; });
      var healthList = healthRows.length ? h('div', { class: 'rowlist' }, healthRows.map(function (r) {
        var isApi = r.kind === 'API';
        var q = quotaMap[r.id];
        var qPct = q && q.limit ? Math.round(q.used / q.limit * 100) : 0;
        return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { window.APP.goto(isApi ? 'api' : 'mcp', { open: r.id }); } },
          h('span', { class: 'rowlist__main' },
            h('span', { class: 'rowlist__title' }, r.name, ' ', window.AUI.badge(isApi ? 'API' : 'MCP', isApi ? 'info' : 'purple', { size: 'sm' })),
            h('span', { class: 'rowlist__sub', text: r.desc })),
          h('span', { class: 'rowlist__meta' },
            h('span', { text: window.AUI.fmt(r.today) + ' · ' + (r.rate == null ? '—' : r.rate.toFixed(1) + '%') }),
            q ? h('span', { class: qPct >= 100 ? 'danger' : (qPct >= 80 ? 'warn' : 'muted'), style: 'font-size:11px',
                title: t('p1.quota.title', { window: t(q.window === 'hour' ? 'p1.quota.hour' : 'p1.quota.day'), used: q.used, limit: q.limit, time: window.AUI.full(q.reset_at) }),
                text: '▓ ' + t('p1.quota.badge', { used: q.used, limit: q.limit }) }) : null,
            r.abnormal ? window.AUI.badge(t('common.state.abnormal'), 'danger', { dot: true, size: 'sm' })
              : (r.enabled ? window.AUI.badge(t('common.state.normal'), 'success', { dot: true, size: 'sm' }) : window.AUI.badge(t('common.state.disabled'), 'neutral', { size: 'sm' }))));
      })) : window.AUI.empty({ title: t('p1.health.emptyTitle'), text: t('p1.health.emptyText'), bare: true, icon: 'api' });
      var healthPanel = window.AUI.panel({ title: t('p1.health.title'), subtitle: t('p1.health.sub'), body: healthList });

      var recentList = openTickets.length ? h('div', { class: 'rowlist' }, openTickets.map(function (tk) {
        var f = findConnector(tk.connectorId);
        return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { window.APP.goto('exceptions', { open: tk.id }); } },
          h('span', { class: 'rowlist__main' },
            h('span', { class: 'rowlist__title', text: tk.summary }),
            h('span', { class: 'rowlist__sub', text: tk.id + ' · ' + (f ? f.c.name : tk.connectorId) + ' · ' + tk.category })),
          h('span', { class: 'rowlist__meta' }, window.AUI.levelBadge(tk.level), window.AUI.rel(tk.last, Date.now())));
      })) : window.AUI.empty({ title: t('p1.recent.emptyTitle'), text: t('p1.recent.emptyText'), bare: true, icon: 'check' });
      var recentPanel = window.AUI.panel({
        title: t('p1.recent.title'), subtitle: t('p1.recent.sub'),
        actions: window.AUI.button(t('p1.recent.all'), { size: 'sm', variant: 'ghost', onClick: function () { window.APP.goto('exceptions'); } }),
        body: recentList
      });

      var foot = h('span', {});
      if (latestAlert) foot.appendChild(h('span', { style: 'margin-right:14px' }, '⚠ ' + window.AUI.hm(latestAlert.time) + ' ' + latestAlert.rule));
      foot.appendChild(h('span', {}, t('p1.footer.total', { total: window.AUI.fmt(s.total), ok: window.AUI.fmt(s.ok), fail: window.AUI.fmt(s.fail), rej: window.AUI.fmt(s.rej), rate: Number(s.rate || 0).toFixed(1), dur: window.AUI.fmt(s.avgDur) }) + ' · ' + t('common.asOf', { time: window.AUI.full(dash && dash.now || Date.now()), tz: window.AUI.tzName(dash && dash.tz) })));

      mount.appendChild(window.AUI.shell({
        title: t('p1.title'),
        subtitle: t('p1.subtitle', { org: window.orgDisplayName(window.CTX().org) }),
        actions: refreshBtn,
        body: [banners, grid,
          h('div', { class: 'chart-grid' }, trendPanel, donutPanel),
          h('div', { class: 'chart-grid' }, healthPanel, recentPanel)],
        footer: foot
      }));
    }

    function load() {
      api('dashboard_stats', { org_id: window.CTX().org, tz: window.CTX().tz }).then(function (dash) {
        window.DASH = dash;
        draw(dash);
      }).catch(function (e) {
        mount.innerHTML = '';
        mount.appendChild(window.AUI.banner({ tone: 'danger', text: h('span', {}, t('p1.health.emptyTitle') + '：' + String((e && e.message) || e)),
          action: window.AUI.button(t('common.refresh'), { size: 'sm', onClick: load }) }));
      });
    }
    load();
    return mount;
  }

  window.orgDisplayName = function (id) {
    var o = ((window.DASH && window.DASH.orgs) || []).filter(function (x) { return x.id === id; })[0]
      || (window.DB && window.DB.orgs || []).filter(function (x) { return x.id === id; })[0];
    if (!o) return id;
    return window.CTX().locale === 'en' && o.name_en ? o.name_en : o.name;
  };

  window.VIEWS.overview = { label: function () { return t('nav.overview'); }, icon: 'overview', render: render };
})();