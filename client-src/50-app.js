/* ======== 50-app：window.CTX / 面板渲染器 / 顶栏切换器 / goto / 主题三态（factory 体内收尾） ======== */

/* ---------- 运行上下文（持久化：ai-connector.org/.locale/.tz/.theme） ---------- */
// 面板运行上下文（函数式：与 i18n/views 的 window.CTX().org 调用约定一致；持久化键 ai-connector.*）
if (!window.CTX) {
  var tz0 = 'UTC';
  try { tz0 = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { /* 回落 UTC */ }
  function ls0(k, d) { try { return localStorage.getItem('ai-connector.' + k) || d; } catch (e) { return d; } }
  window.__CTX__ = { org: ls0('org', 'org_default'), locale: ls0('locale', 'zh') === 'en' ? 'en' : 'zh', tz: ls0('tz', tz0) || tz0 };
  window.CTX = function () { return window.__CTX__; };
}
window.CTX_SET = function (k, v) {
  window.CTX()[k] = v;
  try { localStorage.setItem('ai-connector.' + k, v); } catch (e) { /* ignore */ }
};

/* ---------- CSS 注入（affectUI token/class 一次注入） ---------- */
function injectStyles() {
  if (document.getElementById('ai-connector-css')) return;
  var style = document.createElement('style');
  style.id = 'ai-connector-css';
  style.textContent = window.__AUI_CSS__; // R5：宿主态滚动容器由 .aui-root/.aui-root .app 规则承载；旧覆盖（knav static/app min-height:auto）会锁死滚动链，已移除
  document.head.appendChild(style);
}

/* ---------- 主题三态（浅/深/跟随宿主 ui-theme；宿主服务缺失回落 matchMedia+localStorage） ---------- */
var themeMode = (function () { try { return localStorage.getItem('ai-connector.theme') || 'system'; } catch (e) { return 'system'; } })();
var themeBtn = null;
var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
var hostThemeUnsub = null;
function effectiveTheme() {
  if (themeMode !== 'system') return themeMode;
  try {
    var themeSvc = window.__AUI_CTX__ && window.__AUI_CTX__.get ? window.__AUI_CTX__.get('theme') : null;
    if (themeSvc && themeSvc.getSnapshot) {
      var snap = themeSvc.getSnapshot();
      if (snap && snap.active) return snap.active;
    }
  } catch (e) { /* 回落 matchMedia */ }
  return mq && mq.matches ? 'dark' : 'light';
}
function applyTheme() {
  // N3：本函数在 factory 作用域执行（h = React.createElement），DOM 构造必须走真实 DOM API；
  //     文案取词走 window.t（factory 无局部 t 绑定）
  var dark = effectiveTheme() === 'dark';
  var el = document.getElementById('main-ai-connector');
  if (el) {
    el.classList.toggle('dark', dark);
    el.setAttribute('data-theme', dark ? 'dark' : 'light');
  }
  if (themeBtn) {
    themeBtn.innerHTML = '';
    var ic = document.createElement('span');
    ic.className = 'ui-button__icon';
    ic.setAttribute('aria-hidden', 'true');
    ic.appendChild(window.AUI.icon(dark ? 'sun' : 'moon'));
    themeBtn.appendChild(ic);
    var lb = document.createElement('span');
    lb.className = 'ui-button__label';
    var themeKey = themeMode === 'light' ? 'theme.light' : (themeMode === 'dark' ? 'theme.dark' : 'theme.system');
    lb.textContent = window.t ? window.t(themeKey) : '';
    themeBtn.appendChild(lb);
    themeBtn.title = window.t ? window.t('theme.title') : '';
  }
}
function watchHostTheme(ctx) {
  try {
    var themeSvc = ctx.get && ctx.get('theme');
    if (themeSvc && typeof ctx.on === 'function') {
      ctx.on('theme/change', function () { if (themeMode === 'system') applyTheme(); });
    }
  } catch (e) { /* ignore */ }
}

/* ---------- 面板渲染器（进入 slots.main 容器） ---------- */
window.__AUI_MOUNT__ = function (container) {
  var h = window.AUI.h; // H1：面板渲染器内 h = DOM 构建器（factory 作用域的 React.createElement 仅服务 React 壳）
  injectStyles();
  container.id = 'main-ai-connector';
  container.className = 'aui-root';
  container.setAttribute('data-theme', effectiveTheme() === 'dark' ? 'dark' : 'light');

  var nav = h('header', { class: 'knav', role: 'banner' });
  var main = h('main', { class: 'main', role: 'main', id: 'panel-main' });
  container.className = 'aui-root';
  var app = h('div', { class: 'app' }, main);
  container.appendChild(nav);
  container.appendChild(app);

  function t2(k, p) { return window.t(k, p); }

  /* 镜像刷新（切组织/写操作后同步列表数据） */
  window.APP.refreshMirror = function () {
    return refreshMirror().then(function () { return window.DASH; });
  };

  /* 组织切换器 */
  function orgOptions() {
    var opts = ((window.DASH && window.DASH.orgs) || []).filter(function (o) { return o.status === 'enabled'; })
      .map(function (o) { return [o.id, window.orgDisplayName(o.id)]; });
    // R8：orgs 列表为空/接口失败时兜底显示「总部」，数据可用后被真实组织名覆盖
    if (!opts.length) opts.push(['org_default', '总部']);
    return opts;
  }
  /* 语言切换器 */
  /* 时区切换器（值=IANA，显示「本地化名 · Windows 名」） */
  function tzOptions() {
    var list = (window.DASH && window.DASH.timezones) || [];
    var opts = list.map(function (z) { return [z.iana, window.CTX().locale === 'en' ? (z.en + ' · ' + z.win) : (z.zh + ' · ' + z.win)]; });
    var hit = opts.some(function (o) { return o[0] === window.CTX().tz; });
    if (!hit) opts.unshift([window.CTX().tz, window.CTX().tz + ' · ' + window.AUI.tzOffsetLabel()]);
    return opts;
  }

  function buildNav() {
    nav.innerHTML = '';
    var row1 = h('div', { class: 'knav__row1' });
    row1.appendChild(h('div', { class: 'knav__brand' },
      h('span', { class: 'knav__logo', 'aria-hidden': 'true', text: 'M' }),
      h('span', { class: 'knav__brandtext' },
        h('span', { class: 'knav__brandname', text: 'M10 AI Connector' }),
        h('span', { class: 'knav__brandsub', text: t2('knav.brandSub') }))));
    var actions = h('div', { class: 'knav__actions' });

    var orgSel = window.AUI.select({ options: orgOptions(), value: window.CTX().org, onChange: function (v) {
      window.CTX_SET('org', v);
      // N3：组织切换后刷新镜像（applyMirror + refreshMirror），确保六视图数据同步
      // R3：toast 只在镜像刷新完成后发一次（此前同步+异步各发一次，双发）
      refreshMirror().then(function () {
        window.APP.goto(window.APP.view);
        window.AUI.toast(t2('toast.orgSwitched', { org: window.orgDisplayName(v) }), 'info');
      });
    } });
    orgSel.root.classList.add('knav__sel');
    var orgFld = window.AUI.field({ label: t2('knav.org') }, orgSel.root);
    orgFld.root.classList.add('knav__pair'); // R5-f：pair 标记在 field root（label+select 同容器）
    actions.appendChild(orgFld.root);

    var locSel = window.AUI.select({ options: [['zh', t2('knav.langZh')], ['en', t2('knav.langEn')]], value: window.CTX().locale, onChange: function (v) {
      window.CTX_SET('locale', v);
      try { if (window.__AUI_CTX__ && window.__AUI_CTX__.locale && typeof window.__AUI_CTX__.locale.setLocale === 'function') window.__AUI_CTX__.locale.setLocale(v === 'zh' ? 'zh' : 'en'); } catch (e) { /* 宿主联动失败仅面板内生效 */ }
      window.APP.goto(window.APP.view); buildNav();
    } });
    locSel.root.classList.add('knav__sel');
    var locFld = window.AUI.field({ label: t2('knav.lang') }, locSel.root);
    locFld.root.classList.add('knav__pair');
    actions.appendChild(locFld.root);

    var tzSel = window.AUI.select({ options: tzOptions(), value: window.CTX().tz, onChange: function (v) {
      window.CTX_SET('tz', v);
      window.APP.goto(window.APP.view); buildNav();
    } });
    tzSel.root.classList.add('knav__sel');
    var tzFld = window.AUI.field({ label: t2('knav.tz') }, tzSel.root);
    tzFld.root.classList.add('knav__pair');
    actions.appendChild(tzFld.root);

    themeBtn = window.AUI.button('', { variant: 'secondary', onClick: function () {
      themeMode = themeMode === 'light' ? 'dark' : (themeMode === 'dark' ? 'system' : 'light');
      try { localStorage.setItem('ai-connector.theme', themeMode); } catch (e) { /* ignore */ }
      applyTheme();
    } });
    actions.appendChild(themeBtn);

    /* 头像（ctx.remote.account；占位字母） */
    var acct = window.__AUI_ACCOUNT__ || {};
    var avatar = h('button', { type: 'button', class: 'knav__avatar',
      title: t2('knav.userTitle', { name: acct.name || 'admin' }),
      'aria-label': t2('knav.userTitle', { name: acct.name || 'admin' }),
      onclick: function () { window.AUI.toast(t2('toast.userReadonly'), 'info'); } },
      acct.name ? acct.name.slice(0, 1).toUpperCase() : 'A');
    actions.appendChild(avatar);
    actions.appendChild(h('span', { class: 'knav__clock', title: window.AUI.tzName(), text: window.AUI.hms((window.DASH && window.DASH.now) || Date.now()) + ' · ' + window.AUI.tzOffsetLabel((window.DASH && window.DASH.now) || Date.now()) }));

    row1.appendChild(actions);
    nav.appendChild(row1);

    /* 第 2 行：视图 tabs */
    var row2 = h('div', { class: 'knav__row2', role: 'tablist', 'aria-label': t2('knav.viewsLabel') });
    ORDER.forEach(function (key) {
      var v = window.VIEWS[key];
      var item = h('button', { type: 'button', class: 'knav__tab', role: 'tab', onclick: function () { window.APP.goto(key); } },
        h('span', { class: 'side__icon', 'aria-hidden': 'true' }, window.AUI.icon(v.icon)),
        h('span', { text: v.label() }));
      item.dataset.view = key;
      row2.appendChild(item);
    });
    nav.appendChild(row2);
    applyTheme();
    if (window.__AUI_REFRESH_ACCOUNT__) { /* 已挂监听 */ }
  }
  window.__AUI_REFRESH_ACCOUNT__ = function () { try { buildNav(); } catch (e) { /* ignore */ } };
  window.__AUI_REBUILD_NAV__ = buildNav;
  window.APP.rebuildNav = function () { buildNav(); };

  /* 初始化：镜像 + 总览（错误兜底已移至 factory 顶层一次性挂载，M16） */
  buildNav();
  api('dashboard_stats', { org_id: window.CTX().org, tz: window.CTX().tz }).then(function (dash) {
    window.DASH = dash;
    // 组织校验：持久化的组织可能已停用/删除
    var ok = (dash.orgs || []).some(function (o) { return o.id === window.CTX().org && o.status === 'enabled'; });
    if (!ok) {
      var first = (dash.orgs || []).filter(function (o) { return o.status === 'enabled'; })[0];
      window.CTX().org = first ? first.id : 'org_default';
      try { localStorage.setItem('ai-connector.org', window.CTX().org); } catch (e) { /* ignore */ }
    }
    return refreshMirror();
  }).then(function () {
    buildNav();
    window.APP.goto('overview');
  }).catch(function (e) {
    main.innerHTML = '';
    main.appendChild(h('p', { style: 'padding:32px;color:var(--aui-danger)', text: t2('p1.health.emptyTitle') + '：' + String((e && e.message) || e) }));
  });
};

/* ---------- M16：window error 兜底一次性挂载（factory 执行一次） ---------- */
var lastErr = 0;
window.addEventListener('error', function (e) {
  if (Date.now() - lastErr < 2000) return;
  lastErr = Date.now();
  // N3：factory 作用域无局部 t，取词走 window.t
  try { window.AUI.toast(window.t ? window.t('toast.scriptError', { msg: (e && e.message) || '?' }) : String((e && e.message) || '?'), 'danger'); } catch (e2) { /* ignore */ }
});

/* ---------- goto / refreshBadges（渲染器就绪前可安全调用） ---------- */
var ORDER = ['overview', 'api', 'mcp', 'logs', 'exceptions', 'settings'];
window.APP = window.APP || {
  view: 'overview',
  _tracked: [],
  track: function (fn) { this._tracked.push(fn); },
  clearTracked: function () {
    this._tracked.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
    this._tracked = [];
  },
  refreshMirror: function () { return Promise.resolve(window.DASH); },
  rebuildNav: function () { /* 50-app 挂载后覆写 */ },
  goto: function (view, payload) {
    if (!window.VIEWS[view]) view = 'overview';
    this.clearTracked();
    window.AUI.closeAllLayers();
    this.view = view;
    var main = document.getElementById('panel-main');
    if (!main) return;
    main.innerHTML = '';
    main.appendChild(window.VIEWS[view].render(main, payload));
    document.querySelectorAll('.knav__tab').forEach(function (b) {
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    window.__AUI_SETTITLE__ && window.__AUI_SETTITLE__(view);
    this.refreshBadges();
  },
  refreshBadges: function () {
    var org = window.CTX().org;
    // M18：口径=仅待处理（功能稿 §2.1）；角标挂侧栏 PanelIcon（自绘）
    var n = (window.DB.tickets || []).filter(function (tk) { return (tk.orgId || 'org_default') === org && tk.status === 'pending'; }).length;
    var el = document.getElementById('tab-ex-count');
    if (el) { el.textContent = String(n); el.style.display = n ? '' : 'none'; }
    try { if (window.__AUI_SET_BADGE__) window.__AUI_SET_BADGE__(n); } catch (e) { /* React 壳未挂载 */ }
  }
};
window.__AUI_SETTITLE__ = function () { /* 面板内嵌无独立文档标题职责，占位 */ };

/* ---------- factory 收尾（00-head 开启的 __ModuleLoader__.load 在此闭合） ---------- */
  // L13：统一命名空间挂载（所有自有全局收敛到 window.__M10_AIC__）
  window.__M10_AIC__ = {
    AUI: window.AUI, I18N: window.I18N, t: window.t, CTX: window.CTX, CTX_SET: window.CTX_SET,
    APP: window.APP, RUN: window.RUN, VIEWS: window.VIEWS, DB: window.DB, DASH: window.DASH,
    orgDisplayName: window.orgDisplayName, __LOG_CACHE__: window.__LOG_CACHE__,
    __AUI_MOUNT__: window.__AUI_MOUNT__, __AUI_SET_BADGE__: window.__AUI_SET_BADGE__,
    __AUI_REFRESH_ACCOUNT__: window.__AUI_REFRESH_ACCOUNT__, __AUI_REBUILD_NAV__: window.__AUI_REBUILD_NAV__,
    __AUI_CTX__: window.__AUI_CTX__, __AUI_BRIDGE__: window.__AUI_BRIDGE__,
    __AUI_ACCOUNT__: window.__AUI_ACCOUNT__, __AUI_CSS__: window.__AUI_CSS__, __AUI_SETTITLE__: window.__AUI_SETTITLE__
  };
  module.exports.apply = apply;
module.exports.inject = inject;
module.exports.name = 'dsh-ai-connector';
  return module.exports;
  }
});