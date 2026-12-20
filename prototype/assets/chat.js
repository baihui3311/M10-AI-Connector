/* ============================================================
   M10 AI Connector 原型 · 会话模拟（命令族 + 模型面附加式投影演示）
   命令直调工具返回文本卡，不注入模型消息；
   模型面演示：原始 JSON 在前，人类卡追加在后（界面稿 §9）。
   ============================================================ */
(function () {
  'use strict';
  var h = function (s) { return U.h(s); };

  var CHIPS = [
    '/connector',
    '/connector api list',
    '/connector mcp list',
    '/connector call CRM 客户系统 获取客户列表 --dry',
    '/connector logs 失败',
    '/connector exceptions',
    '/connector retry EX-20261219-001',
    '/connector settings'
  ];

  window.CHAT_VIEW = {
    title: 'DSH 会话 · 模拟',
    render: function (host, payload) {
      var cancels = [];
      var wrap = U.el('<div class="chat-wrap">' +
        '<div class="chat-stream" role="log"></div>' +
        '<div class="cmd-chips">' + CHIPS.map(function (c) { return '<button class="chip mono">' + h(c) + '</button>'; }).join('') + '</div>' +
        '<div class="chat-input-row"><input class="chat-input" placeholder="输入 /connector … 命令，或向模型提问（模拟）">' +
        '<button class="btn btn-primary" data-a="send">发送</button></div></div>');
      host.appendChild(wrap);
      var stream = wrap.querySelector('.chat-stream');
      var input = wrap.querySelector('.chat-input');

      function scroll() { stream.scrollTop = stream.scrollHeight; }
      function addUser(text) {
        stream.appendChild(U.el('<div class="msg msg-user"><div class="bubble">' + h(text) + '</div></div>'));
        scroll();
      }
      function addNode(node, tag) {
        var m = U.el('<div class="msg"><div class="msg-card" style="max-width:100%"><div class="card-tag">' + h(tag || 'M10 AI Connector') + '</div><div class="card-body"></div></div></div>');
        m.querySelector('.card-body').appendChild(node);
        stream.appendChild(m);
        scroll();
        return m;
      }
      function addCardHtml(html, tag) {
        var m = U.el('<div class="msg"><div class="msg-card"><div class="card-tag">' + h(tag || 'M10 AI Connector 卡片') + '</div><div class="card-body">' + html + '</div></div></div>');
        stream.appendChild(m);
        scroll();
        return m;
      }

      /* ---------- 种子消息 ---------- */
      addUser('今天接入平台运行得怎么样？');
      (function () {
        var res = execTool('list_logs', { page: 1, page_size: 3 });
        var node = U.el('<div></div>');
        node.appendChild(U.el('<div class="sub" style="margin-bottom:8px">我调用了 <span class="mono">mcp__ai_connector__list_logs</span> 查看今日调用（模拟模型面）。原始返回在前，人类可读卡追加在后：</div>'));
        node.appendChild(U.codeBlock('原始返回 · mcp__ai_connector__list_logs', JSON.stringify(res, null, 2), false));
        node.appendChild(CARDS.cardEl(CARDS.overview(), 'post-execute 卡 · 总览（附加式投影）'));
        addNode(node, '模型回复（模拟）');
      })();
      (function () {
        var node = U.el('<div><div class="sub" style="margin-bottom:8px">界面设计稿 §9 的三个 post-execute 示例卡（逐字渲染）。点击下方按钮展开 / 收起。</div>' +
          '<button class="btn btn-sm" data-a="tg">展开示例卡（3 张）</button><div data-a="ex" hidden></div></div>');
        var exHost = node.querySelector('[data-a=ex]');
        CARDS.EXAMPLES.forEach(function (ex) {
          exHost.appendChild(U.el('<div class="msg-card" style="margin-top:10px"><div class="card-tag">' + h(ex.tag) + '</div><pre class="mono" style="white-space:pre-wrap;margin:0">' + h(ex.text) + '</pre></div>'));
        });
        node.querySelector('[data-a=tg]').addEventListener('click', function () {
          exHost.hidden = !exHost.hidden;
          this.textContent = exHost.hidden ? '展开示例卡（3 张）' : '收起示例卡';
          scroll();
        });
        addNode(node, 'post-execute 卡片示例（§9）');
      })();

      /* ---------- 命令 / 模型模拟 ---------- */
      function send(text) {
        text = String(text || '').trim();
        if (!text) return;
        addUser(text);
        input.value = '';
        if (/^\/?connector(\s|$)/.test(text)) {
          var node = CARDS.runCommand(text, function (c) { cancels.push(c); });
          addNode(node, '命令结果（直调工具 · 不注入模型消息）');
          return;
        }
        /* 模型面模拟：按关键词选择工具，展示附加式投影 */
        setTimeout(function () {
          var tool = null, args = {};
          if (/异常|工单|失败原因/.test(text)) { tool = 'list_exceptions'; args = {}; }
          else if (/日志|调用记录/.test(text)) { tool = 'list_logs'; args = { page: 1, page_size: 3 }; }
          else if (/任务|定时|计划/.test(text)) { tool = 'task_list'; args = {}; }
          else if (/连接器|接入|API|MCP/i.test(text)) { tool = 'api_list'; args = {}; }
          else if (/设置|配置项|版本/.test(text)) { tool = 'plugin_settings'; args = { action: 'get' }; }
          else if (/巡检/.test(text)) { tool = 'list_exceptions'; args = {}; }
          if (!tool) {
            addCardHtml(CARDS.HELP + '<div class="faint" style="margin-top:6px">会话为模拟环境：输入命令直达工具；自然语言按关键词演示模型调用（异常 / 日志 / 任务 / 连接器 / 设置 / 巡检）。</div>', '模型回复（模拟）');
            return;
          }
          var res = execTool(tool, args);
          var node2 = CARDS.jsonThenCard(tool, res, 'post-execute 卡 · ' + tool);
          var pre = U.el('<div class="sub" style="margin-bottom:8px">（模拟模型面）调用 <span class="mono">mcp__ai_connector__' + h(tool) + '</span>，原始 JSON 在前、人类卡追加在后：</div>');
          var holder = U.el('<div></div>');
          holder.appendChild(pre);
          while (node2.firstChild) holder.appendChild(node2.firstChild);
          addNode(holder, '模型回复（模拟）');
        }, 350);
      }
      wrap.querySelector('[data-a=send]').addEventListener('click', function () { send(input.value); });
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') send(input.value); });
      wrap.querySelectorAll('.chip').forEach(function (b) {
        b.addEventListener('click', function () { send(b.textContent); });
      });

      /* ---------- 深链载荷 ---------- */
      if (payload && payload.kind === 'schedule') {
        var req = payload.request, taskId = payload.taskId;
        var node = U.el('<div><div class="sub" style="margin-bottom:8px">来自面板的深链（模拟 <span class="mono">uiWorkspace.startSession</span>）：请为任务 <span class="mono">' + h(taskId) + '</span> 创建宿主定时。</div></div>');
        node.appendChild(U.codeBlock('schedule_create arguments', JSON.stringify(req, null, 2), true));
        var row = U.el('<div><div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">' +
          '<button class="btn btn-primary btn-sm" data-a="ok">模拟宿主 schedule_create 成功</button>' +
          '<button class="btn btn-sm" data-a="copy">复制提示词</button></div><div data-a="res" style="margin-top:8px"></div></div>');
        node.appendChild(row);
        var msg = addNode(node, '宿主定时绑定（模拟闭环）');
        row.querySelector('[data-a=copy]').addEventListener('click', function () { U.copy(payload.prompt, '提示词已复制'); });
        row.querySelector('[data-a=ok]').addEventListener('click', function () {
          var sid = 'SCH-' + Math.random().toString(16).slice(2, 6);
          var r = execTool('task_update', { id: taskId, host_schedule_id: sid });
          var resHost = node.querySelector('[data-a=res]');
          if (r.ok) {
            resHost.innerHTML = '<div class="ok-card">✓ 宿主定时已创建：<span class="mono">' + h(sid) + '</span>，并已回填 task_update（host_schedule_id）。任务「' + h(r.task.name) + '」将按计划执行。</div>';
            U.toast('定时绑定完成：' + taskId + ' → ' + sid);
            this.disabled = true;
          } else resHost.innerHTML = '<div class="err-card">' + h(r.error.message) + '</div>';
          scroll();
        });
        input.value = payload.prompt || '';
      } else if (payload && payload.prompt) {
        input.value = payload.prompt;
        addCardHtml('<div class="sub">来自面板的深链（模拟）：提示词已预填到输入框，点击「发送」让模型（模拟）执行。</div>', '会话深链');
      }
      setTimeout(function () { input.focus(); }, 60);
      return function cleanup() { cancels.forEach(function (c) { try { c(); } catch (e) {} }); };
    }
  };
})();