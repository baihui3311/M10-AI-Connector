/* ======== 00-head.js ======== */
/* ======== 00-head：__ModuleLoader__ 挂载 + 同源 API + 面板桥（宿主集成层，手写） ======== */
window.__ModuleLoader__.load({
  id: 'dsh-ai-connector',
  factory: function (require) {
    // 宿主契约（范式同款）：factory 自建 module/exports 并在末尾 return module.exports
    var module = { exports: {} };
    var exports = module.exports;
        var React = require('react');
    var h = React.createElement;
    var useEffect = React.useEffect;
    var useRef = React.useRef;
    var LOCALE_NS = 'ai-connector';
    var PANEL_ID = 'ai-connector';
    var PANEL_ORDER = 56; // sqlite-backup=55 之后
    var inject = ['slots', 'locale', 'remote'];

    /* ---------- 同源 API：白名单转发 + capability token（范式 W-1/W-3 同款） ---------- */
    function api(op, args) {
      var token = '';
      try { token = window.__AI_CONNECTOR_TOKEN__ || ''; } catch (e) { /* ignore */ }
      // R7：token 为空也照常发请求——服务端双凭证判定（capability token 或宿主 dsh-auth-* 会话 cookie）兜底，
      // 桌面态旧缓存页无 token 时由会话 cookie 放行，客户端不做本地拦截。
      var opts = {
        method: 'POST', cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-ai-connector-token': token },
        body: JSON.stringify(args || {})
      };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') opts.signal = AbortSignal.timeout(65000);
      return fetch('ai-connector/api/' + op, opts)
        .then(function (r) { return r.json().catch(function () { return null; }).then(function (j) { return { http: r.status, j: j }; }); })
        .then(function (x) {
          // R9-c（0.4.2）：401 自动 cache-bypass 重载的窗口判定**只在 401 分支内**触碰时间戳——
          // 0.4.1 缺陷：判定在 .then 顶层，频繁轮询的成功响应也会刷新 m10-401-reloaded-at，
          // 真 401 到来时窗口被占满 → 永不重载却提示「已自动刷新过」。
          // sessionStorage 不可用（写入抛异常）时 canReload=false 不重载，杜绝无限重载循环（0.4.0 同款语义）。
          if (x.http === 401) {
            var canReload = false;
            try {
              var last = Number(window.sessionStorage.getItem('m10-401-reloaded-at') || '0');
              if (Date.now() - last >= 60000) { window.sessionStorage.setItem('m10-401-reloaded-at', String(Date.now())); canReload = true; }
            } catch (e) { canReload = false; }
            if (canReload) {
              window.location.reload();
              return { http: 401, j: null }; // reload 已发起，占位返回（页面即将卸载）
            }
            var err401 = new Error('capability token 缺失或不符（已自动刷新过，请手动强刷页面）');
            err401.code = 'http_401';
            throw err401;
          }
          // R5：HTTP 200 但 ok:false（server 端错误出参）同样走 reject——否则视图拿到缺 stats 的出参读字段崩溃
          if (x.http === 200 && x.j && x.j.ok !== false) return x.j;
          var e = (x.j && x.j.error) || {};
          var err = new Error(e.message || (x.http === 403 ? '跨源请求被拒绝' : x.http === 502 ? '后端不可用' : '请求失败 HTTP ' + x.http));
          err.code = e.code || 'http_' + x.http;
          throw err;
        })
        .catch(function (e) {
          if (e && e.code) throw e;
          var err = new Error('后端不可用：无法连接宿主同源路由（' + String((e && e.message) || e) + '）');
          err.code = 'backend_unavailable';
          throw err;
        });
    }
    /* execTool：与面板视图的调用面保持同名（异步） */
    function execTool(name, args) { return api(name, args); }
    window.execTool = execTool;
    // R6：DB 镜像提早置空兜底——桌面态首屏接口失败（如跨源误判 403）时 applyMirror 未执行，
    // 各视图读 window.DB.api/tasks 等不再抛 Uncaught TypeError（后续 applyMirror/refreshMirror 正常覆盖）
    window.DB = window.DB || { api: [], mcp: [], tasks: [], tickets: [], rules: [], settings: {}, orgs: [], tables: [] };

    /* ---------- 引擎镜像层：同步渲染所需的最小数据集（启动/切换组织时刷新） ---------- */
    var MIRROR = { dash: null, ready: false };
    function applyMirror(dash) {
      MIRROR.dash = dash;
      var org = window.CTX().org;
      var db = {
        api: [], mcp: [], tasks: [], tickets: [], rules: [],
        settings: dash.settings || {}, orgs: dash.orgs || [], tables: dash.tables || []
      };
      MIRROR.orgData = null; // 列表镜像由 refreshMirror 二段填充
      window.DB = db;
      window.DASH = dash;
    }
    function refreshMirror(dashOverride) {
      if (dashOverride) applyMirror(dashOverride);
      if (!window.DB) { if (window.DASH) applyMirror(window.DASH); else { window.DB = { api: [], mcp: [], tasks: [], tickets: [], rules: [], settings: {}, orgs: [], tables: [] }; } }
      var org = window.CTX().org;
      return Promise.all([
        api('api_list', { org_id: org }).catch(function () { return { items: [] }; }),
        api('mcp_list', { org_id: org }).catch(function () { return { items: [] }; }),
        api('task_list', { org_id: org }).catch(function () { return { items: [] }; }),
        api('list_exceptions', { org_id: org, all: true }).catch(function () { return { items: [] }; }),
        api('alert_rules', { org_id: org, action: 'list' }).catch(function () { return { rules: [] }; })
      ]).then(function (rs) {
        var db = window.DB;
        db.api = rs[0].items || [];
        db.mcp = rs[1].items || [];
        db.tasks = rs[2].items || [];
        db.tickets = rs[3].items || [];
        db.rules = rs[4].rules || [];
        MIRROR.ready = true;
        return db;
      });
    }
    function findConnector(id) {
      var db = window.DB;
      var i, c;
      for (i = 0; i < db.api.length; i++) if (db.api[i].id === id) return { c: db.api[i], type: 'API' };
      for (i = 0; i < db.mcp.length; i++) if (db.mcp[i].id === id) return { c: db.mcp[i], type: 'MCP' };
      return null;
    }
    function findTask(id) { return (window.DB.tasks || []).filter(function (t) { return t.task_id === id; })[0] || null; }
    function findTicket(id) { return (window.DB.tickets || []).filter(function (t) { return t.id === id; })[0] || null; }
    function findLog(id) { return window.__LOG_CACHE__ ? window.__LOG_CACHE__[id] || null : null; }

    /* ---------- 深链桥（软探测，缺失降级 GuideModal；范式 makeBridge 同款） ---------- */
    function makeBridge(ctx) {
      return function openSession(prompt) {
        try {
          var layout = ctx.get('layout');
          if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(null);
        } catch (e) { /* 降级 */ }
        try {
          var ws = ctx.get('uiWorkspace');
          if (ws && typeof ws.startSession === 'function') {
            ws.startSession(undefined, { prompt: prompt, clearPreviousDraft: true });
            return true;
          }
        } catch (e) { /* 降级 */ }
        return false;
      };
    }
    window.__AUI_BRIDGE__ = null; // 50-app 挂载时回填

    /* ---------- 顶栏头像（ctx.remote.account；无账号回落首字母） ---------- */
    function watchAccount(ctx, applyProfile) {
      try {
        var remote = ctx.remote;
        if (!remote || !remote.account) return;
        var acct = typeof remote.account === 'function' ? remote.account() : remote.account;
        if (!acct) return;
        if (typeof acct.getProfile === 'function') {
          acct.getProfile(typeof acct.client === 'function' ? acct.client() : undefined)
            .then(function (p) { applyProfile({ name: p && p.name, avatarUrl: p && p.avatarUrl }); })
            .catch(function () { /* 无账号：占位 */ });
        }
        // M14：账号变更订阅（范式 ui-settings-account 同款 watch stream）
        if (typeof remote.$stream === 'function' && typeof acct.watch === 'function') {
          try {
            remote.$stream({ name: 'account', open: function (signal) { return acct.watch(signal); } });
          } catch (e) { /* watch 不可用：仅一次性 getProfile */ }
        }
      } catch (e) { /* remote 面不可用：占位 */ }
    }

    /* ---------- React 壳：slots.main 组件挂载容器后进入面板渲染器 ---------- */
    var mounted = 0;
    function PanelRoot() {
      var ref = useRef(null);
      useEffect(function () {
        if (!ref.current || mounted) return;
        mounted = 1;
        try { window.__AUI_MOUNT__(ref.current); } catch (e) {
          ref.current.textContent = 'M10 AI Connector 面板初始化失败：' + (e && e.message || e);
        }
        return function () {
          mounted = 0;
          // M16：面板卸载统一取消轮询与浮层
          try { if (window.APP) window.APP.clearTracked(); } catch (e) { /* ignore */ }
          try { window.AUI.closeAllLayers(); } catch (e) { /* ignore */ }
        };
      }, []);
      return h('div', { ref: ref, style: { height: '100%', minHeight: 420 } });
    }
    // M18：侧栏入口自绘数字角标（待处理口径；共享状态驱动 React 重渲染）
    var badgeState = { n: 0 };
    var badgeSetter = null;
    window.__AUI_SET_BADGE__ = function (n) {
      badgeState.n = n || 0;
      if (badgeSetter) badgeSetter(badgeState.n);
    };
    function PanelIcon(props) {
      var size = (props && props.size) || 16;
      var st = React.useState(badgeState.n);
      badgeSetter = st[1];
      var n = st[0];
      var svg = '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7V3m6 4V3M7 7h10v4a5 5 0 0 1-10 0V7zm5 9v5"/></svg>';
      if (n > 0) {
        svg += '<span style="position:absolute;top:-4px;right:-6px;min-width:14px;height:14px;padding:0 3px;border-radius:999px;' +
          'background:var(--dsw-alias-state-error-primary,#d64545);color:#fff;font-size:10px;line-height:14px;font-weight:600;' +
          'text-align:center;font-variant-numeric:tabular-nums">' + (n > 99 ? '99+' : n) + '</span>';
      }
      return h('span', {
        style: { display: 'inline-flex', width: size, height: size, position: 'relative', alignItems: 'center', justifyContent: 'center' },
        dangerouslySetInnerHTML: { __html: svg }
      });
    }

    function apply(ctx) {
      // M14：宿主上下文回填（跟随宿主主题 / locale 联动 / 账号态订阅的前置）
      window.__AUI_CTX__ = ctx;
      try { watchHostTheme(ctx); } catch (e) { /* ignore */ }
      try {
        ctx.on && ctx.on('locale/change', function () {
          try {
            var svc = ctx.get && ctx.get('locale');
            var id = svc && svc.getLocale ? svc.getLocale() : null;
            if (id && (id === 'zh' || id === 'en') && id !== window.CTX().locale) {
              window.CTX_SET('locale', id);
              if (window.APP) window.APP.goto(window.APP.view);
              if (window.__AUI_REBUILD_NAV__) window.__AUI_REBUILD_NAV__();
            }
          } catch (e) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }
      // locale：内联词典注册 + bind（宿主异常时回落内联中文）
      try {
        ctx.effect(function* () {
          yield ctx.locale.register(LOCALE_NS, window.I18N);
        }, 'dsh-ai-connector: dictionaries');
      } catch (e) { /* locale 服务异常时用内联词典兜底 */ }

      // slots：侧栏入口（order 56）+ 主区面板
      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: PANEL_ORDER,
          label: function () { var L = window.CTX().locale; return L === 'en' ? 'M10 AI Connector' : 'M10 AI Connector'; },
          locale: LOCALE_NS
        }, PanelIcon);
      });
      ctx.slots.inject('main', function () {
        return ctx.slots.register({ name: 'main', key: PANEL_ID, locale: LOCALE_NS }, PanelRoot);
      });

      // 深链桥 + 账号态回填（面板渲染器可用）
      window.__AUI_BRIDGE__ = makeBridge(ctx);
      window.__AUI_ACCOUNT__ = { name: '', avatarUrl: '' };
      watchAccount(ctx, function (p) {
        window.__AUI_ACCOUNT__ = p;
        if (window.__AUI_REFRESH_ACCOUNT__) window.__AUI_REFRESH_ACCOUNT__(p);
      });
    }

    // exports 由 50-app 段收尾（factory 函数体贯穿全部分段）
    // exports.apply = apply; exports.inject = inject; exports.name = 'dsh-ai-connector';
/* ======== 10-css.js ======== */
window.__AUI_CSS__ = "/* ============================================================\n   M10 AI Connector · affectUI 静态原型\n   视觉基准：affectui-ref/components/ui/*.tsx（KevinUI · affectUI）\n   本文件 = 根 token（--aui-*）+ kit 组件 CSS 移植 + 应用壳布局\n   ============================================================ */\n\n/* ---------- 根 token（明色） ---------- */\n:root {\n  --aui-radius-sm: 5px;\n  --aui-radius: 7px;\n  --aui-radius-lg: 10px;\n  --aui-surface: #ffffff;\n  --aui-subtle: #f0f0f0;\n  --aui-border: rgba(0, 0, 0, .08);\n  --aui-border-strong: rgba(0, 0, 0, .18);\n  --aui-ink: rgba(0, 0, 0, .88);\n  --aui-muted: rgba(0, 0, 0, .45);\n  --aui-placeholder: rgba(0, 0, 0, .3);\n  --aui-primary: #171717;\n  --aui-info: #0070d6;\n  --aui-info-soft: #e8f2fc;\n  --aui-success: #1e8a4f;\n  --aui-success-soft: #e6f6ed;\n  --aui-warning: #b25e00;\n  --aui-warning-soft: #fff1e0;\n  --aui-danger: #c4320a;\n  --aui-danger-soft: #fdecea;\n  --aui-red: #f04438;\n  --aui-purple: #8a35d6;\n  --aui-purple-soft: #f4ebfd;\n  --aui-focus: rgba(0, 96, 226, .7);\n  --aui-backdrop: rgba(18, 18, 20, .38);\n  --aui-ease: cubic-bezier(.22, 1, .36, 1);\n  --aui-font: \"Inter\", \"InterVariable\", \"Segoe UI\", ui-sans-serif, system-ui, -apple-system, \"PingFang SC\", \"Microsoft YaHei\", Roboto, sans-serif;\n  --aui-font-mono: ui-monospace, \"SF Mono\", \"Cascadia Mono\", Menlo, Consolas, monospace;\n  --aui-shadow-card: 0 0 0 1px var(--aui-border), 0 1px 2px rgba(0, 0, 0, .04);\n  --aui-shadow-popover: 0 0 0 1px rgba(0, 0, 0, .04), 0 24px 56px -12px rgba(0, 0, 0, .28), 0 6px 16px -6px rgba(0, 0, 0, .08);\n  --app-bg: #f6f6f7;\n  --app-scroll-thumb: rgba(0, 0, 0, .18);\n  --app-scroll-thumb-hover: rgba(0, 0, 0, .32);\n  color-scheme: light;\n}\n\n/* ---------- 根 token（暗色）：.dark 或 data-theme=\"dark\" ----------\n   :root:where(...) 与 :root 同特异度且靠后，确保覆盖明色 token */\n:root:where(.dark, [data-theme=\"dark\"]), .dark, [data-theme=\"dark\"] {\n  --aui-surface: #1c1c1e;\n  --aui-subtle: #26262a;\n  --aui-border: rgba(255, 255, 255, .12);\n  --aui-border-strong: rgba(255, 255, 255, .24);\n  --aui-ink: rgba(255, 255, 255, .9);\n  --aui-muted: rgba(255, 255, 255, .48);\n  --aui-placeholder: rgba(255, 255, 255, .3);\n  --aui-primary: #ededed;\n  --aui-info: #8ab4ff;\n  --aui-info-soft: #16243f;\n  --aui-success: #5fc88a;\n  --aui-success-soft: #123020;\n  --aui-warning: #ffb35c;\n  --aui-warning-soft: #3a2610;\n  --aui-danger: #ff8a7a;\n  --aui-danger-soft: #3b1c14;\n  --aui-red: #ff6b5f;\n  --aui-purple: #c9a2f5;\n  --aui-purple-soft: #2a1c3d;\n  --aui-focus: rgba(77, 141, 255, .8);\n  --aui-backdrop: rgba(0, 0, 0, .5);\n  --aui-shadow-card: 0 0 0 1px var(--aui-border);\n  --aui-shadow-popover: 0 0 0 1px rgba(255, 255, 255, .06), 0 24px 56px -12px rgba(0, 0, 0, .7);\n  --app-bg: #111113;\n  --app-scroll-thumb: rgba(255, 255, 255, .2);\n  --app-scroll-thumb-hover: rgba(255, 255, 255, .34);\n  color-scheme: dark;\n}\n\n/* ---------- 基础 ---------- */\n* , *::before, *::after { box-sizing: border-box; }\nhtml, body { margin: 0; padding: 0; }\nbody {\n  background: var(--app-bg);\n  color: var(--aui-ink);\n  font-family: var(--aui-font);\n  font-size: 13px;\n  line-height: 1.5;\n  -webkit-font-smoothing: antialiased;\n}\nbutton { font-family: inherit; }\n::selection { background: color-mix(in srgb, var(--aui-info) 24%, transparent); }\n\n/* 自绘滚动条：取色于本面板 palette */\n* { scrollbar-width: thin; scrollbar-color: var(--app-scroll-thumb) transparent; }\n::-webkit-scrollbar { width: 10px; height: 10px; }\n::-webkit-scrollbar-track { background: transparent; }\n::-webkit-scrollbar-thumb {\n  border: 3px solid transparent;\n  border-radius: 999px;\n  background: var(--app-scroll-thumb);\n  background-clip: padding-box;\n}\n::-webkit-scrollbar-thumb:hover { background: var(--app-scroll-thumb-hover); background-clip: padding-box; border: 2px solid transparent; }\n::-webkit-scrollbar-corner { background: transparent; }\n\n/* ============================================================\n   knav · 平台顶栏（移植 kevinui-top-nav.tsx）\n   ============================================================ */\n.knav {\n  --knav-surface: var(--aui-surface);\n  --knav-border: var(--aui-border);\n  --knav-ink: var(--aui-ink);\n  --knav-muted: var(--aui-muted);\n  --knav-accent: var(--aui-info);\n  --knav-hover: color-mix(in srgb, var(--aui-ink) 5%, transparent);\n  position: sticky;\n  top: 0;\n  z-index: 100;\n  display: flex;\n  flex-direction: column;\n  padding: 0 14px;\n  color: var(--knav-ink);\n  background: var(--knav-surface);\n  border-bottom: 1px solid var(--knav-border);\n}\n/* 第 1 行：品牌 + 组织/语言/时区/主题/头像（界面稿 §2.2，flexWrap 窄屏折行） */\n.knav__row1 { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 8px 8px 6px 0; min-width: 0; }\n/* 第 2 行：视图 tabs（胶囊） */\n.knav__row2 {\n  display: flex; align-items: center; gap: 2px;\n  min-width: 0; overflow-x: auto; scrollbar-width: none;\n  margin: 0 -2px;\n}\n.knav__row2::-webkit-scrollbar { display: none; }\n.knav__tab {\n  display: inline-flex; align-items: center; gap: 6px; flex: none;\n  height: 30px; padding: 0 12px;\n  border: 0; border-radius: 999px;\n  background: transparent; color: var(--knav-muted);\n  font: inherit; font-size: 13px; line-height: 1; cursor: pointer;\n  transition: background-color 140ms var(--aui-ease), color 140ms var(--aui-ease);\n}\n.knav__tab:hover { background: var(--knav-hover); color: var(--knav-ink); }\n.knav__tab:focus-visible { outline: 2px solid var(--knav-accent); outline-offset: 1px; }\n.knav__tab[aria-current=\"page\"] {\n  background: var(--knav-hover); color: var(--knav-ink); font-weight: 600;\n  box-shadow: inset 0 0 0 1px var(--knav-border);\n}\n/* 顶栏切换器组（紧凑 field + native select） */\n.knav__actions { display: flex; align-items: flex-end; gap: 10px; flex-wrap: nowrap; flex: none; margin-left: auto; min-width: 0; }\n.knav__actions .ui-fld { display:inline-flex; flex-direction:row; align-items:center; gap:6px; min-width:0; flex:none; }\n.knav__actions .ui-fld .ui-fld__head { display:contents; }\n.knav__actions .ui-fld .ui-fld__foot { display:none; }\n.knav__actions .ui-fld .ui-fld__label { white-space:nowrap; font-size:12px; color:var(--knav-muted,rgba(0,0,0,.45)); }\n.knav__actions .ui-fld .ui-sel { min-width:0; }\n.knav__actions .ui-fld__label { font-size: 12px; font-weight: 500; color: var(--knav-muted); white-space: nowrap; }\n.knav__actions .ui-sel__native, .knav__actions .ui-tf__input { height: 30px; font-size: 12.5px; }\n.knav__sel { min-width: 108px; max-width: 168px; }\n.knav__sel .ui-sel__native { width: 100%; }\n.knav__clock {\n  font-family: var(--aui-font-mono); font-size: 12px; color: var(--knav-muted);\n  font-variant-numeric: tabular-nums; padding-bottom: 7px; white-space: nowrap;\n}\n.knav__avatar {\n  width: 30px; height: 30px; flex: none;\n  display: inline-flex; align-items: center; justify-content: center;\n  border: 0; border-radius: 999px; cursor: pointer;\n  background: var(--aui-primary); color: var(--aui-surface);\n  font-size: 12px; font-weight: 600;\n}\n.knav__avatar:focus-visible { outline: 2px solid var(--knav-accent); outline-offset: 2px; }\n.knav__brand { display: flex; align-items: center; gap: 8px; flex: none; min-width: 0; }\n.knav__logo {\n  display: grid; place-items: center;\n  width: 26px; height: 26px;\n  border-radius: var(--aui-radius-sm);\n  background: var(--aui-primary);\n  color: var(--aui-surface);\n  font-size: 13px; font-weight: 600;\n}\n.knav__brandtext { display: grid; gap: 1px; min-width: 0; }\n.knav__brandname { font-size: 14px; font-weight: 600; line-height: 1.3; white-space: nowrap; }\n.knav__brandsub { font-size: 11px; line-height: 1.3; color: var(--knav-muted); white-space: nowrap; }\n.knav__items { display: flex; align-items: center; gap: 2px; flex: 1 1 auto; min-width: 0; overflow-x: auto; scrollbar-width: none; }\n.knav__items::-webkit-scrollbar { display: none; }\n.knav__item {\n  display: inline-flex; align-items: center; gap: 6px; flex: none;\n  height: 32px; padding: 0 10px;\n  border: 0; border-radius: var(--aui-radius-sm);\n  background: transparent; color: var(--knav-muted);\n  font: inherit; font-size: 13px; line-height: 1; cursor: pointer;\n  transition: background-color 140ms var(--aui-ease), color 140ms var(--aui-ease);\n}\n.knav__item:hover { background: var(--knav-hover); color: var(--knav-ink); }\n.knav__item:focus-visible { outline: 2px solid var(--knav-accent); outline-offset: 1px; }\n.knav__item[aria-current=\"page\"] {\n  color: var(--knav-ink); font-weight: 600;\n  border-radius: var(--aui-radius-sm) var(--aui-radius-sm) 0 0;\n  box-shadow: inset 0 -2px 0 var(--knav-accent);\n}\n.knav__count {\n  display: inline-flex; align-items: center; justify-content: center;\n  min-width: 18px; height: 16px; padding: 0 5px;\n  border-radius: 999px; background: var(--knav-hover); color: var(--knav-muted);\n  font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;\n}\n\n@media (max-width: 640px) {\n  .knav { padding: 0 10px; }\n  .knav__row1 { gap: 8px; }\n  .knav__actions { flex-wrap: wrap; }\n  .knav__actions .ui-fld { gap: 4px; }\n  .knav__brandsub { display: none; }\n  .knav__sel { min-width: 120px; max-width: 46vw; }\n  .knav__clock { display: none; }\n  .knav__tab { height: 28px; padding: 0 10px; font-size: 12.5px; }\n}\n\n/* ============================================================\n   应用壳：顶栏两行（切换器组 + 视图 tabs）+ 主区（界面稿 §2.2）\n   ============================================================ */\n.app { min-height: 100vh; }\n.aui-root { height: 100%; display: flex; flex-direction: column; overflow: hidden; }\n.aui-root .app { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; }\n.side__icon { display: inline-flex; flex: none; width: 15px; height: 15px; color: inherit; }\n.side__icon svg { width: 15px; height: 15px; }\n.main { min-width: 0; min-height: 0; padding: 14px; display: grid; gap: 12px; align-content: start; }\n.main > * > .kshell, .main > .kshell { animation: kshell-in .22s var(--aui-ease) both; }\n@media (max-width: 640px) {\n  .main { padding: 10px; gap: 10px; }\n}\n\n/* ============================================================\n   kshell · 页面壳四段式（移植 kevinui-screen-shell.tsx）\n   ============================================================ */\n.kshell {\n  --kshell-radius: var(--aui-radius);\n  display: grid; gap: 12px; min-width: 0;\n  padding: 14px;\n  background: var(--aui-surface);\n  border: 1px solid var(--aui-border);\n  border-radius: var(--kshell-radius);\n  color: var(--aui-ink);\n  animation: kshell-in .22s var(--aui-ease) both;\n}\n:where(.kshell)[data-look=\"classic\"] { --kshell-radius: var(--aui-radius-lg); }\n:where(.kshell)[data-look=\"clean\"] { --kshell-radius: var(--aui-radius); }\n.kshell__head { display: flex; align-items: flex-start; gap: 12px; flex-wrap: wrap; min-width: 0; }\n.kshell__head-main { display: grid; gap: 3px; min-width: 0; }\n.kshell__title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.4; }\n.kshell__subtitle { margin: 0; font-size: 12px; line-height: 1.5; color: var(--aui-muted); }\n.kshell__actions { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }\n.kshell__filters { min-width: 0; }\n.kshell__body { min-width: 0; display: grid; gap: 12px; }\n.kshell__footer {\n  display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0;\n  padding-top: 10px; border-top: 1px solid var(--aui-border);\n  font-size: 12px; color: var(--aui-muted); font-variant-numeric: tabular-nums;\n}\n@keyframes kshell-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }\n@media (max-width: 640px) {\n  .kshell { padding: 10px; gap: 10px; }\n  .kshell__head-main { flex: 1 1 100%; }\n  .kshell__actions { margin-left: 0; width: 100%; }\n}\n\n/* ============================================================\n   kfilter · 筛选栅格（移植 kevinui-filter-bar.tsx）\n   ============================================================ */\n.kfilter { display: grid; gap: 8px; min-width: 0; animation: kfilter-in .2s var(--aui-ease) both; }\n.kfilter__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px 12px; align-items: end; }\n.kfilter__field { display: grid; gap: 4px; min-width: 0; }\n.kfilter__field[data-span=\"2\"] { grid-column: span 2; }\n.kfilter__field[data-span=\"3\"] { grid-column: span 3; }\n.kfilter__label { font-size: 12px; line-height: 1.5; color: var(--aui-muted); }\n.kfilter__actions { display: flex; align-items: end; gap: 8px; flex-wrap: wrap; }\n@keyframes kfilter-in { from { opacity: 0; } to { opacity: 1; } }\n@media (max-width: 640px) {\n  .kfilter__field[data-span=\"2\"], .kfilter__field[data-span=\"3\"] { grid-column: span 1; }\n}\n\n/* ============================================================\n   kpanel · 区块面板（移植 kevinui-panel.tsx，不自带外框）\n   ============================================================ */\n.kpanel { display: grid; gap: 10px; min-width: 0; color: var(--aui-ink); }\n.kpanel__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }\n.kpanel__head-main { display: grid; gap: 3px; min-width: 0; }\n.kpanel__title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.4; }\n.kpanel__subtitle { margin: 0; font-size: 12px; line-height: 1.5; color: var(--aui-muted); }\n.kpanel__actions { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }\n.kpanel__toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; font-size: 12px; color: var(--aui-muted); }\n.kpanel__body { min-width: 0; font-size: 13px; line-height: 1.5; }\n.kpanel__footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; font-size: 12px; color: var(--aui-muted); font-variant-numeric: tabular-nums; }\n@media (max-width: 640px) { .kpanel__actions { margin-left: 0; } }\n\n/* ============================================================\n   ui-crd · 托盘卡片（移植 card.tsx：灰托盘 + 白卡 + 托盘 footer）\n   ============================================================ */\n.ui-crd {\n  --ui-crd-tray: var(--aui-subtle);\n  --ui-crd-surface: var(--aui-surface);\n  --ui-crd-line: var(--aui-border);\n  --ui-crd-line-strong: var(--aui-border-strong);\n  position: relative;\n  display: flex; flex-direction: column;\n  min-width: 0; margin: 0; padding: 4px;\n  border-radius: calc(var(--aui-radius-lg) + 4px);\n  background: var(--ui-crd-tray);\n  color: var(--aui-ink);\n  font-size: 13px; line-height: 20px; text-align: start; list-style: none;\n  transition: background-color 160ms ease;\n}\n.ui-crd__card {\n  display: flex; flex-direction: column; gap: 12px; min-width: 0;\n  padding: 16px;\n  border-radius: var(--aui-radius-lg);\n  background: var(--ui-crd-surface);\n  box-shadow: var(--aui-shadow-card);\n  transition: box-shadow 160ms ease;\n}\n.ui-crd__head { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }\n.ui-crd__icon { display: flex; flex: none; align-items: center; justify-content: center; min-width: 20px; min-height: 20px; color: var(--aui-muted); }\n.ui-crd__icon > svg { display: block; width: 16px; height: 16px; }\n.ui-crd__titles { display: grid; flex: 1; gap: 2px; min-width: 0; }\n.ui-crd__title { margin: 0; font-size: 14px; line-height: 20px; font-weight: 500; letter-spacing: -0.01em; color: var(--aui-ink); overflow-wrap: anywhere; }\n.ui-crd__desc { margin: 0; font-size: 13px; line-height: 20px; color: var(--aui-muted); overflow-wrap: anywhere; }\n.ui-crd__action { display: flex; flex: none; align-items: center; gap: 4px; height: 20px; }\n.ui-crd__body { min-width: 0; overflow-wrap: anywhere; }\n.ui-crd__foot {\n  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; min-height: 40px;\n  padding-block: 4px 0; padding-inline: 16px 2px;\n  font-size: 12.5px; line-height: 18px; color: var(--aui-muted);\n  font-variant-numeric: tabular-nums;\n}\n.ui-crd__foot:first-child { padding-block: 0; }\n.ui-crd[data-interactive] { cursor: pointer; }\n.ui-crd[data-interactive]:hover .ui-crd__card { box-shadow: 0 0 0 1px var(--ui-crd-line-strong), 0 2px 6px -1px rgba(0, 0, 0, .08); }\n.ui-crd[data-interactive] .ui-crd__title :is(a, button) {\n  margin: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit;\n  text-align: inherit; text-decoration: none; cursor: pointer; -webkit-tap-highlight-color: transparent;\n}\n.ui-crd[data-interactive] .ui-crd__title :is(a, button)::after { content: \"\"; position: absolute; inset: 0; z-index: 0; border-radius: calc(var(--aui-radius-lg) + 4px); }\n.ui-crd[data-interactive] :is(a, button, input, select, textarea, label, summary, [tabindex]):not(.ui-crd__title *) { position: relative; z-index: 1; }\n.ui-crd[data-interactive] .ui-crd__title :is(a, button):focus-visible { outline: none; }\n.ui-crd[data-interactive] .ui-crd__title :is(a, button):focus-visible::after { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-crd[data-selected] { background: color-mix(in srgb, var(--aui-ink) 12%, var(--aui-subtle)); }\n.ui-crd[data-selected] .ui-crd__card { box-shadow: 0 0 0 1px var(--ui-crd-line-strong), 0 1px 2px rgba(0, 0, 0, .04); }\n@media (hover: none) {\n  .ui-crd[data-interactive]:hover:not([data-selected]) .ui-crd__card { box-shadow: var(--aui-shadow-card); }\n}\n@media (forced-colors: active) {\n  .ui-crd__card { border: 1px solid CanvasText; }\n  .ui-crd[data-selected] { outline: 2px solid Highlight; }\n}\n\n/* ============================================================\n   ui-button（移植 button.tsx：primary 暗渐变 / secondary / ghost / destructive）\n   ============================================================ */\n.ui-button {\n  --ui-btn-on-ink: #fafafa;\n  --ui-btn-dark-top: #323137; --ui-btn-dark-bottom: #201e25;\n  --ui-btn-dark-hover-top: #3c3b42; --ui-btn-dark-hover-bottom: #29272f;\n  --ui-btn-edge-top: #4b4951; --ui-btn-edge-mid: #31303a; --ui-btn-edge-bottom: #18171b;\n  --ui-btn-ring: #0d0d0d;\n  --ui-btn-surface-hover: #fafafa;\n  --ui-btn-fill: #f0f0f0;\n  --ui-btn-hover-ink: #404040;\n  --ui-btn-danger-bg: #ffe9e6;\n  --h: 40px; --px: 16px; --gap: 8px; --fs: 14px; --icon: 18px;\n  --radius: var(--aui-radius);\n  position: relative;\n  display: inline-flex; align-items: center; justify-content: center; gap: var(--gap);\n  height: var(--h); padding: 0 var(--px); margin: 0;\n  border: 1px solid transparent; border-radius: var(--radius);\n  font-family: var(--aui-font); font-size: var(--fs); font-weight: 500; line-height: 1; letter-spacing: -0.01em;\n  max-width: 100%; min-width: 0; white-space: nowrap; text-decoration: none;\n  cursor: pointer; user-select: none; -webkit-tap-highlight-color: transparent;\n  transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, box-shadow 160ms ease, transform 160ms var(--aui-ease), opacity 160ms ease;\n}\n.ui-button[data-size=\"sm\"] { --h: 32px; --px: 12px; --gap: 6px; --fs: 13px; --icon: 16px; --radius: calc(var(--aui-radius) - 2px); }\n.ui-button[data-size=\"lg\"] { --h: 48px; --px: 20px; --gap: 10px; --fs: 15px; --icon: 20px; --radius: calc(var(--aui-radius) + 2px); }\n.ui-button[data-icon-only] { width: var(--h); padding: 0; }\n.ui-button[data-variant=\"primary\"] {\n  background:\n    linear-gradient(var(--ui-btn-dark-top), var(--ui-btn-dark-bottom)) padding-box,\n    linear-gradient(var(--ui-btn-edge-top), var(--ui-btn-edge-mid), var(--ui-btn-edge-bottom)) border-box;\n  color: var(--ui-btn-on-ink);\n  box-shadow: 0 0 0 1px var(--ui-btn-ring), 0 2px 4px rgba(0, 0, 0, .1);\n}\n.ui-button[data-variant=\"primary\"]:hover:not(:disabled) {\n  background:\n    linear-gradient(var(--ui-btn-dark-hover-top), var(--ui-btn-dark-hover-bottom)) padding-box,\n    linear-gradient(var(--ui-btn-edge-top), var(--ui-btn-edge-mid), var(--ui-btn-edge-bottom)) border-box;\n}\n.ui-button[data-variant=\"secondary\"] {\n  background: var(--aui-surface); border-color: var(--aui-border); color: var(--aui-ink);\n  box-shadow: 0 1px 2px rgba(0, 0, 0, .06);\n}\n.ui-button[data-variant=\"secondary\"]:hover:not(:disabled) { background: var(--ui-btn-surface-hover); }\n.ui-button[data-variant=\"ghost\"] { background: transparent; color: var(--aui-muted); }\n.ui-button[data-variant=\"ghost\"]:hover:not(:disabled) { background: var(--ui-btn-fill); color: var(--ui-btn-hover-ink); }\n.ui-button[data-variant=\"destructive\"] { background: var(--ui-btn-danger-bg); color: var(--aui-danger); }\n.ui-button[data-variant=\"destructive\"]:hover:not(:disabled) { background: color-mix(in srgb, var(--ui-btn-danger-bg) 88%, var(--aui-danger)); }\n.ui-button:active:not(:disabled):not([data-loading]) { transform: scale(.97); }\n.ui-button:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-button:disabled { opacity: .4; cursor: default; }\n.ui-button[data-loading] { cursor: default; }\n.ui-button__icon { display: grid; place-items: center; flex: none; width: var(--icon); height: var(--icon); overflow: hidden; }\n.ui-button__icon > svg { display: block; width: 100%; height: 100%; }\n.ui-button__label { position: relative; min-width: 0; overflow: hidden; text-overflow: ellipsis; line-height: normal; }\n.ui-button[data-loading] .ui-button__label { opacity: .55; }\n.ui-button__spinner { animation: ui-spn-turn 900ms linear infinite; }\n:where(.dark, [data-theme=\"dark\"]) .ui-button {\n  --ui-btn-on-ink: #121213;\n  --ui-btn-dark-top: #f4f4f5; --ui-btn-dark-bottom: #e4e4e7;\n  --ui-btn-dark-hover-top: #ffffff; --ui-btn-dark-hover-bottom: #ececef;\n  --ui-btn-edge-top: #ffffff; --ui-btn-edge-mid: #ececef; --ui-btn-edge-bottom: #d4d4d8;\n  --ui-btn-ring: rgba(0, 0, 0, .6);\n  --ui-btn-surface-hover: #2a2a2d;\n  --ui-btn-fill: rgba(255, 255, 255, .06);\n  --ui-btn-hover-ink: var(--aui-ink);\n  --ui-btn-danger-bg: color-mix(in srgb, var(--aui-red) 16%, transparent);\n}\n:where(.dark, [data-theme=\"dark\"]) .ui-button[data-variant=\"primary\"] { box-shadow: 0 0 0 1px var(--ui-btn-ring), 0 2px 4px rgba(0, 0, 0, .4); }\n\n/* ============================================================\n   ui-bdg · 状态徽标（移植 badge.tsx）\n   ============================================================ */\n.ui-bdg {\n  --bg: var(--aui-subtle); --fg: color-mix(in srgb, var(--aui-ink) 62%, transparent); --dot: currentColor;\n  --h: 20px; --pad: 8px; --lead: 6px;\n  display: inline-flex; flex: none; align-items: center; gap: 4px;\n  max-width: 100%; height: var(--h); padding: 0 var(--pad);\n  border-radius: 999px; background: var(--bg); color: var(--fg);\n  font-size: 11px; font-weight: 500; line-height: 16px; white-space: nowrap; vertical-align: middle;\n  font-variant-numeric: tabular-nums;\n}\n.ui-bdg[data-size=\"md\"] { --h: 22px; --pad: 9px; --lead: 7px; gap: 5px; font-size: 12px; }\n.ui-bdg[data-lead] { padding-inline-start: var(--lead); }\n.ui-bdg[data-tone=\"neutral\"] { --dot: color-mix(in srgb, var(--aui-ink) 38%, transparent); }\n.ui-bdg[data-tone=\"info\"] { --bg: var(--aui-info-soft); --fg: var(--aui-info); }\n.ui-bdg[data-tone=\"success\"] { --bg: var(--aui-success-soft); --fg: var(--aui-success); }\n.ui-bdg[data-tone=\"warning\"] { --bg: var(--aui-warning-soft); --fg: var(--aui-warning); }\n.ui-bdg[data-tone=\"danger\"] { --bg: var(--aui-danger-soft); --fg: var(--aui-danger); }\n.ui-bdg[data-tone=\"purple\"] { --bg: var(--aui-purple-soft); --fg: var(--aui-purple); }\n.ui-bdg__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }\n.ui-bdg__dot { position: relative; flex: none; width: 6px; height: 6px; margin: 0 1px; border-radius: 50%; background: var(--dot); }\n.ui-bdg__dot[data-live]::after {\n  content: \"\"; position: absolute; inset: 0; border-radius: inherit; background: var(--dot);\n  animation: ui-bdg-live 1.8s var(--aui-ease) infinite;\n}\n@keyframes ui-bdg-live { 0% { transform: scale(1); opacity: .5; } 70%, 100% { transform: scale(2.6); opacity: 0; } }\n.ui-bdg[data-count] { justify-content: center; min-width: var(--h); padding: 0 6px; }\n\n/* ============================================================\n   ui-sw · 开关（移植 switch.tsx）\n   ============================================================ */\n.ui-sw { --w: 32px; --h: 20px; --off: #e2e2e2; --off-hover: #d4d4d8; --on: var(--aui-primary); --on-hover: #2e2e2e; min-width: 0; font-size: 13.5px; line-height: 20px; color: var(--aui-ink); }\n.ui-sw[data-size=\"sm\"] { --w: 26px; --h: 16px; }\n.ui-sw__row { display: flex; align-items: flex-start; gap: 10px; min-width: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }\n.ui-sw[data-placement=\"end\"] .ui-sw__row { flex-direction: row-reverse; justify-content: space-between; gap: 16px; }\n.ui-sw[data-disabled] .ui-sw__row { cursor: not-allowed; opacity: .5; }\n.ui-sw__control { position: relative; display: grid; flex: none; place-items: center; height: max(var(--h), 20px); }\n.ui-sw__input { position: absolute; inset: -6px; width: calc(100% + 12px); height: calc(100% + 12px); margin: 0; opacity: 0; cursor: inherit; }\n.ui-sw__track { position: relative; display: block; width: var(--w); height: var(--h); border-radius: 999px; background: var(--off); pointer-events: none; transition: background-color 200ms ease; }\n.ui-sw__thumb {\n  position: absolute; top: 2px; left: 2px;\n  width: calc(var(--h) - 4px); height: calc(var(--h) - 4px);\n  border-radius: 999px; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, .2);\n  transition: transform 260ms var(--aui-ease), width 160ms var(--aui-ease);\n}\n.ui-sw__row:hover .ui-sw__input:not(:disabled):not(:checked) + .ui-sw__track { background: var(--off-hover); }\n.ui-sw__input:checked + .ui-sw__track { background: var(--on); }\n.ui-sw__row:hover .ui-sw__input:not(:disabled):checked + .ui-sw__track { background: var(--on-hover); }\n.ui-sw__input:checked + .ui-sw__track .ui-sw__thumb { transform: translateX(calc(var(--w) - var(--h))); }\n.ui-sw__input:active:not(:disabled) + .ui-sw__track .ui-sw__thumb { width: calc(var(--h) + 1px); }\n.ui-sw__input:active:not(:disabled):checked + .ui-sw__track .ui-sw__thumb { transform: translateX(calc(var(--w) - var(--h) - 5px)); }\n.ui-sw__input:focus-visible + .ui-sw__track { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-sw__text { display: grid; flex: 1; min-width: 0; }\n.ui-sw__label { color: var(--aui-ink); overflow-wrap: anywhere; }\n.ui-sw__desc { font-size: 12.5px; line-height: 17px; color: var(--aui-muted); overflow-wrap: anywhere; }\n:where(.dark, [data-theme=\"dark\"]) .ui-sw { --off: #3a3a3f; --off-hover: #46464c; --on-hover: #d4d4d8; }\n:where(.dark, [data-theme=\"dark\"]) .ui-sw__input:checked + .ui-sw__track .ui-sw__thumb { background: #161618; box-shadow: none; }\n\n/* ============================================================\n   ui-tf / ui-sel / ui-fld · 表单控件（移植 text-field / select / form-field）\n   ============================================================ */\n.ui-fld { display: flex; flex-direction: column; gap: 7px; min-width: 0; font-size: 13.5px; line-height: 20px; color: var(--aui-ink); }\n.ui-fld[data-disabled] { opacity: .55; }\n.ui-fld__head { display: flex; align-items: baseline; gap: 6px; min-width: 0; padding: 0 2px; }\n.ui-fld__label { min-width: 0; font-size: 13px; font-weight: 500; color: var(--aui-ink); overflow-wrap: anywhere; cursor: default; }\n.ui-fld__required { margin-inline-start: 2px; color: var(--aui-muted); font-weight: 400; white-space: nowrap; }\n.ui-fld__optional { flex: none; font-size: 12px; line-height: 16px; color: var(--aui-muted); }\n.ui-fld__foot { display: flex; align-items: flex-start; gap: 12px; min-width: 0; padding: 0 2px; }\n.ui-fld__message { flex: 1; min-width: 0; margin: 0; font-size: 12.5px; line-height: 17px; color: var(--aui-muted); overflow-wrap: anywhere; animation: ui-fld-message 260ms var(--aui-ease); }\n.ui-fld[data-invalid] .ui-fld__message { color: var(--aui-danger); }\n@keyframes ui-fld-message { from { opacity: 0; transform: translateY(-3px); filter: blur(2px); } }\n\n.ui-tf {\n  --tf-surface: var(--aui-surface);\n  --tf-line: var(--aui-border);\n  --tf-edge: var(--aui-border-strong);\n  --tf-readonly: color-mix(in srgb, var(--aui-ink) 3%, var(--aui-surface));\n  --h: 36px; --px: 12px; --fs: 13.5px;\n  min-width: 0;\n}\n.ui-tf[data-size=\"sm\"] { --h: 32px; --px: 10px; --fs: 13px; }\n.ui-tf__box {\n  display: flex; align-items: center; gap: 6px;\n  height: var(--h); min-width: 0; padding-inline: var(--px);\n  border-radius: var(--aui-radius);\n  background: var(--tf-surface);\n  box-shadow: 0 0 0 1px var(--tf-line), 0 1px 2px rgba(0, 0, 0, .04);\n  cursor: text;\n  transition: box-shadow 160ms ease, background-color 160ms ease;\n}\n.ui-tf__box:hover { box-shadow: 0 0 0 1px var(--tf-edge), 0 1px 2px rgba(0, 0, 0, .04); }\n.ui-tf__box:focus-within { box-shadow: 0 0 0 1px var(--tf-edge), 0 1px 2px rgba(0, 0, 0, .04); }\n.ui-fld[data-invalid] .ui-tf__box {\n  background: color-mix(in srgb, var(--aui-red) 4%, transparent);\n  box-shadow: 0 0 0 1px color-mix(in srgb, var(--aui-red) 55%, transparent), 0 1px 2px rgba(0, 0, 0, .04);\n  animation: ui-tf-nudge 320ms var(--aui-ease);\n}\n.ui-tf[data-disabled] .ui-tf__box { background: var(--tf-readonly); cursor: not-allowed; }\n.ui-tf__input {\n  flex: 1; min-width: 0; height: 100%; margin: 0; padding: 0;\n  border: 0; outline: 0; background: transparent;\n  font: inherit; font-size: var(--fs); color: var(--aui-ink); text-overflow: ellipsis;\n  appearance: none; -webkit-appearance: none;\n}\n.ui-tf__input::placeholder { color: var(--aui-placeholder); opacity: 1; }\n.ui-tf__input[type=\"number\"] { font-variant-numeric: tabular-nums; -moz-appearance: textfield; }\n.ui-tf__input[type=\"number\"]::-webkit-inner-spin-button, .ui-tf__input[type=\"number\"]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }\ntextarea.ui-tf__input { height: auto; min-height: 72px; padding: 8px 0; resize: vertical; line-height: 1.5; }\n.ui-tf__box:has(textarea) { height: auto; align-items: stretch; }\n.ui-tf__affix { display: inline-flex; flex: none; align-items: center; font-size: var(--fs); color: var(--aui-muted); white-space: nowrap; user-select: none; }\n@keyframes ui-tf-nudge { 30% { transform: translateX(-3px); } 65% { transform: translateX(2px); } }\n\n/* select：native select 穿 ui-sel trigger 外观 */\n.ui-sel { position: relative; display: flex; min-width: 0; --h: 36px; --px: 12px; --fs: 13.5px; }\n.ui-sel[data-size=\"sm\"] { --h: 32px; --px: 10px; --fs: 13px; }\n.ui-sel__native {\n  appearance: none; -webkit-appearance: none;\n  width: 100%; height: var(--h); min-width: 0; margin: 0;\n  padding: 0 calc(var(--px) + 18px) 0 var(--px);\n  border: 0; border-radius: var(--aui-radius);\n  background: var(--aui-surface);\n  box-shadow: 0 0 0 1px var(--aui-border), 0 1px 2px rgba(0, 0, 0, .04);\n  font: inherit; font-size: var(--fs); color: var(--aui-ink); text-align: start; cursor: pointer;\n  transition: box-shadow 140ms ease;\n}\n.ui-sel__native:hover { box-shadow: 0 0 0 1px var(--aui-border-strong), 0 1px 2px rgba(0, 0, 0, .04); }\n.ui-sel__native:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-sel__native:disabled { cursor: not-allowed; opacity: .55; }\n.ui-fld[data-invalid] .ui-sel__native { box-shadow: 0 0 0 1px color-mix(in srgb, var(--aui-red) 55%, transparent), 0 1px 2px rgba(0, 0, 0, .04); }\n.ui-sel__chevron { position: absolute; right: 9px; top: 50%; translate: 0 -50%; width: 14px; height: 14px; color: var(--aui-muted); pointer-events: none; }\n.ui-sel__chevron svg { display: block; width: 100%; height: 100%; }\n\n/* ============================================================\n   ui-dlg · 弹窗（移植 dialog.tsx：灰托盘 + 白卡 + 托盘按钮行）\n   ============================================================ */\n.ui-dlg {\n  position: fixed; inset: 0; z-index: 1000;\n  display: flex; align-items: center; justify-content: center;\n  padding: 24px 16px;\n  background: rgba(0, 0, 0, .18);\n  color: var(--aui-ink);\n  overflow: hidden; overscroll-behavior: contain;\n  font-size: 13.5px; line-height: 20px;\n  animation: ui-dlg-scrim 180ms ease both;\n}\n:where(.dark, [data-theme=\"dark\"]) .ui-dlg { background: rgba(0, 0, 0, .5); }\n.ui-dlg__panel {\n  --ui-dlg-w: 480px;\n  position: relative; display: flex; flex-direction: column;\n  width: var(--ui-dlg-w); max-width: 100%; max-height: 100%; min-height: 0;\n  padding: 4px;\n  border-radius: calc(var(--aui-radius-lg) + 4px);\n  background: var(--aui-subtle);\n  box-shadow: var(--aui-shadow-popover);\n  animation: ui-dlg-in 260ms var(--aui-ease) both;\n}\n.ui-dlg__panel[data-size=\"sm\"] { --ui-dlg-w: 400px; }\n.ui-dlg__panel[data-size=\"lg\"] { --ui-dlg-w: 720px; }\n.ui-dlg__card {\n  display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0;\n  border-radius: var(--aui-radius-lg);\n  background: var(--aui-surface);\n  box-shadow: var(--aui-shadow-card);\n  overflow: hidden auto;\n}\n.ui-dlg__head { display: flex; flex: none; align-items: flex-start; gap: 12px; padding-block: 18px 0; padding-inline: 20px 13px; }\n.ui-dlg__heading { display: grid; flex: 1; gap: 4px; min-width: 0; }\n.ui-dlg__title { margin: 0; font-size: 15px; line-height: 22px; font-weight: 500; letter-spacing: -0.01em; color: var(--aui-ink); overflow-wrap: anywhere; }\n.ui-dlg__desc { margin: 0; color: var(--aui-muted); overflow-wrap: anywhere; }\n.ui-dlg__close {\n  display: grid; flex: none; place-items: center;\n  width: 32px; height: 32px; margin: -5px 0 0; padding: 0;\n  border: 0; border-radius: calc(var(--aui-radius) - 2px);\n  background: transparent; color: var(--aui-muted); cursor: pointer;\n  transition: background-color 160ms ease, color 160ms ease, transform 160ms var(--aui-ease);\n}\n.ui-dlg__close svg { display: block; width: 16px; height: 16px; }\n.ui-dlg__close:hover { background: color-mix(in srgb, var(--aui-ink) 7%, transparent); color: var(--aui-ink); }\n.ui-dlg__close:active { transform: scale(.94); }\n.ui-dlg__close:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-dlg__body { flex: 1 1 auto; min-height: 0; padding: 12px 20px 20px; overflow: auto; overscroll-behavior: contain; overflow-wrap: anywhere; }\n.ui-dlg__foot { display: flex; flex: none; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 8px 4px 4px; }\n.ui-dlg[data-leaving] { pointer-events: none; animation: ui-dlg-scrim-out 150ms ease both; }\n.ui-dlg[data-leaving] .ui-dlg__panel { animation: ui-dlg-out 150ms ease-in both; }\n@keyframes ui-dlg-scrim { from { background-color: transparent; } }\n@keyframes ui-dlg-scrim-out { to { background-color: transparent; } }\n@keyframes ui-dlg-in { from { opacity: 0; transform: translateY(8px) scale(.97); } }\n@keyframes ui-dlg-out { to { opacity: 0; transform: scale(.98); } }\n@media (max-width: 520px) {\n  .ui-dlg__panel {\n    width: calc(100% + 32px); max-width: none; max-height: calc(100% + 8px);\n    margin: auto -16px -24px;\n    border-end-start-radius: 0; border-end-end-radius: 0;\n    animation: ui-dlg-sheet-in 320ms var(--aui-ease) both;\n  }\n  .ui-dlg[data-leaving] .ui-dlg__panel { animation: ui-dlg-sheet-out 150ms cubic-bezier(.4, 0, 1, 1) both; }\n}\n@keyframes ui-dlg-sheet-in { from { transform: translateY(100%); } }\n@keyframes ui-dlg-sheet-out { to { transform: translateY(100%); } }\n\n/* ============================================================\n   kdrawer · 详情抽屉（移植 kevinui-detail-drawer.tsx，默认 380px 级）\n   ============================================================ */\n.kdrawer { --kdrawer-width: min(380px, 92vw); }\n.kdrawer__portal { position: fixed; inset: 0; z-index: 1000; overflow: hidden; pointer-events: none; }\n.kdrawer__portal > * { pointer-events: auto; }\n:where(.kdrawer)[data-width=\"compact\"] { --kdrawer-width: min(340px, 90vw); }\n:where(.kdrawer)[data-width=\"wide\"] { --kdrawer-width: min(560px, 94vw); }\n:where(.kdrawer)[data-look=\"classic\"] { --kdrawer-width: min(380px, 90vw); }\n:where(.kdrawer)[data-look=\"clean\"] { --kdrawer-width: min(420px, 94vw); }\n:where(.kdrawer)[data-look][data-width=\"wide\"] { --kdrawer-width: min(560px, 94vw); }\n.kdrawer__scrim { position: absolute; inset: 0; background: var(--aui-backdrop); animation: kdrawer-fade .2s var(--aui-ease) backwards; }\n.kdrawer__panel {\n  position: absolute; top: 0; right: 0; bottom: 0;\n  width: var(--kdrawer-width);\n  display: flex; flex-direction: column; gap: 12px;\n  padding: 16px; overflow: auto;\n  background: var(--aui-surface); color: var(--aui-ink);\n  border-left: 1px solid var(--aui-border);\n  box-shadow: -16px 0 40px -18px rgba(0, 0, 0, .5);\n  animation: kdrawer-slide .24s var(--aui-ease) backwards;\n}\n:where(.dark, [data-theme=\"dark\"]) .kdrawer__panel { box-shadow: -16px 0 40px -18px rgba(0, 0, 0, .72); }\n.kdrawer__head { display: flex; align-items: flex-start; gap: 12px; }\n.kdrawer__head-main { display: grid; gap: 3px; min-width: 0; flex: 1; }\n.kdrawer__title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.4; }\n.kdrawer__subtitle { margin: 0; font-size: 12px; line-height: 1.5; color: var(--aui-muted); }\n.kdrawer__close {\n  width: 36px; height: 36px; flex: 0 0 auto;\n  display: inline-flex; align-items: center; justify-content: center; margin-left: auto; padding: 0;\n  font-size: 16px; line-height: 1; color: var(--aui-muted);\n  background: transparent; border: 1px solid transparent; border-radius: var(--aui-radius-sm); cursor: pointer;\n}\n.kdrawer__close:hover { background: color-mix(in srgb, var(--aui-ink) 5%, transparent); color: var(--aui-ink); }\n.kdrawer__close:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.kdrawer__body { display: grid; gap: 12px; min-width: 0; font-size: 13px; line-height: 1.5; }\n.kdrawer__kv { display: grid; grid-template-columns: 88px 1fr; gap: 8px 12px; margin: 0; font-size: 13px; line-height: 1.5; }\n.kdrawer__kv dt { font-size: 12px; color: var(--aui-muted); }\n.kdrawer__kv dd { margin: 0; overflow-wrap: anywhere; }\n.kdrawer__footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--aui-muted); }\n@keyframes kdrawer-slide { from { transform: translateX(16px); opacity: 0; } to { transform: translateX(0); opacity: 1; } }\n@keyframes kdrawer-fade { from { opacity: 0; } to { opacity: 1; } }\n\n/* ============================================================\n   ui-pgn · 分页（移植 pagination.tsx）\n   ============================================================ */\n.ui-pgn {\n  --pgn-h: 32px;\n  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px;\n  min-width: 0; font-size: 13.5px; line-height: 20px; font-variant-numeric: tabular-nums;\n  color: var(--aui-muted); white-space: nowrap;\n}\n.ui-pgn__info { display: flex; align-items: center; gap: 16px; min-width: 0; }\n.ui-pgn__range { color: var(--aui-ink); }\n.ui-pgn__of { color: var(--aui-muted); }\n.ui-pgn__pages { display: flex; align-items: center; gap: 4px; margin: 0 0 0 auto; padding: 0; list-style: none; }\n.ui-pgn__pages > li { display: flex; }\n.ui-pgn__num, .ui-pgn__step {\n  display: inline-grid; place-items: center; height: var(--pgn-h); margin: 0; padding: 0;\n  border: 0; border-radius: calc(var(--aui-radius) - 2px);\n  background: none; font: inherit; color: var(--aui-ink); cursor: pointer; user-select: none;\n  transition: background-color 120ms ease, color 120ms ease;\n}\n.ui-pgn__num { min-width: max(var(--pgn-h), 32px); padding: 0 8px; }\n.ui-pgn__step { width: var(--pgn-h); border: 1px solid var(--aui-border); background: var(--aui-surface); box-shadow: 0 1px 2px rgba(0, 0, 0, .06); color: var(--aui-muted); }\n.ui-pgn__step > svg { width: 16px; height: 16px; display: block; }\n.ui-pgn__num:hover:not([aria-disabled]) { background: color-mix(in srgb, var(--aui-ink) 7%, transparent); }\n.ui-pgn__step:hover:not([aria-disabled]) { color: var(--aui-ink); }\n.ui-pgn__num[aria-current=\"page\"], .ui-pgn__num[aria-current=\"page\"]:hover {\n  background: color-mix(in srgb, var(--aui-ink) 10%, transparent); font-weight: 500; cursor: default;\n}\n.ui-pgn__step[aria-disabled] { opacity: .45; box-shadow: none; cursor: default; }\n.ui-pgn__num:focus-visible, .ui-pgn__step:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-pgn__gap { display: grid; place-items: center; min-width: 20px; height: var(--pgn-h); color: var(--aui-placeholder); user-select: none; }\n@media (max-width: 640px) { .ui-pgn__num, .ui-pgn__gap { display: none; } }\n\n/* ============================================================\n   ui-est · 空态（移植 empty-state.tsx）\n   ============================================================ */\n.ui-est {\n  display: flex; flex-direction: column; align-items: center;\n  min-width: 0; padding: 48px 24px 52px;\n  border: 1px dashed var(--aui-border-strong);\n  border-radius: calc(var(--aui-radius) + 4px);\n  background: color-mix(in srgb, var(--aui-ink) 2%, transparent);\n  font-size: 14px; line-height: 21px; letter-spacing: -0.01em; text-align: center;\n}\n.ui-est[data-bare] { padding: 24px 0; border: 0; background: none; }\n.ui-est__icon {\n  display: grid; place-items: center; flex: none;\n  width: 44px; height: 44px;\n  border: 1px solid var(--aui-border); border-radius: 12px;\n  background: var(--aui-surface); box-shadow: 0 1px 2px rgba(0, 0, 0, .06);\n  color: var(--aui-muted);\n}\n.ui-est__icon > svg { display: block; width: 20px; height: 20px; }\n.ui-est__title { max-width: 100%; margin: 0; font-weight: 500; color: var(--aui-ink); overflow-wrap: anywhere; }\n.ui-est__icon + .ui-est__title { margin-top: 16px; }\n.ui-est__text { max-width: 430px; margin: 4px 0 0; font-size: 13.5px; line-height: 20px; color: var(--aui-muted); text-wrap: balance; overflow-wrap: anywhere; }\n.ui-est__action { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 20px; }\n@media (max-width: 560px) { .ui-est:not([data-bare]) { padding: 36px 18px 40px; } }\n\n/* ============================================================\n   ui-spn / ui-skl · 加载（移植 spinner.tsx / skeleton.tsx）\n   ============================================================ */\n.ui-spn { display: inline-block; flex: none; vertical-align: middle; animation: ui-spn-turn 750ms linear infinite; }\n@keyframes ui-spn-turn { to { rotate: 360deg; } }\n.ui-skl {\n  position: relative; display: block; flex: none; max-width: 100%; overflow: hidden;\n  border-radius: var(--aui-radius-sm);\n  background: color-mix(in srgb, var(--aui-ink) 8%, transparent);\n}\n.ui-skl::after {\n  content: \"\"; position: absolute; inset: 0;\n  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--aui-surface) 80%, transparent), transparent);\n  translate: -100% 0;\n  animation: ui-skl-sweep 1.6s var(--aui-ease) infinite;\n}\n@keyframes ui-skl-sweep { 60%, 100% { translate: 100% 0; } }\n.ui-skl-loading { animation: ui-skl-in 300ms ease 150ms both; }\n@keyframes ui-skl-in { from { opacity: 0; } }\n\n/* ============================================================\n   ui-seg · 分段控件（移植 segmented-control.tsx，pill 由 JS 定位）\n   ============================================================ */\n.ui-seg {\n  --seg-h: 30px; --seg-px: 12px; --seg-fs: 13.5px; --seg-pad: 3px;\n  --seg-r: calc(var(--aui-radius) + 1px);\n  display: inline-flex; max-width: 100%; min-width: 0; vertical-align: middle;\n  padding: var(--seg-pad);\n  border-radius: var(--seg-r);\n  background: var(--aui-subtle);\n  font-size: var(--seg-fs); line-height: 1; color: var(--aui-muted);\n}\n.ui-seg[data-size=\"sm\"] { --seg-h: 26px; --seg-px: 10px; --seg-fs: 12.5px; --seg-pad: 2px; --seg-r: calc(var(--aui-radius) - 1px); }\n.ui-seg__track { position: relative; display: flex; min-width: 0; }\n.ui-seg__opt {\n  position: relative; z-index: 1;\n  display: flex; flex: none; align-items: center; justify-content: center; gap: 6px;\n  height: var(--seg-h); padding: 0 var(--seg-px); margin: 0;\n  border: 0; border-radius: calc(var(--seg-r) - var(--seg-pad));\n  background: none; font: inherit; color: inherit; white-space: nowrap; cursor: pointer;\n  transition: color 200ms ease;\n}\n.ui-seg__opt[data-active] { color: var(--aui-ink); }\n.ui-seg__opt:not([data-active]):hover { color: color-mix(in srgb, var(--aui-ink) 70%, transparent); }\n.ui-seg__opt:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: -2px; }\n.ui-seg__label { display: grid; justify-items: center; }\n.ui-seg__text { grid-area: 1 / 1; font-weight: 500; transition: opacity 200ms ease; }\n.ui-seg__text-bold { font-weight: 600; opacity: 0; }\n.ui-seg__opt[data-active] .ui-seg__text { opacity: 0; }\n.ui-seg__opt[data-active] .ui-seg__text-bold { opacity: 1; }\n.ui-seg__count {\n  display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 5px;\n  border-radius: 9px; background: color-mix(in srgb, var(--aui-ink) 7%, transparent);\n  font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;\n}\n.ui-seg__pill {\n  position: absolute; top: 0; bottom: 0; left: 0; width: 0; z-index: 0;\n  border-radius: calc(var(--seg-r) - var(--seg-pad));\n  background: var(--aui-surface);\n  box-shadow: 0 0 0 .5px rgba(0, 0, 0, .08), 0 1px 2px rgba(0, 0, 0, .08), 0 2px 8px -2px rgba(0, 0, 0, .06);\n  opacity: 0; pointer-events: none;\n  transition: left 320ms var(--aui-ease), width 320ms var(--aui-ease), opacity 160ms ease;\n}\n:where(.dark, [data-theme=\"dark\"]) .ui-seg__pill { background: color-mix(in srgb, var(--aui-surface) 70%, #3a3a40); box-shadow: 0 0 0 1px rgba(255, 255, 255, .06), 0 1px 2px rgba(0, 0, 0, .4); }\n\n/* ============================================================\n   ui-tcl · 工具调用卡（移植 tool-call-card.tsx：折叠头 + 代码块 + 错误条）\n   ============================================================ */\n.ui-tcl {\n  --tcl-tile: color-mix(in srgb, var(--aui-ink) 5%, var(--aui-surface));\n  --tcl-code: color-mix(in srgb, var(--aui-ink) 3%, var(--aui-surface));\n  position: relative; min-width: 0;\n  border-radius: calc(var(--aui-radius-lg) - 2px);\n  background: var(--aui-surface);\n  box-shadow: inset 0 0 0 1px var(--aui-border), 0 1px 2px rgba(0, 0, 0, .04);\n  color: var(--aui-muted); font-size: 13.5px; line-height: 1.4;\n}\n.ui-tcl__head {\n  display: flex; align-items: center; gap: 10px; width: 100%;\n  min-height: 44px; padding: 8px 10px 8px 9px; margin: 0;\n  border: 0; border-radius: calc(var(--aui-radius-lg) - 2px);\n  background: none; font: inherit; color: inherit; text-align: start; cursor: pointer;\n  transition: background-color 160ms ease;\n}\n.ui-tcl[data-open] .ui-tcl__head { border-radius: calc(var(--aui-radius-lg) - 2px) calc(var(--aui-radius-lg) - 2px) 0 0; }\n.ui-tcl__head:hover { background: color-mix(in srgb, var(--aui-ink) 3%, transparent); }\n.ui-tcl__head:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-tcl__icon {\n  display: grid; place-items: center; flex: none; width: 26px; height: 26px;\n  border-radius: 7px; background: var(--tcl-tile);\n  box-shadow: inset 0 0 0 1px var(--aui-border); color: var(--aui-ink);\n}\n.ui-tcl__icon > svg { width: 14px; height: 14px; }\n.ui-tcl__main { display: flex; align-items: baseline; gap: 8px; flex: 1; min-width: 0; }\n.ui-tcl__name { flex: 0 1 auto; max-width: 55%; overflow: hidden; color: var(--aui-ink); font-family: var(--aui-font-mono); font-size: 12.5px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }\n.ui-tcl__summary { flex: 1 1 0; min-width: 0; overflow: hidden; color: var(--aui-muted); text-overflow: ellipsis; white-space: nowrap; }\n.ui-tcl__status { display: inline-flex; align-items: center; gap: 6px; flex: none; color: var(--aui-muted); font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }\n.ui-tcl[data-status=\"error\"] .ui-tcl__status { color: var(--aui-danger); }\n.ui-tcl__chevron { flex: none; width: 14px; height: 14px; color: var(--aui-muted); transition: transform 360ms var(--aui-ease); }\n.ui-tcl[data-open] > .ui-tcl__head .ui-tcl__chevron { transform: rotate(180deg); }\n.ui-tcl__body { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 380ms var(--aui-ease), opacity 240ms ease; }\n.ui-tcl[data-open] > .ui-tcl__body { grid-template-rows: 1fr; opacity: 1; }\n.ui-tcl__clip { min-height: 0; overflow: hidden; }\n.ui-tcl__sections { display: grid; gap: 12px; padding: 12px; border-top: 1px solid var(--aui-border); }\n.ui-tcl__section { display: grid; gap: 6px; min-width: 0; }\n.ui-tcl__section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 24px; }\n.ui-tcl__label { color: var(--aui-muted); font-size: 12px; font-weight: 500; }\n.ui-tcl__copy {\n  display: grid; place-items: center; width: 24px; height: 24px; padding: 0;\n  border: 0; border-radius: calc(var(--aui-radius-sm) - 1px);\n  background: none; color: var(--aui-muted); cursor: pointer;\n  transition: background-color 160ms ease, color 160ms ease;\n}\n.ui-tcl__copy:hover { background: color-mix(in srgb, var(--aui-ink) 5%, transparent); color: var(--aui-ink); }\n.ui-tcl__copy:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n.ui-tcl__copy svg { width: 14px; height: 14px; }\n.ui-tcl__copy[data-copied] { color: var(--aui-success); }\n.ui-tcl__code {\n  position: relative; margin: 0; padding: 10px 12px; overflow: hidden;\n  border-radius: calc(var(--aui-radius-sm) + 1px);\n  background: var(--tcl-code);\n  box-shadow: inset 0 0 0 1px var(--aui-border);\n  color: var(--aui-muted); font-family: var(--aui-font-mono); font-size: 12px; line-height: 1.6;\n  white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2;\n}\n.ui-tcl__code[data-scroll] { max-height: 260px; overflow-y: auto; overscroll-behavior: contain; }\n.ui-tcl__t-key { color: var(--aui-ink); }\n.ui-tcl__t-str { color: #0b8576; }\n.ui-tcl__t-num { color: var(--aui-warning); }\n.ui-tcl__t-lit { color: var(--aui-purple); }\n:where(.dark, [data-theme=\"dark\"]) .ui-tcl__t-str { color: #4fc3b4; }\n.ui-tcl__error {\n  display: flex; align-items: flex-start; gap: 8px;\n  padding: 9px 10px 9px 11px;\n  border-radius: calc(var(--aui-radius-sm) + 1px);\n  background: color-mix(in srgb, var(--aui-red) 6%, transparent);\n  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--aui-red) 16%, transparent);\n}\n.ui-tcl__error-text { flex: 1; min-width: 0; margin: 0; white-space: pre-line; color: var(--aui-danger); font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }\n\n/* ============================================================\n   应用自绘件：数据表 / 统计卡 / 图表 / 时间线 / 警示条 / toast\n   ============================================================ */\n/* 数据表（对齐 kpanel 语言：面板内外框由 kshell 给） */\n.aui-tablewrap { min-width: 0; overflow-x: auto; border: 1px solid var(--aui-border); border-radius: var(--aui-radius); background: var(--aui-surface); }\n.aui-table { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 20px; }\n.aui-table th {\n  padding: 8px 12px; text-align: start; font-size: 12px; font-weight: 500; color: var(--aui-muted);\n  background: color-mix(in srgb, var(--aui-ink) 3%, var(--aui-surface));\n  border-bottom: 1px solid var(--aui-border); white-space: nowrap;\n}\n.aui-table td { padding: 9px 12px; border-bottom: 1px solid var(--aui-border); vertical-align: middle; }\n.aui-table tbody tr:last-child td { border-bottom: 0; }\n.aui-table tbody tr { transition: background-color 120ms ease; }\n.aui-table tbody tr[data-click] { cursor: pointer; }\n.aui-table tbody tr[data-click]:hover { background: color-mix(in srgb, var(--aui-ink) 3%, transparent); }\n.aui-table .num { font-variant-numeric: tabular-nums; white-space: nowrap; }\n.aui-table .mono { font-family: var(--aui-font-mono); font-size: 12px; }\n.aui-table .cell-main { display: grid; gap: 1px; min-width: 0; }\n.aui-table .cell-title { font-weight: 500; color: var(--aui-ink); }\n.aui-table .cell-sub { font-size: 12px; color: var(--aui-muted); max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.aui-table .cell-ops { display: flex; align-items: center; gap: 4px; flex-wrap: nowrap; }\n.aui-table .warn { color: var(--aui-warning); font-weight: 500; }\n.aui-table .danger { color: var(--aui-danger); }\n\n/* 统计卡（ui-crd 托盘语言 + 大数字） */\n.stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; }\n.stat__label { font-size: 12px; color: var(--aui-muted); display: flex; align-items: center; gap: 6px; }\n.stat__value { font-size: 24px; line-height: 1.2; font-weight: 600; letter-spacing: -0.02em; color: var(--aui-ink); font-variant-numeric: tabular-nums; }\n.stat__value[data-tone=\"warning\"] { color: var(--aui-warning); }\n.stat__value[data-tone=\"danger\"] { color: var(--aui-danger); }\n.stat__sub { font-size: 12px; color: var(--aui-muted); font-variant-numeric: tabular-nums; }\n.stat__sub .up { color: var(--aui-success); font-weight: 500; }\n.stat__sub .down { color: var(--aui-danger); font-weight: 500; }\n\n/* 图表容器 */\n.chart-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }\n@media (max-width: 900px) { .chart-grid { grid-template-columns: 1fr; } }\n.chart-svg { display: block; width: 100%; height: auto; }\n.chart-legend { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--aui-muted); }\n.chart-legend .key { display: inline-flex; align-items: center; gap: 5px; }\n.chart-legend .swatch { width: 8px; height: 8px; border-radius: 2px; flex: none; }\n.chart-tip { font-size: 12px; color: var(--aui-muted); min-height: 18px; font-variant-numeric: tabular-nums; }\n\n/* 健康列表 / 最近异常列表 */\n.rowlist { display: grid; gap: 0; border: 1px solid var(--aui-border); border-radius: var(--aui-radius); overflow: hidden; }\n.rowlist__row {\n  display: flex; align-items: center; gap: 10px; width: 100%;\n  padding: 9px 12px; border: 0; border-bottom: 1px solid var(--aui-border);\n  background: var(--aui-surface); font: inherit; font-size: 13px; color: var(--aui-ink);\n  text-align: start; cursor: pointer; transition: background-color 120ms ease;\n}\n.rowlist__row:last-child { border-bottom: 0; }\n.rowlist__row:hover { background: color-mix(in srgb, var(--aui-ink) 3%, transparent); }\n.rowlist__row:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: -2px; }\n.rowlist__main { flex: 1; min-width: 0; display: grid; gap: 1px; }\n.rowlist__title { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.rowlist__sub { font-size: 12px; color: var(--aui-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }\n.rowlist__meta { flex: none; display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--aui-muted); font-variant-numeric: tabular-nums; }\n\n/* 处理链路时间线 */\n.timeline { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }\n.timeline__item { position: relative; display: flex; gap: 10px; padding: 0 0 14px; }\n.timeline__item:last-child { padding-bottom: 0; }\n.timeline__item::before { content: \"\"; position: absolute; left: 5px; top: 14px; bottom: 0; width: 2px; background: var(--aui-border); }\n.timeline__item:last-child::before { display: none; }\n.timeline__dot { position: relative; z-index: 1; flex: none; width: 12px; height: 12px; margin-top: 4px; border-radius: 50%; background: var(--aui-success); box-shadow: 0 0 0 3px var(--aui-success-soft); }\n.timeline__item[data-state=\"fail\"] .timeline__dot { background: var(--aui-danger); box-shadow: 0 0 0 3px var(--aui-danger-soft); }\n.timeline__item[data-state=\"skip\"] .timeline__dot { background: color-mix(in srgb, var(--aui-ink) 25%, transparent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--aui-ink) 6%, transparent); }\n.timeline__item[data-state=\"info\"] .timeline__dot { background: var(--aui-info); box-shadow: 0 0 0 3px var(--aui-info-soft); }\n.timeline__main { flex: 1; min-width: 0; display: grid; gap: 2px; }\n.timeline__title { display: flex; align-items: baseline; gap: 8px; font-size: 13px; font-weight: 500; color: var(--aui-ink); }\n.timeline__item[data-state=\"fail\"] .timeline__title { color: var(--aui-danger); }\n.timeline__ms { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--aui-muted); font-variant-numeric: tabular-nums; }\n.timeline__note { font-size: 12px; line-height: 1.5; color: var(--aui-muted); overflow-wrap: anywhere; }\n.timeline__item[data-state=\"fail\"] .timeline__note { color: var(--aui-danger); }\n\n/* 警示条 */\n.aui-banner {\n  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;\n  padding: 9px 12px;\n  border-radius: var(--aui-radius);\n  background: var(--aui-warning-soft);\n  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--aui-warning) 25%, transparent);\n  color: var(--aui-warning); font-size: 13px;\n}\n.aui-banner[data-tone=\"danger\"] { background: var(--aui-danger-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--aui-danger) 25%, transparent); color: var(--aui-danger); }\n.aui-banner[data-tone=\"info\"] { background: var(--aui-info-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--aui-info) 25%, transparent); color: var(--aui-info); }\n.aui-banner__text { flex: 1; min-width: 200px; }\n.aui-banner b { font-weight: 600; }\n\n/* 进度条（异步 op 轮询） */\n.aui-progress { display: grid; gap: 6px; }\n.aui-progress__track { height: 6px; border-radius: 999px; background: color-mix(in srgb, var(--aui-ink) 8%, transparent); overflow: hidden; }\n.aui-progress__bar { height: 100%; width: 0; border-radius: inherit; background: var(--aui-info); transition: width 300ms var(--aui-ease); }\n.aui-progress__meta { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--aui-muted); font-variant-numeric: tabular-nums; }\n\n/* 结果卡（试调用 / 重试终态） */\n.aui-result { display: grid; gap: 4px; padding: 10px 12px; border-radius: var(--aui-radius); font-size: 13px; }\n.aui-result[data-tone=\"success\"] { background: var(--aui-success-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--aui-success) 25%, transparent); color: var(--aui-success); }\n.aui-result[data-tone=\"danger\"] { background: var(--aui-danger-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--aui-danger) 25%, transparent); color: var(--aui-danger); }\n.aui-result[data-tone=\"warning\"] { background: var(--aui-warning-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--aui-warning) 25%, transparent); color: var(--aui-warning); }\n.aui-result__title { font-weight: 600; display: flex; align-items: center; gap: 6px; }\n.aui-result__sub { font-size: 12px; opacity: .85; font-variant-numeric: tabular-nums; }\n\n/* 键值行编辑（参数映射 / 字段映射 / 请求头 / env） */\n.kvrows { display: grid; gap: 6px; }\n.kvrows__row { display: grid; grid-template-columns: 1fr 1fr auto; gap: 6px; align-items: center; }\n.kvrows__row[data-cols=\"4\"] { grid-template-columns: 1fr 96px 1fr auto; }\n.kvrows__row[data-cols=\"5\"] { grid-template-columns: 1fr 92px 88px 1fr auto; }\n.kvrows__del { flex: none; }\n@media (max-width: 640px) {\n  .kvrows__row, .kvrows__row[data-cols=\"4\"], .kvrows__row[data-cols=\"5\"] { grid-template-columns: 1fr 1fr auto; }\n}\n\n/* 表单分组标题 */\n.form-section { display: grid; gap: 10px; }\n.form-section__title { margin: 0; padding-top: 4px; font-size: 12px; font-weight: 600; letter-spacing: .03em; color: var(--aui-muted); }\n.form-grid { display: grid; gap: 12px; }\n.form-grid[data-cols=\"2\"] { grid-template-columns: 1fr 1fr; }\n@media (max-width: 520px) { .form-grid[data-cols=\"2\"] { grid-template-columns: 1fr; } }\n\n/* toast */\n.toast-layer { position: fixed; right: 16px; bottom: 16px; z-index: 1200; display: grid; gap: 8px; justify-items: end; pointer-events: none; }\n.toast {\n  display: flex; align-items: center; gap: 8px;\n  max-width: min(360px, 86vw); padding: 10px 14px;\n  border-radius: var(--aui-radius-lg);\n  background: var(--aui-surface); color: var(--aui-ink);\n  box-shadow: var(--aui-shadow-popover);\n  font-size: 13px; line-height: 1.45; pointer-events: auto;\n  animation: toast-in 260ms var(--aui-ease) both;\n}\n.toast[data-leaving] { animation: toast-out 200ms ease-in both; }\n.toast__icon { flex: none; display: grid; place-items: center; width: 16px; height: 16px; }\n.toast__icon svg { width: 16px; height: 16px; display: block; }\n.toast[data-tone=\"success\"] .toast__icon { color: var(--aui-success); }\n.toast[data-tone=\"danger\"] .toast__icon { color: var(--aui-danger); }\n.toast[data-tone=\"warning\"] .toast__icon { color: var(--aui-warning); }\n.toast[data-tone=\"info\"] .toast__icon { color: var(--aui-info); }\n@keyframes toast-in { from { opacity: 0; transform: translateY(8px) scale(.97); } }\n@keyframes toast-out { to { opacity: 0; transform: translateY(6px) scale(.98); } }\n\n/* 杂项 */\n.mono { font-family: var(--aui-font-mono); font-size: 12px; overflow-wrap: anywhere; }\n.muted { color: var(--aui-muted); }\n.nowrap { white-space: nowrap; }\n.spacer { flex: 1; }\n.linklike { border: 0; background: none; padding: 0; margin: 0; font: inherit; font-size: 12.5px; color: var(--aui-info); cursor: pointer; text-align: start; }\n.linklike:hover { text-decoration: underline; }\n.linklike:focus-visible { outline: 2px solid var(--aui-focus); outline-offset: 2px; }\n\n/* ---------- 动效降级 ---------- */\n@media (prefers-reduced-motion: reduce) {\n  *, *::before, *::after {\n    animation-duration: .01ms !important;\n    animation-delay: 0ms !important;\n    animation-iteration-count: 1 !important;\n    transition-duration: .01ms !important;\n  }\n  .ui-spn { animation-duration: 2400ms !important; animation-iteration-count: infinite !important; }\n  .ui-skl::after { display: none; }\n  .ui-bdg__dot[data-live]::after { animation: none !important; opacity: 0; }\n}";
/* ======== 20-i18n.js ======== */
/* ============================================================
   v2.1 平台能力层 — i18n 词典（zh/en 全键）+ 时区清单（§14.3）
   键名约定 "<视图>.<区块>.<键>"；缺键回落 zh；
   时区选择器值 = IANA id；Windows 名→IANA 映射仅作兜底（缺失回落 UTC）
   持久化：localStorage ai-connector.locale / .tz（org/theme 由 app.js 写）
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 时区清单（功能稿 §14.3 常用 14 项 + 兜底映射） ---------- */
  window.TZLIST = [
    { iana: 'Asia/Shanghai', win: 'China Standard Time', zh: '中国标准时间', en: 'China Standard Time' },
    { iana: 'Asia/Tokyo', win: 'Japan Standard Time', zh: '日本标准时间', en: 'Japan Standard Time' },
    { iana: 'Asia/Seoul', win: 'Korea Standard Time', zh: '韩国标准时间', en: 'Korea Standard Time' },
    { iana: 'Asia/Singapore', win: 'Singapore Standard Time', zh: '新加坡标准时间', en: 'Singapore Standard Time' },
    { iana: 'Asia/Kolkata', win: 'India Standard Time', zh: '印度标准时间', en: 'India Standard Time' },
    { iana: 'Etc/UTC', win: 'UTC', zh: '协调世界时', en: 'UTC' },
    { iana: 'Europe/London', win: 'GMT Standard Time', zh: '格林尼治标准时间', en: 'GMT Standard Time' },
    { iana: 'Europe/Berlin', win: 'W. Europe Standard Time', zh: '西欧标准时间', en: 'W. Europe Standard Time' },
    { iana: 'America/New_York', win: 'Eastern Standard Time', zh: '美国东部标准时间', en: 'Eastern Standard Time' },
    { iana: 'America/Chicago', win: 'Central Standard Time', zh: '美国中部标准时间', en: 'Central Standard Time' },
    { iana: 'America/Denver', win: 'Mountain Standard Time', zh: '美国山地标准时间', en: 'Mountain Standard Time' },
    { iana: 'America/Los_Angeles', win: 'Pacific Standard Time', zh: '美国太平洋标准时间', en: 'Pacific Standard Time' },
    { iana: 'America/Anchorage', win: 'Alaskan Standard Time', zh: '阿拉斯加标准时间', en: 'Alaskan Standard Time' },
    { iana: 'Pacific/Honolulu', win: 'Hawaiian Standard Time', zh: '夏威夷标准时间', en: 'Hawaiian Standard Time' }
  ];
  /* Windows 时区名 → IANA（仅兜底：宿主给不出 IANA id 或旧数据含 Windows 名；缺失回落 Etc/UTC 并 warn） */
  window.TZMAP = {};
  window.TZLIST.forEach(function (z) { window.TZMAP[z.win] = z.iana; });
  window.tzResolve = function (nameOrId) {
    if (!nameOrId) return 'Etc/UTC';
    if (window.TZLIST.some(function (z) { return z.iana === nameOrId; })) return nameOrId;
    if (window.TZMAP[nameOrId]) return window.TZMAP[nameOrId];
    try { console.warn('[ai-connector] 时区映射缺失，回落 UTC：', nameOrId); } catch (e) {}
    return 'Etc/UTC';
  };

  /* ---------- 取词：缺键回落 zh；支持 {name} 插值 ---------- */
  window.t = function (key, params) {
    var loc = (window.CTX && window.CTX().locale) || 'zh';
    var dict = window.I18N[loc] || window.I18N.zh;
    var s = dict[key];
    if (s == null) s = window.I18N.zh[key];
    if (s == null) { try { console.warn('[i18n] 缺键：', key); } catch (e) {} return key; }
    if (params) Object.keys(params).forEach(function (k) { s = s.split('{' + k + '}').join(String(params[k])); });
    return s;
  };

  /* ============================================================
     window.I18N 词典（zh / en 全键，键集一致）
     ============================================================ */
  var zh = {
    /* 通用 */
    'common.ok': '知道了', 'common.cancel': '取消', 'common.close': '关闭', 'common.save': '保存',
    'common.delete': '删除', 'common.edit': '编辑', 'common.refresh': '刷新', 'common.test': '连接测试',
    'common.trial': '试调用', 'common.viewLogs': '查看日志', 'common.enable': '启用', 'common.copy': '复制',
    'common.copied': '已复制到剪贴板', 'common.copyFail': '复制失败，请手动选择文本复制', 'common.loading': '加载中',
    'common.detail': '详情', 'common.delRow': '删除此行', 'common.addRow': '添加一行', 'common.skipped': '跳过',
    'common.allStates': '全部状态', 'common.asOf': '统计截至 {time}（{tz}）',
    'common.st.success': '成功', 'common.st.fail': '失败', 'common.st.rejected': '已拒绝', 'common.st.pending': '待处理',
    'common.st.processing': '处理中', 'common.st.resolved': '已解决', 'common.st.ignored': '已忽略',
    'common.state': '状态', 'common.state.enabled': '启用', 'common.state.disabled': '停用',
    'common.state.normal': '正常', 'common.state.abnormal': '异常', 'common.type': '类型',
    'common.rel.now': '刚刚', 'common.rel.min': '{n} 分钟前', 'common.rel.hour': '{n} 小时前', 'common.rel.day': '{n} 天前',
    'common.auth.none': '无认证', 'common.auth.bearer': 'Bearer Token', 'common.auth.apikey': 'API Key',
    'common.auth.basic': 'Basic', 'common.auth.oauth2': 'OAuth2',
    'common.lv.high': '高', 'common.lv.mid': '中', 'common.lv.low': '低',
    'test.cat': '{cat} · 耗时 {cost}ms',
    /* 顶栏 */
    'knav.brandSub': '第三方系统统一接入平台', 'knav.org': '组织', 'knav.lang': '语言',
    'knav.langZh': '中文', 'knav.langEn': 'English', 'knav.tz': '时区',
    'knav.viewsLabel': '视图导航', 'knav.userTitle': 'admin · 管理员（示例身份，只读）',
    'theme.light': '浅色', 'theme.dark': '深色', 'theme.system': '跟随系统', 'theme.title': '切换主题（浅色 / 深色 / 跟随系统）',
    /* 导航 */
    'nav.overview': '运行总览', 'nav.api': 'API 配置', 'nav.mcp': 'MCP 配置',
    'nav.logs': '调用日志', 'nav.exceptions': '异常与告警', 'nav.settings': '设置',
    /* P1 */
    'p1.title': '运行总览', 'p1.subtitle': '{org} · 今日运行态势与异常入口',
    'p1.banner.open': '当前 {n} 条未解决异常', 'p1.banner.high': '（高危 {n} 条）', 'p1.banner.latest': '最新：',
    'p1.banner.view': '查看异常', 'p1.banner.unbound': '{n} 个启用的采集任务尚未绑定宿主定时，不会按计划触发',
    'p1.banner.goBind': '去绑定',
    'p1.card.total': '今日调用总量', 'p1.card.vsYesterday': '较昨日同时段（{n}）',
    'p1.card.rate': '成功率', 'p1.card.rateSub': '成功 {ok} · 失败 {fail} · 已拒绝 {rej}',
    'p1.card.dur': '平均耗时', 'p1.card.durSub': '仅统计 {n} 次成功调用',
    'p1.card.pending': '待处理异常', 'p1.card.pendingSub': '今日新增 {today} · 处理中 {proc}',
    'p1.card.enabled': '启用接入', 'p1.card.enabledSub': 'API {api} · MCP {mcp} · 未绑定任务 {unbound}',
    'p1.trend.title': '调用趋势', 'p1.trend.sub': '成功 / 失败 / 已拒绝 三系列堆叠',
    'p1.trend.24h': '今日 24h', 'p1.trend.7d': '近 7 天', 'p1.trend.aria24h': '今日每小时调用趋势（按所选时区分桶）',
    'p1.trend.aria7d': '近 7 天调用趋势（按所选时区分桶）',
    'p1.legend.ok': '成功', 'p1.legend.fail': '失败', 'p1.legend.rej': '已拒绝', 'p1.legend.total': '总量',
    'p1.tip.hover': '悬停柱形查看每小时明细', 'p1.tip.hover7d': '悬停柱形查看每日明细',
    'p1.donut.title': '类型占比', 'p1.donut.sub': 'API 连接器 vs MCP 工具', 'p1.donut.center': '今日调用',
    'p1.health.title': '连接器健康', 'p1.health.sub': '存在未解决异常的连接器置顶 · 点击查看详情',
    'p1.health.emptyTitle': '本组织暂无连接器数据', 'p1.health.emptyText': '切换组织或先在 API / MCP 配置中新增',
    'p1.recent.title': '最近未解决异常', 'p1.recent.sub': '按最近发生时间排序', 'p1.recent.all': '全部异常',
    'p1.recent.emptyTitle': '暂无未解决异常', 'p1.recent.emptyText': '所有连接器运行良好',
    'p1.footer.total': '今日总量 {total} = 成功 {ok} + 失败 {fail} + 已拒绝 {rej} · 成功率 {rate}% · 平均耗时 {dur}ms',
    /* P2 / P3 共用 */
    'p2.title': 'API 配置', 'p2.subtitle': 'REST API 连接器 · 认证 / 端点 / 字段映射 / 写入策略',
    'p2.flow': '流程：新建 → 连接测试 → 配置端点 → dry_run 验证 → 启用 · 数据与命令通道共用同一配置',
    'p2.tab.connectors': '连接器', 'p2.tab.tasks': '采集任务', 'p2.newBtn': '新建 API',
    'p2.searchPh': '搜索名称 / 描述 / 地址', 'p2.allAuth': '全部认证', 'p2.emptyTitle': '没有匹配的连接器',
    'p2.emptyText': '调整筛选条件，或新建一个{kind}连接器', 'p2.neverTested': '未测试',
    'p2.testOk': '通过 {cost}ms', 'p2.col.conn': '连接器', 'p2.col.auth': '认证', 'p2.col.trans': '传输',
    'p2.col.addr': '地址 / 命令', 'p2.col.endpoints': '端点', 'p2.col.tools': '工具',
    'p2.col.today': '今日调用', 'p2.col.lastTest': '最近测试', 'p2.col.ops': '操作',
    'p2.f.keyword': '关键词', 'p2.f.status': '状态', 'p2.f.auth': '认证方式', 'p3.f.trans': '传输方式',
    'p2.panelTitle': '{kind} 连接器', 'p2.panelSub': '点击行查看详情 · 新建默认停用，测试通过后再启用',
    'p2.foot': '共 {total} 个 · 启用 {on} 个 · 今日调用合计 {today} 次',
    'p3.title': 'MCP 配置', 'p3.subtitle': 'MCP Server · stdio / SSE / Streamable HTTP · 工具发现与映射',
    'p3.flow': '流程：新建 → 连接测试 → 发现工具 → 勾选映射 → dry_run 验证 → 启用 · 失效工具标红，取消勾选后不再暴露',
    'p3.newBtn': '新建 MCP', 'p3.allTrans': '全部传输', 'p3.panelTitle': '{kind} 连接器',
    'p3.panelSub': '点击行查看详情 · 新建默认停用，测试通过后再启用',
    'p3.trans': '传输', 'p3.trans.stdio': 'stdio', 'p3.trans.sse': 'SSE', 'p3.trans.http': 'Streamable HTTP',
    'p3.mapped': '已映射', 'p3.unmapped': '未映射', 'p3.invalid': '失效', 'p3.mapBtn': '映射',
    'p3.protocol': '协议 {v}',
    /* 采集任务 */
    'task.title': '采集任务 · {kind}', 'task.sub': '调度由宿主 schedule_create 承载 · 未绑定的启用任务不会触发',
    'task.new': '新建任务', 'task.emptyTitle': '暂无{kind}采集任务', 'task.emptyText': '新建任务后按调度自动采集数据',
    'task.col.name': '任务', 'task.col.conn': '连接器', 'task.col.sched': '调度', 'task.col.host': '宿主定时',
    'task.col.lastRun': '上次运行', 'task.col.ops': '操作', 'task.unbound': '未绑定',
    'task.bind': '绑定', 'task.edit': '编辑任务', 'task.del': '删除任务', 'task.runNow': '立即执行一次',
    'task.runTitle': '立即执行 · {name}', 'task.runDesc': 'call_id {cid} · 触发方式：定时投递（手动补跑）',
    'task.delTitle': '删除任务 {id}？', 'task.delDescBound': '该任务已绑定宿主定时 {sid}，删除后请在宿主用 schedule_delete 清理孤儿定时。',
    'task.delDescFree': '任务未绑定宿主定时，删除无孤儿风险。',
    'task.newTitle': '新建{kind}采集任务', 'task.newDesc': '创建后需把 host_schedule_request 交给宿主 schedule_create，回填 ScheduleId 后才会按计划触发。',
    'task.editTitle': '编辑任务 · {id}', 'task.create': '创建', 'task.f.name': '任务名称', 'task.f.namePh': '如：CRM 客户每日同步',
    'task.f.conn': '连接器', 'task.f.endpoint': '端点', 'task.f.tool': '工具',
    'task.foot': '共 {total} 个任务 · 启用未绑定 {unbound} 个',
    'sched.section': '调度（{tz}）', 'sched.type': '调度类型', 'sched.daily': '每天', 'sched.weekly': '每周',
    'sched.every': '固定间隔', 'sched.time': '触发时刻', 'sched.wd': '星期', 'sched.sec': '间隔（秒）',
    'sched.secHint': '最小 30 秒', 'sched.cronHint': '标准 5 段 cron',
    'sched.mon': '周一', 'sched.tue': '周二', 'sched.wed': '周三', 'sched.thu': '周四',
    'sched.fri': '周五', 'sched.sat': '周六', 'sched.sun': '周日',
    'sched.txtDaily': '每天 {time}', 'sched.txtWeekly': '每周 {days} {time}', 'sched.txtEvery': '每 {n} 秒', 'sched.txtCron': 'cron {expr}',
    /* 连接器抽屉 */
    'drawer.auth': '认证', 'drawer.command': '命令', 'drawer.policy': '超时 / 重试', 'drawer.sessionTimeout': '会话超时',
    'drawer.retriesN': '{n} 次', 'drawer.today': '今日调用', 'drawer.todayVal': '{n} 次 · 成功率 {rate}%',
    'drawer.lastTest': '最近测试', 'drawer.testOk': '通过 · {cost}ms · {time}', 'drawer.testFail': '失败（{cat}）· {time}',
    'drawer.neverTested': '未测试', 'drawer.openExceptions': '{n} 条未解决异常', 'drawer.viewExceptions': '查看',
    'drawer.epCol': '端点', 'drawer.writeCol': '写入', 'drawer.endpoints': '端点（{n}）', 'drawer.addEndpoint': '新增端点',
    'drawer.noEndpoints': '暂无端点', 'drawer.tools': '工具（勾选 {on} / {total}）', 'drawer.refreshTools': '发现 / 刷新工具',
    'drawer.noTools': '尚未发现工具', 'drawer.noToolsHint': '先通过连接测试，再点击「发现 / 刷新工具」',
    /* 试调用 / 重试运行框 */
    'run.trialTitle': '试调用 · {name}', 'run.trialDesc': 'call_start 秒回 call_id，随后轮询 call_status 至终态。',
    'run.dryLabel': 'dry_run 试跑', 'run.dryDesc': '走完解析 / 映射 / 校验，但不写入目标表',
    'run.start': '发起调用', 'run.trialTarget': '试调用 · {target}', 'run.callId': 'call_id {cid}',
    'run.done': '调用完成', 'run.doneSub': '耗时 {dur}ms{write}',
    'run.dryNoWrite': ' · dry_run 未写入数据', 'run.wrote': ' · 写入 {n} 行 → {table}', 'run.noTable': ' · 未配置写入',
    'run.rejected': '调用被拒绝', 'run.rejectedSub': '连接器停用，未发起实际请求',
    'run.failed': '调用失败{code}', 'run.unknown': '未知错误', 'run.pollFail': '轮询失败',
    'run.viewLog': '查看日志 {id}', 'run.viewTicket': '查看工单 {id}',
    /* 绑定引导 */
    'guide.title': '绑定宿主定时 · {id}', 'guide.desc': '面板不直接创建宿主定时。请复制以下请求，在宿主会话调用 schedule_create，拿到 ScheduleId 后回填。',
    'guide.summary': '在宿主会话中按此 arguments 调用', 'guide.pending': '待宿主执行', 'guide.args': 'arguments（JSON）',
    'guide.hint': '提示：宿主不可达时，可先复制提示词「{prompt}」稍后处理。', 'guide.copyReq': '复制请求',
    'guide.simulate': '模拟宿主回填（演示）', 'guide.copied': 'host_schedule_request 已复制', 'guide.backfilled': '已回填 ScheduleId：{sid}',
    /* 弹窗：API */
    'dlg.api.newTitle': '新建 API 连接器', 'dlg.api.newDesc': '新建默认停用：请先通过连接测试，配置端点并 dry_run 验证后再启用。',
    'dlg.api.editTitle': '编辑 API 连接器 · {name}', 'dlg.api.name': '连接器名称', 'dlg.api.namePh': '如：CRM 客户系统',
    'dlg.api.url': 'Base URL', 'dlg.api.desc': '描述', 'dlg.api.descPh': '用途说明（可选）',
    'dlg.api.authTitle': '认证', 'dlg.api.authType': '认证方式', 'dlg.api.secretHint': '留空 = 不修改已存密钥',
    'dlg.api.token': 'Token', 'dlg.api.keyName': 'Key 名称', 'dlg.api.keyValue': 'Key 值',
    'dlg.api.injHeader': '注入 Header', 'dlg.api.injQuery': '注入 Query', 'dlg.api.injPos': '注入位置',
    'dlg.api.username': '用户名', 'dlg.api.password': '密码', 'dlg.api.tokenUrl': 'Token URL',
    'dlg.api.clientId': 'Client ID', 'dlg.api.clientSecret': 'Client Secret',
    'dlg.api.policyTitle': '调用策略', 'dlg.api.timeout': '超时（ms）', 'dlg.api.timeoutHint': '1,000 – 120,000',
    'dlg.api.retries': '失败自动重试', 'dlg.api.retriesHint': '仅连接失败 / 超时重试', 'dlg.api.strategy': '重试策略',
    'dlg.api.create': '创建（默认停用）',
    'dlg.retries': '{n} 次', 'strat.fixed': '固定间隔', 'strat.exp': '指数退避',
    /* 弹窗：MCP */
    'dlg.mcp.newTitle': '新建 MCP Server', 'dlg.mcp.newDesc': '新建默认停用：连接测试 → 发现工具 → 勾选并配置映射 → dry_run 验证后启用。',
    'dlg.mcp.editTitle': '编辑 MCP Server · {name}', 'dlg.mcp.name': 'Server 名称', 'dlg.mcp.namePh': '如：文件系统 Server',
    'dlg.mcp.transTitle': '传输方式', 'dlg.mcp.trans': '传输', 'dlg.mcp.command': '启动命令',
    'dlg.mcp.args': '命令参数', 'dlg.mcp.argsHint': '空格分隔', 'dlg.mcp.workdir': '工作目录',
    'dlg.mcp.url': 'Server URL', 'dlg.mcp.headers': '请求头', 'dlg.mcp.addHeader': '添加请求头',
    'dlg.mcp.headerName': 'Header 名', 'dlg.mcp.headerVal': '值',
    'dlg.mcp.envTitle': '环境变量', 'dlg.mcp.envHint': '密钥类变量保存后脱敏显示，留空 = 不修改',
    'dlg.mcp.addEnv': '添加环境变量', 'dlg.mcp.envName': '变量名', 'dlg.mcp.envVal': '值',
    'dlg.mcp.envPlain': '明文', 'dlg.mcp.envSecret': '密钥',
    /* 弹窗：端点 / 工具 / 写入配置 */
    'dlg.ep.newTitle': '新增端点 · {name}', 'dlg.ep.editTitle': '编辑端点 · {name}',
    'dlg.ep.name': '端点名称', 'dlg.ep.namePh': '如：获取订单列表', 'dlg.ep.method': '方法',
    'dlg.ep.path': '路径', 'dlg.ep.pathHint': '相对 Base URL，可含 {id} 路径参数',
    'dlg.ep.paramsTitle': '请求参数', 'dlg.ep.enable': '启用该端点', 'dlg.ep.enableDesc': '停用后调度与模型调用均不可选',
    'dlg.ep.save': '保存端点',
    'dlg.param.add': '添加参数', 'dlg.param.name': '参数名', 'dlg.param.def': '默认值 / 示例值',
    'dlg.tool.title': '工具映射 · {name}', 'dlg.tool.schemaTitle': '入参 Schema（发现于 {time}）',
    'dlg.tool.noSchema': '该工具无入参', 'dlg.tool.colParam': '参数', 'dlg.tool.colType': '类型',
    'dlg.tool.colReq': '必填', 'dlg.tool.colDesc': '说明', 'dlg.tool.pmapTitle': '参数映射',
    'dlg.tool.check': '勾选该工具', 'dlg.tool.checkDesc': '勾选后对模型与采集任务可见',
    'dlg.tool.invalid': '该工具已在服务端下线（映射失效），取消勾选或改用其他工具', 'dlg.tool.save': '保存映射',
    'dlg.pmap.add': '添加参数映射', 'dlg.pmap.fixed': '固定值', 'dlg.pmap.expr': '表达式', 'dlg.pmap.runtime': '运行时',
    'dlg.pmap.runtimePh': '运行时由模型提供', 'dlg.pmap.fixedPh': '固定值',
    'dlg.write.title': '数据写入', 'dlg.write.root': '响应根路径', 'dlg.write.rootPh': '$.data.list（留空 = 整个响应）',
    'dlg.write.rootHint': 'JSONPath，定位记录数组', 'dlg.write.table': '目标数据表', 'dlg.write.noTable': '不写入（仅调用）',
    'dlg.write.mode': '写入模式', 'dlg.write.insert': '追加插入 insert', 'dlg.write.upsert': '按主键更新 upsert',
    'dlg.write.matchKey': '匹配键', 'dlg.write.matchKeyHint': 'upsert 模式按此列判重',
    'dlg.write.maps': '字段映射', 'dlg.write.mapsHint': '源 JSONPath → 目标表列 · 必填列缺失将判为数据校验失败',
    'dlg.map.add': '添加字段映射', 'dlg.map.target': '目标列名', 'dlg.map.tStr': '字符串', 'dlg.map.tNum': '数字',
    'dlg.map.tDate': '日期时间', 'dlg.map.tBool': '布尔', 'dlg.map.req': '必填', 'dlg.map.opt': '可选',
    /* 弹窗：删除 / 启用确认 */
    'dlg.delConnTitle': '删除「{name}」？',
    'dlg.delConnDesc': '将级联删除 {eps} 个{what}、{tasks} 个采集任务。{boundNote}',
    'dlg.delConnBound': '其中 {n} 个任务已绑定宿主定时，删除后需手动清理孤儿定时。',
    'dlg.enableNoTestTitle': '尚未通过连接测试',
    'dlg.enableNoTestDesc': '「{name}」最近一次连接测试{last}，启用后调用可能持续失败。仍要启用吗？',
    'dlg.enableLastFail': '失败（{cat}）', 'dlg.enableNever': '尚未执行', 'dlg.enableAnyway': '仍要启用',
    /* P4 */
    'p4.title': '调用日志', 'p4.subtitle': '全量调用留痕 · 请求 / 响应 / 处理链路可回放',
    'p4.f.range': '时间范围', 'p4.f.type': '类型', 'p4.f.source': '来源', 'p4.f.status': '状态', 'p4.f.keyword': '关键词',
    'p4.range.today': '今天', 'p4.range.24h': '近 24 小时', 'p4.range.3d': '近 3 天', 'p4.range.7d': '近 7 天', 'p4.range.custom': '自定义起止',
    'p4.allTypes': '全部类型', 'p4.allSources': '全部来源', 'p4.searchPh': '搜索接口 / 摘要 / 日志 ID / call_id',
    'p4.export': '导出 CSV', 'p4.listTitle': '日志列表',
    'p4.statOk': '成功 {n}', 'p4.statFail': '失败 {n}', 'p4.statRej': '已拒绝 {n}',
    'p4.emptyTitle': '没有匹配的日志', 'p4.emptyText': '调整时间范围或筛选条件',
    'p4.col.time': '时间', 'p4.col.connIface': '连接器 / 接口', 'p4.col.type': '类型', 'p4.col.trigger': '触发',
    'p4.col.duration': '耗时', 'p4.col.rows': '写入', 'p4.col.status': '状态', 'p4.col.summary': '摘要',
    'p4.foot': '耗时 > 3,000ms 标橙 · 未配置写入的成功调用行数为 — · 日志保留 {logDays} 天 / 报文保留 {payloadDays} 天 · 时间列按 {tz} 渲染',
    'p4.drawerTitle': '调用详情', 'p4.logId': '日志 ID', 'p4.time': '时间', 'p4.conn': '连接器',
    'p4.iface': '接口 / 工具', 'p4.trigger': '触发方式', 'p4.status': '状态', 'p4.duration': '耗时',
    'p4.retries': '自动重试', 'p4.retriesN': '{n} 次', 'p4.rows': '写入行数',
    'p4.rowsN': '{n} 行', 'p4.rowsNone': '—（未配置写入）', 'p4.ticket': '关联工单',
    'p4.pipeline': '处理链路（6 环节）', 'p4.request': '请求', 'p4.reqHeaders': '请求头', 'p4.reqBody': '请求体',
    'p4.transportAddr': '传输地址', 'p4.response': '响应', 'p4.error': '错误', 'p4.respBody': '响应体',
    'p4.copyCallId': '复制 call_id', 'p4.callIdCopied': 'call_id 已复制', 'p4.viewTicket': '查看工单',
    'p4.exportDone': '导出完成', 'p4.exported': '已导出 {n} 条日志', 'p4.exportNote': 'CSV 时间列为 {tz}（原型模拟，不产生真实文件）',
    'p4.copyPath': '复制路径', 'p4.pathCopied': '导出路径已复制',
    /* P5 */
    'p5.title': '异常与告警', 'p5.subtitle': '失败自动开单 · 认领 → 处理 → 解决 / 忽略 · 规则驱动告警',
    'p5.lv.high': '高', 'p5.lv.mid': '中', 'p5.lv.low': '低',
    'p5.footRule': '认证失败 / 数据校验失败 / 写入失败不自动重试 · 连接失败 / 超时按连接器策略重试 · 解决与忽略必须填写备注',
    'p5.tab.tickets': '异常工单', 'p5.tab.rules': '告警规则',
    'p5.stPending': '待处理', 'p5.stProcessing': '处理中', 'p5.stResolvedToday': '今日已解决', 'p5.stIgnored': '已忽略',
    'p5.openDefault': '未解决（默认）', 'p5.allStatuses': '全部', 'p5.allCats': '全部分类', 'p5.allLevels': '全部级别',
    'p5.f.cat': '分类', 'p5.f.level': '级别',
    'p5.panelTitle': '异常工单', 'p5.panelSub': '30 分钟窗口同类失败聚合 · 按级别与最近发生排序',
    'p5.emptyTitle': '没有匹配的工单', 'p5.emptyText': '当前筛选条件下暂无异常',
    'p5.col.ticket': '工单', 'p5.col.cat': '分类', 'p5.col.level': '级别', 'p5.col.connIface': '连接器 / 接口',
    'p5.col.summary': '摘要', 'p5.col.count': '次数', 'p5.col.last': '最近发生', 'p5.col.assignee': '处理人',
    'p5.foot': '共 {total} 条 · 待处理 {pending} · 处理中 {processing} · 今日已解决 {resolved} · 已忽略 {ignored}',
    'p5.ticketId': '工单 ID', 'p5.catLevel': '分类 / 级别', 'p5.firstLast': '首次 / 最近', 'p5.count': '聚合次数',
    'p5.countVal': '{n} 次（30 分钟窗口同类聚合）', 'p5.assignee': '处理人', 'p5.noteCol': '处理备注',
    'p5.errorDetail': '错误详情', 'p5.errorFull': '完整错误与判定', 'p5.related': '关联日志（最近 {n} 条）',
    'p5.retries': '重试记录', 'p5.history': '处理历史',
    'p5.claim': '认领', 'p5.retry': '重试', 'p5.resolve': '标记解决', 'p5.ignore': '忽略',
    'p5.ignoreConfirm': '确认忽略', 'p5.reopen': '重新打开',
    'p5.retryTitle': '异常重试 · {iface}', 'p5.retryDesc': 'call_id {cid}{allow}',
    'p5.retryAllowed': ' · 已临时放行停用连接器', 'p5.resolveAfterRetry': '标记解决',
    'p5.disabledTitle': '连接器已停用', 'p5.disabledDesc': '「{name}」当前停用。重试将临时放行本次调用（不影响停用状态），是否继续？',
    'p5.allowAndRetry': '临时放行并重试',
    'p5.noteLabel': '处理备注', 'p5.noteHint': '解决 / 忽略必须填写备注，便于追溯',
    'p5.notePhResolve': '如：已更新 Bearer Token，重试验证通过', 'p5.notePhIgnore': '如：第三方沙箱限流，属已知可接受失败',
    'p5.ruleNew': '新建规则', 'p5.ruleNewTitle': '新建告警规则', 'p5.ruleEditTitle': '编辑规则 · {name}',
    'p5.ruleName': '规则名称', 'p5.ruleNamePh': '如：全局失败率告警', 'p5.metric': '指标',
    'p5.mRate': '失败率', 'p5.mExceptions': '异常数', 'p5.mTimeouts': '超时数',
    'p5.window': '统计窗口（分钟）', 'p5.threshold': '阈值', 'p5.thresholdHint': '失败率为 %，异常/超时为个数',
    'p5.extra': '附加条件', 'p5.extraPh': '如：且调用量 ≥ 10', 'p5.scope': '作用范围', 'p5.scopeHint': '不勾选 = 全部连接器',
    'p5.scopeAll': '全部连接器', 'p5.channels': '通知渠道', 'p5.chPanel': '面板与命令提示', 'p5.chDefault': '默认',
    'p5.chEmail': '邮件', 'p5.phase2': '二期', 'p5.emailWebhookPhase2': '邮件 / Webhook 二期',
    'p5.silence': '静默期（分钟）', 'p5.silenceHint': '同规则告警去重窗口', 'p5.silenceShort': '静默 {n} 分钟',
    'p5.ruleSave': '保存规则', 'p5.ruleEnable': '启用规则',
    'p5.ruleDesc': '{win} 分钟内 {metric} ≥ {thr}{unit}{extra}', 'p5.unitCount': ' 个',
    'p5.scope': '作用范围', 'p5.colon': '：',
    'p5.ruleDelTitle': '删除规则「{name}」？', 'p5.ruleDelDesc': '删除后不再产生该规则的告警事件，历史事件保留。',
    'p5.eventsTitle': '最近告警事件', 'p5.eventsSub': '静默期内同规则事件去重 · 点击查看关联工单',
    'p5.eventsEmpty': '暂无告警事件', 'p5.viewTicketBtn': '查看工单',
    /* P6 */
    'p6.title': '设置', 'p6.subtitle': '组织管理 · 插件默认值 · 数据保留 · 存储位置 · 版本信息',
    'p6.foot': 'M10 AI Connector v{version} · {tools} 个 MCP 工具 · 时区 {tz} · 设置即时写入 meta.db（原型为会话存储模拟）',
    'p6.days': '{n} 天',
    'p6.org.title': '组织管理（v2.1）', 'p6.org.desc': '组织为连接器 / 任务 / 日志 / 工单 / 规则的归属维度 · org_default 为默认组织',
    'p6.org.new': '+ 新增组织', 'p6.org.newTitle': '新增组织', 'p6.org.editTitle': '编辑组织 · {name}',
    'p6.org.f.name': '组织名称', 'p6.org.f.namePh': '如：子公司（示例）', 'p6.org.f.slugHint': '唯一小写标识（小写字母 / 数字 / 连字符），创建后不可改',
    'p6.org.f.enable': '启用组织', 'p6.org.f.enableDesc': '停用后本组织数据不再展示与调度（不删除）',
    'p6.org.defaultTag': '默认组织', 'p6.org.current': '当前', 'p6.org.createdAt': '创建于 {time}',
    'p6.org.connCount': '{n} 个连接器', 'p6.org.lockHint': '默认组织不可停用 / 删除',
    'p6.org.disable': '停用', 'p6.org.enable': '启用',
    'p6.org.disableTitle': '停用组织「{name}」？',
    'p6.org.disableWarn': '该组织 {conn} 个连接器与 {tasks} 个采集任务的展示与调度提示将停摆，数据不删除。',
    'p6.org.disableNote': '停用后可随时重新启用；如需彻底清理请先删除其下数据（仅空组织可删组织）。',
    'p6.org.disableBtn': '确认停用',
    'p6.org.delTitle': '删除组织（仅空组织）', 'p6.org.delBlocked': '非空组织不可删除：含 {conn} 个连接器、{logs} 条日志',
    'p6.org.delConfirmTitle': '删除组织「{name}」？', 'p6.org.delConfirmDesc': '仅空组织可删除；删除后不可恢复。',
    'p6.org.foot': '共 {n} 个组织 · 切换组织后全部视图按所选组织过滤',
    'p6.def.title': '插件默认值', 'p6.def.desc': '新建连接器时预填，已有连接器不受影响（插件级，不随组织）',
    'p6.def.timeout': 'API 超时（ms）', 'p6.def.timeoutHint': '1,000 – 120,000 · 仅作用于新建连接器',
    'p6.def.apiRetries': 'API 失败重试', 'p6.def.apiStrategy': 'API 重试策略', 'p6.def.mcpRetries': 'MCP 失败重试',
    'p6.def.testCap': '连接测试上限', 'p6.def.readonly': '固定，只读', 'p6.def.save': '保存默认值',
    'p6.retention.title': '数据保留策略', 'p6.retention.desc': '每日 03:00 自动清理过期数据',
    'p6.retention.logs': '日志保留', 'p6.retention.payload': '报文保留',
    'p6.retention.lastClean': '上次清理 {time} · 清理过期记录 {n} 条', 'p6.retention.save': '保存保留策略',
    'p6.tbl.title': '目标数据表（data.db）', 'p6.tbl.desc': '写入目标表清单与新建；删除仅限空表',
    'p6.tbl.new': '+ 新建表', 'p6.tbl.rows': '{n} 行', 'p6.tbl.del': '删除表',
    'p6.tbl.delTitle': '删除表「{name}」？', 'p6.tbl.delDesc': '仅空表可删；非空表请先清空数据或保留。',
    'p6.tbl.newTitle': '新建目标表', 'p6.tbl.f.name': '表名（标识符）', 'p6.tbl.f.colsHint': '列名 + 类型；可选勾选主键',
    'p6.tbl.matchKey': '匹配键（可选）', 'p6.tbl.col.name': '列名', 'p6.tbl.col.type': '类型', 'p6.tbl.col.pk': '主键',
    'p6.ch.title': '通知渠道（v0.2.0）', 'p6.ch.desc': '告警触发时按规则 channels 分发；密钥只存本机 meta.db',
    'p6.ch.new': '+ 新建渠道', 'p6.ch.webhook': 'Webhook', 'p6.ch.smtp': 'SMTP 邮件',
    'p6.ch.test': '发送测试', 'p6.ch.outbox': '发送记录（失败可重试）', 'p6.ch.retry': '重试',
    'p6.ch.status.sent': '已发送', 'p6.ch.status.failed': '失败', 'p6.ch.status.pending': '待发送',
    'p6.recon.title': '宿主定时对账', 'p6.recon.desc': '无面板直连通道：由模型在会话执行 schedule_list 后调用 schedule_reconcile 对账；发现绑定丢失将生成待处理工单',
    'p6.recon.btn': '生成对账指引', 'p6.recon.prompt': '请调用宿主 schedule_list 获取全部 ScheduleId，然后调用 mcp__ai_connector__schedule_reconcile，arguments 传 { host_schedules: [ScheduleId 清单], generate_ticket: true }，并把对账结果向我汇报。',
    'p6.path.title': '元数据位置', 'p6.path.desc': '本机存储路径（只读）', 'p6.path.exports': '导出目录 exports',
    'p6.path.copy': '复制路径',
    'p6.about.title': '关于 M10 AI Connector', 'p6.about.desc': '第三方系统统一接入插件',
    'p6.about.version': '版本', 'p6.about.tools': 'MCP 工具', 'p6.about.toolsVal': '{n} 个（同源白名单，面板与命令通道共用）',
    'p6.about.base': '构建基座', 'p6.about.baseVal': '基于 DeepSeek Harness 构建',
    'p6.about.ui': '界面规范', 'p6.about.uiVal': 'KevinUI · affectUI 组件语言移植（静态原型）',
    'p6.about.demo': '数据持久化于本机 SQLite（meta.db 配置与留痕 / data.db 业务数据），操作即写即存；卸载插件不删除数据。支持多组织 / 中英双语 / 多时区。',
    'p6.about.reset': '重置演示数据', 'p6.about.resetTitle': '重置演示数据？',
    'p6.about.resetDesc': '将清空本会话内的全部改动（连接器 / 任务 / 工单 / 日志增量），恢复到初始种子数据（含两组织示例）。',
    /* 校验错误 */
    'err.apiName': '请填写名称', 'err.apiUrl': 'Base URL 须以 http(s):// 开头', 'err.apiTimeout': '超时须在 1,000 – 120,000ms 之间',
    'err.mcpCmd': 'stdio 须填写启动命令', 'err.epName': '请填写端点名称', 'err.epPath': '路径必填，且以 / 开头',
    'err.taskName': '请填写任务名称', 'err.ruleName': '请填写规则名称', 'err.noteRequired': '请填写处理备注',
    'err.orgName': '请填写组织名称', 'err.orgSlug': 'slug 须为 2–32 位小写字母 / 数字 / 连字符，字母开头',
    'err.orgSlugDup': 'slug 已存在（唯一）',
    /* toast */
    'toast.refreshed': '已刷新 · 数据截至 {time}', 'toast.saved': '已保存',
    'toast.apiSaved': '连接器已保存', 'toast.apiCreated': '已创建（默认停用）· 请先连接测试',
    'toast.mcpCreated': '已创建（默认停用）· 请先连接测试', 'toast.epSaved': '端点已保存', 'toast.mapSaved': '工具映射已保存',
    'toast.testOk': '连接测试通过 · {cost}ms{extra}', 'toast.testFailTitle': '连接测试失败 · {name}',
    'toast.noEndpoints': '该连接器暂无启用的端点', 'toast.noTools': '该连接器暂无勾选且有效的工具',
    'toast.connOn': '「{name}」已启用', 'toast.connOff': '「{name}」已停用 · 后续调用将被拒绝',
    'toast.delEnabledFirst': '启用中的连接器须先停用再删除',
    'toast.connDeleted': '已删除 · 端点/映射 {eps} · 任务 {tasks}{orphan}', 'toast.orphan': '孤儿定时 {list} 待清理',
    'toast.taskCreated': '任务已创建 · 待绑定宿主定时', 'toast.taskOn': '任务已启用',
    'toast.taskOnUnbound': '任务已启用（尚未绑定宿主定时，不会触发）', 'toast.taskOff': '任务已停用',
    'toast.taskDel': '任务已删除', 'toast.taskDelBound': '任务已删除 · 请清理宿主定时 {sid}',
    'toast.toolsFound': '已发现 {n} 个工具 · {time}', 'toast.toolChecked': '{name} {state}',
    'toast.checkedOn': '已勾选', 'toast.checkedOff': '已取消勾选',
    'toast.resolved': '工单已标记解决', 'toast.ignored': '工单已忽略', 'toast.claimed': '已认领 · 处理人：管理员',
    'toast.reopened': '工单已重新打开', 'toast.levelChanged': '级别已调整为「{level}」',
    'toast.ruleSaved': '规则已保存', 'toast.ruleDeleted': '规则已删除', 'toast.ruleOn': '规则已启用', 'toast.ruleOff': '规则已停用',
    'toast.defaultsSaved': '默认值已保存 · 对新建连接器生效', 'toast.retentionSaved': '保留策略已保存 · 下次凌晨清理生效',
    'toast.orgSaved': '组织已保存', 'toast.orgOn': '组织「{name}」已启用', 'toast.orgOff': '组织「{name}」已停用 · 展示与调度提示停摆（数据保留）',
    'toast.orgDeleted': '组织已删除', 'toast.orgDefaultLocked': '默认组织不可停用 / 删除',
    'toast.orgSwitched': '已切换到组织「{org}」· 全视图已按该组织过滤', 'toast.userReadonly': '示例身份（只读）：admin · 管理员',
    'toast.scriptError': '脚本错误：{msg}',
    /* ── v0.3.0 三期（§15：配额 / 审计 / 遗留收尾）── */
    'p1.quota.day': '每日', 'p1.quota.hour': '每小时',
    'p1.quota.title': '配额：{window}窗口 {used}/{limit} · {time} 重置', 'p1.quota.badge': '{used}/{limit}',
    'p4.tab.logs': '调用日志', 'p4.tab.audit': '审计',
    'p4.audit.f.source': '来源', 'p4.audit.f.object': '对象类型', 'p4.audit.f.action': '动作', 'p4.audit.f.all': '全部',
    'p4.audit.col.time': '时间', 'p4.audit.col.actor': '操作者', 'p4.audit.col.object': '对象', 'p4.audit.col.action': '动作',
    'p4.audit.col.summary': '摘要', 'p4.audit.col.source': '来源',
    'p4.audit.src.panel': '面板', 'p4.audit.src.command': '命令', 'p4.audit.src.tool': '工具',
    'p4.audit.emptyTitle': '没有匹配的审计记录', 'p4.audit.emptyText': '调整筛选条件，或先执行配置变更类操作',
    'p4.audit.drawerTitle': '审计详情', 'p4.audit.diff': '变更要点（前 → 后）', 'p4.audit.diffNone': '（无结构化变更记录）',
    'p4.audit.exportTitle': '审计导出完成', 'p4.audit.exported': '已导出 {n} 条审计记录',
    'p4.audit.retainNote': '审计保留 {days} 天',
    'dlg.api.quotaTitle': '配额限流', 'dlg.api.quotaEnable': '启用配额限流',
    'dlg.api.quotaEnableDesc': '超限调用记「已拒绝 · 配额超限」，不计入失败告警',
    'dlg.api.quotaLimit': '窗口内上限（0=不限）', 'dlg.api.quotaWindow': '窗口',
    'dlg.write.schemaMismatch': 'Schema 不匹配策略', 'dlg.write.schemaAuto': '自动加列', 'dlg.write.schemaError': '报错',
    'dlg.write.schemaHint': '缺列时自动 ALTER TABLE 加列（默认），或报错不落库',
    'p6.ch.encryption': '加密', 'p6.ch.enc.none': '无（明文 25/587）', 'p6.ch.enc.starttls': 'STARTTLS（587 显式升级）', 'p6.ch.enc.tls': 'TLS（465 隐式）',
    'p6.ch.authMethod': '认证方式', 'p6.ch.auth.plain': 'AUTH PLAIN', 'p6.ch.auth.login': 'AUTH LOGIN', 'p6.ch.auth.none': '匿名（无认证）',
    'p6.ch.delTitle': '删除渠道', 'p6.ch.delWarn': '该渠道尚有 {n} 条未投递（等待/失败）记录，删除后将标记失败且不可再投',
    'p6.ch.delWarnNone': '该渠道当前无未投递记录。',
    'p6.quota.title': '调用配额（组织级）', 'p6.quota.desc': '组织内全部连接器合计的每日上限（§15.1；默认关闭）',
    'p6.quota.enable': '启用组织级每日上限', 'p6.quota.limit': '每日上限（0=不限）',
    'p6.quota.note': '连接器级配额在 API/MCP 配置的连接器编辑「配额」分组单独设置；超限调用记「已拒绝 · 配额超限」，不计入失败告警',
    'p6.quota.save': '保存配额',
    'p6.def.webhookRetries': 'Webhook 重试次数', 'p6.def.webhookBackoff': 'Webhook 退避策略',
    'p6.def.backoffFixed': '固定', 'p6.def.backoffExp': '指数（1s→2s→4s）',
    'p6.def.outboxSent': '渠道记录保留（已发送）', 'p6.def.outboxFailed': '渠道记录保留（未投递）',
    'p6.audit.title': '操作审计', 'p6.audit.desc': '配置变更类事件留痕（§15.2）',
    'p6.audit.retention': '审计保留天数', 'p6.audit.retentionNote': '合规留痕，调低前请确认合规要求',
    'p6.audit.recent': '最近 5 条审计', 'p6.audit.viewAll': '查看全部',
    'toast.quotaSaved': '配额策略已保存', 'toast.auditSaved': '审计与渠道保留策略已保存'
  };

  var en = {
    'common.ok': 'OK', 'common.cancel': 'Cancel', 'common.close': 'Close', 'common.save': 'Save',
    'common.delete': 'Delete', 'common.edit': 'Edit', 'common.refresh': 'Refresh', 'common.test': 'Test connection',
    'common.trial': 'Trial call', 'common.viewLogs': 'View logs', 'common.enable': 'Enable', 'common.copy': 'Copy',
    'common.copied': 'Copied to clipboard', 'common.copyFail': 'Copy failed, please copy manually', 'common.loading': 'Loading',
    'common.detail': 'Details', 'common.delRow': 'Remove row', 'common.addRow': 'Add row', 'common.skipped': 'Skipped',
    'common.allStates': 'All states', 'common.asOf': 'As of {time} ({tz})',
    'common.st.success': 'Success', 'common.st.fail': 'Failed', 'common.st.rejected': 'Rejected', 'common.st.pending': 'Pending',
    'common.st.processing': 'Processing', 'common.st.resolved': 'Resolved', 'common.st.ignored': 'Ignored',
    'common.state': 'State', 'common.state.enabled': 'Enabled', 'common.state.disabled': 'Disabled',
    'common.state.normal': 'Normal', 'common.state.abnormal': 'Abnormal', 'common.type': 'Type',
    'common.rel.now': 'just now', 'common.rel.min': '{n} min ago', 'common.rel.hour': '{n} h ago', 'common.rel.day': '{n} d ago',
    'common.auth.none': 'None', 'common.auth.bearer': 'Bearer Token', 'common.auth.apikey': 'API Key',
    'common.auth.basic': 'Basic', 'common.auth.oauth2': 'OAuth2',
    'common.lv.high': 'High', 'common.lv.mid': 'Mid', 'common.lv.low': 'Low',
    'test.cat': '{cat} · {cost}ms',
    'knav.brandSub': 'Unified integration platform for third-party systems', 'knav.org': 'Organization', 'knav.lang': 'Language',
    'knav.langZh': '中文', 'knav.langEn': 'English', 'knav.tz': 'Time zone',
    'knav.viewsLabel': 'Views', 'knav.userTitle': 'admin · Administrator (demo identity, read-only)',
    'theme.light': 'Light', 'theme.dark': 'Dark', 'theme.system': 'Follow system', 'theme.title': 'Switch theme (light / dark / follow system)',
    'nav.overview': 'Overview', 'nav.api': 'API Config', 'nav.mcp': 'MCP Config',
    'nav.logs': 'Call Logs', 'nav.exceptions': 'Exceptions & Alerts', 'nav.settings': 'Settings',
    'p1.title': 'Overview', 'p1.subtitle': '{org} · today at a glance and exception entry points',
    'p1.banner.open': '{n} unresolved exception(s)', 'p1.banner.high': ' ({n} high)', 'p1.banner.latest': 'Latest: ',
    'p1.banner.view': 'View exceptions', 'p1.banner.unbound': '{n} enabled task(s) not bound to a host schedule and will not trigger',
    'p1.banner.goBind': 'Bind now',
    'p1.card.total': "Today's calls", 'p1.card.vsYesterday': 'vs. yesterday same time ({n})',
    'p1.card.rate': 'Success rate', 'p1.card.rateSub': 'OK {ok} · Failed {fail} · Rejected {rej}',
    'p1.card.dur': 'Avg duration', 'p1.card.durSub': 'successful calls only ({n})',
    'p1.card.pending': 'Pending exceptions', 'p1.card.pendingSub': '{today} new today · {proc} processing',
    'p1.card.enabled': 'Active connections', 'p1.card.enabledSub': 'API {api} · MCP {mcp} · unbound tasks {unbound}',
    'p1.trend.title': 'Call trend', 'p1.trend.sub': 'Stacked OK / Failed / Rejected series',
    'p1.trend.24h': 'Today 24h', 'p1.trend.7d': 'Last 7 days', 'p1.trend.aria24h': 'Hourly call trend today (bucketed in selected time zone)',
    'p1.trend.aria7d': 'Call trend last 7 days (bucketed in selected time zone)',
    'p1.legend.ok': 'OK', 'p1.legend.fail': 'Failed', 'p1.legend.rej': 'Rejected', 'p1.legend.total': 'Total',
    'p1.tip.hover': 'Hover a bar for hourly details', 'p1.tip.hover7d': 'Hover a bar for daily details',
    'p1.donut.title': 'By type', 'p1.donut.sub': 'API connectors vs MCP tools', 'p1.donut.center': "today's calls",
    'p1.health.title': 'Connector health', 'p1.health.sub': 'Connectors with unresolved exceptions first · click for details',
    'p1.health.emptyTitle': 'No connector data in this organization', 'p1.health.emptyText': 'Switch organization or add one in API / MCP Config',
    'p1.recent.title': 'Recent unresolved exceptions', 'p1.recent.sub': 'Sorted by latest occurrence', 'p1.recent.all': 'All exceptions',
    'p1.recent.emptyTitle': 'No unresolved exceptions', 'p1.recent.emptyText': 'All connectors are healthy',
    'p1.footer.total': "Today {total} = OK {ok} + Failed {fail} + Rejected {rej} · success rate {rate}% · avg {dur}ms",
    'p2.title': 'API Config', 'p2.subtitle': 'REST API connectors · auth / endpoints / field mapping / write policy',
    'p2.flow': 'Flow: create → test → configure endpoints → dry_run → enable · data and command channels share one config',
    'p2.tab.connectors': 'Connectors', 'p2.tab.tasks': 'Tasks', 'p2.newBtn': 'New API',
    'p2.searchPh': 'Search name / description / address', 'p2.allAuth': 'All auth types', 'p2.emptyTitle': 'No matching connectors',
    'p2.emptyText': 'Adjust filters or create a {kind} connector', 'p2.neverTested': 'Untested',
    'p2.testOk': 'Passed {cost}ms', 'p2.col.conn': 'Connector', 'p2.col.auth': 'Auth', 'p2.col.trans': 'Transport',
    'p2.col.addr': 'Address / command', 'p2.col.endpoints': 'Endpoints', 'p2.col.tools': 'Tools',
    'p2.col.today': "Today's calls", 'p2.col.lastTest': 'Last test', 'p2.col.ops': 'Actions',
    'p2.f.keyword': 'Keyword', 'p2.f.status': 'Status', 'p2.f.auth': 'Auth type', 'p3.f.trans': 'Transport',
    'p2.panelTitle': '{kind} connectors', 'p2.panelSub': 'Click a row for details · new ones are disabled until tested',
    'p2.foot': '{total} total · {on} enabled · {today} calls today',
    'p3.title': 'MCP Config', 'p3.subtitle': 'MCP Servers · stdio / SSE / Streamable HTTP · tool discovery & mapping',
    'p3.flow': 'Flow: create → test → discover tools → check & map → dry_run → enable · invalid tools turn red',
    'p3.newBtn': 'New MCP', 'p3.allTrans': 'All transports', 'p3.panelTitle': '{kind} connectors',
    'p3.panelSub': 'Click a row for details · new ones are disabled until tested',
    'p3.trans': 'Transport', 'p3.trans.stdio': 'stdio', 'p3.trans.sse': 'SSE', 'p3.trans.http': 'Streamable HTTP',
    'p3.mapped': 'Mapped', 'p3.unmapped': 'Unmapped', 'p3.invalid': 'Invalid', 'p3.mapBtn': 'Map',
    'p3.protocol': 'protocol {v}',
    'task.title': 'Tasks · {kind}', 'task.sub': 'Schedules are hosted via schedule_create · enabled unbound tasks never trigger',
    'task.new': 'New task', 'task.emptyTitle': 'No {kind} tasks yet', 'task.emptyText': 'Create a task to collect on schedule',
    'task.col.name': 'Task', 'task.col.conn': 'Connector', 'task.col.sched': 'Schedule', 'task.col.host': 'Host schedule',
    'task.col.lastRun': 'Last run', 'task.col.ops': 'Actions', 'task.unbound': 'Unbound',
    'task.bind': 'Bind', 'task.edit': 'Edit task', 'task.del': 'Delete task', 'task.runNow': 'Run once now',
    'task.runTitle': 'Run now · {name}', 'task.runDesc': 'call_id {cid} · trigger: scheduled delivery (manual catch-up)',
    'task.delTitle': 'Delete task {id}?', 'task.delDescBound': 'This task is bound to host schedule {sid}; clean up the orphan schedule via schedule_delete afterwards.',
    'task.delDescFree': 'Task has no host schedule binding; no orphan risk.',
    'task.newTitle': 'New {kind} task', 'task.newDesc': 'After creation, pass host_schedule_request to schedule_create in the host session and backfill the ScheduleId.',
    'task.editTitle': 'Edit task · {id}', 'task.create': 'Create', 'task.f.name': 'Task name', 'task.f.namePh': 'e.g. CRM daily sync',
    'task.f.conn': 'Connector', 'task.f.endpoint': 'Endpoint', 'task.f.tool': 'Tool',
    'task.foot': '{total} tasks · {unbound} enabled unbound',
    'sched.section': 'Schedule ({tz})', 'sched.type': 'Schedule type', 'sched.daily': 'Daily', 'sched.weekly': 'Weekly',
    'sched.every': 'Fixed interval', 'sched.time': 'Trigger time', 'sched.wd': 'Weekdays', 'sched.sec': 'Interval (seconds)',
    'sched.secHint': 'Minimum 30 seconds', 'sched.cronHint': 'Standard 5-field cron',
    'sched.mon': 'Mon', 'sched.tue': 'Tue', 'sched.wed': 'Wed', 'sched.thu': 'Thu',
    'sched.fri': 'Fri', 'sched.sat': 'Sat', 'sched.sun': 'Sun',
    'sched.txtDaily': 'Daily at {time}', 'sched.txtWeekly': 'Weekly {days} {time}', 'sched.txtEvery': 'every {n}s', 'sched.txtCron': 'cron {expr}',
    'drawer.auth': 'Auth', 'drawer.command': 'Command', 'drawer.policy': 'Timeout / retries', 'drawer.sessionTimeout': 'Session timeout',
    'drawer.retriesN': '{n} retries', 'drawer.today': "Today's calls", 'drawer.todayVal': '{n} calls · {rate}% success',
    'drawer.lastTest': 'Last test', 'drawer.testOk': 'Passed · {cost}ms · {time}', 'drawer.testFail': 'Failed ({cat}) · {time}',
    'drawer.neverTested': 'Never tested', 'drawer.openExceptions': '{n} unresolved exception(s)', 'drawer.viewExceptions': 'View',
    'drawer.epCol': 'Endpoint', 'drawer.writeCol': 'Write', 'drawer.endpoints': 'Endpoints ({n})', 'drawer.addEndpoint': 'Add endpoint',
    'drawer.noEndpoints': 'No endpoints', 'drawer.tools': 'Tools ({on} / {total} checked)', 'drawer.refreshTools': 'Discover / refresh tools',
    'drawer.noTools': 'No tools discovered', 'drawer.noToolsHint': 'Run the connection test first, then discover tools',
    'run.trialTitle': 'Trial call · {name}', 'run.trialDesc': 'call_start returns a call_id immediately; poll call_status until final state.',
    'run.dryLabel': 'dry_run', 'run.dryDesc': 'Runs parse / mapping / validation without writing to the target table',
    'run.start': 'Start call', 'run.trialTarget': 'Trial call · {target}', 'run.callId': 'call_id {cid}',
    'run.done': 'Call completed', 'run.doneSub': '{dur}ms{write}',
    'run.dryNoWrite': ' · dry_run, nothing written', 'run.wrote': ' · wrote {n} rows → {table}', 'run.noTable': ' · no write configured',
    'run.rejected': 'Call rejected', 'run.rejectedSub': 'Connector disabled, no request sent',
    'run.failed': 'Call failed{code}', 'run.unknown': 'Unknown error', 'run.pollFail': 'Polling failed',
    'run.viewLog': 'View log {id}', 'run.viewTicket': 'View ticket {id}',
    'guide.title': 'Bind host schedule · {id}', 'guide.desc': 'The panel does not create host schedules. Copy the request below, call schedule_create in the host session, then backfill the ScheduleId.',
    'guide.summary': 'Call with these arguments in the host session', 'guide.pending': 'Awaiting host', 'guide.args': 'arguments (JSON)',
    'guide.hint': 'Tip: if the host is unreachable, copy the prompt "{prompt}" for later.', 'guide.copyReq': 'Copy request',
    'guide.simulate': 'Simulate host backfill (demo)', 'guide.copied': 'host_schedule_request copied', 'guide.backfilled': 'ScheduleId backfilled: {sid}',
    'dlg.api.newTitle': 'New API connector', 'dlg.api.newDesc': 'New connectors start disabled: pass the connection test, configure endpoints and verify with dry_run before enabling.',
    'dlg.api.editTitle': 'Edit API connector · {name}', 'dlg.api.name': 'Connector name', 'dlg.api.namePh': 'e.g. CRM system',
    'dlg.api.url': 'Base URL', 'dlg.api.desc': 'Description', 'dlg.api.descPh': 'What it is used for (optional)',
    'dlg.api.authTitle': 'Authentication', 'dlg.api.authType': 'Auth type', 'dlg.api.secretHint': 'Leave blank to keep the stored secret',
    'dlg.api.token': 'Token', 'dlg.api.keyName': 'Key name', 'dlg.api.keyValue': 'Key value',
    'dlg.api.injHeader': 'Inject into header', 'dlg.api.injQuery': 'Inject into query', 'dlg.api.injPos': 'Injection position',
    'dlg.api.username': 'Username', 'dlg.api.password': 'Password', 'dlg.api.tokenUrl': 'Token URL',
    'dlg.api.clientId': 'Client ID', 'dlg.api.clientSecret': 'Client Secret',
    'dlg.api.policyTitle': 'Call policy', 'dlg.api.timeout': 'Timeout (ms)', 'dlg.api.timeoutHint': '1,000 – 120,000',
    'dlg.api.retries': 'Auto retries', 'dlg.api.retriesHint': 'Only for connection failures / timeouts', 'dlg.api.strategy': 'Retry strategy',
    'dlg.api.create': 'Create (disabled)',
    'dlg.retries': '{n} retries', 'strat.fixed': 'Fixed interval', 'strat.exp': 'Exponential backoff',
    'dlg.mcp.newTitle': 'New MCP Server', 'dlg.mcp.newDesc': 'New servers start disabled: test → discover tools → check & map → dry_run → enable.',
    'dlg.mcp.editTitle': 'Edit MCP Server · {name}', 'dlg.mcp.name': 'Server name', 'dlg.mcp.namePh': 'e.g. Filesystem Server',
    'dlg.mcp.transTitle': 'Transport', 'dlg.mcp.trans': 'Transport', 'dlg.mcp.command': 'Launch command',
    'dlg.mcp.args': 'Command arguments', 'dlg.mcp.argsHint': 'Space separated', 'dlg.mcp.workdir': 'Working directory',
    'dlg.mcp.url': 'Server URL', 'dlg.mcp.headers': 'Headers', 'dlg.mcp.addHeader': 'Add header',
    'dlg.mcp.headerName': 'Header name', 'dlg.mcp.headerVal': 'Value',
    'dlg.mcp.envTitle': 'Environment variables', 'dlg.mcp.envHint': 'Secrets are masked after saving; leave blank to keep',
    'dlg.mcp.addEnv': 'Add variable', 'dlg.mcp.envName': 'Variable', 'dlg.mcp.envVal': 'Value',
    'dlg.mcp.envPlain': 'Plain', 'dlg.mcp.envSecret': 'Secret',
    'dlg.ep.newTitle': 'Add endpoint · {name}', 'dlg.ep.editTitle': 'Edit endpoint · {name}',
    'dlg.ep.name': 'Endpoint name', 'dlg.ep.namePh': 'e.g. Get orders', 'dlg.ep.method': 'Method',
    'dlg.ep.path': 'Path', 'dlg.ep.pathHint': 'Relative to Base URL, may contain {id} path params',
    'dlg.ep.paramsTitle': 'Request parameters', 'dlg.ep.enable': 'Enable endpoint', 'dlg.ep.enableDesc': 'Disabled endpoints are hidden from schedules and model calls',
    'dlg.ep.save': 'Save endpoint',
    'dlg.param.add': 'Add parameter', 'dlg.param.name': 'Parameter', 'dlg.param.def': 'Default / sample value',
    'dlg.tool.title': 'Tool mapping · {name}', 'dlg.tool.schemaTitle': 'Input schema (discovered {time})',
    'dlg.tool.noSchema': 'This tool takes no input', 'dlg.tool.colParam': 'Parameter', 'dlg.tool.colType': 'Type',
    'dlg.tool.colReq': 'Required', 'dlg.tool.colDesc': 'Description', 'dlg.tool.pmapTitle': 'Parameter mapping',
    'dlg.tool.check': 'Check this tool', 'dlg.tool.checkDesc': 'Checked tools are visible to model calls and tasks',
    'dlg.tool.invalid': 'This tool was retired on the server side (mapping invalid); uncheck it or use another tool', 'dlg.tool.save': 'Save mapping',
    'dlg.pmap.add': 'Add parameter mapping', 'dlg.pmap.fixed': 'Fixed', 'dlg.pmap.expr': 'Expression', 'dlg.pmap.runtime': 'Runtime',
    'dlg.pmap.runtimePh': 'Provided by the model at runtime', 'dlg.pmap.fixedPh': 'Fixed value',
    'dlg.write.title': 'Data write', 'dlg.write.root': 'Response root path', 'dlg.write.rootPh': '$.data.list (blank = whole response)',
    'dlg.write.rootHint': 'JSONPath locating the record array', 'dlg.write.table': 'Target table', 'dlg.write.noTable': 'No write (call only)',
    'dlg.write.mode': 'Write mode', 'dlg.write.insert': 'Append insert', 'dlg.write.upsert': 'Upsert by key',
    'dlg.write.matchKey': 'Match key', 'dlg.write.matchKeyHint': 'Upsert deduplicates on this column',
    'dlg.write.maps': 'Field mapping', 'dlg.write.mapsHint': 'Source JSONPath → table column · missing required values become validation failures',
    'dlg.map.add': 'Add field mapping', 'dlg.map.target': 'Target column', 'dlg.map.tStr': 'String', 'dlg.map.tNum': 'Number',
    'dlg.map.tDate': 'Datetime', 'dlg.map.tBool': 'Boolean', 'dlg.map.req': 'Required', 'dlg.map.opt': 'Optional',
    'dlg.delConnTitle': 'Delete "{name}"?',
    'dlg.delConnDesc': 'This cascades {eps} {what} and {tasks} task(s).{boundNote}',
    'dlg.delConnBound': ' {n} of the tasks are bound to host schedules; clean up orphan schedules afterwards.',
    'dlg.enableNoTestTitle': 'Connection test not passed',
    'dlg.enableNoTestDesc': '"{name}" last test {last}; enabling may cause repeated failures. Enable anyway?',
    'dlg.enableLastFail': 'failed ({cat})', 'dlg.enableNever': 'has never run', 'dlg.enableAnyway': 'Enable anyway',
    'p4.title': 'Call Logs', 'p4.subtitle': 'Full call trace · request / response / pipeline replayable',
    'p4.f.range': 'Time range', 'p4.f.type': 'Type', 'p4.f.source': 'Source', 'p4.f.status': 'Status', 'p4.f.keyword': 'Keyword',
    'p4.range.today': 'Today', 'p4.range.24h': 'Last 24 hours', 'p4.range.3d': 'Last 3 days', 'p4.range.7d': 'Last 7 days', 'p4.range.custom': 'Custom range',
    'p4.allTypes': 'All types', 'p4.allSources': 'All sources', 'p4.searchPh': 'Search iface / summary / log ID / call_id',
    'p4.export': 'Export CSV', 'p4.listTitle': 'Log list',
    'p4.statOk': 'OK {n}', 'p4.statFail': 'Failed {n}', 'p4.statRej': 'Rejected {n}',
    'p4.emptyTitle': 'No matching logs', 'p4.emptyText': 'Adjust the time range or filters',
    'p4.col.time': 'Time', 'p4.col.connIface': 'Connector / iface', 'p4.col.type': 'Type', 'p4.col.trigger': 'Trigger',
    'p4.col.duration': 'Duration', 'p4.col.rows': 'Rows', 'p4.col.status': 'Status', 'p4.col.summary': 'Summary',
    'p4.foot': 'Durations > 3,000ms in orange · successful calls without write show — · logs kept {logDays} days / payloads {payloadDays} days · times rendered in {tz}',
    'p4.drawerTitle': 'Call details', 'p4.logId': 'Log ID', 'p4.time': 'Time', 'p4.conn': 'Connector',
    'p4.iface': 'Iface / tool', 'p4.trigger': 'Trigger', 'p4.status': 'Status', 'p4.duration': 'Duration',
    'p4.retries': 'Auto retries', 'p4.retriesN': '{n}', 'p4.rows': 'Rows written',
    'p4.rowsN': '{n} rows', 'p4.rowsNone': '— (no write configured)', 'p4.ticket': 'Related ticket',
    'p4.pipeline': 'Pipeline (6 stages)', 'p4.request': 'Request', 'p4.reqHeaders': 'Headers', 'p4.reqBody': 'Body',
    'p4.transportAddr': 'Transport address', 'p4.response': 'Response', 'p4.error': 'Error', 'p4.respBody': 'Response body',
    'p4.copyCallId': 'Copy call_id', 'p4.callIdCopied': 'call_id copied', 'p4.viewTicket': 'View ticket',
    'p4.exportDone': 'Export complete', 'p4.exported': 'Exported {n} logs', 'p4.exportNote': 'CSV time column is {tz} (prototype simulation, no real file written)',
    'p4.copyPath': 'Copy path', 'p4.pathCopied': 'Export path copied',
    'p5.title': 'Exceptions & Alerts', 'p5.subtitle': 'Failures auto-open tickets · claim → handle → resolve / ignore · rule-driven alerts',
    'p5.lv.high': 'High', 'p5.lv.mid': 'Medium', 'p5.lv.low': 'Low',
    'p5.footRule': 'Auth / validation / write failures never auto-retry · connection failures / timeouts follow connector policy · resolve & ignore require a note',
    'p5.tab.tickets': 'Tickets', 'p5.tab.rules': 'Alert rules',
    'p5.stPending': 'Pending', 'p5.stProcessing': 'Processing', 'p5.stResolvedToday': 'Resolved today', 'p5.stIgnored': 'Ignored',
    'p5.openDefault': 'Unresolved (default)', 'p5.allStatuses': 'All', 'p5.allCats': 'All categories', 'p5.allLevels': 'All levels',
    'p5.f.cat': 'Category', 'p5.f.level': 'Level',
    'p5.panelTitle': 'Exception tickets', 'p5.panelSub': 'Same failures aggregate in a 30-min window · sorted by level and recency',
    'p5.emptyTitle': 'No matching tickets', 'p5.emptyText': 'No exceptions under current filters',
    'p5.col.ticket': 'Ticket', 'p5.col.cat': 'Category', 'p5.col.level': 'Level', 'p5.col.connIface': 'Connector / iface',
    'p5.col.summary': 'Summary', 'p5.col.count': 'Count', 'p5.col.last': 'Last seen', 'p5.col.assignee': 'Assignee',
    'p5.foot': '{total} tickets · pending {pending} · processing {processing} · resolved today {resolved} · ignored {ignored}',
    'p5.ticketId': 'Ticket ID', 'p5.catLevel': 'Category / level', 'p5.firstLast': 'First / last', 'p5.count': 'Aggregated count',
    'p5.countVal': '{n} times (30-min window aggregation)', 'p5.assignee': 'Assignee', 'p5.noteCol': 'Handling note',
    'p5.errorDetail': 'Error details', 'p5.errorFull': 'Full error and verdict', 'p5.related': 'Related logs (latest {n})',
    'p5.retries': 'Retry history', 'p5.history': 'Handling history',
    'p5.claim': 'Claim', 'p5.retry': 'Retry', 'p5.resolve': 'Mark resolved', 'p5.ignore': 'Ignore',
    'p5.ignoreConfirm': 'Confirm ignore', 'p5.reopen': 'Reopen',
    'p5.retryTitle': 'Exception retry · {iface}', 'p5.retryDesc': 'call_id {cid}{allow}',
    'p5.retryAllowed': ' · disabled connector temporarily allowed', 'p5.resolveAfterRetry': 'Mark resolved',
    'p5.disabledTitle': 'Connector disabled', 'p5.disabledDesc': '"{name}" is currently disabled. Retrying will temporarily allow this call (state unchanged). Continue?',
    'p5.allowAndRetry': 'Allow once & retry',
    'p5.noteLabel': 'Handling note', 'p5.noteHint': 'Resolve / ignore require a note for traceability',
    'p5.notePhResolve': 'e.g. Bearer token updated, retry verified OK', 'p5.notePhIgnore': 'e.g. third-party sandbox rate limit, known acceptable',
    'p5.ruleNew': 'New rule', 'p5.ruleNewTitle': 'New alert rule', 'p5.ruleEditTitle': 'Edit rule · {name}',
    'p5.ruleName': 'Rule name', 'p5.ruleNamePh': 'e.g. Global failure-rate alert', 'p5.metric': 'Metric',
    'p5.mRate': 'Failure rate', 'p5.mExceptions': 'Exception count', 'p5.mTimeouts': 'Timeout count',
    'p5.window': 'Window (minutes)', 'p5.threshold': 'Threshold', 'p5.thresholdHint': '% for failure rate, count for exceptions/timeouts',
    'p5.extra': 'Extra condition', 'p5.extraPh': 'e.g. and calls ≥ 10', 'p5.scope': 'Scope', 'p5.scopeHint': 'Unchecked = all connectors',
    'p5.scopeAll': 'All connectors', 'p5.channels': 'Channels', 'p5.chPanel': 'Panel & command hints', 'p5.chDefault': 'Default',
    'p5.chEmail': 'Email', 'p5.phase2': 'Phase 2', 'p5.emailWebhookPhase2': 'Email / Webhook phase 2',
    'p5.silence': 'Silence (minutes)', 'p5.silenceHint': 'Dedup window for the same rule', 'p5.silenceShort': 'silenced {n} min',
    'p5.ruleSave': 'Save rule', 'p5.ruleEnable': 'Enable rule',
    'p5.ruleDesc': '{metric} ≥ {thr}{unit} within {win} min{extra}', 'p5.unitCount': '',
    'p5.scope': 'Scope', 'p5.colon': ': ',
    'p5.ruleDelTitle': 'Delete rule "{name}"?', 'p5.ruleDelDesc': 'No further alerts from this rule; past events are kept.',
    'p5.eventsTitle': 'Recent alert events', 'p5.eventsSub': 'Deduplicated within the silence window · click for the related ticket',
    'p5.eventsEmpty': 'No alert events', 'p5.viewTicketBtn': 'View ticket',
    'p6.title': 'Settings', 'p6.subtitle': 'Organizations · plugin defaults · retention · storage · about',
    'p6.foot': 'M10 AI Connector v{version} · {tools} MCP tools · time zone {tz} · settings write through to meta.db (prototype simulates via session storage)',
    'p6.days': '{n} days',
    'p6.org.title': 'Organizations (v2.1)', 'p6.org.desc': 'Ownership dimension for connectors / tasks / logs / tickets / rules · org_default is the default',
    'p6.org.new': '+ New organization', 'p6.org.newTitle': 'New organization', 'p6.org.editTitle': 'Edit organization · {name}',
    'p6.org.f.name': 'Name', 'p6.org.f.namePh': 'e.g. Subsidiary (demo)', 'p6.org.f.slugHint': 'Unique lowercase id (a-z / 0-9 / hyphen), immutable after creation',
    'p6.org.f.enable': 'Enable organization', 'p6.org.f.enableDesc': 'Disabled orgs are hidden and not scheduled (data kept)',
    'p6.org.defaultTag': 'default', 'p6.org.current': 'current', 'p6.org.createdAt': 'created {time}',
    'p6.org.connCount': '{n} connectors', 'p6.org.lockHint': 'The default organization cannot be disabled or deleted',
    'p6.org.disable': 'Disable', 'p6.org.enable': 'Enable',
    'p6.org.disableTitle': 'Disable "{name}"?',
    'p6.org.disableWarn': '{conn} connector(s) and {tasks} task(s) in this organization will stop being shown or scheduled; data is not deleted.',
    'p6.org.disableNote': 'You can re-enable at any time; to remove it entirely, delete its data first (only empty organizations can be deleted).',
    'p6.org.disableBtn': 'Disable',
    'p6.org.delTitle': 'Delete organization (empty only)', 'p6.org.delBlocked': 'Cannot delete a non-empty organization: contains {conn} connector(s), {logs} log(s)',
    'p6.org.delConfirmTitle': 'Delete organization "{name}"?', 'p6.org.delConfirmDesc': 'Only empty organizations can be deleted; this cannot be undone.',
    'p6.org.foot': '{n} organizations · switching filters every view to the selected organization',
    'p6.def.title': 'Plugin defaults', 'p6.def.desc': 'Prefilled for new connectors; existing ones unaffected (plugin-level, per-org overrides deferred)',
    'p6.def.timeout': 'API timeout (ms)', 'p6.def.timeoutHint': '1,000 – 120,000 · new connectors only',
    'p6.def.apiRetries': 'API retries', 'p6.def.apiStrategy': 'API retry strategy', 'p6.def.mcpRetries': 'MCP retries',
    'p6.def.testCap': 'Test cap', 'p6.def.readonly': 'fixed, read-only', 'p6.def.save': 'Save defaults',
    'p6.retention.title': 'Data retention', 'p6.retention.desc': 'Expired data is cleaned daily at 03:00',
    'p6.retention.logs': 'Log retention', 'p6.retention.payload': 'Payload retention',
    'p6.retention.lastClean': 'Last cleanup {time} · {n} expired records removed', 'p6.retention.save': 'Save retention',
    'p6.tbl.title': 'Target tables (data.db)', 'p6.tbl.desc': 'Write-target table list & creation; deletion only for empty tables',
    'p6.tbl.new': '+ New table', 'p6.tbl.rows': '{n} rows', 'p6.tbl.del': 'Delete table',
    'p6.tbl.delTitle': 'Delete table "{name}"?', 'p6.tbl.delDesc': 'Only empty tables can be deleted; clear data first or keep it.',
    'p6.tbl.newTitle': 'New target table', 'p6.tbl.f.name': 'Table name (identifier)', 'p6.tbl.f.colsHint': 'Column + type; optionally mark as key',
    'p6.tbl.matchKey': 'Match key (optional)', 'p6.tbl.col.name': 'Column', 'p6.tbl.col.type': 'Type', 'p6.tbl.col.pk': 'Key',
    'p6.ch.title': 'Notification channels (v0.2.0)', 'p6.ch.desc': 'Dispatched by rule channels on alerts; secrets stay in local meta.db only',
    'p6.ch.new': '+ New channel', 'p6.ch.webhook': 'Webhook', 'p6.ch.smtp': 'SMTP email',
    'p6.ch.test': 'Send test', 'p6.ch.outbox': 'Delivery log (failed rows retryable)', 'p6.ch.retry': 'Retry',
    'p6.ch.status.sent': 'sent', 'p6.ch.status.failed': 'failed', 'p6.ch.status.pending': 'pending',
    'p6.recon.title': 'Host schedule reconciliation', 'p6.recon.desc': 'No direct panel channel: have the model run schedule_list then call schedule_reconcile; lost bindings create pending tickets',
    'p6.recon.btn': 'Generate reconciliation prompt', 'p6.recon.prompt': 'Please call the host schedule_list to get all ScheduleIds, then call mcp__ai_connector__schedule_reconcile with arguments { host_schedules: [ScheduleId list], generate_ticket: true }, and report the results to me.',
    'p6.path.title': 'Storage locations', 'p6.path.desc': 'Local paths (read-only)', 'p6.path.exports': 'Exports dir',
    'p6.path.copy': 'Copy path',
    'p6.about.title': 'About M10 AI Connector', 'p6.about.desc': 'Unified integration plugin for third-party systems',
    'p6.about.version': 'Version', 'p6.about.tools': 'MCP tools', 'p6.about.toolsVal': '{n} (same-origin allowlist shared by panel and command channel)',
    'p6.about.base': 'Built on', 'p6.about.baseVal': 'DeepSeek Harness',
    'p6.about.ui': 'UI spec', 'p6.about.uiVal': 'Ported from KevinUI · affectUI component language (static prototype)',
    'p6.about.demo': 'Data persists in local SQLite (meta.db for config & traces, data.db for collected data); writes take effect immediately and uninstalling the plugin keeps your data. Multi-organization / bilingual / multi-timezone.',
    'p6.about.reset': 'Reset demo data', 'p6.about.resetTitle': 'Reset demo data?',
    'p6.about.resetDesc': 'Clears all changes made in this session (connectors / tasks / tickets / log increments) and restores the initial seed (including the two demo organizations).',
    'err.apiName': 'Name is required', 'err.apiUrl': 'Base URL must start with http(s)://', 'err.apiTimeout': 'Timeout must be between 1,000 – 120,000ms',
    'err.mcpCmd': 'stdio transport requires a launch command', 'err.epName': 'Endpoint name is required', 'err.epPath': 'Path is required and must start with /',
    'err.taskName': 'Task name is required', 'err.ruleName': 'Rule name is required', 'err.noteRequired': 'Please fill in the handling note',
    'err.orgName': 'Organization name is required', 'err.orgSlug': 'slug must be 2–32 chars of lowercase letters / digits / hyphens, starting with a letter',
    'err.orgSlugDup': 'slug already exists (must be unique)',
    'toast.refreshed': 'Refreshed · data as of {time}', 'toast.saved': 'Saved',
    'toast.apiSaved': 'Connector saved', 'toast.apiCreated': 'Created (disabled) · run the connection test first',
    'toast.mcpCreated': 'Created (disabled) · run the connection test first', 'toast.epSaved': 'Endpoint saved', 'toast.mapSaved': 'Tool mapping saved',
    'toast.testOk': 'Connection test passed · {cost}ms{extra}', 'toast.testFailTitle': 'Connection test failed · {name}',
    'toast.noEndpoints': 'This connector has no enabled endpoints', 'toast.noTools': 'No checked & valid tools on this connector',
    'toast.connOn': '"{name}" enabled', 'toast.connOff': '"{name}" disabled · further calls will be rejected',
    'toast.delEnabledFirst': 'Enabled connectors must be disabled before deletion',
    'toast.connDeleted': 'Deleted · endpoints/mappings {eps} · tasks {tasks}{orphan}', 'toast.orphan': ' · orphan schedules {list} need cleanup',
    'toast.taskCreated': 'Task created · pending host schedule binding', 'toast.taskOn': 'Task enabled',
    'toast.taskOnUnbound': 'Task enabled (not bound to a host schedule; will not trigger)', 'toast.taskOff': 'Task disabled',
    'toast.taskDel': 'Task deleted', 'toast.taskDelBound': 'Task deleted · clean up host schedule {sid}',
    'toast.toolsFound': '{n} tools discovered · {time}', 'toast.toolChecked': '{name} {state}',
    'toast.checkedOn': 'checked', 'toast.checkedOff': 'unchecked',
    'toast.resolved': 'Ticket marked resolved', 'toast.ignored': 'Ticket ignored', 'toast.claimed': 'Claimed · assignee: admin',
    'toast.reopened': 'Ticket reopened', 'toast.levelChanged': 'Level changed to "{level}"',
    'toast.ruleSaved': 'Rule saved', 'toast.ruleDeleted': 'Rule deleted', 'toast.ruleOn': 'Rule enabled', 'toast.ruleOff': 'Rule disabled',
    'toast.defaultsSaved': 'Defaults saved · applies to new connectors', 'toast.retentionSaved': 'Retention saved · takes effect at next nightly cleanup',
    'toast.orgSaved': 'Organization saved', 'toast.orgOn': 'Organization "{name}" enabled', 'toast.orgOff': 'Organization "{name}" disabled · display and scheduling paused (data kept)',
    'toast.orgDeleted': 'Organization deleted', 'toast.orgDefaultLocked': 'The default organization cannot be disabled or deleted',
    'toast.orgSwitched': 'Switched to "{org}" · all views filtered to it', 'toast.userReadonly': 'Demo identity (read-only): admin · Administrator',
    'toast.scriptError': 'Script error: {msg}',
    /* ── v0.3.0 (§15: quota / audit / closeouts) ── */
    'p1.quota.day': 'daily', 'p1.quota.hour': 'hourly',
    'p1.quota.title': 'Quota: {window} window {used}/{limit} · resets {time}', 'p1.quota.badge': '{used}/{limit}',
    'p4.tab.logs': 'Call logs', 'p4.tab.audit': 'Audit',
    'p4.audit.f.source': 'Source', 'p4.audit.f.object': 'Object type', 'p4.audit.f.action': 'Action', 'p4.audit.f.all': 'All',
    'p4.audit.col.time': 'Time', 'p4.audit.col.actor': 'Actor', 'p4.audit.col.object': 'Object', 'p4.audit.col.action': 'Action',
    'p4.audit.col.summary': 'Summary', 'p4.audit.col.source': 'Source',
    'p4.audit.src.panel': 'Panel', 'p4.audit.src.command': 'Command', 'p4.audit.src.tool': 'Tool',
    'p4.audit.emptyTitle': 'No matching audit records', 'p4.audit.emptyText': 'Adjust filters, or make configuration changes first',
    'p4.audit.drawerTitle': 'Audit detail', 'p4.audit.diff': 'Changed fields (before → after)', 'p4.audit.diffNone': '(no structured diff)',
    'p4.audit.exportTitle': 'Audit export ready', 'p4.audit.exported': 'Exported {n} audit records',
    'p4.audit.retainNote': 'Audit retained for {days} days',
    'dlg.api.quotaTitle': 'Call quota', 'dlg.api.quotaEnable': 'Enable quota limiting',
    'dlg.api.quotaEnableDesc': 'Over-quota calls are rejected as "quota_exceeded" and excluded from failure alerting',
    'dlg.api.quotaLimit': 'Max calls per window (0 = unlimited)', 'dlg.api.quotaWindow': 'Window',
    'dlg.write.schemaMismatch': 'Schema mismatch policy', 'dlg.write.schemaAuto': 'Auto add columns', 'dlg.write.schemaError': 'Raise error',
    'dlg.write.schemaHint': 'ALTER TABLE add missing columns automatically (default), or fail without writing',
    'p6.ch.encryption': 'Encryption', 'p6.ch.enc.none': 'None (plain 25/587)', 'p6.ch.enc.starttls': 'STARTTLS (587 explicit)', 'p6.ch.enc.tls': 'TLS (465 implicit)',
    'p6.ch.authMethod': 'Auth method', 'p6.ch.auth.plain': 'AUTH PLAIN', 'p6.ch.auth.login': 'AUTH LOGIN', 'p6.ch.auth.none': 'Anonymous (no auth)',
    'p6.ch.delTitle': 'Delete channel', 'p6.ch.delWarn': 'This channel still has {n} undelivered (pending/failed) records; they will be marked failed and can no longer be delivered',
    'p6.ch.delWarnNone': 'This channel has no undelivered records.',
    'p6.quota.title': 'Call quota (org-wide)', 'p6.quota.desc': 'Org-wide combined daily cap across connectors (§15.1; off by default)',
    'p6.quota.enable': 'Enable org-wide daily cap', 'p6.quota.limit': 'Daily cap (0 = unlimited)',
    'p6.quota.note': 'Connector-level quotas live in the connector editor "Quota" group; over-quota calls are rejected as "quota_exceeded" and excluded from failure alerting',
    'p6.quota.save': 'Save quota',
    'p6.def.webhookRetries': 'Webhook retries', 'p6.def.webhookBackoff': 'Webhook backoff',
    'p6.def.backoffFixed': 'Fixed', 'p6.def.backoffExp': 'Exponential (1s→2s→4s)',
    'p6.def.outboxSent': 'Outbox retention (sent)', 'p6.def.outboxFailed': 'Outbox retention (undelivered)',
    'p6.audit.title': 'Audit log', 'p6.audit.desc': 'Configuration-change audit trail (§15.2)',
    'p6.audit.retention': 'Audit retention days', 'p6.audit.retentionNote': 'Compliance trail — confirm requirements before lowering',
    'p6.audit.recent': '5 most recent audit events', 'p6.audit.viewAll': 'View all',
    'toast.quotaSaved': 'Quota policy saved', 'toast.auditSaved': 'Audit & outbox retention saved'
  };
  /* 键集一致性（开发期校验口径；运行时兜底缺键回落 zh） */
  function keySet(o) { return Object.keys(o).sort().join(','); }
  if (keySet(zh) !== keySet(en)) {
    var zk = Object.keys(zh), ek = Object.keys(en);
    zk.forEach(function (k) { if (!(k in en)) en[k] = zh[k]; });
    ek.forEach(function (k) { if (!(k in zh)) zh[k] = ek.indexOf(k) >= 0 ? en[k] : k; });
    try { console.warn('[i18n] zh/en 键集不一致，已自动补齐'); } catch (e) {}
  }

  window.I18N = { zh: zh, en: en };
})();
/* ======== 30-ui.js ======== */
/* ============================================================
   M10 AI Connector · affectUI 原型 — 共享 UI 层
   把 kit（affectui-ref/components/ui）的标记结构移植为原生 DOM 助手
   ============================================================ */
(function () {
  'use strict';

  var AUI = {};
  window.AUI = AUI;
  // AUI 局部构建完成后由段尾统一挂载到 NS

  /* ---------- DOM 构建 ---------- */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { append(el, x); }); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  AUI.h = h;

  /* ---------- 图标（inline SVG，stroke=currentColor） ---------- */
  var PATHS = {
    overview: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
    api: 'M9 7V3m6 4V3M7 7h10v4a5 5 0 0 1-10 0V7zm5 9v5',
    mcp: 'M4 5h16v6H4zM4 13h16v6H4zM7 8h.01M7 16h.01',
    logs: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
    exceptions: 'M12 3 2.5 20h19L12 3zm0 7v4m0 3h.01',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7-3a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2-1.2L14.2 3H9.8l-.4 2.7a7 7 0 0 0-2 1.2l-2.3-1-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2 1.2l.4 2.7h4.4l.4-2.7a7 7 0 0 0 2-1.2l2.3 1 2-3.4-2-1.5c.07-.4.1-.8.1-1.2z',
    refresh: 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6',
    plus: 'M12 5v14M5 12h14',
    search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.35-4.35',
    x: 'M6 6l12 12M18 6 6 18',
    check: 'M4 12.5 9.5 18 20 6.5',
    chevdown: 'M6 9l6 6 6-6',
    chevleft: 'M15 6s-6 4.42-6 6 6 6 6 6',
    chevright: 'M9 6s6 4.42 6 6-6 6-6 6',
    copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
    play: 'M7 5v14l12-7L7 5z',
    trash: 'M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13',
    edit: 'M4 20h4L20 8l-4-4L4 16v4zm10-14 4 4',
    external: 'M14 4h6v6M20 4 10 14M9 5H4v15h15v-5',
    clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-13v5l3 3',
    file: 'M8 17h8M8 13h4m1-10.5V3c0 2.8 0 4.2.9 5.1S16.2 9 19 9h.5M20 10.7V14c0 3.8 0 5.7-1.2 6.8C17.7 22 15.8 22 12 22s-5.7 0-6.8-1.2C4 19.7 4 17.8 4 14V9.5c0-3.3 0-4.9.9-6A4 4 0 0 1 5.5 3C6.6 2 8.2 2 11.5 2c.7 0 1 0 1.4.1l.2.1c.3.1.6.4 1.1.9l4.7 4.7c.6.6.9.9 1 1.3.1.3.1.7.1 1.6z',
    sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0-15v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
    moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z',
    alert: 'M12 8v5m0 3h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    info: 'M12 11v5m0-8h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    link: 'M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5',
    zap: 'M13 2 4 14h6l-1 8 9-12h-6l1-8z',
    download: 'M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3'
  };
  function icon(name, size) {
    var svgNS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (size) { svg.setAttribute('width', size); svg.setAttribute('height', size); }
    var p = document.createElementNS(svgNS, 'path');
    p.setAttribute('d', PATHS[name] || PATHS.file);
    svg.appendChild(p);
    return svg;
  }
  AUI.icon = icon;

  /* ---------- 格式化（v2.1 多时区：显示层统一走 Intl，timeZone = 顶栏所选 IANA id；存储恒为时间戳） ---------- */
  AUI.fmt = function (n) { return Number(n || 0).toLocaleString('en-US'); };
  var tzCache = {};
  function tzF(opts) {
    var tz = (window.CTX && window.CTX().tz) || 'UTC';
    var key = tz + '::' + (opts.frac ? 'f' : 'n');
    if (!tzCache[key]) {
      var base = { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit' };
      if (opts.frac) base.fractionalSecondDigits = 3;
      tzCache[key] = new Intl.DateTimeFormat('en-GB', base);
    }
    return tzCache[key];
  }
  function tzParts(ts, frac) {
    var o = {};
    tzF({ frac: frac }).formatToParts(new Date(ts)).forEach(function (x) { o[x.type] = x.value; });
    return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, s: +o.second };
  }
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  AUI.tzParts = tzParts;
  /* 所选时区「今日 00:00」的 UTC 时间戳（DST 切换日取当日边界偏移） */
  AUI.dayStart = function (ts) {
    var now = ts == null ? Date.now() : ts;
    var p = tzParts(now);
    var off = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - now;
    var g = Date.UTC(p.y, p.mo - 1, p.d);
    var p0 = tzParts(g);
    var off0 = Date.UTC(p0.y, p0.mo - 1, p0.d, p0.h, p0.mi, p0.s) - g;
    return g - off0;
  };
  AUI.hm = function (ts) { var p = tzParts(ts); return p2(p.h) + ':' + p2(p.mi); };
  AUI.hms = function (ts) { var p = tzParts(ts); return p2(p.h) + ':' + p2(p.mi) + ':' + p2(p.s); };
  AUI.full = function (ts) { var p = tzParts(ts); return p2(p.mo) + '-' + p2(p.d) + ' ' + p2(p.h) + ':' + p2(p.mi) + ':' + p2(p.s); };
  AUI.ms = function (ts) { var o = {}; tzF({ frac: true }).formatToParts(new Date(ts)).forEach(function (x) { o[x.type] = x.value; }); return p2(+o.month) + '-' + p2(+o.day) + ' ' + p2(+o.hour) + ':' + p2(+o.minute) + ':' + p2(+o.second) + '.' + o.fractionalSecond; };
  AUI.date = function (ts) { var p = tzParts(ts); return p.y + '-' + p2(p.mo) + '-' + p2(p.d); };
  /* 相对时间（title = 所选时区绝对值 + 时区名，界面稿 §10-12） */
  AUI.rel = function (ts, nowTs) {
    var diff = Math.max(0, (nowTs == null ? Date.now() : nowTs) - ts);
    var m = Math.floor(diff / 60000);
    var label;
    if (m < 1) label = t('common.rel.now');
    else if (m < 60) label = t('common.rel.min', { n: m });
    else if (m < 1440) label = t('common.rel.hour', { n: Math.floor(m / 60) });
    else label = t('common.rel.day', { n: Math.floor(m / 1440) });
    var span = h('span', { title: AUI.full(ts) + '（' + AUI.tzName() + '）', text: label });
    return span;
  };
  /* 时区显示名：词典本地化名 · Windows 名（功能稿 §14.3）；清单缺失回落 IANA id */
  AUI.tzName = function (id) {
    var tz = id || (window.CTX && window.CTX().tz) || 'UTC';
    var hit = (window.TZLIST || []).filter(function (z) { return z.iana === tz; })[0];
    if (!hit) return tz;
    var loc = (window.CTX && window.CTX().locale) === 'en' ? hit.en : hit.zh;
    return loc + ' · ' + hit.win;
  };
  AUI.tzOffsetLabel = function (ts) {
    ts = ts == null ? (window.NOW || Date.now()) : ts;
    var p = tzParts(ts);
    var mins = Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - ts) / 60000);
    var sign = mins < 0 ? '-' : '+';
    mins = Math.abs(mins);
    return 'UTC' + sign + p2(Math.floor(mins / 60)) + ':' + p2(mins % 60);
  };

  /* ---------- badge ---------- */
  AUI.badge = function (text, tone, opts) {
    opts = opts || {};
    var lead = opts.dot || opts.live;
    var el = h('span', { class: 'ui-bdg', 'data-tone': tone || 'neutral', 'data-size': opts.size, 'data-lead': lead || null });
    if (lead) el.appendChild(h('span', { class: 'ui-bdg__dot', 'data-live': opts.live || null, 'aria-hidden': 'true' }));
    el.appendChild(h('span', { class: 'ui-bdg__label', text: text }));
    return el;
  };
  AUI.statusBadge = function (status) {
    var map = { success: ['common.st.success', 'success'], fail: ['common.st.fail', 'danger'], rejected: ['common.st.rejected', 'neutral'],
      pending: ['common.st.pending', 'warning'], processing: ['common.st.processing', 'info'], resolved: ['common.st.resolved', 'success'], ignored: ['common.st.ignored', 'neutral'] };
    var m = map[status] || [status, 'neutral'];
    return AUI.badge(typeof m[0] === 'string' && m[0].indexOf('.') > 0 && window.t ? window.t(m[0]) : m[0], m[1], { dot: true });
  };
  AUI.levelBadge = function (lv) {
    var map = { high: 'common.lv.high', mid: 'common.lv.mid', low: 'common.lv.low' };
    return AUI.badge(window.t ? window.t(map[lv]) : lv, lv === 'high' ? 'danger' : (lv === 'mid' ? 'warning' : 'neutral'));
  };

  /* ---------- button ---------- */
  AUI.button = function (label, opts) {
    opts = opts || {};
    var el = h('button', {
      type: 'button', class: 'ui-button',
      'data-variant': opts.variant || 'secondary',
      'data-size': opts.size || 'sm',
      'data-icon-only': opts.iconOnly || null,
      title: opts.title, disabled: opts.disabled,
      'aria-label': opts.iconOnly ? (opts.title || label) : null,
      onclick: opts.onClick
    });
    if (opts.icon) {
      el.dataset.icon = opts.icon;
      el.appendChild(h('span', { class: 'ui-button__icon', 'aria-hidden': 'true' }, icon(opts.icon)));
    }
    if (label && !opts.iconOnly) el.appendChild(h('span', { class: 'ui-button__label', text: label }));
    return el;
  };
  AUI.setLoading = function (btn, on) {
    if (on) {
      btn.setAttribute('data-loading', '');
      btn.setAttribute('aria-busy', 'true');
      var ic = btn.querySelector('.ui-button__icon');
      if (!ic) { ic = h('span', { class: 'ui-button__icon', 'aria-hidden': 'true' }); btn.insertBefore(ic, btn.firstChild); }
      ic.innerHTML = '';
      ic.appendChild(AUI.spinner(16));
      btn._savedDisabled = btn.disabled; btn.disabled = false;
    } else {
      btn.removeAttribute('data-loading');
      btn.removeAttribute('aria-busy');
      var ic2 = btn.querySelector('.ui-button__icon');
      if (ic2 && ic2.querySelector('.ui-spn')) {
        ic2.innerHTML = '';
        if (btn.dataset.icon) ic2.appendChild(icon(btn.dataset.icon));
        else ic2.remove();
      }
    }
  };

  /* ---------- spinner / skeleton ---------- */
  AUI.spinner = function (size, label) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'ui-spn');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', size || 14); svg.setAttribute('height', size || 14);
    if (label) { svg.setAttribute('role', 'status'); svg.setAttribute('aria-label', label); }
    else svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-opacity="0.2" stroke-width="2"/><path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
    return svg;
  };
  AUI.skeleton = function (w, ht) {
    return h('span', { class: 'ui-skl', 'aria-hidden': 'true', style: 'width:' + (w || '100%') + ';height:' + (ht || 12) + 'px' });
  };
  AUI.skeletonBlock = function (lines) {
    var wrap = h('div', { class: 'ui-skl-loading', role: 'status', 'aria-busy': 'true', 'aria-label': '加载中', style: 'display:grid;gap:10px;padding:8px 0' });
    for (var i = 0; i < (lines || 4); i++) wrap.appendChild(AUI.skeleton(i === 0 ? '40%' : (90 - i * 12) + '%', 14));
    return wrap;
  };

  /* ---------- 表单控件 ---------- */
  AUI.textField = function (opts) {
    opts = opts || {};
    var input = h(opts.textarea ? 'textarea' : 'input', {
      class: 'ui-tf__input', type: opts.type || 'text', value: opts.value != null ? opts.value : '',
      placeholder: opts.placeholder, disabled: opts.disabled,
      min: opts.min, max: opts.max, step: opts.step,
      oninput: opts.onInput ? function (e) { opts.onInput(e.target.value); } : null
    });
    var box = h('div', { class: 'ui-tf__box' }, opts.prefix ? h('span', { class: 'ui-tf__affix', text: opts.prefix }) : null, input);
    var root = h('div', { class: 'ui-tf', 'data-size': opts.size, 'data-disabled': opts.disabled || null }, box);
    return { root: root, input: input };
  };
  AUI.select = function (opts) {
    opts = opts || {};
    var sel = h('select', { class: 'ui-sel__native', disabled: opts.disabled,
      onchange: opts.onChange ? function (e) { opts.onChange(e.target.value); } : null });
    (opts.options || []).forEach(function (o) {
      sel.appendChild(h('option', { value: o[0], text: o[1], selected: String(o[0]) === String(opts.value) }));
    });
    var root = h('div', { class: 'ui-sel', 'data-size': opts.size }, sel, h('span', { class: 'ui-sel__chevron', 'aria-hidden': 'true' }, icon('chevdown')));
    return { root: root, select: sel };
  };
  AUI.field = function (opts, control) {
    opts = opts || {};
    var root = h('div', { class: 'ui-fld' });
    if (opts.label != null) {
      root.appendChild(h('div', { class: 'ui-fld__head' },
        h('label', { class: 'ui-fld__label', text: opts.label },
          opts.required ? h('span', { class: 'ui-fld__required', 'aria-hidden': 'true', text: '*' }) : null),
        opts.optional && !opts.required ? h('span', { class: 'ui-fld__optional', text: '可选' }) : null));
    }
    append(root, control);
    var msg = h('p', { class: 'ui-fld__message', text: opts.hint || '' });
    var foot = h('div', { class: 'ui-fld__foot' }, msg);
    if (opts.hint || opts.error) root.appendChild(foot);
    if (opts.error) { root.setAttribute('data-invalid', ''); msg.textContent = opts.error; }
    return {
      root: root,
      setError: function (err) {
        if (err) {
          root.setAttribute('data-invalid', '');
          if (!foot.parentNode) root.appendChild(foot);
          msg.textContent = err;
        } else {
          root.removeAttribute('data-invalid');
          msg.textContent = opts.hint || '';
          if (!opts.hint && foot.parentNode) foot.remove();
        }
      }
    };
  };
  AUI.switch = function (opts) {
    opts = opts || {};
    var input = h('input', { type: 'checkbox', role: 'switch', class: 'ui-sw__input', checked: !!opts.checked, disabled: opts.disabled,
      'aria-label': opts.ariaLabel || (typeof opts.label === 'string' ? opts.label : '开关'),
      onchange: opts.onChange ? function (e) { opts.onChange(e.target.checked); } : null });
    var track = h('span', { class: 'ui-sw__track', 'aria-hidden': 'true' }, h('span', { class: 'ui-sw__thumb' }));
    var row = h('label', { class: 'ui-sw__row' },
      h('span', { class: 'ui-sw__control' }, input, track),
      (opts.label != null || opts.desc != null) ? h('span', { class: 'ui-sw__text' },
        opts.label != null ? h('span', { class: 'ui-sw__label', text: opts.label }) : null,
        opts.desc != null ? h('span', { class: 'ui-sw__desc', text: opts.desc }) : null) : null);
    var root = h('div', { class: 'ui-sw', 'data-size': opts.size, 'data-placement': opts.placement || 'start', 'data-disabled': opts.disabled || null }, row);
    return { root: root, input: input };
  };

  /* ---------- segmented control ---------- */
  AUI.seg = function (opts) {
    var track = h('div', { class: 'ui-seg__track' });
    var pill = h('span', { class: 'ui-seg__pill', 'aria-hidden': 'true' });
    track.appendChild(pill);
    var root = h('div', { class: 'ui-seg', role: 'tablist', 'data-size': opts.size }, track);
    var active = opts.active;
    var btns = {};
    function place() {
      var b = btns[active];
      if (!b || !root.isConnected) return;
      pill.style.left = b.offsetLeft + 'px';
      pill.style.width = b.offsetWidth + 'px';
      pill.style.opacity = '1';
    }
    opts.items.forEach(function (it) {
      var b = h('button', {
        type: 'button', class: 'ui-seg__opt', role: 'tab',
        'aria-selected': it.key === active ? 'true' : 'false',
        'data-active': it.key === active || null,
        onclick: function () {
          if (active === it.key) return;
          active = it.key;
          Object.keys(btns).forEach(function (k) {
            btns[k].removeAttribute('data-active');
            btns[k].setAttribute('aria-selected', 'false');
          });
          b.setAttribute('data-active', '');
          b.setAttribute('aria-selected', 'true');
          place();
          if (opts.onChange) opts.onChange(it.key);
        }
      },
        h('span', { class: 'ui-seg__label' },
          h('span', { class: 'ui-seg__text', text: it.label }),
          h('span', { class: 'ui-seg__text-bold', 'aria-hidden': 'true', text: it.label })),
        it.count != null ? h('span', { class: 'ui-seg__count', text: String(it.count) }) : null);
      btns[it.key] = b;
      track.appendChild(b);
    });
    requestAnimationFrame(function () { requestAnimationFrame(place); });
    return { root: root, reposition: place };
  };

  /* ---------- 数据表 ---------- */
  AUI.table = function (opts) {
    var thead = h('thead', {}, h('tr', {}, opts.columns.map(function (c) {
      return h('th', { style: c.width ? 'width:' + c.width : null, text: c.label });
    })));
    var tbody = h('tbody');
    opts.rows.forEach(function (row, i) {
      var tr = h('tr', {
        'data-click': opts.onRowClick || null,
        tabindex: opts.onRowClick ? '0' : null,
        onclick: opts.onRowClick ? function (e) {
          if (e.target.closest('button, a, input, select, label')) return;
          opts.onRowClick(row, i);
        } : null,
        onkeydown: opts.onRowClick ? function (e) {
          if (e.key === 'Enter' && e.target === tr) opts.onRowClick(row, i);
        } : null
      });
      opts.columns.forEach(function (c) {
        var td = h('td', { class: c.class });
        var v = c.render ? c.render(row, i) : row[c.key];
        append(td, v == null ? '—' : v);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    return h('div', { class: 'aui-tablewrap' }, h('table', { class: 'aui-table' }, thead, tbody));
  };

  /* ---------- pagination（kit slots 算法） ---------- */
  function slots(page, count, sib) {
    var n = 2 * sib + 5;
    function run(a, b) { var r = []; for (var i = a; i <= b; i++) r.push(i); return r; }
    if (count <= n) return run(1, count);
    if (page - sib <= 3) return run(1, n - 2).concat([0, count]);
    if (page + sib >= count - 2) return [1, 0].concat(run(count - (n - 3), count));
    return [1, 0].concat(run(page - sib, page + sib), [0, count]);
  }
  AUI.pagination = function (opts) {
    var size = opts.pageSize || 20;
    var total = opts.total || 0;
    var count = Math.max(1, Math.ceil(total / size));
    var page = Math.min(count, Math.max(1, opts.page || 1));
    var first = total === 0 ? 0 : (page - 1) * size + 1;
    var last = Math.min(page * size, total);
    function go(to) {
      var next = Math.min(count, Math.max(1, to));
      if (next !== page && opts.onChange) opts.onChange(next);
    }
    var pages = h('ul', { class: 'ui-pgn__pages' });
    function step(dir, disabled, label) {
      return h('li', {}, h('button', { type: 'button', class: 'ui-pgn__step', 'aria-label': label,
        'aria-disabled': disabled || null, onclick: function () { if (!disabled) go(page + dir); } }, icon(dir < 0 ? 'chevleft' : 'chevright')));
    }
    pages.appendChild(step(-1, page <= 1, '上一页'));
    slots(page, count, 1).forEach(function (p) {
      if (p === 0) { pages.appendChild(h('li', { class: 'ui-pgn__gap', 'aria-hidden': 'true', text: '…' })); return; }
      pages.appendChild(h('li', {}, h('button', { type: 'button', class: 'ui-pgn__num', text: AUI.fmt(p),
        'aria-label': '第 ' + p + ' 页', 'aria-current': p === page ? 'page' : null,
        onclick: function () { go(p); } })));
    });
    pages.appendChild(step(1, page >= count, '下一页'));
    return h('nav', { class: 'ui-pgn', 'aria-label': '分页' },
      h('div', { class: 'ui-pgn__info' },
        h('span', { class: 'ui-pgn__range', 'aria-live': 'polite' },
          total === 0 ? '0 / 0' : [AUI.fmt(first) + '–' + AUI.fmt(last) + ' ', h('span', { class: 'ui-pgn__of', text: '/ ' + AUI.fmt(total) })])),
      pages);
  };

  /* ---------- 空态 ---------- */
  AUI.empty = function (opts) {
    opts = opts || {};
    return h('div', { class: 'ui-est', 'data-bare': opts.bare || null },
      h('span', { class: 'ui-est__icon', 'aria-hidden': 'true' }, icon(opts.icon || 'file', 20)),
      h('p', { class: 'ui-est__title', text: opts.title || '暂无数据' }),
      opts.text ? h('p', { class: 'ui-est__text', text: opts.text }) : null,
      opts.action ? h('div', { class: 'ui-est__action' }, opts.action) : null);
  };

  /* ---------- kpanel / kshell / ui-crd ---------- */
  AUI.panel = function (opts) {
    opts = opts || {};
    var sec = h('section', { class: 'kpanel' });
    if (opts.title || opts.subtitle || opts.actions) {
      sec.appendChild(h('header', { class: 'kpanel__head' },
        h('div', { class: 'kpanel__head-main' },
          opts.title ? h('h3', { class: 'kpanel__title', text: opts.title }) : null,
          opts.subtitle ? h('p', { class: 'kpanel__subtitle', text: opts.subtitle }) : null),
        opts.actions ? h('div', { class: 'kpanel__actions' }, opts.actions) : null));
    }
    if (opts.toolbar) sec.appendChild(h('div', { class: 'kpanel__toolbar' }, opts.toolbar));
    sec.appendChild(h('div', { class: 'kpanel__body' }, opts.body));
    if (opts.footer) sec.appendChild(h('div', { class: 'kpanel__footer' }, opts.footer));
    return sec;
  };
  AUI.shell = function (opts) {
    opts = opts || {};
    var root = h('div', { class: 'kshell', 'data-look': (window.APP && window.APP.look) || null });
    root.appendChild(h('header', { class: 'kshell__head' },
      h('div', { class: 'kshell__head-main' },
        h('h2', { class: 'kshell__title', text: opts.title }),
        opts.subtitle ? h('p', { class: 'kshell__subtitle', text: opts.subtitle }) : null),
      opts.actions ? h('div', { class: 'kshell__actions' }, opts.actions) : null));
    if (opts.filters) root.appendChild(h('div', { class: 'kshell__filters' }, opts.filters));
    if (opts.body) root.appendChild(h('div', { class: 'kshell__body' }, opts.body));
    if (opts.footer) root.appendChild(h('div', { class: 'kshell__footer' }, opts.footer));
    return root;
  };
  AUI.filterBar = function (fields, actions) {
    var grid = h('div', { class: 'kfilter__grid' });
    fields.forEach(function (f) {
      grid.appendChild(h('div', { class: 'kfilter__field', 'data-span': f.span || 1 },
        h('span', { class: 'kfilter__label', text: f.label }), f.control));
    });
    return h('div', { class: 'kfilter', role: 'search' }, grid,
      actions ? h('div', { class: 'kfilter__actions' }, actions) : null);
  };
  AUI.card = function (opts) {
    opts = opts || {};
    var root = h('div', { class: 'ui-crd', 'data-interactive': opts.interactive || null, 'data-selected': opts.selected || null });
    var card = h('div', { class: 'ui-crd__card' });
    if (opts.title != null || opts.action) {
      var titleNode = opts.onClick
        ? h('button', { type: 'button', text: opts.title, onclick: opts.onClick })
        : opts.title;
      card.appendChild(h('div', { class: 'ui-crd__head' },
        opts.icon ? h('span', { class: 'ui-crd__icon', 'aria-hidden': 'true' }, icon(opts.icon)) : null,
        h('div', { class: 'ui-crd__titles' },
          h('h3', { class: 'ui-crd__title' }, titleNode),
          opts.desc ? h('p', { class: 'ui-crd__desc', text: opts.desc }) : null),
        opts.action ? h('div', { class: 'ui-crd__action' }, opts.action) : null));
    }
    if (opts.body) card.appendChild(h('div', { class: 'ui-crd__body' }, opts.body));
    root.appendChild(card);
    if (opts.foot) root.appendChild(h('div', { class: 'ui-crd__foot' }, opts.foot));
    return root;
  };
  AUI.kv = function (items) {
    var dl = h('dl', { class: 'kdrawer__kv' });
    items.forEach(function (it) {
      if (!it) return;
      dl.appendChild(h('dt', { text: it[0] }));
      dl.appendChild(h('dd', {}, it[1] == null ? '—' : it[1]));
    });
    return dl;
  };

  /* ---------- 浮层管理（drawer / dialog / toast） ---------- */
  var layers = []; // 栈：Esc 关最上层
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && layers.length) {
      var top = layers[layers.length - 1];
      top.close();
    }
  });
  function pushLayer(handle) { layers.push(handle); }
  function popLayer(handle) { var i = layers.indexOf(handle); if (i >= 0) layers.splice(i, 1); }
  AUI.closeAllLayers = function () { layers.slice().forEach(function (l) { l.close(true); }); };

  AUI.drawer = function (opts) {
    var prevFocus = document.activeElement;
    var scrim = h('div', { class: 'kdrawer__scrim', 'aria-hidden': 'true' });
    var body = h('div', { class: 'kdrawer__body' }, opts.body);
    var footer = opts.footer ? h('div', { class: 'kdrawer__footer' }, opts.footer) : null;
    var closeBtn = h('button', { class: 'kdrawer__close', type: 'button', 'aria-label': '关闭', text: '×' });
    var panel = h('aside', { class: 'kdrawer__panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': typeof opts.title === 'string' ? opts.title : '详情' },
      h('header', { class: 'kdrawer__head' },
        h('div', { class: 'kdrawer__head-main' },
          h('h3', { class: 'kdrawer__title', text: opts.title }),
          opts.subtitle ? h('p', { class: 'kdrawer__subtitle', text: opts.subtitle }) : null),
        closeBtn),
      body, footer);
    var root = h('div', { class: 'kdrawer kdrawer__portal', 'data-width': opts.width, 'data-look': (window.APP && window.APP.look) || null }, scrim, panel);
    var closed = false;
    var handle = {
      root: root, body: body, footer: footer, panel: panel,
      setFooter: function (nodes) {
        if (!footer) return;
        footer.innerHTML = '';
        append(footer, nodes);
      },
      close: function (instant) {
        if (closed) return; closed = true;
        popLayer(handle);
        root.remove();
        if (prevFocus && prevFocus.focus) try { prevFocus.focus({ preventScroll: true }); } catch (e) {}
        if (opts.onClose) opts.onClose();
      }
    };
    scrim.addEventListener('click', function () { handle.close(); });
    closeBtn.addEventListener('click', function () { handle.close(); });
    document.body.appendChild(root);
    pushLayer(handle);
    closeBtn.focus({ preventScroll: true });
    return handle;
  };

  AUI.dialog = function (opts) {
    var prevFocus = document.activeElement;
    var body = h('div', { class: 'ui-dlg__body' }, opts.body);
    var closeBtn = h('button', { class: 'ui-dlg__close', type: 'button', 'aria-label': '关闭' }, icon('x'));
    var card = h('div', { class: 'ui-dlg__card' },
      h('div', { class: 'ui-dlg__head' },
        h('div', { class: 'ui-dlg__heading' },
          h('h3', { class: 'ui-dlg__title', text: opts.title }),
          opts.desc ? h('p', { class: 'ui-dlg__desc', text: opts.desc }) : null),
        closeBtn),
      body);
    var foot = h('div', { class: 'ui-dlg__foot' });
    var panel = h('div', { class: 'ui-dlg__panel', 'data-size': opts.size, role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title }, card, foot);
    var root = h('div', { class: 'ui-dlg' }, panel);
    var closed = false;
    var handle = {
      root: root, body: body, foot: foot, panel: panel,
      close: function (instant) {
        if (closed) return; closed = true;
        popLayer(handle);
        if (instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { root.remove(); }
        else {
          root.setAttribute('data-leaving', '');
          setTimeout(function () { root.remove(); }, 160);
        }
        if (prevFocus && prevFocus.focus) try { prevFocus.focus({ preventScroll: true }); } catch (e) {}
        if (opts.onClose) opts.onClose();
      }
    };
    (opts.buttons || []).forEach(function (b) {
      var btn = AUI.button(b.label, { variant: b.variant || 'secondary', size: 'sm', icon: b.icon,
        onClick: function () { if (b.onClick) b.onClick(handle, btn); else handle.close(); } });
      if (b.id) btn.dataset.btn = b.id;
      foot.appendChild(btn);
    });
    closeBtn.addEventListener('click', function () { handle.close(); });
    root.addEventListener('mousedown', function (e) { if (e.target === root) handle.close(); });
    document.body.appendChild(root);
    pushLayer(handle);
    var firstInput = body.querySelector('input, select, textarea');
    (firstInput || closeBtn).focus({ preventScroll: true });
    return handle;
  };

  AUI.confirm = function (opts) {
    return AUI.dialog({
      title: opts.title, desc: opts.desc, size: 'sm',
      body: opts.body || null,
      buttons: [
        { label: '取消' },
        { label: opts.confirmLabel || '确认', variant: opts.danger ? 'destructive' : 'primary',
          onClick: function (dlg) { if (opts.onConfirm(dlg) !== false) dlg.close(); } }
      ]
    });
  };

  var toastLayer = null;
  AUI.toast = function (msg, tone) {
    if (!toastLayer) { toastLayer = h('div', { class: 'toast-layer', 'aria-live': 'polite' }); document.body.appendChild(toastLayer); }
    var iconName = { success: 'check', danger: 'alert', warning: 'alert', info: 'info' }[tone || 'info'] || 'info';
    var el = h('div', { class: 'toast', 'data-tone': tone || 'info', role: 'status' },
      h('span', { class: 'toast__icon', 'aria-hidden': 'true' }, icon(iconName)),
      h('span', { text: msg }));
    toastLayer.appendChild(el);
    setTimeout(function () {
      el.setAttribute('data-leaving', '');
      setTimeout(function () { el.remove(); }, 220);
    }, 2800);
  };

  /* ---------- 复制（file:// 下 clipboard API 可能不可用，带回退） ---------- */
  AUI.copy = function (text, okMsg) {
    function done() { AUI.toast(okMsg || '已复制到剪贴板', 'success'); }
    function fallback() {
      var ta = h('textarea', { style: 'position:fixed;left:-9999px;top:0' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      if (ok) done(); else AUI.toast('复制失败，请手动选择文本复制', 'warning');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
  };

  /* ---------- JSON 语法高亮（tool-call-card 同款配色） ---------- */
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  AUI.highlightJSON = function (obj) {
    var raw = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
    return esc(raw).replace(/("(\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, function (m, str, _g, colon) {
      if (str) return colon ? '<span class="ui-tcl__t-key">' + str + '</span>' + colon : '<span class="ui-tcl__t-str">' + str + '</span>';
      if (/^(true|false|null)$/.test(m)) return '<span class="ui-tcl__t-lit">' + m + '</span>';
      return '<span class="ui-tcl__t-num">' + m + '</span>';
    });
  };

  /* ---------- tool-call-card（折叠卡：头 + 代码段 + 错误条） ---------- */
  window.AUI.tcl = function (opts) {
    var root = h('div', { class: 'ui-tcl', 'data-open': opts.open || null, 'data-status': opts.status === 'error' ? 'error' : null });
    var statusNode;
    if (opts.status === 'error') statusNode = h('span', { class: 'ui-tcl__status' }, icon('alert', 14), opts.statusText || '失败');
    else if (opts.status === 'run') statusNode = h('span', { class: 'ui-tcl__status' }, window.AUI.spinner(14), opts.statusText || '运行中');
    else statusNode = h('span', { class: 'ui-tcl__status' }, opts.statusText || '');
    var head = h('button', { type: 'button', class: 'ui-tcl__head', 'aria-expanded': opts.open ? 'true' : 'false' },
      h('span', { class: 'ui-tcl__icon', 'aria-hidden': 'true' }, icon(opts.icon || 'zap')),
      h('span', { class: 'ui-tcl__main' },
        h('span', { class: 'ui-tcl__name', text: opts.name }),
        h('span', { class: 'ui-tcl__summary', text: opts.summary || '' })),
      statusNode,
      h('span', { class: 'ui-tcl__chevron', 'aria-hidden': 'true' }, icon('chevdown')));
    var sections = h('div', { class: 'ui-tcl__sections' });
    if (opts.error) {
      sections.appendChild(h('div', { class: 'ui-tcl__error' },
        h('p', { class: 'ui-tcl__error-text', text: opts.error })));
    }
    (opts.sections || []).forEach(function (s) {
      var raw = typeof s.code === 'string' ? s.code : JSON.stringify(s.code, null, 2);
      var code = h('pre', { class: 'ui-tcl__code', 'data-scroll': s.scroll || null },
        h('code', { html: s.plain ? esc(raw) : window.AUI.highlightJSON(raw) }));
      var copyBtn = h('button', { type: 'button', class: 'ui-tcl__copy', 'aria-label': '复制' + s.label, title: '复制' }, icon('copy'));
      copyBtn.addEventListener('click', function () {
        AUI.copy(raw, s.label + '已复制');
        copyBtn.setAttribute('data-copied', '');
        setTimeout(function () { copyBtn.removeAttribute('data-copied'); }, 1400);
      });
      sections.appendChild(h('div', { class: 'ui-tcl__section' },
        h('div', { class: 'ui-tcl__section-head' }, h('span', { class: 'ui-tcl__label', text: s.label }), copyBtn),
        code));
    });
    if (opts.extra) sections.appendChild(opts.extra);
    var bodyEl = h('div', { class: 'ui-tcl__body' }, h('div', { class: 'ui-tcl__clip' }, sections));
    head.addEventListener('click', function () {
      var open = root.hasAttribute('data-open');
      if (open) root.removeAttribute('data-open'); else root.setAttribute('data-open', '');
      head.setAttribute('aria-expanded', open ? 'false' : 'true');
    });
    root.appendChild(head);
    root.appendChild(bodyEl);
    return root;
  };

  /* ---------- 异步 op 轮询 ---------- */
  window.AUI.poll = function (callId, callbacks) {
    var stopped = false;
    var timer = setInterval(function () {
      if (stopped) return;
      if (++ticks > 600) { stop(); if (callbacks.onError) callbacks.onError({ message: '轮询超限（600 次）' }); return; }
      execTool('call_status', { org_id: window.CTX().org, call_id: callId }).then(function (res) {
        if (stopped) return;
        if (!res || res.ok === false) { stop(); if (callbacks.onError) callbacks.onError(res ? res.error : { message: 'poll failed' }); return; }
        if (res.status === 'running') { if (callbacks.onProgress) callbacks.onProgress(res); return; }
        stop();
        if (callbacks.onDone) callbacks.onDone(res);
      }).catch(function (e) {
        stop();
        if (callbacks.onError) callbacks.onError({ message: String((e && e.message) || e) });
      });
    }, 1000); // M16：对齐界面稿 §10-6（1000ms × 600 上限）
    var ticks = 0;
    function stop() { stopped = true; clearInterval(timer); }
    if (window.APP && window.APP.track) window.APP.track(stop);
    return stop;
  };

  /* ---------- 进度条 ---------- */
  AUI.progress = function () {
    var bar = h('div', { class: 'aui-progress__bar' });
    var phase = h('span', { text: '排队' });
    var pct = h('span', { class: 'spacer', style: 'text-align:right', text: '0%' });
    var root = h('div', { class: 'aui-progress' },
      h('div', { class: 'aui-progress__track' }, bar),
      h('div', { class: 'aui-progress__meta' }, window.AUI.spinner(12), phase, pct));
    return {
      root: root,
      update: function (res) {
        bar.style.width = (res.progress || 0) + '%';
        phase.textContent = res.phase || '';
        pct.textContent = (res.progress || 0) + '% · ' + AUI.fmt(res.elapsed_ms || 0) + 'ms';
      },
      finish: function () { bar.style.width = '100%'; }
    };
  };

  /* ---------- 手写 SVG 图表 ---------- */
  var svgNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    var el = document.createElementNS(svgNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }
  /* 堆叠柱趋势图：成功=info 主色 / 失败=红 / 已拒绝=中性 */
  AUI.trendChart = function (buckets, opts) {
    opts = opts || {};
    var W = 640, H = 190, padL = 36, padR = 8, padT = 12, padB = 24;
    var iw = W - padL - padR, ih = H - padT - padB;
    var max = Math.max.apply(null, buckets.map(function (b) { return b.ok + b.fail + b.rej; }).concat([1]));
    var step = Math.max(1, Math.ceil(max / 4 / 10) * 10);
    var top = step * 4;
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'chart-svg', role: 'img', 'aria-label': opts.ariaLabel || '调用趋势' });
    for (var g = 0; g <= 4; g++) {
      var y = padT + ih - ih * g / 4;
      svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: y, y2: y, stroke: 'var(--aui-border)', 'stroke-width': 1, 'stroke-dasharray': g === 0 ? '' : '3 4' }));
      var t = svgEl('text', { x: padL - 6, y: y + 4, 'text-anchor': 'end', 'font-size': 10, fill: 'var(--aui-muted)' });
      t.textContent = AUI.fmt(step * g);
      svg.appendChild(t);
    }
    var n = buckets.length;
    var slot = iw / n;
    var bw = Math.min(26, slot * 0.56);
    buckets.forEach(function (b, i) {
      var x = padL + slot * i + (slot - bw) / 2;
      var total = b.ok + b.fail + b.rej;
      var group = svgEl('g', {});
      var title = svgEl('title', {});
      title.textContent = b.label + ' · 成功 ' + AUI.fmt(b.ok) + ' · 失败 ' + AUI.fmt(b.fail) + ' · 已拒绝 ' + AUI.fmt(b.rej) + ' · 总量 ' + AUI.fmt(total);
      group.appendChild(title);
      var yCursor = padT + ih;
      [['ok', 'var(--aui-info)'], ['fail', 'var(--aui-red)'], ['rej', 'var(--aui-border-strong)']].forEach(function (seg) {
        var v = b[seg[0]];
        if (!v) return;
        var hh = ih * v / top;
        yCursor -= hh;
        group.appendChild(svgEl('rect', { x: x, y: yCursor, width: bw, height: Math.max(1, hh), rx: 1.5, fill: seg[1] }));
      });
      if (total === 0) group.appendChild(svgEl('rect', { x: x, y: padT + ih - 1, width: bw, height: 1, fill: 'var(--aui-border)' }));
      var hit = svgEl('rect', { x: padL + slot * i, y: padT, width: slot, height: ih, fill: 'transparent' });
      group.appendChild(hit);
      if (opts.onHover) {
        group.addEventListener('mouseenter', function () { opts.onHover(b); });
        group.addEventListener('mouseleave', function () { opts.onHover(null); });
      }
      svg.appendChild(group);
      var every = n > 16 ? 3 : (n > 8 ? 2 : 1);
      if (i % every === 0 || i === n - 1) {
        var lb = svgEl('text', { x: padL + slot * i + slot / 2, y: H - 8, 'text-anchor': 'middle', 'font-size': 10, fill: 'var(--aui-muted)' });
        lb.textContent = b.label;
        svg.appendChild(lb);
      }
    });
    return svg;
  };
  /* 占比环图：API vs MCP，双 hue + 直接标注 */
  AUI.donutChart = function (parts, centerLabel) {
    var S = 168, r = 58, cx = S / 2, cy = S / 2, sw = 20;
    var total = parts.reduce(function (s, p) { return s + p.value; }, 0) || 1;
    var svg = svgEl('svg', { viewBox: '0 0 ' + S + ' ' + S, class: 'chart-svg', style: 'max-width:190px;margin:0 auto', role: 'img', 'aria-label': '类型占比' });
    var C = 2 * Math.PI * r;
    var acc = 0;
    parts.forEach(function (p) {
      var frac = p.value / total;
      var circle = svgEl('circle', {
        cx: cx, cy: cy, r: r, fill: 'none', stroke: p.color, 'stroke-width': sw,
        'stroke-dasharray': (C * frac - 2) + ' ' + (C - C * frac + 2),
        'stroke-dashoffset': -acc * C + C / 4,
        'stroke-linecap': 'butt'
      });
      var title = svgEl('title', {});
      title.textContent = p.label + ' ' + AUI.fmt(p.value) + '（' + (frac * 100).toFixed(1) + '%）';
      circle.appendChild(title);
      svg.appendChild(circle);
      acc += frac;
    });
    var big = svgEl('text', { x: cx, y: cy - 2, 'text-anchor': 'middle', 'font-size': 22, 'font-weight': 600, fill: 'var(--aui-ink)' });
    big.textContent = AUI.fmt(total);
    var small = svgEl('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', 'font-size': 10.5, fill: 'var(--aui-muted)' });
    small.textContent = centerLabel || '今日调用';
    svg.appendChild(big); svg.appendChild(small);
    return svg;
  };

  /* ---------- 处理链路时间线 ---------- */
  AUI.pipeline = function (stages) {
    var ul = h('ul', { class: 'timeline' });
    stages.forEach(function (s) {
      ul.appendChild(h('li', { class: 'timeline__item', 'data-state': s.state },
        h('span', { class: 'timeline__dot', 'aria-hidden': 'true' }),
        h('div', { class: 'timeline__main' },
          h('div', { class: 'timeline__title' }, s.name,
            h('span', { class: 'timeline__ms', text: s.state === 'skip' ? '跳过' : AUI.fmt(s.ms) + 'ms' })),
          (s.err || s.note) ? h('div', { class: 'timeline__note', text: s.err || s.note }) : null)));
    });
    return ul;
  };

  /* ---------- 通用小件 ---------- */
  window.AUI.banner = function (opts) {
    return h('div', { class: 'aui-banner', 'data-tone': opts.tone, role: 'status' },
      h('span', { 'aria-hidden': 'true', style: 'display:inline-flex' }, icon(opts.icon || 'alert', 16)),
      h('span', { class: 'aui-banner__text' }, opts.text),
      opts.action || null);
  };
  window.AUI.result = function (tone, title, sub, extra) {
    return h('div', { class: 'aui-result', 'data-tone': tone },
      h('div', { class: 'aui-result__title' }, icon(tone === 'success' ? 'check' : 'alert', 15), title),
      sub ? h('div', { class: 'aui-result__sub', text: sub }) : null,
      extra || null);
  };
  window.AUI.sectionTitle = function (text) { return h('h4', { class: 'form-section__title', text: text }); };
})();
/* ======== 40-views-overview.js ======== */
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
/* ======== 41-views-connectors.js ======== */
/* ============================================================
   P2 API 配置 / P3 MCP 配置（client 版）：镜像列表 + 异步详情/写操作
   ============================================================ */
(function () {
  'use strict';

  var h = window.AUI.h;
  window.VIEWS = window.VIEWS || {};
  window.RUN = window.RUN || {};
  function t(k, p) { return window.t(k, p); }
  function todayCountOf(cid) {
    var hit = ((window.DASH && window.DASH.health) || []).filter(function (x) { return x.id === cid; })[0];
    return hit ? hit.today : 0;
  }

  var AUTH_KEY = { none: 'common.auth.none', bearer: 'common.auth.bearer', apikey: 'common.auth.apikey', basic: 'common.auth.basic', oauth2: 'common.auth.oauth2' };
  var TRANS_KEY = { stdio: 'p3.trans.stdio', sse: 'p3.trans.sse', http: 'p3.trans.http' };

  /* ---------- 通用行编辑器 ---------- */
  window.RUN.kvEditor = function (opts) {
    var wrap = h('div', { class: 'kvrows' });
    function addRow(data) {
      data = data || {};
      var row = h('div', { class: 'kvrows__row', 'data-cols': opts.cols, style: opts.grid || null });
      var inputs = {};
      opts.fields.forEach(function (f) {
        if (f.type === 'select') {
          var ctl = window.AUI.select({ options: f.options, value: data[f.key] != null ? String(data[f.key]) : f.def, size: 'sm',
            onChange: opts.onRow ? function (v) { opts.onRow(inputs, v, f.key); } : null });
          inputs[f.key] = ctl.select;
          row.appendChild(ctl.root);
        } else {
          var tf = window.AUI.textField({ value: data[f.key], placeholder: f.ph, type: f.type === 'password' ? 'password' : 'text', size: 'sm' });
          inputs[f.key] = tf.input;
          row.appendChild(tf.root);
        }
      });
      var del = window.AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('common.delRow'), onClick: function () { row.remove(); } });
      del.classList.add('kvrows__del');
      row.appendChild(del);
      row._inputs = inputs;
      wrap.appendChild(row);
      if (opts.onRow) opts.fields.forEach(function (f) { if (f.type === 'select') opts.onRow(inputs, inputs[f.key].value, f.key); });
    }
    (opts.rows || []).forEach(addRow);
    var root = h('div', { style: 'display:grid;gap:6px' }, wrap,
      h('div', {}, window.AUI.button(opts.addLabel || t('common.addRow'), { icon: 'plus', variant: 'ghost', onClick: function () { addRow(); } })));
    return {
      root: root,
      value: function () {
        return Array.prototype.map.call(wrap.children, function (row) {
          var o = {};
          opts.fields.forEach(function (f) { o[f.key] = row._inputs[f.key].value.trim(); });
          return o;
        }).filter(function (o) { return opts.fields.some(function (f) { return o[f.key] !== ''; }); });
      }
    };
  };

  window.RUN.mapEditor = function (rows) {
    var ed = window.RUN.kvEditor({
      cols: 5, grid: 'minmax(0,1.2fr) minmax(0,1fr) 104px 78px 32px', addLabel: t('dlg.map.add'),
      fields: [
        { key: 'src', ph: '$.orderNo' },
        { key: 'target', ph: t('dlg.map.target') },
        { key: 'type', type: 'select', options: [[t('dlg.map.tStr'), t('dlg.map.tStr')], [t('dlg.map.tNum'), t('dlg.map.tNum')], [t('dlg.map.tDate'), t('dlg.map.tDate')], [t('dlg.map.tBool'), t('dlg.map.tBool')]], def: t('dlg.map.tStr') },
        { key: 'required', type: 'select', options: [['1', t('dlg.map.req')], ['0', t('dlg.map.opt')]], def: '0' }
      ],
      rows: (rows || []).map(function (m) { return { src: m.src, target: m.target, type: m.type, required: m.required ? '1' : '0' }; })
    });
    return { root: ed.root, value: function () {
      return ed.value().map(function (o) { return { src: o.src, target: o.target, type: o.type, required: o.required === '1' }; });
    } };
  };

  function paramEditor(rows) {
    var ed = window.RUN.kvEditor({
      cols: 5, grid: 'minmax(0,1fr) 92px 92px minmax(0,1fr) 32px', addLabel: t('dlg.param.add'),
      fields: [
        { key: 'name', ph: t('dlg.param.name') },
        { key: 'pos', type: 'select', options: [['Query', 'Query'], ['Path', 'Path'], ['Body', 'Body'], ['Header', 'Header']], def: 'Query' },
        { key: 'type', type: 'select', options: [[t('dlg.map.tStr'), t('dlg.map.tStr')], [t('dlg.map.tNum'), t('dlg.map.tNum')], [t('dlg.map.tBool'), t('dlg.map.tBool')]], def: t('dlg.map.tStr') },
        { key: 'def', ph: t('dlg.param.def') }
      ],
      rows: rows || []
    });
    return { root: ed.root, value: function () {
      return ed.value().map(function (o) {
        var old = (rows || []).filter(function (r) { return r.name === o.name; })[0];
        return { name: o.name, pos: o.pos, type: o.type, def: o.def, required: old ? !!old.required : false };
      });
    } };
  }

  function paramMapEditor(rows) {
    return window.RUN.kvEditor({
      cols: 4, grid: 'minmax(0,1fr) 104px minmax(0,1.2fr) 32px', addLabel: t('dlg.pmap.add'),
      fields: [
        { key: 'name', ph: t('dlg.param.name') },
        { key: 'source', type: 'select', options: [['fixed', t('dlg.pmap.fixed')], ['expr', t('dlg.pmap.expr')], ['runtime', t('dlg.pmap.runtime')]], def: 'fixed' },
        { key: 'value', ph: '${today-1d}' }
      ],
      rows: rows || [],
      onRow: function (inputs, v, key) {
        if (key !== 'source') return;
        inputs.value.disabled = v === 'runtime';
        inputs.value.placeholder = v === 'runtime' ? t('dlg.pmap.runtimePh') : (v === 'expr' ? '${today-1d}' : t('dlg.pmap.fixedPh'));
      }
    });
  }

  /* ---------- 写入配置块 ---------- */
  function writeConfig(init) {
    init = init || {};
    var rootTf = window.AUI.textField({ value: init.root, placeholder: t('dlg.write.rootPh') });
    var tableSel = window.AUI.select({
      options: [['', t('dlg.write.noTable')]].concat(((window.DASH && window.DASH.tables) || TABLES()).map(function (tb) { return [tb.name, tb.label || tb.name]; })),
      value: init.table || ''
    });
    var modeSel = window.AUI.select({ options: [['insert', t('dlg.write.insert')], ['upsert', t('dlg.write.upsert')]], value: init.mode || 'insert' });
    var keyTf = window.AUI.textField({ value: init.match_key || init.matchKey || '', placeholder: 'order_no' });
    var keyField = window.AUI.field({ label: t('dlg.write.matchKey'), hint: t('dlg.write.matchKeyHint') }, keyTf.root);
    function syncMode() { keyField.root.style.display = modeSel.select.value === 'upsert' ? '' : 'none'; }
    modeSel.select.addEventListener('change', syncMode);
    syncMode();
    // v0.3.0 §15.3-2：Schema 不匹配策略（自动加列（默认）/ 报错；旧端点回显既有值，缺省 auto_add_column）
    var smSel = window.AUI.select({ options: [['auto_add_column', t('dlg.write.schemaAuto')], ['error', t('dlg.write.schemaError')]],
      value: init.on_schema_mismatch || init.onSchemaMismatch || 'auto_add_column' });
    var maps = window.RUN.mapEditor(init.mappings);
    var root = h('div', { class: 'form-section' },
      window.AUI.sectionTitle(t('dlg.write.title')),
      h('div', { class: 'form-grid', 'data-cols': '2' },
        window.AUI.field({ label: t('dlg.write.root'), hint: t('dlg.write.rootHint') }, rootTf.root).root,
        window.AUI.field({ label: t('dlg.write.table') }, tableSel.root).root,
        window.AUI.field({ label: t('dlg.write.mode') }, modeSel.root).root,
        keyField.root,
        window.AUI.field({ label: t('dlg.write.schemaMismatch'), hint: t('dlg.write.schemaHint') }, smSel.root).root),
      window.AUI.field({ label: t('dlg.write.maps'), hint: t('dlg.write.mapsHint') }, maps.root).root);
    return { root: root, value: function () {
      return { root: rootTf.input.value.trim(), table: tableSel.select.value, mode: modeSel.select.value,
        match_key: modeSel.select.value === 'upsert' ? keyTf.input.value.trim() : '', mappings: maps.value(),
        on_schema_mismatch: smSel.select.value };
    } };
  }
  function TABLES() { return ((window.DASH && window.DASH.tables) || []).map(function (x) { return { name: x.name, label: x.label || x.name }; }); }

  /* ---------- v0.3.0 §15.1 配额分组块（P2/P3 连接器编辑 Modal 共用） ---------- */
  function quotaFields(c) {
    var qEn = window.AUI.switch({ checked: c ? !!(c.quota_enabled || c.quotaEnabled) : false, label: t('dlg.api.quotaEnable'), desc: t('dlg.api.quotaEnableDesc') });
    var qLimitTf = window.AUI.textField({ value: c ? (c.quota_limit != null ? c.quota_limit : (c.quotaLimit != null ? c.quotaLimit : 0)) : 0, type: 'number', min: 0 });
    var qWinSel = window.AUI.select({ options: [['day', t('p1.quota.day')], ['hour', t('p1.quota.hour')]], value: c ? (c.quota_window || c.quotaWindow || 'day') : 'day' });
    function syncQ() { qLimitTf.root.style.display = qWinSel.root.style.display = qEn.input.checked ? '' : 'none'; }
    qEn.input.addEventListener('change', syncQ); syncQ();
    var root = h('div', { class: 'form-grid' },
      qEn.root,
      h('div', { class: 'form-grid', 'data-cols': '2' },
        window.AUI.field({ label: t('dlg.api.quotaLimit') }, qLimitTf.root).root,
        window.AUI.field({ label: t('dlg.api.quotaWindow') }, qWinSel.root).root));
    return { root: root, value: function () {
      return { quota_enabled: !!qEn.input.checked, quota_limit: Math.max(0, Math.round(Number(qLimitTf.input.value) || 0)), quota_window: qWinSel.select.value };
    } };
  }

  /* ---------- 试调用 / 重试：进度 + 结果 ---------- */
  window.RUN.resultNodes = function (res) {
    var nodes = [];
    if (res.status === 'completed') {
      nodes.push(window.AUI.result('success', t('run.done'),
        t('run.doneSub', { dur: window.AUI.fmt(res.duration_ms),
          write: res.dry_run ? t('run.dryNoWrite') : (res.rows_written != null ? t('run.wrote', { n: res.rows_written, table: res.table || '' }) : t('run.noTable')) }),
        null));
    } else if (res.status === 'rejected') {
      nodes.push(window.AUI.result('warning', t('run.rejected'), res.error ? res.error.message : t('run.rejectedSub')));
    } else {
      nodes.push(window.AUI.result('danger', t('run.failed', { code: res.error && res.error.code ? ' · ' + res.error.code : '' }),
        res.error ? res.error.message : t('run.unknown')));
    }
    var links = h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px' });
    if (res.log_id) links.appendChild(window.AUI.button(t('run.viewLog', { id: res.log_id }), { icon: 'logs', onClick: function () { window.APP.goto('logs', { open: res.log_id }); } }));
    if (res.ticket_id) links.appendChild(window.AUI.button(t('run.viewTicket', { id: res.ticket_id }), { icon: 'exceptions', onClick: function () { window.APP.goto('exceptions', { open: res.ticket_id }); } }));
    if (links.children.length) nodes.push(links);
    return nodes;
  };

  window.RUN.runDialog = function (opts) {
    var prog = window.AUI.progress();
    var body = h('div', { style: 'display:grid;gap:12px' },
      opts.intro ? h('p', { class: 'muted', style: 'margin:0;font-size:13px', text: opts.intro }) : null,
      prog.root);
    var stop = null;
    var dlg = window.AUI.dialog({
      title: opts.title, desc: opts.desc, size: 'sm', body: body,
      buttons: [{ label: t('common.cancel'), onClick: function (d) { d.close(); } }],
      onClose: function () { if (stop) stop(); }
    });
    stop = window.AUI.poll(opts.callId, {
      onProgress: function (res) { prog.update(res); },
      onDone: function (res) {
        prog.finish();
        body.innerHTML = '';
        window.RUN.resultNodes(res).forEach(function (n) { body.appendChild(n); });
        dlg.foot.innerHTML = '';
        (opts.extraButtons ? opts.extraButtons(res) : []).forEach(function (b) {
          dlg.foot.appendChild(window.AUI.button(b.label, { variant: b.variant || 'secondary', icon: b.icon, onClick: function () { b.onClick(dlg); } }));
        });
        dlg.foot.appendChild(window.AUI.button(t('common.close'), { onClick: function () { dlg.close(); } }));
        if (opts.onDone) opts.onDone(res);
        window.APP.refreshBadges();
      },
      onError: function (e) {
        body.innerHTML = '';
        body.appendChild(window.AUI.result('danger', t('run.pollFail'), e.message));
      }
    });
    return dlg;
  };

  /* ---------- 宿主定时绑定引导 ---------- */
  window.RUN.guideModal = function (task, after) {
    var payload = null;
    execTool('task_update', { org_id: window.CTX().org, id: task.task_id }).then(function (r) {
      payload = r.ok ? r.host_schedule_request : null;
      render();
    });
    function render() {
      var tcl = window.AUI.tcl({
        name: 'schedule_create', icon: 'clock', open: true,
        summary: t('guide.summary'), statusText: payload ? t('guide.pending') : t('common.loading'),
        sections: payload ? [{ label: t('guide.args'), code: payload }] : []
      });
      var dlg = window.AUI.dialog({
        title: t('guide.title', { id: task.task_id }),
        desc: t('guide.desc'),
        body: h('div', { style: 'display:grid;gap:10px' }, tcl,
          h('p', { class: 'muted', style: 'margin:0;font-size:12px', text: t('guide.hint', { prompt: payload ? payload.prompt : '执行 M10 AI Connector 采集任务 ' + task.task_id }) })),
        buttons: [
          { label: t('guide.copyReq'), icon: 'copy', onClick: function () { if (payload) window.AUI.copy(JSON.stringify(payload, null, 2), t('guide.copied')); } },
          { label: t('common.close'), variant: 'primary', onClick: function (d) { d.close(); if (after) after(); } }
        ]
      });
      return dlg;
    }
    return render();
  };

  /* ---------- 调度表单块 ---------- */
  function scheduleFields(init) {
    init = init || { type: 'daily', time: '08:00:00' };
    var typeSel = window.AUI.select({ options: [['daily', t('sched.daily')], ['weekly', t('sched.weekly')], ['every', t('sched.every')], ['cron', 'Cron']], value: init.type });
    var timeTf = window.AUI.textField({ value: init.time || '08:00:00', placeholder: 'HH:MM:SS' });
    var secTf = window.AUI.textField({ value: init.seconds || 300, type: 'number', min: 30 });
    var exprTf = window.AUI.textField({ value: init.expr || '0 6 * * 1', placeholder: 'm h d M w' });
    var wdWrap = h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' });
    var wdChecks = [];
    var wdNames = [t('sched.mon'), t('sched.tue'), t('sched.wed'), t('sched.thu'), t('sched.fri'), t('sched.sat'), t('sched.sun')];
    wdNames.forEach(function (lb, i) {
      var cb = h('input', { type: 'checkbox', checked: (init.weekdays || [1, 3, 5]).indexOf(i + 1) >= 0, style: 'accent-color:var(--aui-info)' });
      wdChecks.push(cb);
      wdWrap.appendChild(h('label', { style: 'display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--aui-ink)' }, cb, lb));
    });
    var timeField = window.AUI.field({ label: t('sched.time') }, timeTf.root);
    var wdField = window.AUI.field({ label: t('sched.wd') }, wdWrap);
    var secField = window.AUI.field({ label: t('sched.sec'), hint: t('sched.secHint') }, secTf.root);
    var exprField = window.AUI.field({ label: 'Cron', hint: t('sched.cronHint') }, exprTf.root);
    function sync() {
      var ty = typeSel.select.value;
      timeField.root.style.display = (ty === 'daily' || ty === 'weekly') ? '' : 'none';
      wdField.root.style.display = ty === 'weekly' ? '' : 'none';
      secField.root.style.display = ty === 'every' ? '' : 'none';
      exprField.root.style.display = ty === 'cron' ? '' : 'none';
    }
    typeSel.select.addEventListener('change', sync); sync();
    var root = h('div', { class: 'form-grid', 'data-cols': '2' },
      window.AUI.field({ label: t('sched.type') }, typeSel.root).root,
      timeField.root, wdField.root, secField.root, exprField.root);
    return { root: root, value: function () {
      var ty = typeSel.select.value;
      if (ty === 'daily') return { type: ty, time: timeTf.input.value.trim() || '08:00:00' };
      if (ty === 'weekly') return { type: ty, time: timeTf.input.value.trim() || '08:00:00',
        weekdays: wdChecks.map(function (c, i) { return c.checked ? i + 1 : 0; }).filter(Boolean) };
      if (ty === 'every') return { type: ty, seconds: Math.max(60, Number(secTf.input.value) || 300) };
      return { type: 'cron', expr: exprTf.input.value.trim() || '0 6 * * 1' };
    } };
  }
  function scheduleText(s) {
    if (s.type === 'daily') return t('sched.txtDaily', { time: s.time });
    if (s.type === 'weekly') return t('sched.txtWeekly', { days: (s.weekdays || []).map(function (d) { return [t('sched.mon'), t('sched.tue'), t('sched.wed'), t('sched.thu'), t('sched.fri'), t('sched.sat'), t('sched.sun')][d - 1]; }).join('/'), time: s.time });
    if (s.type === 'every') return t('sched.txtEvery', { n: s.seconds });
    return t('sched.txtCron', { expr: s.expr });
  }
  window.RUN.scheduleText = scheduleText;

  /* ---------- 采集任务子页 ---------- */
  function tasksTab(kind, rerender) {
    var wrap = h('div');
    wrap.appendChild(window.AUI.skeletonBlock(4));
    execTool('task_list', { org_id: window.CTX().org, kind: kind }).then(function (res) {
      var items = res.items || [];
      wrap.innerHTML = '';
      var newBtn = window.AUI.button(t('task.new'), { variant: 'primary', icon: 'plus', onClick: function () { taskDialog(kind, null, rerender); } });
      var table = items.length ? window.AUI.table({
        columns: [
          { label: t('task.col.name'), render: function (x) { return h('div', { class: 'cell-main' }, h('span', { class: 'cell-title', text: x.name }), h('span', { class: 'cell-sub mono', text: x.task_id + ' → ' + (x.target_name || x.target) })); } },
          { label: t('task.col.conn'), render: function (x) { return x.connector || x.connector_id; } },
          { label: t('task.col.sched'), render: function (x) { return h('span', { class: 'num', text: scheduleText(x.schedule) }); } },
          { label: t('task.col.host'), render: function (x) {
            return x.host_schedule_id ? window.AUI.badge(x.host_schedule_id, 'success', { size: 'sm' })
              : (x.enabled ? window.AUI.badge(t('task.unbound'), 'warning', { dot: true, size: 'sm' }) : window.AUI.badge(t('task.unbound'), 'neutral', { size: 'sm' }));
          } },
          { label: t('task.col.lastRun'), class: 'num', render: function (x) {
            return x.last_run ? h('span', {}, h('span', { title: window.AUI.full(x.last_run) + '（' + window.AUI.tzName() + '）', text: window.AUI.full(x.last_run) }), ' ',
              x.last_ok ? window.AUI.badge(t('common.st.success'), 'success', { size: 'sm' }) : window.AUI.badge(t('common.st.fail'), 'danger', { size: 'sm' })) : '—';
          } },
          { label: t('common.enable'), width: '56px', render: function (x) {
            var sw = window.AUI.switch({ checked: x.enabled, size: 'sm', ariaLabel: t('common.enable') + ' ' + x.name, onChange: function (on) {
              execTool('task_update', { org_id: window.CTX().org, id: x.task_id, enabled: on }).then(function (r) {
                if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); rerender(); return; }
                window.AUI.toast(on ? (x.host_schedule_id ? t('toast.taskOn') : t('toast.taskOnUnbound')) : t('toast.taskOff'), on && !x.host_schedule_id ? 'warning' : 'success');
                window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
              });
            } });
            return sw.root;
          } },
          { label: t('task.col.ops'), width: '150px', render: function (x) {
            return h('div', { class: 'cell-ops' },
              window.AUI.button('', { icon: 'play', iconOnly: true, variant: 'ghost', title: t('task.runNow'), onClick: function () {
                execTool('call_start', { org_id: window.CTX().org, task_id: x.task_id }).then(function (r) {
                  if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                  window.RUN.runDialog({ title: t('task.runTitle', { name: x.name }), desc: t('task.runDesc', { cid: r.call_id }), callId: r.call_id, onDone: rerender });
                });
              } }),
              !x.host_schedule_id ? window.AUI.button(t('task.bind'), { variant: 'ghost', onClick: function () { window.RUN.guideModal(x, rerender); } }) : null,
              window.AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('task.edit'), onClick: function () { taskDialog(kind, x, rerender); } }),
              window.AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('task.del'), onClick: function () {
                window.AUI.confirm({
                  title: t('task.delTitle', { id: x.task_id }),
                  desc: x.host_schedule_id ? t('task.delDescBound', { sid: x.host_schedule_id }) : t('task.delDescFree'),
                  confirmLabel: t('common.delete'), danger: true,
                  onConfirm: function () {
                    execTool('task_delete', { org_id: window.CTX().org, id: x.task_id }).then(function (r) {
                      window.AUI.toast(r.ok ? (x.host_schedule_id ? t('toast.taskDelBound', { sid: x.host_schedule_id }) : t('toast.taskDel')) : r.error.message, r.ok ? 'success' : 'danger');
                      window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
                    });
                  }
                });
              } }));
          } }
        ],
        rows: items
      }) : window.AUI.empty({ title: t('task.emptyTitle', { kind: kind }), text: t('task.emptyText'), action: newBtn });
      wrap.appendChild(window.AUI.panel({
        title: t('task.title', { kind: kind }), subtitle: t('task.sub'),
        actions: newBtn, body: table,
        footer: h('span', {}, t('task.foot', { total: res.total || items.length, unbound: res.unbound_enabled || 0 }))
      }));
    });
    return wrap;
  }

  function taskDialog(kind, task, rerender) {
    var pool = (window.DB && (kind === 'API' ? window.DB.api : window.DB.mcp) || []).filter(function (c) { return c.enabled; });
    var nameF = window.AUI.field({ label: t('task.f.name'), required: true }, window.AUI.textField({ value: task ? task.name : '', placeholder: t('task.f.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var connSel = window.AUI.select({ options: pool.map(function (c) { return [c.id, c.name]; }), value: task ? task.connector_id : (pool[0] && pool[0].id) });
    var targetSel = window.AUI.select({ options: [] });
    function fillTargets() {
      var c = pool.filter(function (x) { return x.id === connSel.select.value; })[0];
      targetSel.select.innerHTML = '';
      if (!c) return;
      var infoTool = kind === 'API' ? 'api_info' : 'mcp_info';
      execTool(infoTool, { org_id: window.CTX().org, id: c.id }).then(function (r) {
        targetSel.select.innerHTML = '';
        if (!r.ok) return;
        var opts = kind === 'API'
          ? (r.endpoints || []).filter(function (i) { return i.enabled !== false; }).map(function (i) { return [i.id, i.name + ' · ' + i.method + ' ' + i.path]; })
          : (r.tools || []).filter(function (x) { return x.checked && x.mapping !== 'invalid'; }).map(function (x) { return [x.name, x.name + ' · ' + (x.desc || '')]; });
        opts.forEach(function (o) { targetSel.select.appendChild(h('option', { value: o[0], text: o[1], selected: task && task.target === o[0] })); });
      });
    }
    connSel.select.addEventListener('change', fillTargets); fillTargets();
    var sched = scheduleFields(task ? task.schedule : null);
    window.AUI.dialog({
      title: task ? t('task.editTitle', { id: task.task_id }) : t('task.newTitle', { kind: kind }),
      desc: task ? null : t('task.newDesc'),
      body: h('div', { class: 'form-grid' }, nameF.root,
        h('div', { class: 'form-grid', 'data-cols': '2' },
          window.AUI.field({ label: t('task.f.conn'), required: true }, connSel.root).root,
          window.AUI.field({ label: kind === 'API' ? t('task.f.endpoint') : t('task.f.tool'), required: true }, targetSel.root).root),
        window.AUI.sectionTitle(t('sched.section', { tz: task && task.time_zone ? task.time_zone : 'Asia/Shanghai' })), sched.root),
      buttons: [
        { label: t('common.cancel') },
        { label: task ? t('common.save') : t('task.create'), variant: 'primary', onClick: function (d) {
          if (!nameInput.value.trim()) { nameF.setError(t('err.taskName')); nameInput.focus(); return; }
          var args = { org_id: window.CTX().org, name: nameInput.value.trim(), connector_id: connSel.select.value, target: targetSel.select.value, schedule: sched.value(), time_zone: task && task.time_zone ? task.time_zone : window.CTX().tz };
          var p = task ? execTool('task_update', { org_id: window.CTX().org, id: task.task_id, name: args.name, schedule: args.schedule, time_zone: args.time_zone })
            : execTool('task_create', args);
          p.then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            d.close(); window.APP.refreshMirror().then(function(){ window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); }); });
            if (!task) { window.AUI.toast(t('toast.taskCreated'), 'success'); window.RUN.guideModal(r.task, rerender); }
            else window.AUI.toast(t('toast.saved'), 'success'); window.APP.refreshMirror();
          });
        } }
      ]
    });
  }

  /* ---------- 连接测试 ---------- */
  function testAction(c, isApi, btn, after) {
    window.AUI.setLoading(btn, true);
    execTool(isApi ? 'api_test' : 'mcp_test', { org_id: window.CTX().org, id: c.id }).then(function (r) {
      window.AUI.setLoading(btn, false);
      if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
      var x = r.result;
      if (x.ok) {
        window.AUI.toast(t('toast.testOk', { cost: x.cost, extra: x.server ? ' · ' + x.server + (x.protocol ? ' · ' + t('p3.protocol', { v: x.protocol }) : '') : '' }), 'success');
      } else {
        window.AUI.dialog({
          title: t('toast.testFailTitle', { name: c.name }), size: 'sm',
          body: h('div', { style: 'display:grid;gap:10px' },
            window.AUI.result('danger', t('test.cat', { cat: x.category, cost: x.cost }), x.msg),
            h('p', { style: 'margin:0;font-size:13px;color:var(--aui-ink)', text: x.advice })),
          buttons: [{ label: t('common.ok'), variant: 'primary' }]
        });
      }
      if (after) after();
    }).catch(function (e) { window.AUI.setLoading(btn, false); window.AUI.toast(String((e && e.message) || e), 'danger'); });
  }

  /* ---------- 试调用 ---------- */
  function trialDialog(c, isApi, rerender) {
    var wrap = h('div');
    wrap.appendChild(window.AUI.skeletonBlock(3));
    var startRef = null;
    var dlg = window.AUI.dialog({
      title: t('run.trialTitle', { name: c.name }), size: 'sm',
      desc: t('run.trialDesc'),
      body: wrap,
      buttons: [
        { label: t('common.cancel') },
        { label: t('run.start'), variant: 'primary', icon: 'play', onClick: function (d) { if (startRef) startRef(d); } }
      ]
    });
    var infoTool = isApi ? 'api_info' : 'mcp_info';
    execTool(infoTool, { org_id: window.CTX().org, id: c.id }).then(function (r) {
      if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); dlg.close(); return; }
      var targets = isApi
        ? (r.endpoints || []).filter(function (i) { return i.enabled !== false; }).map(function (i) { return [i.name, i.name + ' · ' + i.method + ' ' + i.path]; })
        : (r.tools || []).filter(function (x) { return x.checked && x.mapping !== 'invalid'; }).map(function (x) { return [x.name, x.name + ' · ' + (x.desc || '')]; });
      wrap.innerHTML = '';
      if (!targets.length) {
        wrap.appendChild(h('p', { class: 'muted', style: 'font-size:13px;margin:0', text: isApi ? t('toast.noEndpoints') : t('toast.noTools') }));
        var footBtn = dlg.foot.querySelector('.ui-button:last-child');
        if (footBtn) footBtn.disabled = true;
        return;
      }
      // M4c：按目标生成入参表单（runtime / 必填参数可改；call_start.params 透传）
      var paramInputs = {};
      var paramWrap = h('div', { class: 'form-grid', 'data-cols': '2' });
      var targetsInfo = {};
      (isApi ? (r.endpoints || []) : (r.tools || [])).forEach(function (x) {
        var key = isApi ? x.id : x.name;
        var need = [];
        if (isApi) {
          (x.params || []).forEach(function (p) { if (p.required || p.pos === 'Path') need.push({ name: p.name, ph: p.def || '', src: p }); });
        } else {
          (x.param_map || x.paramMap || []).forEach(function (p) { if (p.source === 'runtime') need.push({ name: p.name, ph: t('dlg.pmap.runtimePh'), src: p }); });
        }
        targetsInfo[key] = need;
      });
      function renderParams(key) {
        paramWrap.innerHTML = '';
        paramInputs = {};
        (targetsInfo[key] || []).forEach(function (p) {
          var tf = window.AUI.textField({ value: '', placeholder: p.ph, size: 'sm' });
          paramInputs[p.name] = tf.input;
          paramWrap.appendChild(window.AUI.field({ label: p.name + (p.src && p.src.required ? ' *' : '') }, tf.root).root);
        });
        paramWrap.style.display = Object.keys(paramInputs).length ? '' : 'none';
      }
      var sel = window.AUI.select({ options: targets });
      sel.select.addEventListener('change', function () { renderParams(sel.select.value); });
      renderParams(sel.select.value);
      var dry = window.AUI.switch({ checked: true, label: t('run.dryLabel'), desc: t('run.dryDesc') });
      wrap.appendChild(h('div', { class: 'form-grid' },
        window.AUI.field({ label: isApi ? t('task.f.endpoint') : t('task.f.tool') }, sel.root).root, paramWrap, dry.root));
      startRef = function (d) {
        var params = {};
        Object.keys(paramInputs).forEach(function (k) { if (paramInputs[k].value.trim() !== '') params[k] = paramInputs[k].value.trim(); });
        execTool('call_start', { org_id: window.CTX().org, connector_id: c.id, target: sel.select.value, dry_run: dry.input.checked, params: params }).then(function (r2) {
          if (!r2.ok) { window.AUI.toast(r2.error.message, 'danger'); return; }
          d.close();
          window.RUN.runDialog({ title: t('run.trialTarget', { target: sel.select.value }), desc: t('run.callId', { cid: r2.call_id }), callId: r2.call_id, onDone: rerender });
        });
      };
    }).catch(function (e) { window.AUI.toast(String((e && e.message) || e), 'danger'); dlg.close(); });
  }

  /* ---------- 端点编辑 ---------- */
  function endpointDialog(c, ep, rerender) {
    var nameF = window.AUI.field({ label: t('dlg.ep.name'), required: true }, window.AUI.textField({ value: ep ? ep.name : '', placeholder: t('dlg.ep.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var methodSel = window.AUI.select({ options: [['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['DELETE', 'DELETE']], value: ep ? ep.method : 'GET' });
    var pathF = window.AUI.field({ label: t('dlg.ep.path'), required: true, hint: t('dlg.ep.pathHint') }, window.AUI.textField({ value: ep ? ep.path : '', placeholder: '/open/api/orders/{id}' }).root);
    var pathInput = pathF.root.querySelector('input');
    var params = paramEditor(ep ? ep.params : []);
    var wc = writeConfig(ep || {});
    var enabled = window.AUI.switch({ checked: ep ? ep.enabled !== false : true, label: t('dlg.ep.enable'), desc: t('dlg.ep.enableDesc') });
    window.AUI.dialog({
      title: ep ? t('dlg.ep.editTitle', { name: ep.name }) : t('dlg.ep.newTitle', { name: c.name }), size: 'lg',
      body: h('div', { class: 'form-grid' },
        h('div', { class: 'form-grid', 'data-cols': '2' }, nameF.root,
          window.AUI.field({ label: t('dlg.ep.method') }, methodSel.root).root),
        pathF.root,
        window.AUI.sectionTitle(t('dlg.ep.paramsTitle')), params.root,
        wc.root, enabled.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('dlg.ep.save'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.epName')); okAll = false; }
          if (!pathInput.value.trim() || pathInput.value.trim()[0] !== '/') { pathF.setError(t('err.epPath')); okAll = false; }
          if (!okAll) return;
          var w = wc.value();
          var payload = { name: nameInput.value.trim(), method: methodSel.select.value, path: pathInput.value.trim(),
            params: params.value(), enabled: enabled.input.checked, root: w.root, table: w.table, mode: w.mode, match_key: w.match_key, mappings: w.mappings,
            on_schema_mismatch: w.on_schema_mismatch };
          if (ep) payload.id = ep.id;
          execTool('endpoint_save', { org_id: window.CTX().org, connector_id: c.id, endpoint: payload }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            window.AUI.toast(t('toast.epSaved'), 'success'); d.close(); window.APP.refreshMirror().then(rerender);
          });
        } }
      ]
    });
  }

  /* ---------- 工具映射编辑 ---------- */
  function toolDialog(c, tool, rerender) {
    var schemaRows = (tool.schema && tool.schema.properties)
      ? Object.keys(tool.schema.properties).map(function (k) {
        var p = tool.schema.properties[k];
        return { name: k, type: p.type || 'string', required: (tool.schema.required || []).indexOf(k) >= 0, desc: p.description || '' };
      }) : (tool.schema || []);
    var schemaTable = schemaRows.length ? window.AUI.table({
      columns: [
        { label: t('dlg.tool.colParam'), class: 'mono', render: function (x) { return x.name; } },
        { label: t('dlg.tool.colType'), class: 'mono', render: function (x) { return x.type; } },
        { label: t('dlg.tool.colReq'), render: function (x) { return x.required ? window.AUI.badge(t('dlg.map.req'), 'warning', { size: 'sm' }) : window.AUI.badge(t('dlg.map.opt'), 'neutral', { size: 'sm' }); } },
        { label: t('dlg.tool.colDesc'), render: function (x) { return x.desc; } }
      ], rows: schemaRows
    }) : h('p', { class: 'muted', style: 'font-size:13px;margin:0', text: t('dlg.tool.noSchema') });
    var pm = paramMapEditor(tool.param_map || tool.paramMap || []);
    var wc = writeConfig(tool);
    var checked = window.AUI.switch({ checked: tool.checked, label: t('dlg.tool.check'), desc: t('dlg.tool.checkDesc') });
    window.AUI.dialog({
      title: t('dlg.tool.title', { name: tool.name }), size: 'lg', desc: tool.desc,
      body: h('div', { class: 'form-grid' },
        tool.mapping === 'invalid' ? window.AUI.banner({ tone: 'danger', text: t('dlg.tool.invalid') }) : null,
        window.AUI.sectionTitle(t('dlg.tool.schemaTitle', { time: c.discoveredAt ? window.AUI.full(c.discoveredAt) : '—' })), schemaTable,
        window.AUI.sectionTitle(t('dlg.tool.pmapTitle')), pm.root,
        wc.root, checked.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('dlg.tool.save'), variant: 'primary', onClick: function (d) {
          var w = wc.value();
          execTool('mcp_tool_map', { org_id: window.CTX().org, id: c.id, tool: tool.name, checked: checked.input.checked,
            param_map: pm.value(), root: w.root, table: w.table, mode: w.mode, match_key: w.match_key, mappings: w.mappings,
            on_schema_mismatch: w.on_schema_mismatch }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            window.AUI.toast(t('toast.mapSaved'), 'success'); d.close(); window.APP.refreshMirror().then(rerender);
          });
        } }
      ]
    });
  }

  /* ---------- 连接器表单 ---------- */
  function apiForm(c, rerender) {
    var nameF = window.AUI.field({ label: t('dlg.api.name'), required: true }, window.AUI.textField({ value: c ? c.name : '', placeholder: t('dlg.api.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var urlF = window.AUI.field({ label: t('dlg.api.url'), required: true }, window.AUI.textField({ value: c ? c.baseUrl : '', placeholder: 'https://api.example.com' }).root);
    var urlInput = urlF.root.querySelector('input');
    var descTf = window.AUI.textField({ value: c ? c.desc : '', placeholder: t('dlg.api.descPh') });
    var authSel = window.AUI.select({ options: Object.keys(AUTH_KEY).map(function (k) { return [k, t(AUTH_KEY[k])]; }), value: c ? c.auth : 'none' });
    var authWrap = h('div', { class: 'form-grid', 'data-cols': '2' });
    var authInputs = {};
    function authField(key, label, opts) {
      opts = opts || {};
      // H4c：编辑态密钥一律置空（placeholder 显示脱敏占位），提交空/哨兵=不修改（server 双保险）
      var val = (opts.secret && c) ? '' : (opts.value || '');
      var tf = window.AUI.textField({ value: val, placeholder: opts.secret ? (c ? '••••（' + t('dlg.api.secretHint') + '）' : opts.ph) : opts.ph, type: opts.secret ? 'password' : 'text' });
      authInputs[key] = tf.input;
      return window.AUI.field({ label: label, required: opts.required, hint: opts.hint }, tf.root).root;
    }
    function fillAuth() {
      authWrap.innerHTML = ''; authInputs = {};
      var a = authSel.select.value, cfg = (c && c.auth === a) ? (c.auth_cfg || c.authCfg || {}) : {};
      var secretHint = c ? t('dlg.api.secretHint') : null;
      if (a === 'bearer') authWrap.appendChild(authField('token', t('dlg.api.token'), { secret: true, required: !c, value: cfg.token, ph: 'Bearer Token', hint: secretHint }));
      else if (a === 'apikey') {
        authWrap.appendChild(authField('keyName', t('dlg.api.keyName'), { value: cfg.keyName || 'X-API-Key', required: true }));
        authWrap.appendChild(authField('keyValue', t('dlg.api.keyValue'), { secret: true, required: !c, value: cfg.keyValue, hint: secretHint }));
        var inj = window.AUI.select({ options: [['header', t('dlg.api.injHeader')], ['query', t('dlg.api.injQuery')]], value: cfg.inject || 'header' });
        authInputs.inject = inj.select;
        authWrap.appendChild(window.AUI.field({ label: t('dlg.api.injPos') }, inj.root).root);
      } else if (a === 'basic') {
        authWrap.appendChild(authField('username', t('dlg.api.username'), { value: cfg.username, required: !c }));
        authWrap.appendChild(authField('password', t('dlg.api.password'), { secret: true, required: !c, value: cfg.password, hint: secretHint }));
      } else if (a === 'oauth2') {
        authWrap.appendChild(authField('tokenUrl', t('dlg.api.tokenUrl'), { value: cfg.tokenUrl, required: true, ph: 'https://…/oauth/token' }));
        authWrap.appendChild(authField('clientId', t('dlg.api.clientId'), { value: cfg.clientId, required: true }));
        authWrap.appendChild(authField('clientSecret', t('dlg.api.clientSecret'), { secret: true, required: !c, value: cfg.clientSecret, hint: secretHint }));
        authWrap.appendChild(authField('scope', 'Scope', { value: cfg.scope, ph: 'approval.read' }));
      }
      authWrap.style.display = a === 'none' ? 'none' : '';
    }
    authSel.select.addEventListener('change', fillAuth); fillAuth();
    var st = (window.DASH && window.DASH.settings) || {};
    var timeoutTf = window.AUI.textField({ value: c ? (c.timeout || c.timeout_ms) : st.apiTimeout || 10000, type: 'number', min: 1000, max: 120000 });
    var retrySel = window.AUI.select({ options: [0, 1, 2, 3, 4, 5].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: c ? c.retries : (st.apiRetries != null ? st.apiRetries : 2) });
    var stratSel = window.AUI.select({ options: [['fixed', t('strat.fixed')], ['exp', t('strat.exp')]], value: c ? c.strategy : (st.apiStrategy || 'exp') });
    var timeoutF = window.AUI.field({ label: t('dlg.api.timeout'), hint: t('dlg.api.timeoutHint') }, timeoutTf.root);
    // v0.3.0 §15.1：配额分组
    var qf = quotaFields(c);
    window.AUI.dialog({
      title: c ? t('dlg.api.editTitle', { name: c.name }) : t('dlg.api.newTitle'),
      desc: c ? null : t('dlg.api.newDesc'),
      body: h('div', { class: 'form-grid' },
        nameF.root, urlF.root, window.AUI.field({ label: t('dlg.api.desc') }, descTf.root).root,
        window.AUI.sectionTitle(t('dlg.api.authTitle')), window.AUI.field({ label: t('dlg.api.authType') }, authSel.root).root, authWrap,
        window.AUI.sectionTitle(t('dlg.api.policyTitle')),
        h('div', { class: 'form-grid', 'data-cols': '2' }, timeoutF.root,
          window.AUI.field({ label: t('dlg.api.retries'), hint: t('dlg.api.retriesHint') }, retrySel.root).root,
          window.AUI.field({ label: t('dlg.api.strategy') }, stratSel.root).root),
        window.AUI.sectionTitle(t('dlg.api.quotaTitle')), qf.root),
      buttons: [
        { label: t('common.cancel') },
        { label: c ? t('common.save') : t('dlg.api.create'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.apiName')); okAll = false; } else nameF.setError(null);
          var url = urlInput.value.trim();
          if (!/^https?:\/\/.+/.test(url)) { urlF.setError(t('err.apiUrl')); okAll = false; } else urlF.setError(null);
          var timeout = Number(timeoutTf.input.value);
          if (!(timeout >= 1000 && timeout <= 120000)) { timeoutF.setError(t('err.apiTimeout')); okAll = false; } else timeoutF.setError(null);
          if (!okAll) return;
          var cfg = {};
          Object.keys(authInputs).forEach(function (k) { cfg[k] = authInputs[k].value.trim(); });
          var args = { org_id: window.CTX().org, name: nameInput.value.trim(), base_url: url, desc: descTf.input.value.trim(),
            auth: authSel.select.value, auth_cfg: cfg, timeout: timeout, retries: Number(retrySel.select.value), strategy: stratSel.select.value,
            quota_enabled: qf.value().quota_enabled, quota_limit: qf.value().quota_limit, quota_window: qf.value().quota_window };
          var p = c ? execTool('api_update', Object.assign({ id: c.id }, args)) : execTool('api_create', args);
          p.then(function (r) {
            if (!r.ok) {
              if (r.error.code === 'duplicate') nameF.setError(r.error.message);
              else window.AUI.toast(r.error.message, 'danger');
              return;
            }
            window.AUI.toast(c ? t('toast.apiSaved') : t('toast.apiCreated'), 'success');
            d.close(); window.APP.refreshMirror().then(function(){ window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); }); });
          });
        } }
      ]
    });
  }

  function mcpForm(c, rerender) {
    var nameF = window.AUI.field({ label: t('dlg.mcp.name'), required: true }, window.AUI.textField({ value: c ? c.name : '', placeholder: t('dlg.mcp.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var descTf = window.AUI.textField({ value: c ? c.desc : '', placeholder: t('dlg.api.descPh') });
    var transSel = window.AUI.select({ options: Object.keys(TRANS_KEY).map(function (k) { return [k, t(TRANS_KEY[k])]; }), value: c ? c.transport : 'stdio' });
    var cmdTf = window.AUI.textField({ value: c ? c.command : '', placeholder: 'npx / uvx / node …' });
    var argsTf = window.AUI.textField({ value: c ? (c.args || []).join(' ') : '', placeholder: '-y @modelcontextprotocol/server-filesystem /data' });
    var workdirTf = window.AUI.textField({ value: c ? c.workdir : '', placeholder: '/opt/uap' });
    var urlF = window.AUI.field({ label: t('dlg.mcp.url'), required: true }, window.AUI.textField({ value: c ? c.url : '', placeholder: 'https://kb.example.com/mcp' }).root);
    var urlInput = urlF.root.querySelector('input');
    var cmdF = window.AUI.field({ label: t('dlg.mcp.command'), required: true }, cmdTf.root);
    var headers = window.RUN.kvEditor({ cols: 3, addLabel: t('dlg.mcp.addHeader'), fields: [{ key: 'k', ph: t('dlg.mcp.headerName') }, { key: 'v', ph: t('dlg.mcp.headerVal') }],
      rows: (c ? c.headers || [] : []).map(function (x) { return { k: Array.isArray(x) ? x[0] : x.k, v: Array.isArray(x) ? x[1] : x.v }; }) });
    var env = window.RUN.kvEditor({ cols: 4, grid: 'minmax(0,1fr) minmax(0,1.4fr) 88px 32px', addLabel: t('dlg.mcp.addEnv'),
      fields: [{ key: 'k', ph: t('dlg.mcp.envName') }, { key: 'v', ph: t('dlg.mcp.envVal') }, { key: 'secret', type: 'select', options: [['0', t('dlg.mcp.envPlain')], ['1', t('dlg.mcp.envSecret')]], def: '0' }],
      rows: (c ? c.env || [] : []).map(function (e) { return { k: e.k, v: e.secret ? '' : e.v, secret: e.secret ? '1' : '0' }; }) }); // H4c：secret 值留空，占位由字段提示
    var stdioWrap = h('div', { class: 'form-grid' }, cmdF.root,
      window.AUI.field({ label: t('dlg.mcp.args'), hint: t('dlg.mcp.argsHint') }, argsTf.root).root,
      window.AUI.field({ label: t('dlg.mcp.workdir') }, workdirTf.root).root);
    var httpWrap = h('div', { class: 'form-grid' }, urlF.root, window.AUI.field({ label: t('dlg.mcp.headers') }, headers.root).root);
    function syncTrans() {
      var ty = transSel.select.value;
      stdioWrap.style.display = ty === 'stdio' ? '' : 'none';
      httpWrap.style.display = ty === 'stdio' ? 'none' : '';
    }
    transSel.select.addEventListener('change', syncTrans); syncTrans();
    // v0.3.0 §15.1：配额分组（P3 与 P2 同款）
    var qf = quotaFields(c);
    window.AUI.dialog({
      title: c ? t('dlg.mcp.editTitle', { name: c.name }) : t('dlg.mcp.newTitle'),
      desc: c ? null : t('dlg.mcp.newDesc'),
      body: h('div', { class: 'form-grid' },
        nameF.root, window.AUI.field({ label: t('dlg.api.desc') }, descTf.root).root,
        window.AUI.sectionTitle(t('dlg.mcp.transTitle')), window.AUI.field({ label: t('dlg.mcp.trans') }, transSel.root).root,
        stdioWrap, httpWrap,
        window.AUI.sectionTitle(t('dlg.mcp.envTitle')), window.AUI.field({ label: 'env', hint: t('dlg.mcp.envHint') }, env.root).root,
        window.AUI.sectionTitle(t('dlg.api.quotaTitle')), qf.root),
      buttons: [
        { label: t('common.cancel') },
        { label: c ? t('common.save') : t('dlg.api.create'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.apiName')); okAll = false; } else nameF.setError(null);
          var ty = transSel.select.value;
          if (ty === 'stdio' && !cmdTf.input.value.trim()) { cmdF.setError(t('err.mcpCmd')); okAll = false; } else cmdF.setError(null);
          if (ty !== 'stdio' && !/^https?:\/\/.+/.test(urlInput.value.trim())) { urlF.setError(t('err.apiUrl')); okAll = false; } else urlF.setError(null);
          if (!okAll) return;
          var envVal = env.value().map(function (e) { return { k: e.k, v: e.v, secret: e.secret === '1' }; }).filter(function (e) { return e.k; });
          var args = { org_id: window.CTX().org, name: nameInput.value.trim(), desc: descTf.input.value.trim(), transport: ty,
            command: cmdTf.input.value.trim(), args: argsTf.input.value.trim() ? argsTf.input.value.trim().split(/\s+/) : [],
            workdir: workdirTf.input.value.trim(), url: urlInput.value.trim(),
            headers: headers.value().map(function (x) { return [x.k, x.v]; }), env: envVal,
            quota_enabled: qf.value().quota_enabled, quota_limit: qf.value().quota_limit, quota_window: qf.value().quota_window };
          var p = c ? execTool('mcp_update', Object.assign({ id: c.id }, args)) : execTool('mcp_create', args);
          p.then(function (r) {
            if (!r.ok) {
              if (r.error.code === 'duplicate') nameF.setError(r.error.message);
              else window.AUI.toast(r.error.message, 'danger');
              return;
            }
            window.AUI.toast(c ? t('toast.apiSaved') : t('toast.mcpCreated'), 'success');
            d.close(); window.APP.refreshMirror().then(function(){ window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); }); });
          });
        } }
      ]
    });
  }

  /* ---------- 删除连接器 ---------- */
  function deleteConnector(c, isApi, rerender) {
    if (c.enabled) { window.AUI.toast(t('toast.delEnabledFirst'), 'warning'); return; }
    var tasks = (window.DB.tasks || []).filter(function (x) { return x.connector_id === c.id; });
    var bound = tasks.filter(function (x) { return x.host_schedule_id; });
    window.AUI.confirm({
      title: t('dlg.delConnTitle', { name: c.name }),
      desc: t('dlg.delConnDesc', { eps: isApi ? (c.endpoints || 0) : (c.toolsChecked || 0),
        tasks: tasks.length, boundNote: bound.length ? t('dlg.delConnBound', { n: bound.length }) : '' }),
      confirmLabel: t('common.delete'), danger: true,
      onConfirm: function () {
        execTool(isApi ? 'api_delete' : 'mcp_delete', { org_id: window.CTX().org, id: c.id }).then(function (r) {
          if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
          window.AUI.toast(t('toast.connDeleted', { eps: isApi ? r.endpoints_deleted : r.tool_mappings_deleted, tasks: r.tasks_deleted,
            orphan: r.orphan_schedules.length ? ' · ' + t('toast.orphan', { list: r.orphan_schedules.join(', ') }) : '' }), 'success');
          window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
        });
      }
    });
  }

  /* ---------- 启停开关 ---------- */
  function enableSwitch(c, isApi, rerender) {
    return window.AUI.switch({
      checked: c.enabled, size: 'sm', ariaLabel: t('common.enable') + ' ' + c.name,
      onChange: function (on) {
        function apply() {
          execTool(isApi ? 'api_update' : 'mcp_update', { org_id: window.CTX().org, id: c.id, enabled: on }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); rerender(); return; }
            window.AUI.toast(on ? t('toast.connOn', { name: c.name }) : t('toast.connOff', { name: c.name }), on ? 'success' : 'warning');
            window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
          });
        }
        if (on && (!c.last_test || !c.last_test.ok)) {
          rerender();
          window.AUI.confirm({
            title: t('dlg.enableNoTestTitle'),
            desc: t('dlg.enableNoTestDesc', { name: c.name, last: c.last_test ? t('dlg.enableLastFail', { cat: c.last_test.category }) : t('dlg.enableNever') }),
            confirmLabel: t('dlg.enableAnyway'),
            onConfirm: function () { apply(); }
          });
        } else apply();
      }
    }).root;
  }

  /* ---------- 详情抽屉（异步详情） ---------- */
  function connectorDrawer(c, isApi, rerender) {
    var infoTool = isApi ? 'api_info' : 'mcp_info';
    var drawer;
    function refresh() { drawer.close(); connectorDrawer(findConnector(c.id) ? findConnector(c.id).c : c, isApi, rerender); }
    execTool(infoTool, { org_id: window.CTX().org, id: c.id }).then(function (info) {
      if (!info.ok) { window.AUI.toast(info.error.message, 'danger'); return; }
      var detail = info.connector;
      var endpoints = info.endpoints || [];
      var tools = info.tools || [];
      var openTk = (window.DB.tickets || []).filter(function (x) { return x.connector_id === c.id && (x.status === 'pending' || x.status === 'processing'); });
      var tc = todayCountOf(c.id);
      var kvItems = [
        ['ID', h('span', { class: 'mono', text: c.id })],
        ['org', h('span', { text: window.orgDisplayName(c.orgId || window.CTX().org) })],
        [t('common.type'), window.AUI.badge(isApi ? 'API' : 'MCP', isApi ? 'info' : 'purple')],
        [t('common.state'), c.enabled ? window.AUI.badge(t('common.state.enabled'), 'success', { dot: true }) : window.AUI.badge(t('common.state.disabled'), 'neutral', { dot: true })],
        isApi ? ['Base URL', h('span', { class: 'mono', text: detail.baseUrl })] : [t('p3.trans'), t(TRANS_KEY[detail.transport])],
        isApi ? [t('drawer.auth'), t(AUTH_KEY[detail.auth])] : (detail.transport === 'stdio' ? [t('drawer.command'), h('span', { class: 'mono', text: detail.command + ' ' + (detail.args || []).join(' ') })] : ['URL', h('span', { class: 'mono', text: detail.url })]),
        isApi ? [t('drawer.policy'), detail.timeout + 'ms · ' + t('drawer.retriesN', { n: detail.retries }) + ' · ' + t(detail.strategy === 'exp' ? 'strat.exp' : 'strat.fixed')] : [t('drawer.sessionTimeout'), (detail.sessionTimeout || 60) + 's'],
        [t('drawer.today'), t('drawer.todayVal', { n: window.AUI.fmt(tc), rate: tc ? ((function () { var hit = ((window.DASH && window.DASH.health) || []).filter(function (x) { return x.id === c.id; })[0]; return hit && hit.rate != null ? hit.rate : '—'; })()) : '—' })],
        [t('drawer.lastTest'), detail.lastTest ? (detail.lastTest.ok ? t('drawer.testOk', { cost: detail.lastTest.cost, time: window.AUI.hm(detail.lastTest.time) }) : t('drawer.testFail', { cat: detail.lastTest.category, time: window.AUI.hm(detail.lastTest.time) })) : t('drawer.neverTested')]
      ];
      var body = h('div', { style: 'display:grid;gap:14px' },
        openTk.length ? window.AUI.banner({ tone: 'danger', text: t('drawer.openExceptions', { n: openTk.length }), action: window.AUI.button(t('drawer.viewExceptions'), { size: 'sm', onClick: function () { window.APP.goto('exceptions', { open: openTk[0].id }); } }) }) : null,
        window.AUI.kv(kvItems),
        detail.lastTest && !detail.lastTest.ok ? window.AUI.result('danger', detail.lastTest.category, detail.lastTest.msg) : null);

      if (isApi) {
        var epTable = endpoints.length ? window.AUI.table({
          columns: [
            { label: t('drawer.epCol'), render: function (i) { return h('div', { class: 'cell-main' }, h('span', { class: 'cell-title', text: i.name }), h('span', { class: 'cell-sub mono', text: i.method + ' ' + i.path })); } },
            { label: t('drawer.writeCol'), render: function (i) { return i.table ? h('span', { class: 'mono', text: i.table + ' · ' + i.mode }) : '—'; } },
            { label: '', width: '40px', render: function (i) {
              return window.AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('task.edit'), onClick: function () { endpointDialog(detail, i, refresh); } });
            } }
          ], rows: endpoints
        }) : window.AUI.empty({ title: t('drawer.noEndpoints'), bare: true });
        body.appendChild(h('div', { style: 'display:grid;gap:8px' },
          h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
            window.AUI.sectionTitle(t('drawer.endpoints', { n: endpoints.length })),
            window.AUI.button(t('drawer.addEndpoint'), { icon: 'plus', variant: 'ghost', onClick: function () { endpointDialog(detail, null, refresh); } })),
          epTable));
      } else {
        var refreshToolsBtn = window.AUI.button(t('drawer.refreshTools'), { icon: 'refresh', variant: 'ghost', onClick: function () {
          execTool('mcp_tools_refresh', { org_id: window.CTX().org, id: c.id }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'warning'); return; }
            window.AUI.toast(t('toast.toolsFound', { n: r.total, time: window.AUI.hm(r.discovered_at) }), 'success');
            refresh();
          });
        } });
        var toolRows = tools.map(function (x) {
          return h('div', { class: 'rowlist__row', style: 'cursor:default' },
            h('span', { style: 'flex:none;display:inline-flex' }, (function () {
              var sw = window.AUI.switch({ checked: x.checked, size: 'sm', ariaLabel: t('dlg.tool.check') + ' ' + x.name, onChange: function (on) {
                execTool('mcp_tool_map', { org_id: window.CTX().org, id: c.id, tool: x.name, checked: on }).then(function (r) {
                  if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                  window.AUI.toast(t('toast.toolChecked', { name: x.name, state: on ? t('toast.checkedOn') : t('toast.checkedOff') }), 'success');
                  rerender();
                });
              } });
              return sw.root;
            })()),
            h('span', { class: 'rowlist__main' },
              h('span', { class: 'rowlist__title mono', style: x.mapping === 'invalid' ? 'color:var(--aui-danger)' : null, text: x.name }),
              h('span', { class: 'rowlist__sub', text: x.desc })),
            h('span', { class: 'rowlist__meta' },
              x.mapping === 'configured' ? window.AUI.badge(t('p3.mapped'), 'success', { size: 'sm' }) : (x.mapping === 'invalid' ? window.AUI.badge(t('p3.invalid'), 'danger', { size: 'sm' }) : window.AUI.badge(t('p3.unmapped'), 'neutral', { size: 'sm' })),
              window.AUI.button(t('p3.mapBtn'), { variant: 'ghost', onClick: function () { toolDialog(detail, x, refresh); } })));
        });
        body.appendChild(h('div', { style: 'display:grid;gap:8px' },
          h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
            window.AUI.sectionTitle(t('drawer.tools', { on: tools.filter(function (x) { return x.checked; }).length, total: tools.length })), refreshToolsBtn),
          tools.length ? h('div', { class: 'rowlist' }, toolRows) : window.AUI.empty({ title: t('drawer.noTools'), text: t('drawer.noToolsHint'), bare: true })));
      }

      var testBtn = window.AUI.button(t('common.test'), { icon: 'zap', onClick: function () { testAction(detail, isApi, testBtn, refresh); } });
      drawer = window.AUI.drawer({
        title: c.name, subtitle: c.desc, body: body,
        footer: h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          testBtn,
          window.AUI.button(t('common.trial'), { icon: 'play', onClick: function () { trialDialog(detail, isApi, rerender); } }),
          window.AUI.button(t('common.edit'), { icon: 'edit', onClick: function () { (isApi ? apiForm : mcpForm)(Object.assign({}, detail, { endpoints: undefined, tools: undefined }), function () { rerender(); refresh(); }); } }),
          window.AUI.button(t('common.viewLogs'), { icon: 'logs', variant: 'ghost', onClick: function () { window.APP.goto('logs', { connector: c.id }); } }))
      });
    });
    return { close: function () { if (drawer) drawer.close(); } };
  }

  /* ---------- 主渲染 ---------- */
  function renderConnectors(kind, payload) {
    var isApi = kind === 'API';
    var state = { tab: (payload && payload.tab) || 'connectors', kw: '', status: '', extra: '' };
    var mount = h('div');
    function draw() {
      mount.innerHTML = '';
      mount.appendChild(build());
    }
    function build() {
      var org = window.CTX().org;
      var list = ((isApi ? window.DB && window.DB.api : window.DB && window.DB.mcp) || []).slice(); // R6：DB 镜像未初始化（如桌面态首屏 403）时降级空列表，不抛 Uncaught
      var taskCount = (window.DB.tasks || []).filter(function (x) { return x.kind === kind; }).length;
      var seg = window.AUI.seg({
        items: [{ key: 'connectors', label: t('p2.tab.connectors'), count: list.length }, { key: 'tasks', label: t('p2.tab.tasks'), count: taskCount }],
        active: state.tab, onChange: function (k) { state.tab = k; draw(); }
      });
      var body;
      if (state.tab === 'tasks') {
        body = tasksTab(kind, draw);
      } else {
        var kwTimer = null;
        var kwTf = window.AUI.textField({ placeholder: t('p2.searchPh'), value: state.kw, onInput: function (v) {
          state.kw = v;
          // L10：关键词搜索 300ms 防抖
          if (kwTimer) clearTimeout(kwTimer);
          kwTimer = setTimeout(drawTable, 300);
        } });
        var statusSel = window.AUI.select({ options: [['', t('common.allStates')], ['on', t('common.state.enabled')], ['off', t('common.state.disabled')]], value: state.status, onChange: function (v) { state.status = v; drawTable(); } });
        var extraSel = isApi
          ? window.AUI.select({ options: [['', t('p2.allAuth')]].concat(Object.keys(AUTH_KEY).map(function (k) { return [k, t(AUTH_KEY[k])]; })), value: state.extra, onChange: function (v) { state.extra = v; drawTable(); } })
          : window.AUI.select({ options: [['', t('p3.allTrans')]].concat(Object.keys(TRANS_KEY).map(function (k) { return [k, t(TRANS_KEY[k])]; })), value: state.extra, onChange: function (v) { state.extra = v; drawTable(); } });
        var newBtn = window.AUI.button(t(isApi ? 'p2.newBtn' : 'p3.newBtn'), { variant: 'primary', icon: 'plus', onClick: function () { (isApi ? apiForm : mcpForm)(null, draw); } });
        var tableWrap = h('div');
        function filtered() {
          return list.filter(function (c) {
            var kw = state.kw.toLowerCase();
            if (kw && (c.name + c.desc + (c.baseUrl || c.url || c.command || '')).toLowerCase().indexOf(kw) < 0) return false;
            if (state.status === 'on' && !c.enabled) return false;
            if (state.status === 'off' && c.enabled) return false;
            if (state.extra && (isApi ? c.auth : c.transport) !== state.extra) return false;
            return true;
          });
        }
        function drawTable() {
          var rows = filtered();
          tableWrap.innerHTML = '';
          if (!rows.length) {
            tableWrap.appendChild(window.AUI.empty({ title: t('p2.emptyTitle'), text: t('p2.emptyText', { kind: kind }), action: newBtn }));
            return;
          }
          tableWrap.appendChild(window.AUI.table({
            columns: [
              { label: t('p2.col.conn'), render: function (c) {
                return h('div', { class: 'cell-main' },
                  h('span', { class: 'cell-title', text: c.name }),
                  h('span', { class: 'cell-sub', text: c.desc }));
              } },
              { label: isApi ? t('p2.col.auth') : t('p2.col.trans'), render: function (c) { return window.AUI.badge(t(isApi ? AUTH_KEY[c.auth] : TRANS_KEY[c.transport]), 'neutral', { size: 'sm' }); } },
              { label: isApi ? 'Base URL' : t('p2.col.addr'), class: 'mono', render: function (c) {
                var s = isApi ? c.baseUrl : (c.transport === 'stdio' ? c.command + ' ' + (c.args || []).join(' ') : c.url);
                return h('span', { class: 'cell-sub mono', style: 'max-width:220px;display:inline-block;vertical-align:middle', title: s, text: s });
              } },
              { label: isApi ? t('p2.col.endpoints') : t('p2.col.tools'), class: 'num', render: function (c) {
                return isApi ? String(c.endpoints || 0) : (c.toolsChecked || 0) + ' / ' + (c.toolsTotal || 0);
              } },
              { label: t('p2.col.today'), class: 'num', render: function (c) { return window.AUI.fmt(todayCountOf(c.id)); } },
              { label: t('p2.col.lastTest'), render: function (c) {
                var lt = c.last_test;
                if (!lt) return window.AUI.badge(t('p2.neverTested'), 'neutral', { size: 'sm' });
                return lt.ok ? window.AUI.badge(t('p2.testOk', { cost: lt.cost }), 'success', { size: 'sm' }) : window.AUI.badge(lt.category, 'danger', { size: 'sm' });
              } },
              { label: t('common.enable'), width: '56px', render: function (c) { return enableSwitch(c, isApi, draw); } },
              { label: t('p2.col.ops'), width: '118px', render: function (c) {
                var tb = window.AUI.button('', { icon: 'zap', iconOnly: true, variant: 'ghost', title: t('common.test'), onClick: function () { testAction(c, isApi, tb, draw); } });
                return h('div', { class: 'cell-ops' }, tb,
                  window.AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('common.edit'), onClick: function () { (isApi ? apiForm : mcpForm)(c, draw); } }),
                  window.AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('common.delete'), onClick: function () { deleteConnector(c, isApi, draw); } }));
              } }
            ],
            rows: rows,
            onRowClick: function (c) { connectorDrawer(c, isApi, draw); }
          }));
        }
        drawTable();
        var enabledN = list.filter(function (c) { return c.enabled; }).length;
        var todayN = list.reduce(function (acc, c) { return acc + todayCountOf(c.id); }, 0);
        body = h('div', { style: 'display:grid;gap:12px' },
          window.AUI.filterBar([
            { label: t('p2.f.keyword'), control: kwTf.root, span: 2 },
            { label: t('p2.f.status'), control: statusSel.root },
            { label: isApi ? t('p2.f.auth') : t('p3.f.trans'), control: extraSel.root }
          ], newBtn),
          window.AUI.panel({
            title: t(isApi ? 'p2.panelTitle' : 'p3.panelTitle', { kind: kind }), subtitle: t(isApi ? 'p2.panelSub' : 'p3.panelSub'),
            body: tableWrap,
            footer: h('span', {}, t('p2.foot', { total: list.length, on: enabledN, today: window.AUI.fmt(todayN) }))
          }));
      }
      return window.AUI.shell({
        title: t(isApi ? 'p2.title' : 'p3.title'),
        subtitle: t(isApi ? 'p2.subtitle' : 'p3.subtitle'),
        actions: seg.root,
        body: body,
        footer: h('span', { text: t(isApi ? 'p2.flow' : 'p3.flow') })
      });
    }
    draw();
    if (payload && payload.open) {
      var f = findConnector(payload.open);
      if (f) connectorDrawer(f.c, isApi, draw);
    }
    return mount;
  }

  window.VIEWS.api = { label: function () { return t('nav.api'); }, icon: 'api', render: function (m, p) { return renderConnectors('API', p); } };
  window.VIEWS.mcp = { label: function () { return t('nav.mcp'); }, icon: 'mcp', render: function (m, p) { return renderConnectors('MCP', p); } };
})();
/* ======== 42-views-logs.js ======== */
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
/* ======== 43-views-exceptions.js ======== */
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
/* ======== 44-views-settings.js ======== */
/* ============================================================
   P6 设置（client 版）：组织管理卡 + 默认值 / 保留策略 / 元数据 / 关于
   ============================================================ */
(function () {
  'use strict';

  var NS = window.__M10_AIC__; // R2/L13：段内从 window 取 NS（vm contextify quirk 兜底）
  var h = window.AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  /* ---------- 组织管理卡（v2.1 §14.1） ---------- */
  function orgDialog(org, draw) {
    var nameF = window.AUI.field({ label: t('p6.org.f.name'), required: true }, window.AUI.textField({ value: org ? org.name : '', placeholder: t('p6.org.f.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var slugLocked = !!org;
    var slugF = window.AUI.field({ label: 'slug', required: true, hint: t('p6.org.f.slugHint') }, window.AUI.textField({ value: org ? org.slug : '', placeholder: 'subsidiary', disabled: slugLocked }).root);
    var slugInput = slugF.root.querySelector('input');
    var enabled = window.AUI.switch({ checked: org ? org.status === 'enabled' : false, label: t('p6.org.f.enable'), desc: t('p6.org.f.enableDesc') });
    window.AUI.dialog({
      title: org ? t('p6.org.editTitle', { name: org.name }) : t('p6.org.newTitle'), size: 'sm',
      body: h('div', { class: 'form-grid' }, nameF.root, slugF.root, enabled.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('common.save'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.orgName')); okAll = false; }
          if (!slugLocked && !/^[a-z][a-z0-9-]{1,31}$/.test(slugInput.value.trim())) { slugF.setError(t('err.orgSlug')); okAll = false; }
          if (!okAll) return;
          var p;
          if (org) p = execTool('org_admin', { action: 'update', id: org.id, org: { name: nameInput.value.trim(), name_en: org.name_en || '' } })
            .then(function (r) { return r.ok ? execTool('org_admin', { action: enabled.input.checked ? 'enable' : 'disable', id: org.id }) : r; });
          else p = execTool('org_admin', { action: 'create', org: { name: nameInput.value.trim(), name_en: '', slug: slugInput.value.trim(), enabled: enabled.input.checked } });
          p.then(function (r) {
            if (!r.ok) {
              if (r.error.code === 'duplicate') slugF.setError(t('err.orgSlugDup'));
              else window.AUI.toast(r.error.message, 'danger');
              return;
            }
            window.AUI.toast(t('toast.orgSaved'), 'success');
            d.close(); window.APP.refreshMirror().then(function(){ draw(); window.APP.rebuildNav(); window.APP.refreshBadges(); });
          });
        } }
      ]
    });
  }

  function toggleOrg(org, draw) {
    if (org.locked || org.id === 'org_default') { window.AUI.toast(t('toast.orgDefaultLocked'), 'warning'); return; }
    var nConn = org.connectors != null ? org.connectors : (window.DB.api || []).concat(window.DB.mcp || []).filter(function (c) { return (c.orgId || 'org_default') === org.id; }).length;
    var nTask = (window.DB.tasks || []).filter(function (x) { return (x.orgId || 'org_default') === org.id; }).length;
    function apply(on) {
      execTool('org_admin', { action: on ? 'enable' : 'disable', id: org.id }).then(function (r) {
        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
        window.AUI.toast(on ? t('toast.orgOn', { name: window.orgDisplayName(org.id) }) : t('toast.orgOff', { name: window.orgDisplayName(org.id) }), on ? 'success' : 'warning');
        draw(); window.APP.rebuildNav(); window.APP.refreshBadges();
      });
    }
    if (org.status === 'enabled') {
      window.AUI.confirm({
        title: t('p6.org.disableTitle', { name: window.orgDisplayName(org.id) }),
        body: window.AUI.banner({ tone: 'warning', text: t('p6.org.disableWarn', { conn: nConn, tasks: nTask }) }),
        desc: t('p6.org.disableNote'),
        confirmLabel: t('p6.org.disableBtn'), danger: true,
        onConfirm: function () { apply(false); }
      });
    } else apply(true);
  }

  function deleteOrg(org, draw) {
    var nConn = org.connectors != null ? org.connectors : 0;
    var nLog = 0;
    var btn = window.AUI.button(t('common.delete'), { variant: 'ghost', icon: 'trash',
      title: t('p6.org.delBlocked', { conn: nConn, logs: nLog }),
      disabled: nConn > 0,
      onClick: function () {
        if (nConn > 0) return;
        window.AUI.confirm({
          title: t('p6.org.delConfirmTitle', { name: window.orgDisplayName(org.id) }),
          desc: t('p6.org.delConfirmDesc'),
          confirmLabel: t('common.delete'), danger: true,
          onConfirm: function () {
            execTool('org_admin', { action: 'delete', id: org.id }).then(function (r) {
              if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
              window.AUI.toast(t('toast.orgDeleted'), 'success');
              if (window.CTX().org === org.id) { window.CTX().org = 'org_default'; try { localStorage.setItem('ai-connector.org', window.CTX().org); } catch (e) {} }
              window.APP.refreshMirror().then(function(){ draw(); window.APP.rebuildNav(); window.APP.goto(window.APP.view); window.APP.refreshBadges(); });
            });
          }
        });
      } });
    return btn;
  }

  function orgCard(draw) {
    var wrap = h('div');
    wrap.appendChild(window.AUI.skeletonBlock(4));
    execTool('org_admin', { action: 'list' }).then(function (res) {
      if (!res.ok) { wrap.innerHTML = ''; wrap.appendChild(window.AUI.empty({ title: res.error.message, bare: true })); return; }
      wrap.innerHTML = '';
      var rows = res.orgs.map(function (o) {
        var isCurrent = window.CTX().org === o.id;
        return h('div', { class: 'rowlist__row', style: 'cursor:default' },
          h('span', { class: 'rowlist__main' },
            h('span', { class: 'rowlist__title' },
              window.orgDisplayName(o.id),
              (o.locked || o.id === 'org_default') ? h('span', { class: 'muted', style: 'font-size:11px;margin-left:6px', text: t('p6.org.defaultTag') }) : null,
              isCurrent ? h('span', { style: 'margin-left:6px' }, window.AUI.badge(t('p6.org.current'), 'info', { size: 'sm' })) : null),
            h('span', { class: 'rowlist__sub' },
              h('span', { class: 'mono', text: o.slug }),
              o.created_at ? ' · ' + t('p6.org.createdAt', { time: window.AUI.date(o.created_at) }) : '')),
          h('span', { class: 'rowlist__meta' },
            window.AUI.badge(o.status === 'enabled' ? t('common.state.enabled') : t('common.state.disabled'), o.status === 'enabled' ? 'success' : 'neutral', { dot: true, size: 'sm' }),
            h('span', { text: t('p6.org.connCount', { n: o.connectors || 0 }) }),
            window.AUI.button(t('common.edit'), { variant: 'ghost', onClick: function () { orgDialog(o, draw); } }),
            (o.locked || o.id === 'org_default')
              ? h('span', { class: 'muted', style: 'font-size:11px', title: t('p6.org.lockHint'), text: '🔒' })
              : window.AUI.button(o.status === 'enabled' ? t('p6.org.disable') : t('p6.org.enable'), { variant: 'ghost', onClick: function () { toggleOrg(o, draw); } }),
            deleteOrg(o, draw)));
      });
      wrap.appendChild(window.AUI.card({
        title: t('p6.org.title'), desc: t('p6.org.desc'),
        action: window.AUI.button(t('p6.org.new'), { variant: 'primary', icon: 'plus', onClick: function () { orgDialog(null, draw); } }),
        body: h('div', { class: 'rowlist' }, rows),
        foot: h('span', { class: 'muted', style: 'font-size:12px', text: t('p6.org.foot', { n: res.orgs.length }) })
      }));
    });
    return wrap;
  }

  function render() {
    var mount = h('div');
    mount.appendChild(window.AUI.skeletonBlock(8));
    function draw() { mount.innerHTML = ''; mount.appendChild(build()); }
    function build() {
      var dash = window.DASH || {};
      var s = dash.settings || {};
      var info = { version: dash.version || '0.2.0', tools: dash.tools || 39, meta_db_path: dash.meta_db_path, data_db_path: dash.data_db_path, exports_dir: dash.exports_dir };

      /* v0.2.0 卡：目标数据表 */
      function tableCard() {
        var wrap = h('div');
        function drawT() {
        execTool('target_table_list', { org_id: window.CTX().org }).then(function (res) {
          if (!res.ok) return;
          wrap.innerHTML = '';
          var rows = (res.tables || []).map(function (tb) {
            return Object.assign({}, tb, { rows: tb.rows || 0 });
          });
          var table = window.AUI.table({
            columns: [
              { label: t('p6.tbl.col.name'), class: 'mono', render: function (tb) { return h('span', { class: 'cell-title mono', text: tb.name }); } },
              { label: t('p6.tbl.col.type'), render: function (tb) { return (tb.fields || []).length + ' 列' + (tb.pk ? ' · ' + tb.pk : ''); } },
              { label: t('p6.tbl.rows', { n: 0 }).replace(/0/, ''), class: 'num', render: function (tb) { return window.AUI.fmt(tb.rows || 0); } },
              { label: t('p6.tbl.del'), width: '90px', render: function (tb) {
                return window.AUI.button(t('p6.tbl.del'), { variant: 'ghost', icon: 'trash', onClick: function () {
                  window.AUI.confirm({
                    title: t('p6.tbl.delTitle', { name: tb.name }), desc: t('p6.tbl.delDesc'),
                    confirmLabel: t('p6.tbl.del'), danger: true,
                    onConfirm: function () {
                      execTool('target_table_delete', { org_id: window.CTX().org, table: tb.name }).then(function (r) {
                        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                        window.AUI.toast(t('toast.saved'), 'success'); drawT(); window.APP.rebuildNav();
                      });
                    }
                  });
                } });
              } }
            ],
            rows: rows
          });
          wrap.appendChild(window.AUI.card({
            title: t('p6.tbl.title'), desc: t('p6.tbl.desc'),
            body: table
          }));
        });
      }
      drawT(); // R3/N1：初始渲染链——tableCard() 构造时即发出 target_table_list（此前 drawT 无调用点，卡永远骨架）
      return wrap;
      }
      var tablesWrap = tableCard();
            /* 卡 1：插件默认值 */
      var timeoutTf = window.AUI.textField({ value: s.apiTimeout || 10000, type: 'number', min: 1000, max: 120000 });
      var timeoutF = window.AUI.field({ label: t('p6.def.timeout'), hint: t('p6.def.timeoutHint') }, timeoutTf.root);
      var retrySel = window.AUI.select({ options: [0, 1, 2, 3, 4, 5].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: s.apiRetries != null ? s.apiRetries : 2 });
      var stratSel = window.AUI.select({ options: [['fixed', t('strat.fixed')], ['exp', t('strat.exp')]], value: s.apiStrategy || 'exp' });
      var mcpRetrySel = window.AUI.select({ options: [0, 1, 2, 3].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: s.mcpRetries != null ? s.mcpRetries : 1 });
      // v0.3.0 §15.3-4：Webhook 重试次数（0–5）与退避策略（fixed/exp）
      var whRetrySel = window.AUI.select({ options: [0, 1, 2, 3, 4, 5].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: s.webhook_max_retries != null ? s.webhook_max_retries : 3 });
      var whBackSel = window.AUI.select({ options: [['fixed', t('p6.def.backoffFixed')], ['exp', t('p6.def.backoffExp')]], value: s.webhook_backoff || 'exp' });
      var saveDefaults = window.AUI.button(t('p6.def.save'), { variant: 'primary', onClick: function () {
        var v = Number(timeoutTf.input.value);
        if (!(v >= 1000 && v <= 120000)) { timeoutF.setError(t('err.apiTimeout')); return; }
        timeoutF.setError(null);
        execTool('plugin_settings', { action: 'set', apiTimeout: v, apiRetries: Number(retrySel.select.value),
          apiStrategy: stratSel.select.value, mcpRetries: Number(mcpRetrySel.select.value),
          webhook_max_retries: Number(whRetrySel.select.value), webhook_backoff: whBackSel.select.value }).then(function (r) {
          if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
          window.DASH.settings = r.settings;
          window.AUI.toast(t('toast.defaultsSaved'), 'success');
        });
      } });
      var defaultsCard = window.AUI.card({
        title: t('p6.def.title'), desc: t('p6.def.desc'),
        body: h('div', { class: 'form-grid' },
          timeoutF.root,
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: t('p6.def.apiRetries') }, retrySel.root).root,
            window.AUI.field({ label: t('p6.def.apiStrategy') }, stratSel.root).root,
            window.AUI.field({ label: t('p6.def.mcpRetries') }, mcpRetrySel.root).root,
            window.AUI.field({ label: t('p6.def.testCap') }, h('div', { class: 'mono', style: 'font-size:13px;color:var(--aui-muted);padding:8px 0', text: (s.testCap || 30) + 's（' + t('p6.def.readonly') + '）' })).root,
            window.AUI.field({ label: t('p6.def.webhookRetries') }, whRetrySel.root).root,
            window.AUI.field({ label: t('p6.def.webhookBackoff') }, whBackSel.root).root)),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' }, saveDefaults)
      });

      /* 卡 2：保留策略（v0.3.0 增 outbox 保留：§15.3-5，0=不清理） */
      var logSel = window.AUI.select({ options: [[7, t('p6.days', { n: 7 })], [30, t('p6.days', { n: 30 })], [90, t('p6.days', { n: 90 })], [180, t('p6.days', { n: 180 })]], value: s.logDays || 30 });
      var payloadSel = window.AUI.select({ options: [[3, t('p6.days', { n: 3 })], [7, t('p6.days', { n: 7 })], [14, t('p6.days', { n: 14 })]], value: s.payloadDays || 7 });
      var obSentSel = window.AUI.select({ options: [[0, t('p6.days', { n: 0 })], [3, t('p6.days', { n: 3 })], [7, t('p6.days', { n: 7 })], [14, t('p6.days', { n: 14 })]], value: s.outbox_sent_days != null ? s.outbox_sent_days : 7 });
      var obFailSel = window.AUI.select({ options: [[0, t('p6.days', { n: 0 })], [7, t('p6.days', { n: 7 })], [30, t('p6.days', { n: 30 })], [90, t('p6.days', { n: 90 })]], value: s.outbox_failed_days != null ? s.outbox_failed_days : 30 });
      var saveRetention = window.AUI.button(t('p6.retention.save'), { variant: 'primary', onClick: function () {
        execTool('plugin_settings', { action: 'set', logDays: Number(logSel.select.value), payloadDays: Number(payloadSel.select.value),
          outbox_sent_days: Number(obSentSel.select.value), outbox_failed_days: Number(obFailSel.select.value) }).then(function (r) {
          if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
          window.DASH.settings = r.settings;
          window.AUI.toast(t('toast.retentionSaved'), 'success');
        });
      } });
      var retentionCard = window.AUI.card({
        title: t('p6.retention.title'), desc: t('p6.retention.desc'),
        body: h('div', { class: 'form-grid' },
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: t('p6.retention.logs') }, logSel.root).root,
            window.AUI.field({ label: t('p6.retention.payload') }, payloadSel.root).root,
            window.AUI.field({ label: t('p6.def.outboxSent') }, obSentSel.root).root,
            window.AUI.field({ label: t('p6.def.outboxFailed') }, obFailSel.root).root),
          window.AUI.banner({ tone: 'info', icon: 'clock', text: h('span', {}, t('p6.retention.lastClean', { time: s.lastClean || '—', n: window.AUI.fmt(s.cleaned || 0) })) })),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' }, saveRetention)
      });

      /* 卡 3：元数据位置（只读） */
      function pathRow(label, p) {
        return h('div', { style: 'display:grid;gap:4px' },
          h('span', { style: 'font-size:12px;color:var(--aui-muted)', text: label }),
          h('div', { style: 'display:flex;gap:6px;align-items:center' },
            h('span', { class: 'mono', style: 'font-size:12px;word-break:break-all;flex:1;padding:7px 10px;border-radius:var(--aui-radius);background:var(--aui-subtle)', text: p || '—' }),
            window.AUI.button('', { icon: 'copy', iconOnly: true, variant: 'ghost', title: t('p6.path.copy'), onClick: function () { if (p) window.AUI.copy(p, label + ' · ' + t('common.copied')); } })));
      }
      var pathsCard = window.AUI.card({
        title: t('p6.path.title'), desc: t('p6.path.desc'),
        body: h('div', { style: 'display:grid;gap:10px' },
          pathRow('meta.db', info.meta_db_path),
          pathRow('data.db', info.data_db_path),
          pathRow(t('p6.path.exports'), info.exports_dir))
      });

      /* v0.2.0 卡：通知渠道（v0.3.0：SMTP 加密/认证 Select + 删除确认 Modal，§15.3-1/3） */
      function channelDialog(ch, draw) {
        var cfg = ch ? (ch.config || {}) : {};
        var nameF = window.AUI.field({ label: '名称', required: true }, window.AUI.textField({ value: ch ? ch.name : '' }).root);
        var typeSel = window.AUI.select({ options: [['webhook', t('p6.ch.webhook')], ['smtp', t('p6.ch.smtp')]], value: ch ? ch.type : 'webhook' });
        var urlF = window.AUI.field({ label: 'URL', required: true }, window.AUI.textField({ value: cfg.url || '', placeholder: 'https://…' }).root);
        var shnTf = window.AUI.textField({ value: cfg.secret_header_name || '', placeholder: 'X-Webhook-Secret' });
        var shvTf = window.AUI.textField({ value: '', type: 'password', placeholder: cfg.secret_header_value ? '••••（留空=不修改）' : '密钥值' });
        var hostTf = window.AUI.textField({ value: cfg.host || '', placeholder: 'smtp.example.com' });
        var portTf = window.AUI.textField({ value: cfg.port || 25, type: 'number' });
        var encSel = window.AUI.select({ options: [['none', t('p6.ch.enc.none')], ['starttls', t('p6.ch.enc.starttls')], ['tls', t('p6.ch.enc.tls')]], value: cfg.encryption || 'none' });
        var authSel = window.AUI.select({ options: [['plain', t('p6.ch.auth.plain')], ['login', t('p6.ch.auth.login')], ['none', t('p6.ch.auth.none')]], value: cfg.auth_method || 'plain' });
        var userTf = window.AUI.textField({ value: cfg.username || '' });
        var passTf = window.AUI.textField({ value: '', type: 'password', placeholder: cfg.password ? '••••（留空=不修改）' : '密码' });
        var fromTf = window.AUI.textField({ value: cfg.from || '', placeholder: 'connector@example.com' });
        var toTf = window.AUI.textField({ value: cfg.to || '', placeholder: 'ops@example.com' });
        var whWrap = h('div', { class: 'form-grid' }, urlF.root,
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: '密钥头名（可选）' }, shnTf.root).root,
            window.AUI.field({ label: '密钥头值（可选）' }, shvTf.root).root));
        var smtpWrap = h('div', { class: 'form-grid' },
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: 'Host', required: true }, hostTf.root).root,
            window.AUI.field({ label: 'Port' }, portTf.root).root,
            window.AUI.field({ label: t('p6.ch.encryption') }, encSel.root).root,
            window.AUI.field({ label: t('p6.ch.authMethod') }, authSel.root).root,
            window.AUI.field({ label: 'Username' }, userTf.root).root,
            window.AUI.field({ label: 'Password（留空=不修改）' }, passTf.root).root,
            window.AUI.field({ label: 'From', required: true }, fromTf.root).root,
            window.AUI.field({ label: 'To（逗号分隔）', required: true }, toTf.root).root));
        function syncType() {
          var ty = typeSel.select.value;
          whWrap.style.display = ty === 'webhook' ? '' : 'none';
          smtpWrap.style.display = ty === 'smtp' ? '' : 'none';
        }
        function syncAuth() {
          // §15.3-3：匿名（无认证）隐藏用户名/密码
          var anon = authSel.select.value === 'none';
          userTf.root.style.display = anon ? 'none' : '';
          passTf.root.style.display = anon ? 'none' : '';
          // TLS 建议端口 465（仅新建未手填时联动）
          if (encSel.select.value === 'tls' && (!ch || !cfg.port)) portTf.input.value = '465';
        }
        encSel.select.addEventListener('change', syncAuth);
        authSel.select.addEventListener('change', syncAuth);
        typeSel.select.addEventListener('change', syncType); syncType(); syncAuth();
        window.AUI.dialog({
          title: ch ? ch.name : t('p6.ch.new'), size: 'lg',
          body: h('div', { class: 'form-grid' },
            nameF.root, window.AUI.field({ label: '类型' }, typeSel.root).root, whWrap, smtpWrap),
          buttons: [
            { label: t('common.cancel') },
            { label: t('common.save'), variant: 'primary', onClick: function (d) {
              var anon = authSel.select.value === 'none';
              var channel = { type: typeSel.select.value, name: nameF.root.querySelector('input').value.trim(),
                url: urlF.root.querySelector('input').value.trim(),
                secret_header_name: shnTf.input.value.trim(), secret_header_value: shvTf.input.value.trim(),
                host: hostTf.input.value.trim(), port: Number(portTf.input.value) || 25,
                encryption: encSel.select.value, auth_method: authSel.select.value,
                username: anon ? '' : userTf.input.value.trim(), password: anon ? '' : passTf.input.value.trim(),
                from: fromTf.input.value.trim(), to: toTf.input.value.trim(), enabled: true };
              if (ch) channel.id = ch.id;
              execTool('alert_channels', { org_id: window.CTX().org, action: 'save', channel: channel }).then(function (r) {
                if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                window.AUI.toast(t('toast.saved'), 'success'); d.close(); draw(); window.APP.rebuildNav();
              });
            } },
            { label: t('p6.ch.test'), onClick: function (d) {
              var anon = authSel.select.value === 'none';
              var channel = { type: typeSel.select.value, name: nameF.root.querySelector('input').value.trim() || 'test',
                url: urlF.root.querySelector('input').value.trim(),
                secret_header_name: shnTf.input.value.trim(), secret_header_value: shvTf.input.value.trim(),
                host: hostTf.input.value.trim(), port: Number(portTf.input.value) || 25,
                encryption: encSel.select.value, auth_method: authSel.select.value,
                username: anon ? '' : userTf.input.value.trim(), password: anon ? '' : passTf.input.value.trim(),
                from: fromTf.input.value.trim(), to: toTf.input.value.trim() };
              if (ch) channel.id = ch.id;
              execTool('alert_channels', { org_id: window.CTX().org, action: 'test', channel: channel }).then(function (r) {
                if (r.ok && r.status === 'sent') window.AUI.toast(t('p6.ch.status.sent') + ' · ' + (r.detail || ''), 'success');
                else window.AUI.toast((r.error && r.error.message) || t('p6.ch.status.failed'), 'danger');
              });
            } }
          ]
        });
      }
      var lastChList = { channels: [], outbox: [] }; // §15.3-1 删除确认所需的未投递行计数来源
      var channelsWrap = h('div');
      function drawCh() {
        execTool('alert_channels', { org_id: window.CTX().org, action: 'list' }).then(function (res) {
          if (!res.ok) return;
          lastChList = res;
          channelsWrap.innerHTML = '';
          var rows = (res.channels || []).map(function (ch) {
            return h('div', { class: 'rowlist__row', style: 'cursor:default' },
              h('span', { class: 'rowlist__main' },
                h('span', { class: 'rowlist__title' }, ch.name,
                  ' ', window.AUI.badge(ch.type === 'webhook' ? t('p6.ch.webhook') : t('p6.ch.smtp'), 'info', { size: 'sm' })),
                h('span', { class: 'rowlist__sub mono', text: (ch.config && (ch.config.url || ch.config.host)) || '' })),
              h('span', { class: 'rowlist__meta' },
                window.AUI.badge(ch.enabled ? t('common.state.enabled') : t('common.state.disabled'), ch.enabled ? 'success' : 'neutral', { size: 'sm' }),
                window.AUI.button(t('common.edit'), { variant: 'ghost', onClick: function () { channelDialog(ch, drawCh); } }),
                window.AUI.button(t('common.delete'), { variant: 'ghost', icon: 'trash', onClick: function () {
                  // §15.3-1：删除前确认 Modal——警示未投递（pending/failed）行数
                  var undelivered = ((lastChList.outbox || [])).filter(function (x) { return x.channel_id === ch.id && (x.status === 'pending' || x.status === 'failed'); }).length;
                  window.AUI.confirm({
                    title: t('p6.ch.delTitle'),
                    body: window.AUI.banner({ tone: undelivered ? 'warning' : 'info', text: undelivered ? t('p6.ch.delWarn', { n: undelivered }) : t('p6.ch.delWarnNone') }),
                    confirmLabel: t('common.delete'), danger: true,
                    onConfirm: function () {
                      execTool('alert_channels', { org_id: window.CTX().org, action: 'delete', id: ch.id }).then(function (r) {
                        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                        window.AUI.toast(t('toast.saved'), 'success'); drawCh();
                      });
                    }
                  });
                } })));
          });
          var outbox = (res.outbox || []).filter(function (x) { return x.status !== 'sent'; }).map(function (x) {
            return h('div', { class: 'rowlist__row', style: 'cursor:default' },
              h('span', { class: 'rowlist__main' },
                h('span', { class: 'rowlist__title', style: 'font-size:12.5px', text: (x.rule || '') + ' · ' + (x.error || '').slice(0, 60) }),
                h('span', { class: 'rowlist__sub mono', text: x.id })),
              h('span', { class: 'rowlist__meta' },
                window.AUI.badge(x.status === 'failed' ? t('p6.ch.status.failed') : t('p6.ch.status.pending'), 'danger', { size: 'sm' }),
                window.AUI.button(t('p6.ch.retry'), { variant: 'ghost', onClick: function () {
                  execTool('alert_channels', { org_id: window.CTX().org, action: 'redeliver', outbox_id: x.id }).then(function () {
                    window.AUI.toast(t('toast.saved'), 'success'); drawCh();
                  });
                } })));
          });
          channelsWrap.appendChild(window.AUI.card({
            title: t('p6.ch.title'), desc: t('p6.ch.desc'),
            action: window.AUI.button(t('p6.ch.new'), { variant: 'primary', icon: 'plus', onClick: function () { channelDialog(null, drawCh); } }),
            body: h('div', { style: 'display:grid;gap:10px' },
              h('div', { class: 'rowlist' }, rows.length ? rows : [window.AUI.empty({ title: t('p6.ch.new'), bare: true })]),
              outbox.length ? h('div', { style: 'display:grid;gap:8px' },
                window.AUI.sectionTitle(t('p6.ch.outbox')), h('div', { class: 'rowlist' }, outbox)) : null)
          }));
        });
      }
      drawCh();
      /* v0.3.0 §15.1：调用配额（组织级）卡 */
      var qEnSw = window.AUI.switch({ checked: Number(s.org_quota_enabled || 0) === 1, label: t('p6.quota.enable'), desc: t('p6.quota.desc') });
      var qLimitTf = window.AUI.textField({ value: s.org_quota_limit != null ? s.org_quota_limit : 0, type: 'number', min: 0 });
      var qScopeApi = window.AUI.switch({ checked: Number(s.quota_scope_api == null ? 1 : s.quota_scope_api) === 1, label: 'API', desc: '' });
      var qScopeMcp = window.AUI.switch({ checked: Number(s.quota_scope_mcp == null ? 1 : s.quota_scope_mcp) === 1, label: 'MCP', desc: '' });
      function syncQOrg() { qLimitTf.root.style.display = qEnSw.input.checked ? '' : 'none'; }
      qEnSw.input.addEventListener('change', syncQOrg); syncQOrg();
      var quotaOrgCard = window.AUI.card({
        title: t('p6.quota.title'), desc: t('p6.quota.desc'),
        body: h('div', { class: 'form-grid' },
          qEnSw.root,
          window.AUI.field({ label: t('p6.quota.limit') }, qLimitTf.root).root,
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: t('dlg.api.quotaWindow') + ' · API' }, qScopeApi.root).root,
            window.AUI.field({ label: t('dlg.api.quotaWindow') + ' · MCP' }, qScopeMcp.root).root),
          window.AUI.banner({ tone: 'info', text: t('p6.quota.note') })),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' },
          window.AUI.button(t('p6.quota.save'), { variant: 'primary', onClick: function () {
            execTool('plugin_settings', { action: 'set', org_quota_enabled: !!qEnSw.input.checked,
              org_quota_limit: Math.max(0, Math.round(Number(qLimitTf.input.value) || 0)),
              quota_scope_api: !!qScopeApi.input.checked, quota_scope_mcp: !!qScopeMcp.input.checked }).then(function (r) {
              if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
              window.DASH.settings = r.settings;
              window.AUI.toast(t('toast.quotaSaved'), 'success');
            });
          } }))
      });
      /* v0.3.0 §15.2：操作审计卡（保留天数设置 + 最近 5 条预览入口） */
      var auditRetentionSel = window.AUI.select({ options: [[30, t('p6.days', { n: 30 })], [90, t('p6.days', { n: 90 })], [180, t('p6.days', { n: 180 })], [365, t('p6.days', { n: 365 })]], value: s.audit_retention_days || 90 });
      var auditPreview = h('div', { style: 'display:grid;gap:4px' });
      auditPreview.appendChild(window.AUI.skeletonBlock(3));
      execTool('audit_list', { org_id: window.CTX().org, page: 1, page_size: 5, tz: window.CTX().tz }).then(function (res) {
        auditPreview.innerHTML = '';
        if (!res.ok || !(res.items || []).length) { auditPreview.appendChild(h('p', { class: 'muted', style: 'margin:0;font-size:12px', text: t('p4.audit.emptyTitle') })); return; }
        res.items.forEach(function (x) {
          auditPreview.appendChild(h('div', { style: 'display:flex;gap:8px;font-size:12px;align-items:baseline' },
            h('span', { class: 'mono muted', style: 'font-size:11px', text: window.AUI.hm(x.ts) }),
            h('span', { text: x.actor + ' · ' + x.object_type + '.' + (x.object_id || '') + ' · ' + x.action })));
        });
      });
      var auditCard = window.AUI.card({
        title: t('p6.audit.title'), desc: t('p6.audit.desc'),
        action: window.AUI.button(t('p6.audit.viewAll'), { variant: 'ghost', icon: 'logs', onClick: function () { window.APP.goto('logs', { tab: 'audit' }); } }),
        body: h('div', { class: 'form-grid' },
          window.AUI.field({ label: t('p6.audit.retention'), hint: t('p6.audit.retentionNote') }, auditRetentionSel.root).root,
          window.AUI.sectionTitle(t('p6.audit.recent')), auditPreview),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' },
          window.AUI.button(t('common.save'), { variant: 'primary', onClick: function () {
            execTool('plugin_settings', { action: 'set', audit_retention_days: Number(auditRetentionSel.select.value) }).then(function (r) {
              if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
              window.DASH.settings = r.settings;
              window.AUI.toast(t('toast.auditSaved'), 'success');
            });
          } }))
      });
      /* v0.2.0 卡：宿主定时对账 */
      var reconCard = window.AUI.card({
        title: t('p6.recon.title'), desc: t('p6.recon.desc'),
        action: window.AUI.button(t('p6.recon.btn'), { variant: 'ghost', icon: 'link', onClick: function () {
          var prompt = t('p6.recon.prompt');
          var bridged = false;
          try {
            var ws = window.__AUI_BRIDGE__;
            if (typeof ws === 'function') bridged = ws(prompt);
          } catch (e) { bridged = false; }
          if (!bridged) {
            window.AUI.dialog({
              title: t('p6.recon.title'), size: 'sm',
              body: h('textarea', { readonly: true, style: 'width:100%;min-height:120px;font-family:var(--aui-font-mono);font-size:12px', text: prompt }),
              buttons: [
                { label: t('guide.copyReq'), icon: 'copy', onClick: function () { window.AUI.copy(prompt, t('guide.copied')); } },
                { label: t('common.close'), variant: 'primary' }
              ]
            });
          }
        } }),
        body: h('p', { style: 'margin:0;font-size:12.5px;color:var(--aui-muted);line-height:1.6', text: t('p6.recon.desc') })
      });
            /* 卡 4：关于（H5 残留清理：无契约外重置入口；演示数据随会话存储生命周期管理） */
      var aboutCard = window.AUI.card({
        title: t('p6.about.title'), desc: t('p6.about.desc'),
        body: h('div', { style: 'display:grid;gap:10px' },
          window.AUI.kv([
            [t('p6.about.version'), window.AUI.badge('v' + info.version, 'info')],
            [t('p6.about.tools'), t('p6.about.toolsVal', { n: info.tools })],
            [t('p6.about.base'), t('p6.about.baseVal')],
            [t('p6.about.ui'), t('p6.about.uiVal')]
          ]),
          h('p', { class: 'muted', style: 'margin:0;font-size:12px;line-height:1.6', text: t('p6.about.demo') }))
      });

      return window.AUI.shell({
        title: t('p6.title'),
        subtitle: t('p6.subtitle'),
        body: [tablesWrap, channelsWrap, reconCard, orgCard(draw), quotaOrgCard, auditCard,
          h('div', { style: 'display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));align-items:start' },
            defaultsCard, retentionCard, pathsCard, aboutCard)],
        footer: h('span', { text: t('p6.foot', { version: info.version, tools: info.tools, tz: window.AUI.tzName() }) })
      });
    }
    draw();
    return mount;
  }

  window.VIEWS.settings = { label: function () { return t('nav.settings'); }, icon: 'settings', render: render };
})();
/* ======== 50-app.js ======== */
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