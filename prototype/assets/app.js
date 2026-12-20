/* ============================================================
   M10 AI Connector 原型 · 引导路由（DSH 外壳模拟）
   三模式：chat 会话模拟 / panel 六视图 / tools 工具模拟器
   视图切换：清理轮询 → 关闭浮层 → 渲染新视图
   ============================================================ */
(function () {
  'use strict';

  var APP = {
    mode: 'panel',
    view: 'overview',
    simBridgeOff: false,
    cleanup: null,
    goto: goto
  };
  window.APP = APP;

  var main = document.getElementById('main');
  var topTitle = document.getElementById('topbar-title');
  var PANEL_VIEWS = ['overview', 'api', 'mcp', 'logs', 'exceptions', 'settings'];

  try { APP.simBridgeOff = sessionStorage.getItem('ai-connector-bridge-off') === '1'; } catch (e) {}

  /* ---------- 主题模拟（明 = token 兜底解析；暗 = 模拟宿主下发变量） ---------- */
  var themeSeg = document.getElementById('theme-seg');
  function applyTheme(th) {
    if (th === 'dark') document.documentElement.setAttribute('data-sim-theme', 'dark');
    else document.documentElement.removeAttribute('data-sim-theme');
    themeSeg.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.theme === th); });
    try { sessionStorage.setItem('ai-connector-theme', th); } catch (e) {}
  }
  themeSeg.querySelectorAll('.seg-btn').forEach(function (b) {
    b.addEventListener('click', function () {
      applyTheme(b.dataset.theme);
      U.toast(b.dataset.theme === 'dark' ? '暗主题：模拟宿主下发 --dsw-alias-* 变量' : '明主题：全部颜色走 var(--dsw-alias-*, 兜底值) 解析');
    });
  });
  var savedTheme = 'light';
  try { savedTheme = sessionStorage.getItem('ai-connector-theme') || 'light'; } catch (e) {}
  applyTheme(savedTheme);

  /* token chip（模拟 capability token，点击显隐尾号） */
  var tokenVal = document.getElementById('token-val');
  var tokenShown = false;
  tokenVal.parentNode.addEventListener('click', function () {
    tokenShown = !tokenShown;
    tokenVal.textContent = tokenShown ? 'tok-••••-9f2c' : '••••';
  });

  /* ---------- 路由 ---------- */
  function goto(dest, payload) {
    if (APP.cleanup) { try { APP.cleanup(); } catch (e) {} APP.cleanup = null; }
    U.closeAll();
    main.innerHTML = '';
    main.scrollTop = 0;
    var view, mode;
    if (dest === 'chat') { view = CHAT_VIEW; mode = 'chat'; }
    else if (dest === 'tools') { view = TOOLSIM_VIEW; mode = 'tools'; }
    else {
      if (PANEL_VIEWS.indexOf(dest) < 0) dest = 'overview';
      view = VIEWS[dest]; mode = 'panel'; APP.view = dest;
    }
    APP.mode = mode;
    topTitle.textContent = view.title;
    document.getElementById('nav-chat').classList.toggle('active', mode === 'chat');
    document.getElementById('nav-panel').classList.toggle('active', mode === 'panel');
    document.getElementById('nav-tools').classList.toggle('active', mode === 'tools');
    APP.cleanup = view.render(main, payload) || null;
  }

  document.getElementById('nav-chat').addEventListener('click', function () { goto('chat'); });
  document.getElementById('nav-panel').addEventListener('click', function () { goto(APP.view || 'overview'); });
  document.getElementById('nav-tools').addEventListener('click', function () { goto('tools'); });

  /* 运行时错误可见化（原型自检辅助） */
  window.addEventListener('error', function (e) {
    try { U.toast('运行时错误：' + (e.message || '未知'), true); } catch (x) {}
  });

  goto('overview');
})();