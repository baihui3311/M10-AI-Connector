/* ============================================================
   M10 AI Connector 原型 · P4 日志（筛选 / 统计条 / 分页 20 / 详情抽屉 380）
   ============================================================ */
(function () {
  'use strict';
  var h = function (s) { return U.h(s); };

  VIEWS.logs = {
    title: 'M10 AI Connector · 日志',
    render: function (host, payload) {
      var sh = panelShell('logs');
      host.appendChild(sh.root);
      var body = sh.body;
      var state = { kw: (payload && payload.keyword) || '', type: '', conn: '', status: (payload && payload.status) || '', range: 'today', page: 1 };
      var SIZE = 20;

      var filters = U.el('<div class="card"><div class="row" style="gap:8px;flex-wrap:wrap">' +
        '<input class="input" style="flex:1;min-width:180px" placeholder="搜索接口 / 摘要 / 日志号 / call_id…" value="' + h(state.kw) + '">' +
        '<select class="select" data-f="range" style="width:120px"><option value="today">今天</option><option value="7d">近 7 天</option><option value="all">全部</option></select>' +
        '<select class="select" data-f="type" style="width:100px"><option value="">全部类型</option><option>API</option><option>MCP</option></select>' +
        '<select class="select" data-f="conn" style="width:150px"><option value="">全部连接器</option>' +
        DB.api.concat(DB.mcp).map(function (c) { return '<option value="' + c.id + '">' + h(c.name) + '</option>'; }).join('') + '</select>' +
        '<select class="select" data-f="status" style="width:110px"><option value="">全部状态</option><option value="success">成功</option><option value="fail">失败</option><option value="rejected">已拒绝</option></select>' +
        '<button class="btn" data-a="export">导出 CSV</button></div></div>');
      body.appendChild(filters);
      var statsRow = U.el('<div style="margin-top:10px"></div>');
      body.appendChild(statsRow);
      var tableHost = U.el('<div style="margin-top:10px"></div>');
      body.appendChild(tableHost);
      var pagerHost = U.el('<div></div>');
      body.appendChild(pagerHost);

      filters.querySelector('input').addEventListener('input', function () { state.kw = this.value; state.page = 1; render(); });
      filters.querySelectorAll('[data-f]').forEach(function (sel) {
        sel.value = state[sel.dataset.f];
        sel.addEventListener('change', function () { state[sel.dataset.f] = this.value; state.page = 1; render(); });
      });
      filters.querySelector('[data-a=export]').addEventListener('click', function () { doExport(); });

      function queryArgs() {
        var a = { keyword: state.kw, type: state.type, connector_id: state.conn, status: state.status };
        if (state.range === 'today') a.from = DAY_BASE;
        else if (state.range === '7d') a.from = DAY_BASE - 6 * 86400000;
        return a;
      }
      function render() {
        var res = execTool('list_logs', Object.assign(queryArgs(), { page: state.page, page_size: SIZE }));
        if (!res.ok) { tableHost.innerHTML = ''; tableHost.appendChild(U.errCard(res.error.message, render)); return; }
        statsRow.innerHTML = '<div class="row" style="gap:14px;flex-wrap:wrap"><span class="sub">筛选结果 <b>' + U.num(res.total) + '</b> 条</span>' +
          '<span class="sub"><span class="dot ok"></span>成功 ' + U.num(res.stats.success) + '</span>' +
          '<span class="sub"><span class="dot danger"></span>失败 ' + res.stats.fail + '</span>' +
          '<span class="sub"><span class="dot warn"></span>已拒绝 ' + res.stats.rejected + '</span></div>';
        tableHost.innerHTML = '';
        if (!res.items.length) { tableHost.innerHTML = U.empty('没有匹配的日志', '调整筛选条件或时间范围'); pagerHost.innerHTML = ''; return; }
        var card = U.el('<div class="card" style="padding:0"><div class="tbl-wrap"><table class="tbl"><thead><tr>' +
          '<th>时间</th><th>call_id</th><th>连接器</th><th>端点 / 工具</th><th>类型</th><th>触发方式</th><th class="num">耗时</th><th>状态</th><th class="num">写入行数</th></tr></thead><tbody></tbody></table></div></div>');
        var tb = card.querySelector('tbody');
        res.items.forEach(function (l) {
          var f = findConnector(l.connectorId);
          var tr = U.el('<tr class="clickable' + (l.status === 'fail' ? ' row-fail' : '') + '">' +
            '<td class="mono" style="white-space:nowrap">' + U.fmtDTS(l.ts) + '</td>' +
            '<td class="mono" style="font-size:12px">' + h(l.call_id) + '</td>' +
            '<td class="ellipsis" style="max-width:140px">' + h(f ? f.c.name : l.connectorId) + '</td>' +
            '<td class="ellipsis" style="max-width:150px">' + h(l.iface) + '</td>' +
            '<td><span class="badge ' + (l.type === 'API' ? 'info' : 'ok') + '">' + l.type + '</span></td>' +
            '<td>' + h(l.trigger) + '</td>' +
            '<td class="num mono">' + U.fmtMs(l.duration) + (l.retries ? ' <span class="faint" style="font-size:11px">↻' + l.retries + '</span>' : '') + '</td>' +
            '<td>' + U.statusBadge(l.status) + '</td>' +
            '<td class="num">' + (l.rows != null ? l.rows : '—') + '</td></tr>');
          tr.addEventListener('click', function () { openLog(l); });
          tb.appendChild(tr);
        });
        tableHost.appendChild(card);
        pagerHost.innerHTML = '';
        pagerHost.appendChild(U.pager(res.total, state.page, SIZE, function (p) { state.page = p; render(); }));
      }

      function doExport() {
        var res = execTool('export_logs', queryArgs());
        if (!res.ok) { U.toast(res.error.message, true); return; }
        var bodyEl = U.el('<div><div class="ok-card">✓ 已导出 ' + U.num(res.count) + ' 条日志（当前筛选条件）</div>' +
          '<div class="sub" style="margin:10px 0 4px">文件路径：</div><div class="mono" style="word-break:break-all">' + h(res.path) + '</div>' +
          '<div class="faint" style="font-size:12px;margin-top:8px">' + h(res.note) + '</div></div>');
        var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
        var copyB = U.el('<button class="btn btn-primary">复制路径</button>');
        var okB = U.el('<button class="btn">知道了</button>');
        foot.appendChild(copyB); foot.appendChild(okB);
        var L = U.modal({ title: '导出日志', body: bodyEl, foot: foot });
        copyB.addEventListener('click', function () { U.copy(res.path, '导出路径已复制'); });
        okB.addEventListener('click', function () { L.close(true); });
        U.toast('导出完成：' + U.num(res.count) + ' 条');
      }

      function openLog(l) {
        var d = buildLogDetail(l);
        var f = findConnector(l.connectorId);
        var bodyEl = U.el('<div></div>');
        bodyEl.appendChild(U.el('<dl class="dl">' +
          '<dt>日志号</dt><dd class="mono">' + h(l.id) + '</dd>' +
          '<dt>call_id</dt><dd class="mono">' + h(l.call_id) + '</dd>' +
          '<dt>时间</dt><dd class="mono">' + U.fmtDTS(l.ts) + '</dd>' +
          '<dt>连接器</dt><dd>' + h(f ? f.c.name : l.connectorId) + ' <span class="badge ' + (l.type === 'API' ? 'info' : 'ok') + '">' + l.type + '</span></dd>' +
          '<dt>端点 / 工具</dt><dd>' + h(l.iface) + '</dd>' +
          '<dt>触发方式</dt><dd>' + h(l.trigger) + '</dd>' +
          '<dt>状态</dt><dd>' + U.statusBadge(l.status) + (l.category ? ' <span class="badge danger">' + h(l.category) + '</span>' : '') + '</dd>' +
          '<dt>耗时 / 重试</dt><dd>' + U.fmtMs(l.duration) + ' · 自动重试 ' + (l.retries || 0) + ' 次</dd>' +
          '<dt>写入行数</dt><dd>' + (l.rows != null ? l.rows + ' 行' : '—') + '</dd>' +
          (l.ticket ? '<dt>关联工单</dt><dd><button class="btn btn-sm" data-a="tk">' + h(l.ticket) + '</button></dd>' : '') +
          '</dl>'));
        if (l.ticket) bodyEl.querySelector('[data-a=tk]').addEventListener('click', function () { L.close(true); APP.goto('exceptions', { ticket: l.ticket }); });

        /* 处理链路（6 节点） */
        bodyEl.appendChild(U.el('<div class="card-title" style="margin-top:10px">处理链路</div>'));
        var tl = U.el('<ul class="tl"></ul>');
        d.pipeline.forEach(function (p) {
          var li = U.el('<li class="' + p.state + '"><div class="row"><span class="grow">' + h(p.name) + '</span><span class="mono faint" style="font-size:12px">' + (p.state === 'skip' ? '跳过' : U.fmtMs(p.ms)) + '</span></div>' +
            (p.err ? '<div class="cell-sub text-danger ellipsis">' + h(p.err) + '</div>' : (p.note ? '<div class="cell-sub">' + h(p.note) + '</div>' : '')) + '</li>');
          tl.appendChild(li);
        });
        bodyEl.appendChild(tl);

        /* 请求 / 响应（密钥脱敏；报文保留期内可见） */
        bodyEl.appendChild(U.el('<div class="card-title" style="margin-top:10px">请求快照<span class="spacer"></span><span class="faint" style="font-size:12px">密钥已脱敏 · 报文保留 ' + DB.settings.payloadDays + ' 天</span></div>'));
        var reqText = d.method + ' ' + d.url + '\n' + d.headers.map(function (x) { return x[0] + ': ' + x[1]; }).join('\n') + (d.body ? '\n\n' + JSON.stringify(d.body, null, 2) : '');
        bodyEl.appendChild(U.codeBlock('request', reqText, false));
        bodyEl.appendChild(U.el('<div class="card-title" style="margin-top:10px">响应快照<span class="spacer"></span><span class="mono faint" style="font-size:12px">HTTP ' + h(d.respCode) + '</span></div>'));
        bodyEl.appendChild(U.codeBlock('response', JSON.stringify(d.respBody, null, 2), l.status !== 'success'));
        if (l.status === 'fail') {
          var tk = l.ticket ? findTicket(l.ticket) : null;
          bodyEl.appendChild(U.el('<div class="err-card" style="margin-top:10px"><div class="err-title">失败摘要</div><div class="sub">' + h(l.resSummary) + '</div>' +
            (tk ? '<button class="btn btn-sm" style="margin-top:8px" data-a="go-tk">处理工单 ' + h(tk.id) + ' →</button>' : '') + '</div>'));
          if (tk) bodyEl.querySelector('[data-a=go-tk]').addEventListener('click', function () { L.close(true); APP.goto('exceptions', { ticket: tk.id }); });
        }
        var L = U.drawer({ title: '日志详情', body: bodyEl });
      }

      render();
      if (payload && payload.open) { var l = findLog(payload.open); if (l) openLog(l); }
      return function cleanup() {};
    }
  };
})();