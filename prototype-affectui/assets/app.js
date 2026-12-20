/* ============================================================
   应用壳 — 顶栏两行（界面稿 §2.2）：品牌+切换器组 / 视图 tabs
   v2.1：多组织 · 中英双语 · 多时区 · 主题三态（浅/深/跟随系统）
   持久化：localStorage ai-connector.org / .locale / .tz / .theme
   ============================================================ */
(function () {
  'use strict';
  var h = AUI.h;
  var ORDER = ['overview', 'api', 'mcp', 'logs', 'exceptions', 'settings'];
  function ls(k, d) { try { return localStorage.getItem('ai-connector.' + k) || d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem('ai-connector.' + k, v); } catch (e) {} }
  function t(k, p) { return window.t(k, p); }

  /* ---------- 状态初始化（持久化 → CTX） ---------- */
  CTX().org = ls('org', 'org_default');
  if (!DB.orgs.some(function (o) { return o.id === CTX().org && o.status === 'enabled'; })) {
    CTX().org = (DB.orgs.filter(function (o) { return o.status === 'enabled'; })[0] || DB.orgs[0] || { id: 'org_default' }).id;
  }
  CTX().locale = ls('locale', 'zh') === 'en' ? 'en' : 'zh';
  // 时区：默认宿主 OS 时区（浏览器 Intl）；清单外的值保留（显示回落 IANA id）
  var savedTz = ls('tz', null);
  if (savedTz) CTX().tz = savedTz;
  var themeMode = ls('theme', 'system'); // light | dark | system
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  var APP = window.APP = {
    view: 'overview',
    _tracked: [],
    track: function (fn) { this._tracked.push(fn); },
    clearTracked: function () {
      this._tracked.forEach(function (fn) { try { fn(); } catch (e) {} });
      this._tracked = [];
    },
    goto: function (view, payload) {
      if (!VIEWS[view]) view = 'overview';
      this.clearTracked();
      AUI.closeAllLayers();
      this.view = view;
      var main = document.getElementById('main');
      main.innerHTML = '';
      main.appendChild(VIEWS[view].render(main, payload));
      document.querySelectorAll('.knav__tab').forEach(function (b) {
        if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
        else b.removeAttribute('aria-current');
      });
      document.title = VIEWS[view].label() + ' · M10 AI Connector';
      window.scrollTo(0, 0);
      this.refreshBadges();
    },
    refreshBadges: function () {
      var org = CTX().org;
      var n = DB.tickets.filter(function (tk) { return (tk.orgId || 'org_default') === org && (tk.status === 'pending' || tk.status === 'processing'); }).length;
      var el = document.getElementById('tab-ex-count');
      if (el) { el.textContent = String(n); el.style.display = n ? '' : 'none'; }
    },
    rebuildNav: function () { buildNav(); }
  };

  /* ---------- 主题（浅色 / 深色 / 跟随宿主=系统 prefers-color-scheme；原型无宿主 API，以 matchMedia 代偿） ---------- */
  var themeBtn;
  function effectiveTheme() { return themeMode === 'system' ? (mq && mq.matches ? 'dark' : 'light') : themeMode; }
  function applyTheme() {
    var dark = effectiveTheme() === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    if (themeBtn) {
      themeBtn.innerHTML = '';
      themeBtn.appendChild(h('span', { class: 'ui-button__icon', 'aria-hidden': 'true' },
        AUI.icon(themeMode === 'system' ? 'sun' : (dark ? 'sun' : 'moon'))));
      themeBtn.appendChild(h('span', { class: 'ui-button__label', text: t(themeMode === 'light' ? 'theme.light' : (themeMode === 'dark' ? 'theme.dark' : 'theme.system')) }));
      themeBtn.title = t('theme.title');
      themeBtn.setAttribute('aria-label', t('theme.title'));
    }
  }
  if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (themeMode === 'system') applyTheme(); });

  /* ---------- 顶栏 ---------- */
  function orgOptions() {
    return DB.orgs.filter(function (o) { return o.status === 'enabled'; })
      .map(function (o) { return [o.id, orgDisplayName(o.id) + (o.status === 'enabled' ? '' : '（' + t('common.state.disabled') + '）')]; });
  }
  function buildNav() {
    var nav = document.getElementById('topnav');
    nav.innerHTML = '';
    /* 第 1 行：品牌 + 切换器组 */
    var row1 = h('div', { class: 'knav__row1' });
    row1.appendChild(h('div', { class: 'knav__brand' },
      h('span', { class: 'knav__logo', 'aria-hidden': 'true', text: 'M' }),
      h('span', { class: 'knav__brandtext' },
        h('span', { class: 'knav__brandname', text: 'M10 AI Connector' }),
        h('span', { class: 'knav__brandsub', text: t('knav.brandSub') }))));
    var actions = h('div', { class: 'knav__actions' });

    /* 组织切换器（≤220 自适应；列启用组织） */
    var orgSel = AUI.select({ options: orgOptions(), value: CTX().org, onChange: function (v) {
      CTX().org = v; lsSet('org', v);
      APP.goto(APP.view);
      AUI.toast(t('toast.orgSwitched', { org: orgDisplayName(v) }), 'info');
    } });
    orgSel.root.classList.add('knav__sel');
    actions.appendChild(AUI.field({ label: t('knav.org') }, orgSel.root).root);

    /* 语言切换器 */
    var locSel = AUI.select({ options: [['zh', t('knav.langZh')], ['en', t('knav.langEn')]], value: CTX().locale, onChange: function (v) {
      CTX().locale = v; lsSet('locale', v);
      APP.goto(APP.view); buildNav();
    } });
    locSel.root.classList.add('knav__sel');
    actions.appendChild(AUI.field({ label: t('knav.lang') }, locSel.root).root);

    /* 时区切换器（值 = IANA id，显示「本地化名 · Windows 名」） */
    var tzOptions = (window.TZLIST || []).map(function (z) { return [z.iana, CTX().locale === 'en' ? (z.en + ' · ' + z.win) : (z.zh + ' · ' + z.win)]; });
    var curInList = tzOptions.some(function (o) { return o[0] === CTX().tz; });
    if (!curInList) tzOptions.unshift([CTX().tz, CTX().tz + ' · ' + AUI.tzOffsetLabel()]);
    var tzSel = AUI.select({ options: tzOptions, value: CTX().tz, onChange: function (v) {
      CTX().tz = v; lsSet('tz', v);
      APP.goto(APP.view); buildNav();
    } });
    tzSel.root.classList.add('knav__sel');
    actions.appendChild(AUI.field({ label: t('knav.tz') }, tzSel.root).root);

    /* 主题三态循环按钮 */
    themeBtn = AUI.button('', { variant: 'secondary', onClick: function () {
      themeMode = themeMode === 'light' ? 'dark' : (themeMode === 'dark' ? 'system' : 'light');
      lsSet('theme', themeMode);
      applyTheme();
    } });
    actions.appendChild(themeBtn);

    /* 当前时间（数据基线 NOW，按所选时区渲染）+ 用户头像（只读示例身份） */
    actions.appendChild(h('span', { class: 'knav__clock', title: AUI.tzName(), text: AUI.hms(NOW) + ' · ' + AUI.tzOffsetLabel() }));
    actions.appendChild(h('button', { type: 'button', class: 'knav__avatar', title: t('knav.userTitle', { name: 'admin' }),
      'aria-label': t('knav.userTitle', { name: 'admin' }), onclick: function () { AUI.toast(t('toast.userReadonly'), 'info'); } }, 'A'));

    row1.appendChild(actions);
    nav.appendChild(row1);

    /* 第 2 行：视图 tabs（胶囊，六项） */
    var row2 = h('div', { class: 'knav__row2', role: 'tablist', 'aria-label': t('knav.viewsLabel') });
    ORDER.forEach(function (key) {
      var v = VIEWS[key];
      var item = h('button', { type: 'button', class: 'knav__tab', role: 'tab', onclick: function () { APP.goto(key); } },
        h('span', { class: 'side__icon', 'aria-hidden': 'true' }, AUI.icon(v.icon)),
        h('span', { text: v.label() }),
        key === 'exceptions' ? h('span', { class: 'knav__count', id: 'tab-ex-count', text: '0' }) : null);
      item.dataset.view = key;
      row2.appendChild(item);
    });
    nav.appendChild(row2);
    applyTheme();
  }

  /* ---------- 错误兜底 ---------- */
  var lastErr = 0;
  window.addEventListener('error', function (e) {
    if (Date.now() - lastErr < 2000) return;
    lastErr = Date.now();
    AUI.toast(t('toast.scriptError', { msg: e.message || '?' }), 'danger');
  });

  /* ---------- 启动 ---------- */
  buildNav();
  APP.goto('overview');
})();