/* ============================================================
   P1 运行总览 — 统计卡 / 手写 SVG 趋势与占比 / 健康列表 / 最近异常
   v2.1：按当前组织过滤 · 「今日/近7天」按所选时区分桶 · 全键 i18n
   ============================================================ */
(function () {
  'use strict';
  var h = AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  function todayBuckets() {
    var org = CTX().org;
    var start = AUI.dayStart(NOW), out = [];
    var lastH = AUI.tzParts(NOW).h;
    for (var hh = 0; hh <= lastH; hh++) {
      var lo = start + hh * 3600000, hi = lo + 3600000;
      var b = { label: p2(hh), ok: 0, fail: 0, rej: 0 };
      LOGS.forEach(function (l) {
        if ((l.orgId || 'org_default') !== org || l.ts < lo || l.ts >= hi) return;
        if (l.status === 'success') b.ok++; else if (l.status === 'fail') b.fail++; else b.rej++;
      });
      out.push(b);
    }
    return out;
  }
  function weekBuckets() {
    var org = CTX().org, out = [];
    var start = AUI.dayStart(NOW);
    for (var d = 6; d >= 0; d--) {
      var lo = start - d * 86400000, hi = lo + 86400000;
      var p = AUI.tzParts(lo);
      var b = { label: (p.mo) + '-' + p.d, ok: 0, fail: 0, rej: 0 };
      LOGS.forEach(function (l) {
        if ((l.orgId || 'org_default') !== org || l.ts < lo || l.ts >= hi) return;
        if (l.status === 'success') b.ok++; else if (l.status === 'fail') b.fail++; else b.rej++;
      });
      out.push(b);
    }
    return out;
  }
  function yesterdaySameTime() {
    var org = CTX().org;
    var lo = AUI.dayStart(NOW) - 86400000, hi = lo + (NOW - AUI.dayStart(NOW)), n = 0;
    LOGS.forEach(function (l) { if ((l.orgId || 'org_default') === org && l.ts >= lo && l.ts <= hi) n++; });
    return n;
  }
  function statCard(label, value, sub, opts) {
    opts = opts || {};
    var val = h('div', { class: 'stat__value', 'data-tone': opts.tone, text: value });
    var body = h('div', { style: 'display:grid;gap:6px' },
      h('div', { class: 'stat__label' }, opts.icon ? h('span', { style: 'display:inline-flex;color:var(--aui-muted)' }, AUI.icon(opts.icon, 14)) : null, label),
      val, h('div', { class: 'stat__sub' }, sub));
    return AUI.card({ body: body, interactive: !!opts.onClick, onClick: opts.onClick });
  }
  function legend(items) {
    return h('div', { class: 'chart-legend' }, items.map(function (it) {
      return h('span', { class: 'key' }, h('span', { class: 'swatch', style: 'background:' + it[1] }), it[0]);
    }));
  }

  function render(main, payload) {
    var s = stats(CTX().org);
    var y = yesterdaySameTime();
    var delta = y ? ((s.total - y) / y * 100) : 0;
    var org = CTX().org;
    var openTickets = DB.tickets.filter(function (tk) { return (tk.orgId || 'org_default') === org && (tk.status === 'pending' || tk.status === 'processing'); });
    var highOpen = openTickets.filter(function (tk) { return tk.level === 'high'; }).length;
    var procN = openTickets.filter(function (tk) { return tk.status === 'processing'; }).length;
    var latestAlert = ALERT_EVENTS.filter(function (e) { return (e.orgId || 'org_default') === org; })[0];

    /* 警示条 */
    var banners = [];
    if (openTickets.length) {
      banners.push(AUI.banner({
        tone: highOpen ? 'danger' : 'warning',
        text: h('span', {}, t('p1.banner.open', { n: openTickets.length }),
          highOpen ? h('span', {}, t('p1.banner.high', { n: highOpen })) : null,
          '，' + t('p1.banner.latest') + openTickets.slice().sort(function (a, b) { return b.last - a.last; })[0].summary.slice(0, 42) + '…'),
        action: AUI.button(t('p1.banner.view'), { size: 'sm', onClick: function () { APP.goto('exceptions'); } })
      }));
    }
    if (s.unboundTasks) {
      banners.push(AUI.banner({
        tone: 'info', icon: 'link',
        text: h('span', {}, t('p1.banner.unbound', { n: s.unboundTasks })),
        action: AUI.button(t('p1.banner.goBind'), { size: 'sm', onClick: function () { APP.goto('api', { tab: 'tasks' }); } })
      }));
    }

    /* 统计卡 */
    var grid = h('div', { class: 'stat-grid' },
      statCard(t('p1.card.total'), AUI.fmt(s.total),
        h('span', {}, h('span', { class: delta >= 0 ? 'up' : 'down', text: (delta >= 0 ? '↑ ' : '↓ ') + Math.abs(delta).toFixed(1) + '%' }), ' ' + t('p1.card.vsYesterday', { n: AUI.fmt(y) })), { icon: 'zap' }),
      statCard(t('p1.card.rate'), s.rate.toFixed(1) + '%',
        t('p1.card.rateSub', { ok: AUI.fmt(s.ok), fail: AUI.fmt(s.fail), rej: AUI.fmt(s.rej) }), { icon: 'check' }),
      statCard(t('p1.card.dur'), AUI.fmt(s.avgDur) + 'ms', t('p1.card.durSub', { n: AUI.fmt(s.ok) }), { icon: 'clock' }),
      statCard(t('p1.card.pending'), String(s.pending), t('p1.card.pendingSub', { today: s.newToday, proc: procN }),
        { icon: 'exceptions', tone: s.pending ? 'warning' : null, onClick: function () { APP.goto('exceptions'); } }),
      statCard(t('p1.card.enabled'), String(s.apiEnabled + s.mcpEnabled), t('p1.card.enabledSub', { api: s.apiEnabled, mcp: s.mcpEnabled, unbound: s.unboundTasks }), { icon: 'api' }));

    /* 趋势 + 占比 */
    var tip = h('div', { class: 'chart-tip', text: t('p1.tip.hover') });
    var trendBody = h('div', { style: 'display:grid;gap:8px' });
    function drawTrend(mode) {
      trendBody.innerHTML = '';
      var buckets = mode === '7d' ? weekBuckets() : todayBuckets();
      trendBody.appendChild(AUI.trendChart(buckets, {
        ariaLabel: mode === '7d' ? t('p1.trend.aria7d') : t('p1.trend.aria24h'),
        onHover: function (b) {
          tip.textContent = b ? (b.label + ' · ' + t('p1.legend.ok') + ' ' + AUI.fmt(b.ok) + ' · ' + t('p1.legend.fail') + ' ' + AUI.fmt(b.fail) + ' · ' + t('p1.legend.rej') + ' ' + AUI.fmt(b.rej) + ' · ' + t('p1.legend.total') + ' ' + AUI.fmt(b.ok + b.fail + b.rej))
            : (mode === '7d' ? t('p1.tip.hover7d') : t('p1.tip.hover'));
        }
      }));
      trendBody.appendChild(legend([[t('p1.legend.ok'), 'var(--aui-info)'], [t('p1.legend.fail'), 'var(--aui-red)'], [t('p1.legend.rej'), 'var(--aui-border-strong)']]));
      trendBody.appendChild(tip);
    }
    var trendSeg = AUI.seg({
      items: [{ key: '24h', label: t('p1.trend.24h') }, { key: '7d', label: t('p1.trend.7d') }],
      active: '24h', onChange: drawTrend
    });
    drawTrend('24h');
    var trendPanel = AUI.panel({ title: t('p1.trend.title'), subtitle: t('p1.trend.sub'), actions: trendSeg.root, body: trendBody });

    var pctApi = s.total ? (s.api / s.total * 100).toFixed(1) : '0.0';
    var pctMcp = s.total ? (s.mcp / s.total * 100).toFixed(1) : '0.0';
    var donutBody = h('div', { style: 'display:grid;gap:10px;align-content:start' },
      AUI.donutChart([
        { label: 'API', value: s.api, color: 'var(--aui-info)' },
        { label: 'MCP', value: s.mcp, color: 'var(--aui-purple)' }
      ], t('p1.donut.center')),
      legend([['API ' + AUI.fmt(s.api) + '（' + pctApi + '%）', 'var(--aui-info)'],
        ['MCP ' + AUI.fmt(s.mcp) + '（' + pctMcp + '%）', 'var(--aui-purple)']]));
    var donutPanel = AUI.panel({ title: t('p1.donut.title'), subtitle: t('p1.donut.sub'), body: donutBody });

    /* 连接器健康列表（异常置顶；仅当前组织） */
    var rows = [];
    DB.api.concat(DB.mcp).forEach(function (c) {
      if ((c.orgId || 'org_default') !== org) return;
      var isApi = DB.api.indexOf(c) >= 0;
      var tl = LOGS.filter(function (l) { return (l.orgId || 'org_default') === org && l.connectorId === c.id && l.ts >= AUI.dayStart(NOW); });
      if (!c.enabled && !tl.length) return;
      var okN = tl.filter(function (l) { return l.status === 'success'; }).length;
      var bad = DB.tickets.some(function (tk) { return (tk.orgId || 'org_default') === org && tk.connectorId === c.id && (tk.status === 'pending' || tk.status === 'processing'); });
      rows.push({ c: c, isApi: isApi, n: tl.length, rate: tl.length ? okN / tl.length * 100 : 100, bad: bad });
    });
    rows.sort(function (a, b) { return (b.bad - a.bad) || (b.n - a.n); });
    var healthList = rows.length ? h('div', { class: 'rowlist' }, rows.map(function (r) {
      return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { APP.goto(r.isApi ? 'api' : 'mcp', { open: r.c.id }); } },
        h('span', { class: 'rowlist__main' },
          h('span', { class: 'rowlist__title' }, r.c.name, ' ', AUI.badge(r.isApi ? 'API' : 'MCP', r.isApi ? 'info' : 'purple', { size: 'sm' })),
          h('span', { class: 'rowlist__sub', text: r.c.desc })),
        h('span', { class: 'rowlist__meta' },
          h('span', { text: AUI.fmt(r.n) + ' · ' + r.rate.toFixed(1) + '%' }),
          r.bad ? AUI.badge(t('common.state.abnormal'), 'danger', { dot: true, size: 'sm' })
            : (r.c.enabled ? AUI.badge(t('common.state.normal'), 'success', { dot: true, size: 'sm' }) : AUI.badge(t('common.state.disabled'), 'neutral', { size: 'sm' }))));
    })) : AUI.empty({ title: t('p1.health.emptyTitle'), text: t('p1.health.emptyText'), bare: true, icon: 'api' });
    var healthPanel = AUI.panel({ title: t('p1.health.title'), subtitle: t('p1.health.sub'), body: healthList });

    /* 最近未解决异常（当前组织） */
    var recent = openTickets.slice().sort(function (a, b) { return b.last - a.last; }).slice(0, 5);
    var recentList = recent.length ? h('div', { class: 'rowlist' }, recent.map(function (tk) {
      var f = findConnector(tk.connectorId);
      return h('button', { type: 'button', class: 'rowlist__row', onclick: function () { APP.goto('exceptions', { open: tk.id }); } },
        h('span', { class: 'rowlist__main' },
          h('span', { class: 'rowlist__title', text: tk.summary }),
          h('span', { class: 'rowlist__sub', text: tk.id + ' · ' + (f ? f.c.name : tk.connectorId) + ' · ' + tk.category })),
        h('span', { class: 'rowlist__meta' }, AUI.levelBadge(tk.level, t), AUI.rel(tk.last, NOW)));
    })) : AUI.empty({ title: t('p1.recent.emptyTitle'), text: t('p1.recent.emptyText'), bare: true, icon: 'check' });
    var recentPanel = AUI.panel({
      title: t('p1.recent.title'), subtitle: t('p1.recent.sub'),
      actions: AUI.button(t('p1.recent.all'), { size: 'sm', variant: 'ghost', onClick: function () { APP.goto('exceptions'); } }),
      body: recentList
    });

    /* 刷新（挂载即拉取，600ms 模拟） */
    var refreshBtn = AUI.button(t('common.refresh'), { icon: 'refresh', onClick: function () {
      AUI.setLoading(refreshBtn, true);
      var timer = setTimeout(function () {
        APP.goto('overview');
        AUI.toast(t('toast.refreshed', { time: AUI.full(NOW) }), 'success');
      }, 600);
      APP.track(function () { clearTimeout(timer); });
    } });

    var foot = h('span', {});
    if (latestAlert) foot.appendChild(h('span', { style: 'margin-right:14px' }, '⚠ ' + AUI.hm(latestAlert.time) + ' ' + latestAlert.rule + ' · ' + latestAlert.desc));
    foot.appendChild(h('span', {}, t('p1.footer.total', { total: AUI.fmt(s.total), ok: AUI.fmt(s.ok), fail: AUI.fmt(s.fail), rej: AUI.fmt(s.rej), rate: s.rate.toFixed(1), dur: AUI.fmt(s.avgDur) }) + ' · ' + t('common.asOf', { time: AUI.full(NOW), tz: AUI.tzName() })));

    return AUI.shell({
      title: t('p1.title'),
      subtitle: t('p1.subtitle', { org: orgDisplayName(org) }),
      actions: refreshBtn,
      body: [banners, grid,
        h('div', { class: 'chart-grid' }, trendPanel, donutPanel),
        h('div', { class: 'chart-grid' }, healthPanel, recentPanel)],
      footer: foot
    });
  }

  function p2(n) { return (n < 10 ? '0' : '') + n; }
  window.orgDisplayName = function (id) {
    var o = (DB.orgs || []).filter(function (x) { return x.id === id; })[0];
    if (!o) return id;
    return CTX().locale === 'en' && o.nameEn ? o.nameEn : o.name;
  };

  VIEWS.overview = { label: function () { return t('nav.overview'); }, icon: 'overview', render: render };
})();