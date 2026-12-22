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