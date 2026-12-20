/* ============================================================
   M10 AI Connector 原型 · MCP 工具模拟器（31 工具 · 9 组）
   统一走 execTool（模拟同源白名单路由 ai-connector/api/<op>）
   异步工具：秒回 call_id → call_status 1s 轮询进度动画
   ============================================================ */
(function () {
  'use strict';
  var h = function (s) { return U.h(s); };

  window.TOOLSIM_VIEW = {
    title: 'MCP 工具模拟器',
    render: function (host, payload) {
      var cancels = [];
      var current = null;
      var root = U.el('<div class="toolsim">' +
        '<div class="tool-list card" style="padding:8px"></div>' +
        '<div class="tool-detail"></div></div>');
      host.appendChild(root);
      var listHost = root.querySelector('.tool-list');
      var detail = root.querySelector('.tool-detail');

      /* 左侧：9 组 31 工具 */
      TOOL_GROUPS.forEach(function (g) {
        listHost.appendChild(U.el('<div class="tool-group-cap">' + h(g.group) + '</div>'));
        g.tools.forEach(function (tl) {
          var b = U.el('<button class="tool-item" data-tool="' + tl.name + '"><span class="mono grow">' + h(tl.name) + '</span>' + (tl.async ? '<span class="badge warn">异步</span>' : '') + '</button>');
          b.addEventListener('click', function () { select(tl); });
          listHost.appendChild(b);
        });
      });

      function dynOpts(key) {
        if (key === 'api') return DB.api.map(function (c) { return [c.id, c.name]; });
        if (key === 'mcp') return DB.mcp.map(function (c) { return [c.id, c.name]; });
        if (key === 'connectors') return DB.api.concat(DB.mcp).map(function (c) { return [c.id, c.name + '（' + (c.interfaces ? 'API' : 'MCP') + '）']; });
        if (key === 'tasks') return DB.tasks.map(function (x) { return [x.id, x.id + ' · ' + x.name]; });
        if (key === 'tickets') return DB.tickets.map(function (x) { return [x.id, x.id + ' · ' + x.category]; });
        return [];
      }

      function select(tl) {
        cancels.forEach(function (c) { try { c(); } catch (e) {} });
        cancels = [];
        current = tl.name;
        listHost.querySelectorAll('.tool-item').forEach(function (b) { b.classList.toggle('active', b.dataset.tool === tl.name); });
        detail.innerHTML = '';
        var card = U.el('<div class="card">' +
          '<div class="card-title"><span class="mono">mcp__ai_connector__' + h(tl.name) + '</span>' + (tl.async ? '<span class="badge warn" style="margin-left:8px">异步 op</span>' : '<span class="badge info" style="margin-left:8px">有界同步 &lt;60s</span>') + '</div>' +
          '<div class="sub" style="margin-bottom:8px">' + h(tl.desc) + '</div>' +
          '<div class="req-line mono">POST ai-connector/api/' + h(tl.name) + ' · x-ai-connector-token ✓（模拟同源白名单路由）</div>' +
          '<div class="form-grid" style="margin-top:12px" data-a="form"></div>' +
          '<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn btn-primary" data-a="run">▶ 执行工具</button></div>' +
          '</div>');
        detail.appendChild(card);
        var form = card.querySelector('[data-a=form]');
        var inputs = {};
        (tl.args || []).forEach(function (a) {
          var f = U.el('<div class="field' + (a.type === 'json' ? ' wide' : '') + '"><div class="label">' + h(a.label) + '</div></div>');
          var inp;
          if (a.type === 'select') {
            var opts = typeof a.opts === 'string' ? dynOpts(a.opts) : a.opts;
            inp = U.el('<select class="select">' + opts.map(function (o) {
              return '<option value="' + h(o[0]) + '"' + (String(a.def) === String(o[0]) ? ' selected' : '') + '>' + h(o[1]) + '</option>';
            }).join('') + '</select>');
          } else if (a.type === 'bool') {
            inp = U.el('<label class="check"><input type="checkbox"' + (a.def ? ' checked' : '') + '>启用</label>');
          } else if (a.type === 'json') {
            inp = U.el('<textarea class="input mono" rows="4" style="width:100%;resize:vertical">' + h(a.def || '') + '</textarea>');
          } else if (a.type === 'number') {
            inp = U.el('<input class="input" type="number" value="' + h(a.def != null ? a.def : '') + '">');
          } else {
            inp = U.el('<input class="input" placeholder="' + h(a.ph || '') + '">');
          }
          f.appendChild(inp);
          form.appendChild(f);
          inputs[a.k] = { spec: a, el: inp };
        });
        var outHost = U.el('<div style="margin-top:12px"></div>');
        detail.appendChild(outHost);

        card.querySelector('[data-a=run]').addEventListener('click', function () {
          var args = {};
          var bad = false;
          Object.keys(inputs).forEach(function (k) {
            var it = inputs[k], v;
            if (it.spec.type === 'bool') v = it.el.querySelector('input').checked;
            else if (it.spec.type === 'json') {
              var txt = it.el.value.trim();
              if (!txt) return;
              try { v = JSON.parse(txt); U.setErr(it.el, ''); }
              catch (e) { U.setErr(it.el, 'JSON 解析失败：' + e.message); bad = true; return; }
            } else if (it.spec.type === 'number') { v = it.el.value === '' ? undefined : Number(it.el.value); }
            else v = it.el.value.trim();
            if (v !== undefined && v !== '') args[k] = v;
          });
          if (bad) return;
          var btn = this, restore = U.busy(btn, '执行中…');
          outHost.innerHTML = '';
          setTimeout(function () {
            restore();
            var res = execTool(tl.name, args);
            renderResult(tl, args, res, outHost);
          }, tl.async ? 150 : 350);
        });
      }

      function renderResult(tl, args, res, outHost) {
        outHost.innerHTML = '';
        var head = U.el('<div class="row" style="gap:8px;margin-bottom:8px">' +
          (res.ok !== false ? '<span class="badge ok">ok: true</span>' : '<span class="badge danger">ok: false</span>') +
          '<span class="faint mono" style="font-size:12px">arguments: ' + h(JSON.stringify(args)) + '</span></div>');
        outHost.appendChild(head);
        outHost.appendChild(U.codeBlock('原始返回 · ' + tl.name, JSON.stringify(res, null, 2), true));
        var cardHtml = CARDS.format(tl.name, res);
        if (cardHtml) outHost.appendChild(CARDS.cardEl(cardHtml, 'post-execute 卡 · ' + tl.name + '（附加式投影）'));
        else if (res.ok !== false) outHost.appendChild(U.el('<div class="faint" style="font-size:12px;margin-top:6px">该工具不在 §9 覆盖清单内，按约定回落 JSON 展示。</div>'));
        if (res.ok === false) { U.toast(res.error.message, true); return; }
        U.toast(tl.name + ' 执行成功');

        /* 异步工具：自动跟踪 call_status */
        if ((tl.name === 'call_start' || tl.name === 'exception_retry') && res.call_id) {
          var track = U.el('<div class="card" style="margin-top:12px"><div class="card-title">call_status 自动轮询<span class="spacer"></span><span class="mono faint" style="font-size:12px">' + h(res.call_id) + ' · 1s × 600</span></div>' +
            '<div class="progress-track"><div class="progress-bar" style="width:2%"></div></div>' +
            '<div class="faint" style="font-size:12px;margin-top:6px" data-a="phase">阶段：排队</div><div data-a="live" style="margin-top:8px"></div></div>');
          outHost.appendChild(track);
          var bar = track.querySelector('.progress-bar'), phase = track.querySelector('[data-a=phase]'), live = track.querySelector('[data-a=live]');
          var cancel = U.poll(function () {
            var st = callStatus(res.call_id);
            if (st.status === 'running') {
              bar.style.width = st.progress + '%';
              phase.textContent = '阶段：' + st.phase + ' · 已耗时 ' + U.num(st.elapsed_ms) + 'ms · 重试 ' + st.retries;
              live.innerHTML = CARDS.format('call_status', st);
              return st;
            }
            bar.style.width = '100%'; bar.classList.add(st.status === 'completed' ? 'done' : 'fail');
            phase.textContent = '终态：' + st.status + ' · 耗时 ' + U.fmtMs(st.duration_ms);
            live.innerHTML = '';
            live.appendChild(U.codeBlock('原始返回 · call_status（终态）', JSON.stringify(st, null, 2), false));
            live.appendChild(CARDS.cardEl(CARDS.format('call_status', st), 'post-execute 卡 · call_status'));
            if (st.status === 'completed') U.toast('调用完成 · 写入 ' + (st.rows_written != null ? st.rows_written + ' 行' : '—'));
            else if (st.status === 'rejected') U.toast('调用被拒绝：连接器停用', true);
            else U.toast('调用失败：' + (st.error ? st.error.message : ''), true);
            return st;
          }, function (st) { return st.status !== 'running'; }, 1000, 600);
          cancels.push(cancel);
        }
      }

      /* 初始选择 */
      var initName = (payload && payload.tool) || 'api_list';
      var init = null;
      TOOL_GROUPS.forEach(function (g) { g.tools.forEach(function (tl) { if (tl.name === initName) init = tl; }); });
      select(init || TOOL_GROUPS[0].tools[0]);
      return function cleanup() { cancels.forEach(function (c) { try { c(); } catch (e) {} }); };
    }
  };
})();