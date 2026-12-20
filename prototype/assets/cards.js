/* ============================================================
   M10 AI Connector 原型 · post-execute 附加式投影卡 + 命令族解析
   规则（界面稿 §9）：原始 JSON 在前，人类卡追加在后；
   覆盖 9 类工具，其余回落 JSON。命令直调工具，不注入模型消息。
   ============================================================ */
(function () {
  'use strict';
  var C = {};
  window.CARDS = C;
  var h = function (s) { return U.h(s); };

  /* ---------- §9 三个示例卡（逐字渲染演示） ---------- */
  C.EXAMPLES = [
    { tag: '示例 · /connector 总览卡', text:
'🔌 M10 AI Connector 总览\n' +
'接入：8 个（API 5 · MCP 3）· 今日调用 1,284 · 成功率 98.6%\n' +
'待处理异常 3（今日新增 5）\n' +
'⚠ 2 个启用任务定时未绑定\n' +
'最近失败：12-19 14:03 [失败] ERP·获取订单列表 — 认证失败(401)\n' +
'命令：/connector api|mcp|call|logs|exceptions|retry|settings' },
    { tag: '示例 · call_status 运行中卡', text:
'📡 调用 运行中（call_id=C-20261219-0007）\n' +
'阶段：请求已发出 · 耗时 1,240ms · 重试 0\n' +
'（未完成可继续用 call_status 轮询）' },
    { tag: '示例 · exception_info 工单卡', text:
'🛠 异常工单 EX-20261219-001 [待处理]\n' +
'分类：认证失败 · 级别：高 · 发生 ×3\n' +
'来源：ERP 订单接口 · 获取订单列表\n' +
'摘要：HTTP 401 Unauthorized — Token 已过期\n' +
'处理：/connector retry EX-20261219-001 或面板「异常」视图' }
  ];

  /* ---------- 实时投影卡 ---------- */
  function lines(arr) { return arr.map(function (l) { return '<div>' + l + '</div>'; }).join(''); }

  C.overview = function () {
    var s = stats();
    var apiN = DB.api.length, mcpN = DB.mcp.length;
    var lastFail = LOGS.filter(function (l) { return l.status === 'fail' && l.ts <= NOW + 3600000; }).sort(function (a, b) { return b.ts - a.ts; })[0];
    var f = lastFail ? findConnector(lastFail.connectorId) : null;
    var alert = ALERT_EVENTS[0];
    return lines([
      '<b>🔌 M10 AI Connector 总览</b>',
      '接入：' + (apiN + mcpN) + ' 个（API ' + apiN + ' · MCP ' + mcpN + '，启用 ' + s.apiEnabled + '+' + s.mcpEnabled + '）· 今日调用 ' + U.num(s.total) + ' · 成功率 ' + U.pct(s.rate),
      '待处理异常 <b class="text-danger">' + s.pending + '</b>（今日新增 ' + s.newToday + '）',
      s.unboundTasks ? '<span class="text-warn">⚠ ' + s.unboundTasks + ' 个启用任务定时未绑定</span>' : '定时绑定：全部正常',
      lastFail ? '最近失败：' + U.fmtShort(lastFail.ts) + ' [失败] ' + h((f ? f.c.name : '') + '·' + lastFail.iface) + ' — ' + h(lastFail.category || '未知') : '最近失败：无',
      alert ? '<span class="text-warn">🔔 告警：' + h(alert.rule) + ' · ' + h(alert.desc) + '</span>' : '',
      '<span class="faint">命令：/connector api|mcp|call|logs|exceptions|retry|settings</span>'
    ]);
  };

  /* 按工具名生成人类卡；不覆盖的工具返回 null（回落 JSON） */
  C.format = function (tool, res) {
    if (!res || res.ok === false) {
      return lines(['<b class="text-danger">⚠ 调用失败</b>', h(res && res.error ? res.error.message : '未知错误')]);
    }
    switch (tool) {
      case 'api_list': {
        var rows = res.items.map(function (c) {
          return (c.enabled ? '🟢' : '⚪') + ' ' + h(c.name) + ' · ' + c.endpoints + ' 端点 · ' +
            (c.last_test ? (c.last_test.ok ? '测试通过' : '<span class="text-danger">测试失败</span>') : '未测试');
        });
        return lines(['<b>🔌 API 连接器（' + res.total + '）</b>'].concat(rows, ['<span class="faint">详情：面板「API 配置」或 api_info</span>']));
      }
      case 'mcp_list': {
        var rows2 = res.items.map(function (c) {
          return (c.enabled ? '🟢' : '⚪') + ' ' + h(c.name) + ' · ' + c.transport + ' · 工具 ' + c.tools_checked + '/' + c.tools_total;
        });
        return lines(['<b>🧩 MCP 连接器（' + res.total + '）</b>'].concat(rows2, ['<span class="faint">详情：面板「MCP 配置」或 mcp_info</span>']));
      }
      case 'mcp_tools_refresh': {
        var rows3 = res.tools.map(function (t) {
          return (t.mapping === 'invalid' ? '⚠' : (t.checked ? '☑' : '☐')) + ' ' + h(t.name) + ' — ' + h(t.desc) +
            (t.mapping === 'invalid' ? ' <span class="text-danger">（已失效）</span>' : '');
        });
        return lines(['<b>🧰 工具发现（' + res.total + ' 个）</b>'].concat(rows3));
      }
      case 'call_start':
        return lines(['<b>📡 调用已受理</b>', 'call_id=<span class="mono">' + h(res.call_id) + '</span> · 状态：运行中', '<span class="faint">（用 call_status 轮询至终态；面板已自动跟踪）</span>']);
      case 'call_status': {
        if (res.status === 'running') {
          return lines(['<b>📡 调用 运行中（call_id=' + h(res.call_id) + '）</b>',
            '阶段：' + h(res.phase) + ' · 耗时 ' + U.num(res.elapsed_ms) + 'ms · 重试 ' + res.retries,
            '<span class="faint">（未完成可继续用 call_status 轮询）</span>']);
        }
        if (res.status === 'completed') {
          return lines(['<b class="text-ok">✅ 调用 完成（call_id=' + h(res.call_id) + '）</b>',
            h(res.connector) + ' · ' + h(res.target) + ' · 耗时 ' + U.fmtMs(res.duration_ms) + (res.dry_run ? ' · dry_run 未写入' : (res.rows_written != null ? ' · 写入 ' + res.rows_written + ' 行' + (res.table ? ' → ' + h(res.table) : '') : '')),
            '日志：<span class="mono">' + h(res.log_id) + '</span>']);
        }
        if (res.status === 'rejected') {
          return lines(['<b class="text-warn">⛔ 调用 已拒绝（call_id=' + h(res.call_id) + '）</b>', '原因：连接器停用，未发起实际请求', '日志：<span class="mono">' + h(res.log_id || '—') + '</span>']);
        }
        return lines(['<b class="text-danger">❌ 调用 失败（call_id=' + h(res.call_id) + '）</b>',
          h(res.error ? res.error.message : ''), res.ticket_id ? '工单：<span class="mono">' + h(res.ticket_id) + '</span> · 可 /connector retry ' + h(res.ticket_id) : '',
          '日志：<span class="mono">' + h(res.log_id || '—') + '</span>']);
      }
      case 'list_logs': {
        var rows4 = res.items.slice(0, 5).map(function (l) {
          var st = l.status === 'success' ? '[成功]' : (l.status === 'fail' ? '[失败]' : '[拒绝]');
          var f = findConnector(l.connectorId);
          return U.fmtShort(l.ts) + ' ' + st + ' ' + h((f ? f.c.name : l.connectorId) + '·' + l.iface) + ' · ' + U.fmtMs(l.duration);
        });
        return lines(['<b>📜 调用日志（共 ' + U.num(res.total) + ' 条，显示前 ' + Math.min(5, res.items.length) + ' 条）</b>',
          '成功 ' + U.num(res.stats.success) + ' · 失败 ' + res.stats.fail + ' · 拒绝 ' + res.stats.rejected].concat(rows4,
          ['<span class="faint">完整列表：面板「日志」视图或 list_logs page=2…</span>']));
      }
      case 'list_exceptions': {
        var rows5 = res.items.slice(0, 5).map(function (tk) {
          var lv = { high: '高', mid: '中', low: '低' }[tk.level];
          var st = { pending: '待处理', processing: '处理中', resolved: '已解决', ignored: '已忽略' }[tk.status];
          return '🛠 <span class="mono">' + h(tk.id) + '</span> [' + st + '] ' + h(tk.category) + ' · 级别' + lv + ' ×' + tk.count + ' — ' + h(tk.summary.slice(0, 40));
        });
        return lines(['<b>🛠 异常工单（待处理 ' + res.counts.pending + ' · 处理中 ' + res.counts.processing + '）</b>'].concat(rows5,
          ['<span class="faint">处理：/connector retry &lt;工单号&gt; 或面板「异常」视图</span>']));
      }
      case 'exception_info': {
        var tk = res.ticket;
        var st = { pending: '待处理', processing: '处理中', resolved: '已解决', ignored: '已忽略' }[tk.status];
        var lv = { high: '高', mid: '中', low: '低' }[tk.level];
        var f = findConnector(tk.connectorId);
        return lines(['<b>🛠 异常工单 ' + h(tk.id) + ' [' + st + ']</b>',
          '分类：' + h(tk.category) + ' · 级别：' + lv + ' · 发生 ×' + tk.count,
          '来源：' + h(f ? f.c.name : tk.connectorId) + ' · ' + h(tk.iface),
          '摘要：' + h(tk.summary),
          '处理：/connector retry ' + h(tk.id) + ' 或面板「异常」视图']);
      }
      case 'exception_retry':
        return lines(['<b>🔁 重试已受理</b>', '工单 <span class="mono">' + h(res.ticket_id) + '</span> · call_id=<span class="mono">' + h(res.call_id) + '</span>', '<span class="faint">（用 call_status 轮询至终态）</span>']);
      case 'plugin_settings':
        return lines(['<b>⚙ 插件设置</b>',
          'API 超时 ' + U.fmtMs(res.settings.apiTimeout) + ' · 重试 ' + res.settings.apiRetries + '（' + (res.settings.apiStrategy === 'exp' ? '指数退避' : '固定间隔') + '）· MCP 重试 ' + res.settings.mcpRetries,
          '日志保留 ' + res.settings.logDays + ' 天 · 报文保留 ' + res.settings.payloadDays + ' 天',
          '版本 ' + h(res.version) + ' · 工具 ' + res.tools + ' 个',
          '<span class="faint mono">' + h(res.meta_db_path) + '</span>']);
      case 'task_list': {
        var rows6 = res.items.map(function (x) {
          return (x.enabled ? '🟢' : '⚪') + ' <span class="mono">' + h(x.task_id) + '</span> ' + h(x.name) + ' · ' + h(x.connector) + '·' + h(x.target_name) +
            (x.enabled && !x.host_schedule_id ? ' <span class="text-warn">⚠ 定时未绑定</span>' : '');
        });
        return lines(['<b>⏱ 采集任务（' + res.total + '）</b>'].concat(rows6));
      }
      case 'export_logs':
        return lines(['<b>📤 日志导出完成</b>', '共 ' + U.num(res.count) + ' 条 · CSV 已写入：', '<span class="mono">' + h(res.path) + '</span>', '<span class="faint">' + h(res.note) + '</span>']);
      case 'task_create':
        return lines(['<b>⏱ 任务已创建 ' + h(res.task.task_id) + '</b>', h(res.task.name) + ' · ' + h(res.task.connector) + '·' + h(res.task.target_name),
          '<span class="text-warn">⚠ 定时未绑定</span> — 请把 host_schedule_request 交给宿主 schedule_create，回填 ScheduleId']);
      default:
        return null; /* 其余工具回落 JSON */
    }
  };

  /* ---------- 命令族（8 条） ---------- */
  C.HELP = lines(['<b>🔌 M10 AI Connector 命令</b>',
    '<span class="mono">/connector</span> — 总览卡',
    '<span class="mono">/connector api [list|new|test|on|off] [名称]</span> — API 连接器',
    '<span class="mono">/connector mcp [list|new|test|tools|on|off] [名称]</span> — MCP 连接器',
    '<span class="mono">/connector call &lt;连接器&gt; &lt;端点或工具&gt; [--dry]</span> — 发起调用（异步）',
    '<span class="mono">/connector logs [关键词]</span> — 最近日志',
    '<span class="mono">/connector exceptions [all]</span> — 异常工单',
    '<span class="mono">/connector retry &lt;工单号&gt;</span> — 异步重试',
    '<span class="mono">/connector settings</span> — 插件设置']);

  function cardEl(html, tag) {
    return U.el('<div class="msg-card">' + (tag ? '<div class="card-tag">' + h(tag) + '</div>' : '') + '<div class="card-body">' + html + '</div></div>');
  }
  C.cardEl = cardEl;

  function jsonThenCard(tool, res, tag) {
    var wrap = U.el('<div></div>');
    wrap.appendChild(U.codeBlock('原始返回 · mcp__ai_connector__' + tool, JSON.stringify(res, null, 2), false));
    var card = C.format(tool, res);
    if (card) wrap.appendChild(cardEl(card, tag || 'post-execute 卡 · ' + tool));
    return wrap;
  }
  C.jsonThenCard = jsonThenCard;

  /* 异步短轮询：8 × 800ms 原地更新，超时交回 call_id */
  function trackOp(callId, bodyEl, onDone) {
    var stopped = false;
    var cancelPoll = U.poll(function () {
      var st = callStatus(callId);
      bodyEl.innerHTML = C.format('call_status', st) +
        (st.status === 'running' ? '<div class="progress-track" style="margin-top:8px"><div class="progress-bar" style="width:' + st.progress + '%"></div></div>' : '');
      if (st.status !== 'running' && onDone) onDone(st);
      return st;
    }, function (r) { return r.status !== 'running'; }, 800, 8);
    /* 8 次后仍运行：保留 call_id 提示 */
    setTimeout(function () {
      if (stopped) return;
      var st = OPS[callId] && callStatus(callId);
      if (st && st.status === 'running') {
        bodyEl.innerHTML = C.format('call_status', st) + '<div class="faint" style="margin-top:6px">命令短轮询结束（8×800ms）。可稍后输入 <span class="mono">/connector call-status ' + h(callId) + '</span> 或在工具模拟器查询 call_status。</div>';
      }
    }, 8 * 800 + 200);
    return function cancel() { stopped = true; cancelPoll(); };
  }
  C.trackOp = trackOp;

  /* 主入口：返回 DOM（消息内容）。tracker 用于登记取消函数 */
  C.runCommand = function (raw, tracker) {
    var text = String(raw || '').trim();
    if (text === '/connector' || text === 'connector') return cardEl(C.overview(), '命令 · /connector');
    var m = text.match(/^\/?connector\s+([\s\S]*)$/);
    if (!m) return cardEl(C.HELP, '命令帮助');
    var parts = m[1].trim().split(/\s+/);
    var sub = parts[0], rest = parts.slice(1);

    function toolCard(tool, args, tag) {
      var res = execTool(tool, args);
      return jsonThenCard(tool, res, tag);
    }
    function findOrCard(name, kind) {
      var f = kind === 'api' ? DB.api.filter(function (c) { return c.name === name || c.id === name || c.name.indexOf(name) >= 0; })[0]
        : kind === 'mcp' ? DB.mcp.filter(function (c) { return c.name === name || c.id === name || c.name.indexOf(name) >= 0; })[0]
        : findConnectorByName(name);
      return f ? (f.c ? f : { c: f, type: kind === 'api' ? 'API' : 'MCP' }) : null;
    }
    function noConn(name) { return cardEl(lines(['<b class="text-danger">未找到连接器「' + h(name || '') + '」</b>', '可用 /connector api list 或 /connector mcp list 查看名称。']), '命令结果'); }

    switch (sub) {
      case 'api': {
        var a = rest[0] || 'list', nm = rest.slice(1).join(' ');
        if (a === 'list') return toolCard('api_list', {});
        if (a === 'new') return cardEl(lines(['<b>🔌 新建 API 连接器</b>', '请在面板「API 配置 → 新建连接器」填写表单（名称 / Base URL / 认证 / 端点映射），', '或让模型调用 <span class="mono">api_create</span>（默认停用，创建后先测试）。', '<span class="faint">命令 new 为引导式说明，不直接落库。</span>']), '命令 · api new');
        var f1 = findOrCard(nm, 'api'); if (!f1) return noConn(nm);
        if (a === 'test') return toolCard('api_test', { id: f1.c.id });
        if (a === 'on' || a === 'off') return toolCard('api_update', { id: f1.c.id, enabled: a === 'on' }, '命令 · api ' + a);
        return cardEl(C.HELP, '命令帮助');
      }
      case 'mcp': {
        var b = rest[0] || 'list', nm2 = rest.slice(1).join(' ');
        if (b === 'list') return toolCard('mcp_list', {});
        if (b === 'new') return cardEl(lines(['<b>🧩 新建 MCP 连接器</b>', '请在面板「MCP 配置 → 新建连接器」填写表单（传输方式 / 命令或 URL / 环境变量），', '或让模型调用 <span class="mono">mcp_create</span>（默认停用，先 mcp_test 再 mcp_tools_refresh）。']), '命令 · mcp new');
        var f2 = findOrCard(nm2, 'mcp'); if (!f2) return noConn(nm2);
        if (b === 'test') return toolCard('mcp_test', { id: f2.c.id });
        if (b === 'tools') return toolCard('mcp_tools_refresh', { id: f2.c.id });
        if (b === 'on' || b === 'off') return toolCard('mcp_update', { id: f2.c.id, enabled: b === 'on' }, '命令 · mcp ' + b);
        return cardEl(C.HELP, '命令帮助');
      }
      case 'call': {
        var dry = rest.indexOf('--dry') >= 0;
        var args2 = rest.filter(function (x) { return x !== '--dry'; });
        if (args2.length < 2) return cardEl(lines(['<b>用法</b>', '<span class="mono">/connector call &lt;连接器&gt; &lt;端点或工具&gt; [--dry]</span>', '示例：/connector call CRM 客户系统 获取客户列表 --dry']), '命令帮助');
        var f3 = findOrCard(args2[0], null); if (!f3) return noConn(args2[0]);
        var target = args2.slice(1).join(' ');
        /* 连接器名含空格时（如「CRM 客户系统」），按端点/工具名后缀对齐目标 */
        var names = f3.type === 'API' ? f3.c.interfaces.map(function (x) { return x.name; }) : f3.c.tools.map(function (x) { return x.name; });
        if (names.indexOf(target) < 0) {
          for (var ti = 2; ti < args2.length; ti++) {
            var cand = args2.slice(ti).join(' ');
            if (names.indexOf(cand) >= 0) { target = cand; break; }
          }
        }
        var res = execTool('call_start', { connector_id: f3.c.id, target: target, dry_run: dry });
        var wrap = U.el('<div></div>');
        wrap.appendChild(cardEl(C.format('call_start', res), '命令 · call（异步）'));
        if (res.ok) {
          var live = cardEl('<div class="faint">轮询 call_status 中…</div>', 'call_status 短轮询（8×800ms）');
          wrap.appendChild(live);
          var cancel = trackOp(res.call_id, live.querySelector('.card-body'));
          if (tracker) tracker(cancel);
        }
        return wrap;
      }
      case 'call-status': {
        if (!rest[0]) return cardEl(lines(['用法：<span class="mono">/connector call-status &lt;call_id&gt;</span>']), '命令帮助');
        return toolCard('call_status', { call_id: rest[0] });
      }
      case 'logs':
        return toolCard('list_logs', { keyword: rest.join(' ') });
      case 'exceptions':
        return toolCard('list_exceptions', { all: rest[0] === 'all' });
      case 'retry': {
        if (!rest[0]) return cardEl(lines(['用法：<span class="mono">/connector retry &lt;工单号&gt;</span>', '示例：/connector retry EX-20261219-001']), '命令帮助');
        var res2 = execTool('exception_retry', { id: rest[0] });
        if (!res2.ok && res2.error.code === 'disabled_confirm') {
          var el = cardEl(lines(['<b class="text-warn">⚠ 连接器已停用</b>', '重试将临时放行本次调用（不改变停用状态）。', '<button class="btn btn-sm btn-primary" style="margin-top:8px" data-a="force">确认并重试</button>']), '命令 · retry 确认');
          el.querySelector('[data-a=force]').addEventListener('click', function () {
            var r = execTool('exception_retry', { id: rest[0], allow_disabled: true });
            el.querySelector('.card-body').innerHTML = C.format('exception_retry', r);
            if (r.ok) {
              var live2 = cardEl('<div class="faint">轮询 call_status 中…</div>', 'call_status 短轮询');
              el.appendChild(live2);
              var cancel2 = trackOp(r.call_id, live2.querySelector('.card-body'));
              if (tracker) tracker(cancel2);
            }
          });
          return el;
        }
        var wrap2 = U.el('<div></div>');
        wrap2.appendChild(cardEl(C.format('exception_retry', res2), '命令 · retry（异步）'));
        if (res2.ok) {
          var live3 = cardEl('<div class="faint">轮询 call_status 中…</div>', 'call_status 短轮询（8×800ms）');
          wrap2.appendChild(live3);
          var cancel3 = trackOp(res2.call_id, live3.querySelector('.card-body'));
          if (tracker) tracker(cancel3);
        }
        return wrap2;
      }
      case 'settings':
        return toolCard('plugin_settings', { action: 'get' });
      default:
        return cardEl(C.HELP, '命令帮助');
    }
  };
})();