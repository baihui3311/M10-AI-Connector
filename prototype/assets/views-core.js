/* ============================================================
   M10 AI Connector 原型 · P1 总览 + P6 设置（面板骨架共享）
   ============================================================ */
(function () {
  'use strict';
  window.VIEWS = window.VIEWS || {};
  var h = function (s) { return U.h(s); };

  /* 面板骨架：h1 + 六视图胶囊 tabs（界面稿 §2，顶栏由宿主提供） */
  var TABS = [['overview', '总览'], ['api', 'API 配置'], ['mcp', 'MCP 配置'], ['logs', '日志'], ['exceptions', '异常'], ['settings', '设置']];
  window.panelShell = function (active) {
    var root = U.el('<div class="page"><div class="inner">' +
      '<div class="head"><div class="h1">M10 AI Connector</div>' +
      '<div class="tabs" role="tablist">' + TABS.map(function (t) {
        return '<button class="tab' + (t[0] === active ? ' active' : '') + '" role="tab" data-v="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="head-right"><span class="faint mono" style="font-size:12px">v0.1.0 · 31 工具</span></div></div>' +
      '<div class="view-body"></div></div></div>');
    root.querySelectorAll('.tab').forEach(function (b) {
      b.addEventListener('click', function () { APP.goto(b.dataset.v); });
    });
    return { root: root, body: root.querySelector('.view-body') };
  };

  /* ================= P1 总览 ================= */
  VIEWS.overview = {
    title: 'M10 AI Connector · 总览',
    render: function (host) {
      var sh = panelShell('overview');
      host.appendChild(sh.root);
      var body = sh.body;
      var trendRange = '24h';
      var refreshTimer = null;

      /* 头部「刷新」次按钮（界面稿 §3：挂载即拉取 + 手动刷新；不做常驻轮询） */
      var refreshBtn = U.el('<button class="btn btn-sm" data-a="refresh">刷新</button>');
      var headRight = sh.root.querySelector('.head-right');
      headRight.insertBefore(refreshBtn, headRight.firstChild);
      refreshBtn.addEventListener('click', function () {
        var restore = U.busy(refreshBtn, '刷新中…');
        refreshTimer = setTimeout(function () {
          refreshTimer = null;
          draw();
          restore();
          U.toast('总览已刷新（重新拉取 api_list / mcp_list / list_logs / list_exceptions）');
        }, 600);
      });

      /* 趋势数据：近 24 小时（滚动小时桶，含昨日）/ 近 7 天（日桶） */
      function trendBuckets() {
        var buckets = [], i, lo, hi, d;
        if (trendRange === '24h') {
          var lastTs = LOGS.length ? LOGS[LOGS.length - 1].ts : NOW;
          var end = Math.floor(Math.max(NOW, lastTs) / 3600000) * 3600000 + 3600000;
          for (i = 23; i >= 0; i--) {
            lo = end - (i + 1) * 3600000; hi = lo + 3600000;
            d = new Date(lo);
            buckets.push({ lo: lo, hi: hi, label: U.pad(d.getHours()),
              tip: U.fmtShort(lo) + '–' + U.pad(new Date(hi).getHours()) + ':00' });
          }
        } else {
          for (i = 6; i >= 0; i--) {
            lo = DAY_BASE - i * 86400000; hi = lo + 86400000;
            d = new Date(lo);
            var day = d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate());
            buckets.push({ lo: lo, hi: hi, label: U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate()), tip: day });
          }
        }
        buckets.forEach(function (b) { b.ok = 0; b.fail = 0; b.rej = 0; });
        var start = buckets[0].lo, span = trendRange === '24h' ? 3600000 : 86400000;
        LOGS.forEach(function (l) {
          if (l.ts < start) return;
          var idx = Math.floor((l.ts - start) / span);
          if (idx < 0 || idx >= buckets.length) return;
          var b = buckets[idx];
          if (l.status === 'success') b.ok++; else if (l.status === 'fail') b.fail++; else b.rej++;
        });
        return buckets;
      }
      function buildTrendCard() {
        var buckets = trendBuckets();
        var maxN = Math.max.apply(null, buckets.map(function (b) { return b.ok + b.fail + b.rej; })) || 1;
        var card = U.el('<div class="card"><div class="card-title">最近调用趋势<span class="spacer"></span>' +
          '<div class="seg"><button class="seg-btn' + (trendRange === '24h' ? ' active' : '') + '" data-r="24h">近 24 小时</button>' +
          '<button class="seg-btn' + (trendRange === '7d' ? ' active' : '') + '" data-r="7d">近 7 天</button></div></div>' +
          '<div style="display:flex;align-items:flex-end;gap:3px;height:120px;padding-top:8px">' +
          buckets.map(function (b) {
            var n = b.ok + b.fail + b.rej;
            var hpct = n ? Math.max(2, Math.round(n / maxN * 100)) : 0;
            var tip = b.tip + ' · 成功 ' + b.ok + ' · 失败 ' + b.fail + ' · 已拒绝 ' + b.rej + ' · 总量 ' + n;
            var stack = n ? '<div style="height:' + hpct + '%;display:flex;flex-direction:column;border-radius:3px 3px 0 0;overflow:hidden">' +
              (b.rej ? '<div style="flex:' + b.rej + ';min-height:2px;background:var(--dsw-alias-label-caption, #6b7280)"></div>' : '') +
              (b.fail ? '<div style="flex:' + b.fail + ';min-height:2px;background:var(--dsw-alias-state-error-primary, #d64545)"></div>' : '') +
              (b.ok ? '<div style="flex:' + b.ok + ';background:var(--dsw-alias-state-business-primary, #4176e6)"></div>' : '') +
              '</div>' : '';
            return '<div title="' + h(tip) + '" style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%">' + stack + '</div>';
          }).join('') + '</div>' +
          '<div style="display:flex;gap:3px;margin-top:4px">' + buckets.map(function (b, i) {
            return '<div class="faint" style="flex:1;text-align:center;font-size:10px">' + (trendRange === '7d' || i % 3 === 0 ? h(b.label) : '') + '</div>';
          }).join('') + '</div>' +
          '<div class="legend"><span><span class="dot info"></span>成功</span><span><span class="dot danger"></span>失败</span><span><span class="dot"></span>已拒绝</span></div>' +
          (trendRange === '7d' ? '<div class="faint" style="font-size:12px;margin-top:6px">今日为 00:00 至模拟时刻 14:30 的累计</div>' : '') +
          '</div>');
        card.querySelectorAll('.seg-btn').forEach(function (btn) {
          btn.addEventListener('click', function () {
            if (trendRange === btn.dataset.r) return;
            trendRange = btn.dataset.r;
            card.parentNode.replaceChild(buildTrendCard(), card);
          });
        });
        return card;
      }

      /* 连接器健康卡（界面稿 §3：类型 badge + 名称 + 最近状态点 + 今日成功率；异常置顶；行点击定位） */
      function buildHealthCard() {
        var tl = todayLogs();
        var rows = DB.api.concat(DB.mcp).filter(function (c) { return c.enabled; }).map(function (c) {
          var logs = tl.filter(function (l) { return l.connectorId === c.id; });
          var okN = logs.filter(function (l) { return l.status === 'success'; }).length;
          var last = null;
          logs.forEach(function (l) { if (!last || l.ts > last.ts) last = l; });
          var open = DB.tickets.filter(function (x) { return x.connectorId === c.id && (x.status === 'pending' || x.status === 'processing'); }).length;
          var rate = logs.length ? okN / logs.length * 100 : null;
          var bad = (last && last.status === 'fail') || (rate != null && rate < 95) || open > 0;
          return { c: c, last: last, rate: rate, open: open, bad: bad };
        });
        rows.sort(function (a, b) { return (b.bad ? 1 : 0) - (a.bad ? 1 : 0); });
        var card = U.el('<div class="card" style="margin-top:12px"><div class="card-title">连接器健康<span class="spacer"></span>' +
          '<span class="faint" style="font-size:12px">异常置顶 · 点击行定位连接器（今日成功率 &lt;95% 警告色）</span></div><div class="mini-list">' +
          rows.map(function (r) {
            var isApi = !!r.c.interfaces;
            var dotCls = r.last ? (r.last.status === 'success' ? ' ok' : r.last.status === 'fail' ? ' danger' : ' warn') : '';
            var lastText = r.last ? '最近 ' + U.fmtShort(r.last.ts) : '今日暂无调用';
            var rateText = r.rate != null ? U.pct(r.rate) : '—';
            var rateCls = r.rate != null && r.rate < 95 ? ' text-warn' : '';
            return '<div class="list-row" data-c="' + r.c.id + '" data-t="' + (isApi ? 'api' : 'mcp') + '" title="点击定位该连接器">' +
              '<span class="badge ' + (isApi ? 'info' : '') + '">' + (isApi ? 'API' : 'MCP') + '</span>' +
              '<span class="grow ellipsis">' + h(r.c.name) + (r.open ? ' <span class="faint" style="font-size:12px">· ' + r.open + ' 个未解决工单</span>' : '') + '</span>' +
              '<span class="dot' + dotCls + '"></span><span class="faint" style="font-size:12px;white-space:nowrap">' + lastText + '</span>' +
              '<span class="mono' + rateCls + '" style="min-width:56px;text-align:right">' + rateText + '</span></div>';
          }).join('') + '</div></div>');
        card.querySelectorAll('.list-row').forEach(function (row) {
          row.addEventListener('click', function () { APP.goto(row.dataset.t, { open: row.dataset.c }); });
        });
        return card;
      }

      function draw() {
        body.innerHTML = '';
        var s = stats();

        /* 今日调用量环比：与昨日同时段（00:00–14:30）对比 */
        var yLo = DAY_BASE - 86400000, yHi = yLo + (NOW - DAY_BASE);
        var ySame = LOGS.filter(function (l) { return l.ts >= yLo && l.ts < yHi; }).length;
        var delta = s.total - ySame;
        var deltaPct = ySame ? (Math.abs(delta) / ySame * 100).toFixed(1) : '0.0';
        var dod = '较昨日同时段 <b class="' + (delta >= 0 ? 'text-ok' : 'text-danger') + '">' + (delta >= 0 ? '↑' : '↓') + ' ' + deltaPct + '%</b>';

        /* 指标区 */
        var metrics = U.el('<div class="metrics">' +
          '<div class="metric"><div class="m-label">今日调用</div><div class="m-value">' + U.num(s.total) + '</div><div class="m-sub">' + dod + '</div></div>' +
          '<div class="metric"><div class="m-label">成功 / 失败 / 拒绝</div><div class="m-value">' + U.num(s.ok) + ' <span class="faint" style="font-size:14px">/</span> <span class="text-danger">' + s.fail + '</span> <span class="faint" style="font-size:14px">/</span> <span class="text-warn">' + s.rej + '</span></div><div class="m-sub">成功率 <b class="' + (s.rate < 95 ? 'text-warn' : 'text-ok') + '">' + U.pct(s.rate) + '</b> · 失败已聚合为异常工单</div></div>' +
          '<div class="metric"><div class="m-label">待处理异常</div><div class="m-value text-danger">' + s.pending + '</div><div class="m-sub">今日新增 ' + s.newToday + '</div></div>' +
          '<div class="metric"><div class="m-label">启用连接器</div><div class="m-value">' + (s.apiEnabled + s.mcpEnabled) + '</div><div class="m-sub">API ' + s.apiEnabled + ' · MCP ' + s.mcpEnabled + '（接入共 ' + (DB.api.length + DB.mcp.length) + '）</div></div>' +
          '<div class="metric"><div class="m-label">平均耗时（成功）</div><div class="m-value">' + U.fmtMs(s.avgDur) + '</div><div class="m-sub">今日成功调用均值</div></div>' +
          '<div class="metric"><div class="m-label">定时未绑定</div><div class="m-value ' + (s.unboundTasks ? 'text-warn' : '') + '">' + s.unboundTasks + '</div><div class="m-sub">启用任务缺 host_schedule_id</div></div>' +
          '</div>');
        body.appendChild(metrics);

        /* 告警 / 未绑定 警示条 */
        if (ALERT_EVENTS.length) {
          var a = ALERT_EVENTS[0];
          var warn = U.el('<div class="warn-card" style="margin-bottom:12px">🔔 <b>' + h(a.rule) + '</b> · ' + h(a.desc) +
            ' <span class="faint">' + U.fmtShort(a.time) + '</span> <button class="btn btn-sm" style="margin-left:8px">查看异常</button></div>');
          warn.querySelector('button').addEventListener('click', function () { APP.goto('exceptions', { ticket: a.ticket }); });
          body.appendChild(warn);
        }
        if (s.unboundTasks) {
          var w2 = U.el('<div class="warn-card" style="margin-bottom:12px">⚠ <b>' + s.unboundTasks + ' 个启用任务定时未绑定</b> — 任务不会按计划执行。前往任务列表完成「去会话绑定」。' +
            '<button class="btn btn-sm" style="margin-left:8px">去处理</button></div>');
          w2.querySelector('button').addEventListener('click', function () { APP.goto('api', { tab: 'tasks' }); });
          body.appendChild(w2);
        }

        /* 两列：趋势（分段 24h/7d，成功/失败堆叠）+ 调用分布 */
        var grid = U.el('<div class="form-grid" style="grid-template-columns:1fr 1fr;gap:12px"></div>');
        var distCard = U.el('<div class="card"><div class="card-title">今日调用分布<span class="spacer"></span><span class="faint" style="font-size:12px">按连接器类型</span></div>' +
          '<div class="ratio-bar"><div class="api" style="width:' + (s.api / s.total * 100).toFixed(1) + '%"></div><div class="mcp" style="width:' + (s.mcp / s.total * 100).toFixed(1) + '%"></div></div>' +
          '<div class="legend"><span><span class="dot info"></span>API ' + U.num(s.api) + '（' + U.pct(s.api / s.total * 100) + '）</span>' +
          '<span><span class="dot ok"></span>MCP ' + U.num(s.mcp) + '（' + U.pct(s.mcp / s.total * 100) + '）</span></div>' +
          '<div class="mini-list" style="margin-top:10px">' +
          DB.api.concat(DB.mcp).filter(function (c) { return c.enabled; }).map(function (c) {
            var n = todayLogs().filter(function (l) { return l.connectorId === c.id; }).length;
            return '<div class="list-row"><span class="grow">' + U.dot(true) + ' ' + h(c.name) + '</span><span class="mono">' + U.num(n) + '</span></div>';
          }).join('') + '</div></div>');
        grid.appendChild(buildTrendCard()); grid.appendChild(distCard);
        body.appendChild(grid);

        /* 两列：最近失败 + 待处理工单 */
        var grid2 = U.el('<div class="form-grid" style="grid-template-columns:1fr 1fr;gap:12px;margin-top:12px"></div>');
        var fails = LOGS.filter(function (l) { return l.status === 'fail'; }).sort(function (a, b) { return b.ts - a.ts; }).slice(0, 5);
        var failCard = U.el('<div class="card"><div class="card-title">最近失败<span class="spacer"></span><button class="btn btn-sm" data-a="logs">全部日志</button></div><div class="mini-list">' +
          (fails.length ? fails.map(function (l) {
            var f = findConnector(l.connectorId);
            return '<div class="list-row"><span class="grow ellipsis"><span class="badge danger">失败</span> ' + h((f ? f.c.name : '') + ' · ' + l.iface) + '<div class="cell-sub">' + U.fmtShort(l.ts) + ' · ' + h(l.category) + '</div></span><button class="btn btn-sm" data-log="' + l.id + '">详情</button></div>';
          }).join('') : U.empty('今日暂无失败')) + '</div></div>');
        failCard.querySelector('[data-a=logs]').addEventListener('click', function () { APP.goto('logs', { status: 'fail' }); });
        failCard.querySelectorAll('[data-log]').forEach(function (b) {
          b.addEventListener('click', function () { APP.goto('logs', { open: b.dataset.log }); });
        });
        var tks = DB.tickets.filter(function (x) { return x.status === 'pending' || x.status === 'processing'; })
          .sort(function (a, b) { return ({ high: 0, mid: 1, low: 2 })[a.level] - ({ high: 0, mid: 1, low: 2 })[b.level]; }).slice(0, 5);
        var tkCard = U.el('<div class="card"><div class="card-title">待处理 / 处理中工单<span class="spacer"></span><button class="btn btn-sm" data-a="ex">全部异常</button></div><div class="mini-list">' +
          (tks.length ? tks.map(function (tk) {
            return '<div class="list-row"><span class="grow ellipsis"><span class="mono">' + h(tk.id) + '</span> ' + U.levelBadge(tk.level) + ' ' + U.statusBadge(tk.status) + '<div class="cell-sub ellipsis">' + h(tk.summary) + '</div></span><button class="btn btn-sm" data-tk="' + tk.id + '">处理</button></div>';
          }).join('') : U.empty('没有待处理工单')) + '</div></div>');
        tkCard.querySelector('[data-a=ex]').addEventListener('click', function () { APP.goto('exceptions'); });
        tkCard.querySelectorAll('[data-tk]').forEach(function (b) {
          b.addEventListener('click', function () { APP.goto('exceptions', { ticket: b.dataset.tk }); });
        });
        grid2.appendChild(failCard); grid2.appendChild(tkCard);
        body.appendChild(grid2);

        /* 连接器健康卡（异常定位流程入口，功能稿 §2.3） */
        body.appendChild(buildHealthCard());

        /* 快捷操作 */
        var quick = U.el('<div class="card" style="margin-top:12px"><div class="card-title">快捷操作</div><div class="row" style="gap:8px;flex-wrap:wrap">' +
          '<button class="btn btn-primary" data-a="new-api">＋ 新建 API 连接器</button>' +
          '<button class="btn" data-a="new-mcp">＋ 新建 MCP 连接器</button>' +
          '<button class="btn" data-a="call">▶ 试调用（工具模拟器）</button>' +
          '<button class="btn" data-a="cmd">⌘ 命令面板演示</button>' +
          '<button class="btn" data-a="tasks">⏱ 采集任务</button></div></div>');
        quick.querySelector('[data-a=new-api]').addEventListener('click', function () { APP.goto('api', { create: true }); });
        quick.querySelector('[data-a=new-mcp]').addEventListener('click', function () { APP.goto('mcp', { create: true }); });
        quick.querySelector('[data-a=call]').addEventListener('click', function () { APP.goto('tools', { tool: 'call_start' }); });
        quick.querySelector('[data-a=cmd]').addEventListener('click', function () { APP.goto('chat'); });
        quick.querySelector('[data-a=tasks]').addEventListener('click', function () { APP.goto('api', { tab: 'tasks' }); });
        body.appendChild(quick);
      }
      draw();
      return function cleanup() { if (refreshTimer) clearTimeout(refreshTimer); };
    }
  };

  /* ================= P6 设置 ================= */
  VIEWS.settings = {
    title: 'M10 AI Connector · 设置',
    render: function (host) {
      var sh = panelShell('settings');
      host.appendChild(sh.root);
      var body = sh.body;
      var st = execTool('plugin_settings', { action: 'get' });
      var s = st.settings;

      /* 调用默认值 */
      var callCard = U.el('<div class="card"><div class="card-title">调用默认值<span class="spacer"></span><span class="faint" style="font-size:12px">对新建连接器生效；单连接器可覆盖</span></div>' +
        '<div class="form-grid">' +
        '<div class="field"><div class="label">API 默认超时</div><select class="select" data-k="apiTimeout">' +
        [5000, 10000, 15000, 30000].map(function (v) { return '<option value="' + v + '"' + (s.apiTimeout === v ? ' selected' : '') + '>' + v / 1000 + ' 秒</option>'; }).join('') + '</select></div>' +
        '<div class="field"><div class="label">API 自动重试次数</div><select class="select" data-k="apiRetries">' +
        [0, 1, 2, 3, 5].map(function (v) { return '<option value="' + v + '"' + (s.apiRetries === v ? ' selected' : '') + '>' + v + ' 次</option>'; }).join('') + '</select></div>' +
        '<div class="field"><div class="label">重试策略</div><select class="select" data-k="apiStrategy">' +
        '<option value="exp"' + (s.apiStrategy === 'exp' ? ' selected' : '') + '>指数退避（1s→2s→4s）</option>' +
        '<option value="fixed"' + (s.apiStrategy === 'fixed' ? ' selected' : '') + '>固定间隔</option></select></div>' +
        '<div class="field"><div class="label">MCP 自动重试次数</div><select class="select" data-k="mcpRetries">' +
        [0, 1, 2, 3].map(function (v) { return '<option value="' + v + '"' + (s.mcpRetries === v ? ' selected' : '') + '>' + v + ' 次</option>'; }).join('') + '</select></div>' +
        '<div class="field"><div class="label">连接测试上限</div><input class="input" value="30 秒（硬上限，不可修改）" disabled></div>' +
        '</div><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn btn-primary" data-a="save-call">保存调用默认值</button></div></div>');
      callCard.querySelector('[data-a=save-call]').addEventListener('click', function () {
        var args = { action: 'set' };
        callCard.querySelectorAll('[data-k]').forEach(function (sel) {
          args[sel.dataset.k] = sel.dataset.k === 'apiStrategy' ? sel.value : Number(sel.value);
        });
        var r = execTool('plugin_settings', args);
        if (r.ok) U.toast('调用默认值已保存'); else U.toast(r.error.message, true);
      });
      body.appendChild(callCard);

      /* 日志与报文保留 */
      var logCard = U.el('<div class="card" style="margin-top:12px"><div class="card-title">日志与报文保留</div>' +
        '<div class="form-grid">' +
        '<div class="field"><div class="label">调用日志保留</div><select class="select" data-k="logDays">' +
        [7, 30, 90, 180].map(function (v) { return '<option value="' + v + '"' + (s.logDays === v ? ' selected' : '') + '>' + v + ' 天</option>'; }).join('') + '</select></div>' +
        '<div class="field"><div class="label">原始报文保留</div><select class="select" data-k="payloadDays">' +
        [3, 7, 14].map(function (v) { return '<option value="' + v + '"' + (s.payloadDays === v ? ' selected' : '') + '>' + v + ' 天</option>'; }).join('') + '</select></div>' +
        '</div>' +
        '<div class="sub" style="margin-top:8px">上次清理：' + h(s.lastClean) + ' · 清理 ' + U.num(s.cleaned) + ' 条过期报文（每日 03:00 自动执行）</div>' +
        '<div class="row" style="justify-content:flex-end;gap:8px;margin-top:10px"><button class="btn" data-a="clean">立即清理</button><button class="btn btn-primary" data-a="save-log">保存保留策略</button></div></div>');
      logCard.querySelector('[data-a=save-log]').addEventListener('click', function () {
        var r = execTool('plugin_settings', { action: 'set',
          logDays: Number(logCard.querySelector('[data-k=logDays]').value),
          payloadDays: Number(logCard.querySelector('[data-k=payloadDays]').value) });
        if (r.ok) U.toast('保留策略已保存'); else U.toast(r.error.message, true);
      });
      logCard.querySelector('[data-a=clean]').addEventListener('click', function () {
        var restore = U.busy(this, '清理中…');
        var btn = this;
        setTimeout(function () {
          restore();
          DB.settings.lastClean = '2026-12-19 14:30（手动）';
          DB.settings.cleaned += 128;
          saveDB();
          U.toast('清理完成：移除 128 条过期报文（模拟）');
          btn.closest('.card').querySelector('.sub').textContent = '上次清理：' + DB.settings.lastClean + ' · 清理 ' + U.num(DB.settings.cleaned) + ' 条过期报文（每日 03:00 自动执行）';
        }, 900);
      });
      body.appendChild(logCard);

      /* 告警规则入口 */
      var alertCard = U.el('<div class="card" style="margin-top:12px"><div class="card-title">告警规则<span class="spacer"></span><button class="btn btn-sm">管理规则</button></div>' +
        '<div class="sub">当前 ' + DB.rules.length + ' 条规则（' + DB.rules.filter(function (r) { return r.enabled; }).length + ' 条启用）· 近 24h 告警事件 ' + ALERT_EVENTS.length + ' 条。规则维护位于「异常 → 告警规则」。</div></div>');
      alertCard.querySelector('button').addEventListener('click', function () { APP.goto('exceptions', { tab: 'rules' }); });
      body.appendChild(alertCard);

      /* 版本与数据路径 */
      var paths = [['meta.db（配置元数据）', st.meta_db_path], ['data.db（目标数据表）', st.data_db_path], ['exports（日志导出目录）', st.exports_dir]];
      var verCard = U.el('<div class="card" style="margin-top:12px"><div class="card-title">版本与数据路径<span class="spacer"></span><span class="badge info">dsh-ai-connector ' + h(st.version) + '</span></div>' +
        '<div class="sub" style="margin-bottom:8px">MCP stdio server · ' + st.tools + ' 个工具 · node:sqlite 单写入者 · 数据仅存本机</div>' +
        paths.map(function (p, i) {
          return '<div class="list-row"><span class="grow"><div class="faint" style="font-size:12px">' + h(p[0]) + '</div><span class="mono">' + h(p[1]) + '</span></span><button class="btn btn-sm" data-p="' + i + '">复制路径</button></div>';
        }).join('') + '</div>');
      verCard.querySelectorAll('[data-p]').forEach(function (b) {
        b.addEventListener('click', function () { U.copy(paths[Number(b.dataset.p)][1], '路径已复制'); });
      });
      body.appendChild(verCard);

      /* 原型演示选项 */
      var demoCard = U.el('<div class="card" style="margin-top:12px"><div class="card-title">原型演示选项<span class="spacer"></span><span class="badge warn">仅原型</span></div>' +
        '<label class="check" style="margin-bottom:10px"><input type="checkbox" data-a="bridge"' + (APP.simBridgeOff ? ' checked' : '') + '>模拟宿主深链桥缺失（layout.selectPanel / uiWorkspace.startSession 不可用 → 降级 GuideModal）</label>' +
        '<div class="sub" style="margin-bottom:10px">开启后，「去会话绑定」「打开会话」等深链操作将弹出可复制提示词的引导 Modal，用于验证软探测降级路径。主题切换在顶栏「明 / 暗」。</div>' +
        '<div class="row" style="justify-content:flex-end"><button class="btn btn-danger" data-a="reset">重置示例数据</button></div></div>');
      demoCard.querySelector('[data-a=bridge]').addEventListener('change', function () {
        APP.simBridgeOff = this.checked;
        try { sessionStorage.setItem('ai-connector-bridge-off', this.checked ? '1' : ''); } catch (e) {}
        U.toast(this.checked ? '深链桥已模拟缺失：深链操作将降级为引导 Modal' : '深链桥已恢复：深链操作跳转模拟会话');
      });
      demoCard.querySelector('[data-a=reset]').addEventListener('click', function () {
        U.confirm({ title: '重置示例数据？', text: '将清除本次会话中的全部修改（连接器、任务、工单、新增日志），恢复设计稿种子口径。', danger: true, confirmText: '重置' })
          .then(function (yes) { if (yes) resetDB(); });
      });
      body.appendChild(demoCard);
      return function cleanup() {};
    }
  };
})();