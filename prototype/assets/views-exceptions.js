/* ============================================================
   M10 AI Connector 原型 · P5 异常（工单流转 / 异步重试 / 告警规则）
   ============================================================ */
(function () {
  'use strict';
  var h = function (s) { return U.h(s); };
  var ST_LABEL = { pending: '待处理', processing: '处理中', resolved: '已解决', ignored: '已忽略' };

  VIEWS.exceptions = {
    title: 'M10 AI Connector · 异常',
    render: function (host, payload) {
      var sh = panelShell('exceptions');
      host.appendChild(sh.root);
      var body = sh.body;
      var state = { tab: (payload && payload.tab) || 'tickets', filter: '' };
      var cancels = [];

      var subTabs = U.el('<div class="row" style="gap:8px;margin-bottom:12px">' +
        '<div class="seg"><button class="seg-btn' + (state.tab === 'tickets' ? ' active' : '') + '" data-t="tickets">异常工单</button>' +
        '<button class="seg-btn' + (state.tab === 'rules' ? ' active' : '') + '" data-t="rules">告警规则</button></div>' +
        '<span class="grow"></span><button class="btn" data-a="inspect">🛰 让模型巡检异常（深链演示）</button></div>');
      body.appendChild(subTabs);
      var listHost = U.el('<div></div>');
      body.appendChild(listHost);
      subTabs.querySelectorAll('.seg-btn').forEach(function (b) {
        b.addEventListener('click', function () {
          state.tab = b.dataset.t;
          subTabs.querySelectorAll('.seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
          render();
        });
      });
      subTabs.querySelector('[data-a=inspect]').addEventListener('click', function () {
        var prompt = '请用 list_exceptions 查看未解决异常工单，逐条给出分类与建议；对可恢复的工单用 exception_retry 发起重试并用 call_status 跟踪结果。';
        var okGo = U.bridge('session', { kind: 'inspect', prompt: prompt });
        if (okGo) U.toast('已跳转模拟会话并预填巡检提示词');
      });

      /* ---------- 工单 ---------- */
      function renderTickets() {
        listHost.innerHTML = '';
        var res = execTool('list_exceptions', { all: true });
        var counts = res.counts;
        var cards = U.el('<div class="stat-cards">' +
          [['pending', '待处理', counts.pending, 'danger'], ['processing', '处理中', counts.processing, 'warn'],
           ['resolved', '已解决（今日）', counts.resolved_today, 'ok'], ['ignored', '已忽略', counts.ignored, 'info']].map(function (c) {
            return '<button class="stat-card' + (state.filter === c[0] ? ' selected' : '') + '" data-f="' + c[0] + '">' +
              '<div class="m-label">' + c[1] + '</div><div class="m-value text-' + (c[3] === 'info' ? 'primary' : c[3] === 'ok' ? 'ok' : c[3] === 'warn' ? 'warn' : 'danger') + '">' + c[2] + '</div></button>';
          }).join('') + '</div>');
        cards.querySelectorAll('.stat-card').forEach(function (b) {
          b.addEventListener('click', function () { state.filter = state.filter === b.dataset.f ? '' : b.dataset.f; renderTickets(); });
        });
        listHost.appendChild(cards);
        var items = res.items.filter(function (x) { return !state.filter || x.status === state.filter; });
        if (!items.length) { listHost.appendChild(U.el(U.empty('该状态下暂无工单'))); return; }
        var card = U.el('<div class="card" style="padding:0;margin-top:12px"><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>工单号</th><th>分类</th><th>级别</th><th>来源</th><th>摘要</th><th class="num">发生</th><th>最近发生</th><th>状态</th><th style="width:170px">操作</th></tr></thead><tbody></tbody></table></div></div>');
        var tb = card.querySelector('tbody');
        items.forEach(function (tk) {
          var f = findConnector(tk.connectorId);
          var tr = U.el('<tr class="clickable">' +
            '<td class="mono" style="white-space:nowrap">' + h(tk.id) + '</td>' +
            '<td>' + h(tk.category) + '</td>' +
            '<td>' + U.levelBadge(tk.level) + '</td>' +
            '<td class="ellipsis" style="max-width:150px">' + h(f ? f.c.name : tk.connectorId) + '<div class="cell-sub">' + h(tk.iface) + '</div></td>' +
            '<td class="ellipsis" style="max-width:230px">' + h(tk.summary) + '</td>' +
            '<td class="num">×' + tk.count + '</td>' +
            '<td class="mono" style="white-space:nowrap;font-size:12px">' + U.fmtShort(tk.last) + '</td>' +
            '<td>' + U.statusBadge(tk.status) + '</td>' +
            '<td>' + (tk.status === 'pending' ? '<button class="btn btn-sm" data-a="claim">认领</button> ' : '') +
            (tk.status === 'pending' || tk.status === 'processing' ? '<button class="btn btn-sm" data-a="retry">重试</button> ' : '') +
            '<button class="btn btn-sm" data-a="info">详情</button></td></tr>');
        tr.addEventListener('click', function (e) { if (!e.target.closest('button')) openTicket(tk); });
          var claimB = tr.querySelector('[data-a=claim]');
          if (claimB) claimB.addEventListener('click', function () {
            var r = execTool('exception_update', { id: tk.id, action: 'claim' });
            if (r.ok) { U.toast('已认领 ' + tk.id + '（处理人：管理员）'); renderTickets(); } else U.toast(r.error.message, true);
          });
          var retryB = tr.querySelector('[data-a=retry]');
          if (retryB) retryB.addEventListener('click', function () { startRetry(tk, null); });
          tr.querySelector('[data-a=info]').addEventListener('click', function () { openTicket(tk); });
          tb.appendChild(tr);
        });
        listHost.appendChild(card);
        listHost.appendChild(U.el('<div class="faint" style="font-size:12px;margin-top:8px">同类失败在静默窗口内自动聚合计入同一工单；重试为异步操作（秒回 call_id，call_status 轮询）。</div>'));
      }

      /* 异步重试（含停用确认） */
      function startRetry(tk, resultHost, onDone) {
        var r = execTool('exception_retry', { id: tk.id });
        if (!r.ok && r.error.code === 'disabled_confirm') {
          U.confirm({ title: '连接器已停用', text: '「' + (findConnector(tk.connectorId) || { c: { name: tk.connectorId } }).c.name + '」当前停用。重试将临时放行本次调用（不改变停用状态）。', confirmText: '确认并重试' })
            .then(function (yes) {
              if (!yes) return;
              var r2 = execTool('exception_retry', { id: tk.id, allow_disabled: true });
              if (r2.ok) trackRetry(tk, r2, resultHost, onDone); else U.toast(r2.error.message, true);
            });
          return;
        }
        if (!r.ok) { U.toast(r.error.message, true); return; }
        trackRetry(tk, r, resultHost, onDone);
      }
      function trackRetry(tk, r, resultHost, onDone) {
        var hostEl = resultHost;
        var L = null;
        if (!hostEl) {
          var wrap = U.el('<div><div class="sub">工单 <span class="mono">' + h(tk.id) + '</span> · call_id=<span class="mono">' + h(r.call_id) + '</span></div>' +
            '<div class="progress-track" style="margin-top:10px"><div class="progress-bar" style="width:2%"></div></div>' +
            '<div class="faint" style="font-size:12px;margin-top:6px" data-a="phase">阶段：排队 · 轮询中（1s）</div><div data-a="res"></div></div>');
          L = U.modal({ title: '异常重试（异步）', body: wrap });
          hostEl = wrap;
        } else {
          hostEl.innerHTML = '<div class="sub">已受理 call_id=<span class="mono">' + h(r.call_id) + '</span></div>' +
            '<div class="progress-track" style="margin-top:6px"><div class="progress-bar" style="width:2%"></div></div>' +
            '<div class="faint" style="font-size:12px;margin-top:4px" data-a="phase">阶段：排队</div><div data-a="res"></div>';
        }
        var bar = hostEl.querySelector('.progress-bar'), phase = hostEl.querySelector('[data-a=phase]'), resHost = hostEl.querySelector('[data-a=res]');
        U.toast('重试已受理 · ' + r.call_id);
        var cancel = U.poll(function () {
          var st = callStatus(r.call_id);
          if (st.status === 'running') {
            bar.style.width = st.progress + '%';
            phase.textContent = '阶段：' + st.phase + ' · 已耗时 ' + U.num(st.elapsed_ms) + 'ms';
            return st;
          }
          bar.style.width = '100%'; bar.classList.add(st.status === 'completed' ? 'done' : 'fail');
          phase.textContent = '终态：' + st.status;
          resHost.innerHTML = '<div style="margin-top:10px"><div class="row" style="gap:8px">' + U.statusBadge(st.status) + '<span class="sub">耗时 ' + U.fmtMs(st.duration_ms) + '</span></div>' +
            (st.status === 'completed' ? '<div class="sub" style="margin-top:4px">重试成功' + (st.rows_written != null ? ' · 写入 ' + st.rows_written + ' 行' : '') + ' · 日志 <span class="mono">' + h(st.log_id) + '</span>。可标记解决。</div>' : '') +
            (st.error ? '<div class="sub text-danger" style="margin-top:4px">' + h(st.error.message) + ' · 失败已计入工单（×' + tk.count + '）</div>' : '') + '</div>';
          if (st.status === 'completed') U.toast('重试成功：' + tk.id); else U.toast('重试失败：' + (st.error ? st.error.message : ''), true);
          renderTickets();
          if (onDone) onDone(st);
          return st;
        }, function (st) { return st.status !== 'running'; }, 1000, 600);
        cancels.push(cancel);
        if (L) { var oc = L.close; L.close = function (f) { if (f) cancel(); oc(f); }; }
      }

      /* 备注 Modal（解决 / 忽略必填） */
      function noteModal(tk, action, onDone) {
        var isResolve = action === 'resolve';
        var bodyEl = U.el('<div><div class="sub" style="margin-bottom:8px">' + (isResolve ? '标记解决后工单关闭；同类再次失败将自动重开。' : '忽略适用于已知可接受失败（如沙箱限流）；同类再次失败将自动重开。') + '</div>' +
          '<div class="field"><div class="label req">处理备注</div><textarea class="input" rows="3" placeholder="处理过程与结论（必填）"></textarea></div></div>');
        var ta = bodyEl.querySelector('textarea');
        var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
        var cancelB = U.el('<button class="btn">取消</button>');
        var okB = U.el('<button class="btn ' + (isResolve ? 'btn-primary' : '') + '">' + (isResolve ? '标记解决' : '忽略工单') + '</button>');
        foot.appendChild(cancelB); foot.appendChild(okB);
        var dirty = false;
        ta.addEventListener('input', function () { dirty = true; });
        var L = U.modal({ title: (isResolve ? '标记解决 · ' : '忽略 · ') + tk.id, body: bodyEl, foot: foot, dirty: function () { return dirty; } });
        cancelB.addEventListener('click', function () { L.close(); });
        okB.addEventListener('click', function () {
          if (!ta.value.trim()) { U.setErr(ta, '请填写处理备注'); ta.focus(); return; }
          var r = execTool('exception_update', { id: tk.id, action: action, note: ta.value.trim() });
          if (!r.ok) { U.toast(r.error.message, true); return; }
          U.toast(isResolve ? '已标记解决' : '已忽略');
          dirty = false; L.close(true); renderTickets(); if (onDone) onDone();
        });
      }

      /* 工单详情抽屉（380） */
      function openTicket(tk) {
        var bodyEl = U.el('<div></div>');
        var L = U.drawer({ title: tk.id, body: bodyEl });
        var retryHostEl = null;
        function fill() {
          bodyEl.innerHTML = '';
          var f = findConnector(tk.connectorId);
          bodyEl.appendChild(U.el('<dl class="dl">' +
            '<dt>状态</dt><dd>' + U.statusBadge(tk.status) + ' ' + U.levelBadge(tk.level) + '</dd>' +
            '<dt>分类</dt><dd>' + h(tk.category) + ' <span class="faint" style="font-size:12px">发生 ×' + tk.count + '</span></dd>' +
            '<dt>来源</dt><dd>' + h(f ? f.c.name : tk.connectorId) + ' · ' + h(tk.iface) + ' <span class="badge ' + (tk.type === 'API' ? 'info' : 'ok') + '">' + tk.type + '</span></dd>' +
            '<dt>首次 / 最近</dt><dd class="mono" style="font-size:12px">' + U.fmtDTS(tk.first) + '<br>' + U.fmtDTS(tk.last) + '</dd>' +
            '<dt>处理人</dt><dd>' + h(tk.assignee || '未认领') + '</dd>' +
            (tk.note ? '<dt>处理备注</dt><dd>' + h(tk.note) + '</dd>' : '') +
            '</dl>'));
          bodyEl.appendChild(U.el('<div class="warn-card" style="margin:8px 0">' + h(tk.summary) + '</div>'));
          bodyEl.appendChild(U.codeBlock('错误全文', tk.errorFull, false));

          /* 操作区 */
          var ops = U.el('<div class="row" style="gap:8px;margin:10px 0;flex-wrap:wrap">' +
            (tk.status === 'pending' ? '<button class="btn btn-sm" data-a="claim">认领</button>' : '') +
            (tk.status === 'pending' || tk.status === 'processing' ? '<button class="btn btn-sm btn-primary" data-a="retry">🔁 重试（异步）</button><button class="btn btn-sm" data-a="resolve">标记解决</button><button class="btn btn-sm" data-a="ignore">忽略</button>' : '') +
            (tk.status === 'resolved' || tk.status === 'ignored' ? '<button class="btn btn-sm" data-a="reopen">重新打开</button>' : '') +
            '<button class="btn btn-sm" data-a="conf">连接器配置</button></div>');
          var claimB = ops.querySelector('[data-a=claim]');
          if (claimB) claimB.addEventListener('click', function () {
            var r = execTool('exception_update', { id: tk.id, action: 'claim' });
            if (r.ok) { U.toast('已认领'); fill(); renderTickets(); } else U.toast(r.error.message, true);
          });
          var retryB = ops.querySelector('[data-a=retry]');
          var retryHost = U.el('<div style="margin-bottom:8px"></div>');
          retryHostEl = retryHost;
          if (retryB) retryB.addEventListener('click', function () {
            startRetry(tk, retryHost, function (st) {
              fill();
              if (retryHostEl) retryHostEl.innerHTML = '<div class="row" style="gap:8px;flex-wrap:wrap">' + U.statusBadge(st.status) +
                '<span class="sub">重试终态 · 耗时 ' + U.fmtMs(st.duration_ms) + (st.status === 'completed' && st.rows_written != null ? ' · 写入 ' + st.rows_written + ' 行' : '') + '</span></div>' +
                (st.error ? '<div class="sub text-danger" style="margin-top:4px">' + h(st.error.message) + ' · 失败已计入工单（×' + tk.count + '）</div>' : '') +
                '<div class="faint mono" style="font-size:12px;margin-top:4px">日志 ' + h(st.log_id || '—') + '</div>';
            });
          });
          var resB = ops.querySelector('[data-a=resolve]');
          if (resB) resB.addEventListener('click', function () { noteModal(tk, 'resolve', fill); });
          var ignB = ops.querySelector('[data-a=ignore]');
          if (ignB) ignB.addEventListener('click', function () { noteModal(tk, 'ignore', fill); });
          var reB = ops.querySelector('[data-a=reopen]');
          if (reB) reB.addEventListener('click', function () {
            var r = execTool('exception_update', { id: tk.id, action: 'reopen' });
            if (r.ok) { U.toast('工单已重新打开'); fill(); renderTickets(); } else U.toast(r.error.message, true);
          });
          ops.querySelector('[data-a=conf]').addEventListener('click', function () {
            L.close(true);
            APP.goto(tk.type === 'API' ? 'api' : 'mcp', { open: tk.connectorId });
          });
          bodyEl.appendChild(ops);
          bodyEl.appendChild(retryHost);

          /* 重试记录 */
          bodyEl.appendChild(U.el('<div class="card-title" style="margin-top:6px">重试记录（' + tk.retries.length + '）</div>'));
          if (!tk.retries.length) bodyEl.appendChild(U.el('<div class="faint" style="font-size:12px">暂无重试记录</div>'));
          tk.retries.forEach(function (r) {
            bodyEl.appendChild(U.el('<div class="list-row"><span class="grow">' + h(r.kind) + ' ' + (r.result === 'success' ? '<span class="badge ok">成功</span>' : '<span class="badge danger">失败</span>') +
              '<div class="cell-sub mono">' + U.fmtDTS(r.time) + (r.logId ? ' · ' + h(r.logId) : '') + '</div></span>' +
              (r.logId ? '<button class="btn btn-sm" data-log="' + h(r.logId) + '">日志</button>' : '') + '</div>'));
          });
          /* 关联日志 */
          bodyEl.appendChild(U.el('<div class="card-title" style="margin-top:10px">关联日志（' + tk.relatedLogs.length + '）</div>'));
          tk.relatedLogs.slice(-6).reverse().forEach(function (id) {
            var l = findLog(id);
            if (!l) return;
            var row = U.el('<div class="list-row"><span class="grow ellipsis"><span class="mono" style="font-size:12px">' + h(id) + '</span><div class="cell-sub">' + U.fmtDTS(l.ts) + ' · ' + h(l.resSummary.slice(0, 46)) + '</div></span><button class="btn btn-sm">详情</button></div>');
            row.querySelector('button').addEventListener('click', function () { L.close(true); APP.goto('logs', { open: id }); });
            bodyEl.appendChild(row);
          });
          bodyEl.querySelectorAll('[data-log]').forEach(function (b) {
            b.addEventListener('click', function () { L.close(true); APP.goto('logs', { open: b.dataset.log }); });
          });
          /* 流转历史 */
          bodyEl.appendChild(U.el('<div class="card-title" style="margin-top:10px">流转历史</div>'));
          var tl = U.el('<ul class="tl"></ul>');
          tk.history.slice().reverse().forEach(function (hh) {
            tl.appendChild(U.el('<li class="ok"><div class="row"><span class="grow"><b>' + h(hh.action) + '</b> · ' + h(hh.actor) + '</span><span class="mono faint" style="font-size:12px">' + U.fmtShort(hh.time) + '</span></div>' +
              (hh.note ? '<div class="cell-sub">' + h(hh.note) + '</div>' : '') + '</li>'));
          });
          bodyEl.appendChild(tl);
        }
        fill();
      }

      /* ---------- 告警规则 ---------- */
      function renderRules() {
        listHost.innerHTML = '';
        var res = execTool('alert_rules', { action: 'list' });
        var head = U.el('<div class="row" style="margin-bottom:10px"><span class="sub grow">规则命中后记入告警事件，并在总览 / 命令卡提示（渠道：面板与命令提示）。静默期默认 15 分钟。</span><button class="btn btn-primary btn-sm">＋ 新建规则</button></div>');
        head.querySelector('button').addEventListener('click', function () { ruleForm(null); });
        listHost.appendChild(head);
        var card = U.el('<div class="card" style="padding:0"><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>规则</th><th>指标</th><th>范围</th><th>窗口 / 阈值</th><th>静默</th><th>状态</th><th style="width:130px">操作</th></tr></thead><tbody></tbody></table></div></div>');
        var tb = card.querySelector('tbody');
        res.rules.forEach(function (r) {
          var tr = U.el('<tr>' +
            '<td><b>' + h(r.name) + '</b><div class="cell-sub">' + h(r.extra || '') + '</div></td>' +
            '<td>' + h(r.metric) + '</td>' +
            '<td>' + (r.scope.length ? r.scope.map(function (id) { var f = findConnector(id); return h(f ? f.c.name : id); }).join('、') : '全部连接器') + '</td>' +
            '<td>' + r.window + ' 分钟 / ≥ ' + r.threshold + (r.metric === '失败率' ? '%' : '') + '</td>' +
            '<td>' + r.silence + ' 分钟</td>' +
            '<td>' + (r.enabled ? '<span class="badge ok">启用</span>' : '<span class="badge info">停用</span>') + '</td>' +
            '<td><button class="btn btn-sm" data-a="toggle">' + (r.enabled ? '停用' : '启用') + '</button> <button class="btn btn-sm" data-a="edit">编辑</button> <button class="btn btn-sm" data-a="del" style="color:var(--dsw-alias-error, #d54941)">删除</button></td></tr>');
          tr.querySelector('[data-a=toggle]').addEventListener('click', function () {
            var rr = execTool('alert_rules', { action: 'save', rule: Object.assign({}, r, { enabled: !r.enabled }) });
            if (rr.ok) { U.toast(r.enabled ? '规则已停用' : '规则已启用'); renderRules(); } else U.toast(rr.error.message, true);
          });
          tr.querySelector('[data-a=edit]').addEventListener('click', function () { ruleForm(r); });
          tr.querySelector('[data-a=del]').addEventListener('click', function () {
            U.confirm({ title: '删除规则「' + r.name + '」？', text: '删除后不再产生该类告警事件；历史事件保留。', danger: true, confirmText: '删除' }).then(function (yes) {
              if (!yes) return;
              var rr = execTool('alert_rules', { action: 'delete', id: r.id });
              if (rr.ok) { U.toast('规则已删除'); renderRules(); } else U.toast(rr.error.message, true);
            });
          });
          tb.appendChild(tr);
        });
        listHost.appendChild(card);
        /* 告警事件 */
        listHost.appendChild(U.el('<div class="card-title" style="margin-top:14px">近 24h 告警事件（' + res.events.length + '）</div>'));
        var evCard = U.el('<div class="card"><div class="mini-list"></div></div>');
        var mini = evCard.querySelector('.mini-list');
        res.events.forEach(function (ev) {
          var row = U.el('<div class="list-row"><span class="grow ellipsis">🔔 <b>' + h(ev.rule) + '</b> — ' + h(ev.desc) + '<div class="cell-sub">' + U.fmtDTS(ev.time) + '</div></span><button class="btn btn-sm">查看工单</button></div>');
          row.querySelector('button').addEventListener('click', function () { openTicket(findTicket(ev.ticket)); });
          mini.appendChild(row);
        });
        listHost.appendChild(evCard);
      }

      function ruleForm(r) {
        var isNew = !r;
        var dirty = false;
        var form = U.el('<div class="form-grid">' +
          '<div class="field wide"><div class="label req">规则名称</div><input class="input" data-k="name" value="' + h(r ? r.name : '') + '"></div>' +
          '<div class="field"><div class="label">指标</div><select class="select" data-k="metric"><option' + (r && r.metric === '失败率' ? ' selected' : '') + '>失败率</option><option' + (r && r.metric === '异常数' ? ' selected' : '') + '>异常数</option><option' + (r && r.metric === '调用量骤降' ? ' selected' : '') + '>调用量骤降</option></select></div>' +
          '<div class="field"><div class="label">统计窗口（分钟）</div><input class="input" type="number" min="1" data-k="window" value="' + (r ? r.window : 15) + '"></div>' +
          '<div class="field"><div class="label req">阈值（失败率=% / 异常数=条）</div><input class="input" type="number" min="1" data-k="threshold" value="' + (r ? r.threshold : 20) + '"></div>' +
          '<div class="field"><div class="label">静默期（分钟）</div><input class="input" type="number" min="1" data-k="silence" value="' + (r ? r.silence : 15) + '"></div>' +
          '<div class="field wide"><div class="label">范围（不选 = 全部连接器）</div><div class="row" style="gap:8px;flex-wrap:wrap">' +
          DB.api.concat(DB.mcp).map(function (c) { return '<label class="check"><input type="checkbox" data-sc="' + c.id + '"' + (r && r.scope.indexOf(c.id) >= 0 ? ' checked' : '') + '>' + h(c.name) + '</label>'; }).join('') + '</div></div>' +
          '<div class="field wide"><label class="check"><input type="checkbox" data-k="enabled"' + (!r || r.enabled ? ' checked' : '') + '>启用规则</label></div>' +
          '</div>');
        form.querySelectorAll('input,select').forEach(function (i) { i.addEventListener('input', function () { dirty = true; }); });
        var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
        var cancelB = U.el('<button class="btn">取消</button>');
        var saveB = U.el('<button class="btn btn-primary">' + (isNew ? '创建规则' : '保存规则') + '</button>');
        foot.appendChild(cancelB); foot.appendChild(saveB);
        var L = U.modal({ title: (isNew ? '新建告警规则' : '编辑告警规则'), body: form, foot: foot, dirty: function () { return dirty; } });
        cancelB.addEventListener('click', function () { L.close(); });
        saveB.addEventListener('click', function () {
          var nameI = form.querySelector('[data-k=name]'), thI = form.querySelector('[data-k=threshold]');
          if (!U.validateAll([{ input: nameI, check: U.req('规则名称') },
            { input: thI, check: function (v) { return Number(v) > 0 ? '' : '阈值须为正数'; } }])) return;
          var scope = [];
          form.querySelectorAll('[data-sc]').forEach(function (cb) { if (cb.checked) scope.push(cb.dataset.sc); });
          var payload = { id: r ? r.id : undefined, name: nameI.value.trim(), metric: form.querySelector('[data-k=metric]').value,
            scope: scope, window: Number(form.querySelector('[data-k=window]').value) || 15,
            threshold: Number(thI.value), silence: Number(form.querySelector('[data-k=silence]').value) || 15,
            channels: ['面板与命令提示'], enabled: form.querySelector('[data-k=enabled]').checked, extra: r ? r.extra : '' };
          var rr = execTool('alert_rules', { action: 'save', rule: payload });
          if (!rr.ok) { U.toast(rr.error.message, true); return; }
          U.toast(isNew ? '规则已创建' : '规则已保存');
          dirty = false; L.close(true); renderRules();
        });
      }

      function render() { if (state.tab === 'tickets') renderTickets(); else renderRules(); }
      render();
      if (payload && payload.ticket) { var tk = findTicket(payload.ticket); if (tk) openTicket(tk); }
      return function cleanup() { cancels.forEach(function (c) { try { c(); } catch (e) {} }); };
    }
  };
})();