/* ============================================================
   M10 AI Connector 原型 · 共享 UI 组件（范式 C/S 表口径）
   Modal 640 / Drawer 380 / toast / ErrorCard / 分页 / 轮询 guard
   ============================================================ */
(function () {
  'use strict';
  var U = {};
  window.U = U;

  /* ---------- 基础 ---------- */
  U.h = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  U.el = function (html) {
    html = String(html).trim();
    var d = document.createElement('div');
    var m = /^<(tr|td|th|thead|tbody|tfoot|caption|colgroup|col)\b/i.exec(html);
    if (m) {
      var tag = m[1].toLowerCase();
      var pre = '<table>', post = '</table>';
      if (tag === 'tr') { pre = '<table><tbody>'; post = '</tbody></table>'; }
      if (tag === 'td' || tag === 'th') { pre = '<table><tbody><tr>'; post = '</tr></tbody></table>'; }
      d.innerHTML = pre + html + post;
      return d.querySelector(tag);
    }
    d.innerHTML = html;
    return d.firstElementChild;
  };
  function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
  U.pad = pad;
  U.fmtDT = function (ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  };
  U.fmtDTS = function (ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    return U.fmtDT(ms) + ':' + pad(d.getSeconds());
  };
  U.fmtShort = function (ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  };
  U.fmtMs = function (ms) {
    if (ms == null) return '—';
    return ms >= 1000 ? (ms / 1000).toFixed(1).replace(/\.0$/, '') + 's' : ms + 'ms';
  };
  U.num = function (n) { return Number(n || 0).toLocaleString('zh-CN'); };
  U.pct = function (n) { return (Math.round(n * 10) / 10).toFixed(1) + '%'; };

  /* ---------- toast（成败都报；3.5s；句柄可清） ---------- */
  var toastTimers = [];
  U.toast = function (msg, isErr) {
    var wrap = document.getElementById('toasts');
    var el = U.el('<div class="toast' + (isErr ? ' err' : '') + '">' + U.h(msg) + '</div>');
    wrap.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });
    var t1 = setTimeout(function () {
      el.classList.remove('show');
      var t2 = setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
      toastTimers.push(t2);
    }, 3500);
    toastTimers.push(t1);
    return el;
  };

  /* ---------- 复制 ---------- */
  U.copy = function (text, okMsg) {
    function done() { U.toast(okMsg || '已复制到剪贴板'); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { U.toast('复制失败，请手动选择复制', true); }
      document.body.removeChild(ta);
    }
  };

  /* ---------- 浮层栈：Modal / Drawer，Esc + 遮罩点击 + dirty 确认 ---------- */
  var layers = [];
  function topLayer() { return layers[layers.length - 1]; }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && layers.length) { e.preventDefault(); requestClose(topLayer()); }
  });
  function requestClose(L) {
    if (L.opts.dirty && L.opts.dirty()) {
      U.confirm({ title: '放弃未保存的修改？', text: '当前表单有未保存的内容，关闭后将丢失。', danger: true, confirmText: '放弃修改' })
        .then(function (yes) { if (yes) L.close(true); });
      return;
    }
    L.close(true);
  }
  U.closeTop = function () { if (layers.length) requestClose(topLayer()); };
  U.closeAll = function () { layers.slice().forEach(function (L) { L.close(true); }); };
  U.hasLayer = function () { return layers.length > 0; };

  function openLayer(kind, opts) {
    var host = document.getElementById('layers');
    var mask = U.el('<div class="' + (kind === 'drawer' ? 'drawer-mask' : 'mask') + '"></div>');
    var box = U.el('<div class="' + (kind === 'drawer' ? 'drawer' : 'modal') + '" role="dialog" aria-modal="true"></div>');
    var titleRow = U.el('<div class="' + (kind === 'drawer' ? 'drawer-title' : 'modal-title') + '"><span>' + U.h(opts.title) + '</span><button class="x" aria-label="关闭">×</button></div>');
    box.appendChild(titleRow);
    var body = U.el('<div class="layer-body"></div>');
    if (typeof opts.body === 'string') body.innerHTML = opts.body; else if (opts.body) body.appendChild(opts.body);
    box.appendChild(body);
    if (opts.foot) {
      var foot = U.el('<div class="' + (kind === 'drawer' ? 'drawer-foot' : 'modal-foot') + '"></div>');
      if (typeof opts.foot === 'string') foot.innerHTML = opts.foot; else foot.appendChild(opts.foot);
      box.appendChild(foot);
    }
    mask.appendChild(box);
    host.appendChild(mask);
    requestAnimationFrame(function () { mask.classList.add('show'); });
    var L = {
      opts: opts, root: box, body: body, mask: mask, closed: false,
      close: function (force) {
        if (L.closed) return;
        if (!force) { requestClose(L); return; }
        L.closed = true;
        mask.classList.remove('show');
        var i = layers.indexOf(L); if (i >= 0) layers.splice(i, 1);
        setTimeout(function () { if (mask.parentNode) mask.parentNode.removeChild(mask); }, 240);
        if (opts.onClose) opts.onClose();
      }
    };
    mask.addEventListener('mousedown', function (e) { if (e.target === mask) requestClose(L); });
    titleRow.querySelector('.x').addEventListener('click', function () { requestClose(L); });
    layers.push(L);
    return L;
  }
  U.modal = function (opts) { return openLayer('modal', opts); };
  U.drawer = function (opts) { return openLayer('drawer', opts); };

  /* ---------- 确认 Modal（破坏操作；启用中 warnCard + 禁用确认） ---------- */
  U.confirm = function (opts) {
    return new Promise(function (resolve) {
      var answered = false;
      var bodyHtml = '<div class="sub" style="margin-bottom:4px">' + U.h(opts.text || '') + '</div>' +
        (opts.warnHtml ? '<div class="warn-card" style="margin-top:10px">' + opts.warnHtml + '</div>' : '') +
        (opts.extraHtml || '');
      var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
      var cancel = U.el('<button class="btn">取消</button>');
      var okBtn = U.el('<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '">' + U.h(opts.confirmText || '确认') + '</button>');
      if (opts.disableConfirm) { okBtn.disabled = true; okBtn.title = '请先停用连接器'; }
      foot.appendChild(cancel); foot.appendChild(okBtn);
      var L = U.modal({ title: opts.title || '确认操作', body: bodyHtml, foot: foot,
        onClose: function () { if (!answered) { answered = true; resolve(false); } } });
      cancel.addEventListener('click', function () { answered = true; resolve(false); L.close(true); });
      okBtn.addEventListener('click', function () { answered = true; resolve(true); L.close(true); });
    });
  };

  /* ---------- 轮询 guard（卸载必取消） ---------- */
  U.poll = function (fn, isDone, interval, max) {
    var guard = { stopped: false };
    var n = 0, timer = null;
    function tick() {
      if (guard.stopped) return;
      n++;
      var r;
      try { r = fn(n); } catch (e) { guard.stopped = true; return; }
      if (guard.stopped) return;
      if ((r && isDone(r)) || n >= max) { guard.stopped = true; return; }
      timer = setTimeout(tick, interval);
    }
    timer = setTimeout(tick, interval);
    return function cancel() { guard.stopped = true; if (timer) clearTimeout(timer); };
  };

  /* ---------- 常用片段 ---------- */
  U.empty = function (text, sub) {
    return '<div class="empty"><div>' + U.h(text || '暂无数据') + '</div>' + (sub ? '<div class="faint" style="margin-top:6px;font-size:12px">' + U.h(sub) + '</div>' : '') + '</div>';
  };
  U.errCard = function (msg, onRetry) {
    var el = U.el('<div class="err-card"><div class="err-title">加载失败</div><div class="sub">' + U.h(msg || '后端不可用，请稍后重试') + '</div><button class="btn btn-sm" style="margin-top:10px">重试</button></div>');
    el.querySelector('button').addEventListener('click', function () { if (onRetry) onRetry(); });
    return el;
  };
  U.statusBadge = function (s) {
    var map = { success: ['ok', '成功'], fail: ['danger', '失败'], rejected: ['warn', '已拒绝'],
      pending: ['danger', '待处理'], processing: ['warn', '处理中'], resolved: ['ok', '已解决'], ignored: ['info', '已忽略'],
      running: ['info', '运行中'], completed: ['ok', '已完成'], failed: ['danger', '失败'] };
    var m = map[s] || ['info', s];
    return '<span class="badge ' + m[0] + '">' + U.h(m[1]) + '</span>';
  };
  U.levelBadge = function (lv) {
    var map = { high: ['danger', '高'], mid: ['warn', '中'], low: ['info', '低'] };
    var m = map[lv] || ['info', lv];
    return '<span class="badge ' + m[0] + '">' + m[1] + '</span>';
  };
  U.dot = function (ok) { return '<span class="dot ' + (ok ? 'ok' : 'danger') + '"></span>'; };

  /* ---------- 分页（共 n 条 · 第 x/y 页） ---------- */
  U.pager = function (total, page, size, onGo) {
    var pages = Math.max(1, Math.ceil(total / size));
    var el = U.el('<div class="row" style="justify-content:flex-end;gap:10px;margin-top:10px">' +
      '<span class="faint" style="font-size:12px">共 ' + U.num(total) + ' 条 · 第 ' + page + '/' + pages + ' 页</span>' +
      '<button class="btn btn-sm" data-a="prev"' + (page <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<button class="btn btn-sm" data-a="next"' + (page >= pages ? ' disabled' : '') + '>下一页</button></div>');
    el.querySelector('[data-a=prev]').addEventListener('click', function () { onGo(page - 1); });
    el.querySelector('[data-a=next]').addEventListener('click', function () { onGo(page + 1); });
    return el;
  };

  /* ---------- 代码块（折叠 + 复制） ---------- */
  U.codeBlock = function (title, text, open) {
    var el = U.el('<div class="code-block"><div class="code-head"><span class="mono">' + U.h(title) + '</span>' +
      '<span style="display:flex;gap:6px"><button class="btn btn-sm" data-a="copy">复制</button><button class="btn btn-sm" data-a="tg">' + (open ? '收起' : '展开') + '</button></span></div>' +
      '<pre class="mono"' + (open ? '' : ' hidden') + '>' + U.h(text) + '</pre></div>');
    var pre = el.querySelector('pre');
    el.querySelector('[data-a=copy]').addEventListener('click', function () { U.copy(text); });
    el.querySelector('[data-a=tg]').addEventListener('click', function () {
      pre.hidden = !pre.hidden;
      this.textContent = pre.hidden ? '展开' : '收起';
    });
    return el;
  };

  /* ---------- 表单校验 ---------- */
  U.setErr = function (input, msg) {
    var field = input.closest('.field') || input.parentNode;
    var err = field.querySelector('.field-err');
    if (msg) {
      input.classList.add('invalid');
      if (!err) { err = U.el('<div class="field-err"></div>'); field.appendChild(err); }
      err.textContent = msg;
    } else {
      input.classList.remove('invalid');
      if (err) err.parentNode.removeChild(err);
    }
  };
  U.bindBlur = function (input, check) {
    input.addEventListener('blur', function () { U.setErr(input, check(input.value)); });
    input.addEventListener('input', function () { if (input.classList.contains('invalid')) U.setErr(input, check(input.value)); });
  };
  U.validateAll = function (pairs) {
    var first = null;
    pairs.forEach(function (p) {
      var msg = p.check(p.input.value);
      U.setErr(p.input, msg);
      if (msg && !first) first = p.input;
    });
    if (first) { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); first.focus(); }
    return !first;
  };
  U.req = function (label) { return function (v) { return String(v || '').trim() ? '' : label + '为必填项'; }; };
  U.urlCheck = function (v) {
    if (!String(v || '').trim()) return 'Base URL 为必填项';
    return /^https?:\/\/[^\s]+$/i.test(v.trim()) ? '' : '须为 http(s):// 开头的合法 URL';
  };

  /* ---------- 键值行编辑（Headers / 环境变量） ---------- */
  U.kvRows = function (host, rows, opts) {
    opts = opts || {};
    host.innerHTML = '';
    var list = rows.map(function (r) { return r.slice ? r.slice() : [r.k, r.v, r.secret]; });
    function render() {
      host.innerHTML = '';
      list.forEach(function (r, i) {
        var row = U.el('<div class="kv-row">' +
          '<input class="input" placeholder="' + U.h(opts.kPh || '名称') + '" value="' + U.h(r[0]) + '">' +
          '<input class="input" placeholder="' + U.h(opts.vPh || '值') + '" value="' + U.h(r[1]) + '"' + (opts.secretCol && r[2] ? ' type="password"' : '') + '>' +
          (opts.secretCol ? '<label class="check" style="white-space:nowrap"><input type="checkbox"' + (r[2] ? ' checked' : '') + '>密钥</label>' : '') +
          '<button class="kv-del btn btn-sm" aria-label="删除行">×</button></div>');
        var ins = row.querySelectorAll('input.input');
        ins[0].addEventListener('input', function () { r[0] = this.value; });
        ins[1].addEventListener('input', function () { r[1] = this.value; });
        if (opts.secretCol) row.querySelector('input[type=checkbox]').addEventListener('change', function () { r[2] = this.checked; });
        row.querySelector('.kv-del').addEventListener('click', function () { list.splice(i, 1); render(); });
        host.appendChild(row);
      });
      var add = U.el('<button class="btn btn-sm">＋ 添加一行</button>');
      add.addEventListener('click', function () { list.push(opts.secretCol ? ['', '', false] : ['', '']); render(); });
      host.appendChild(add);
    }
    render();
    return {
      get: function () {
        return list.filter(function (r) { return String(r[0]).trim(); })
          .map(function (r) { return opts.secretCol ? { k: r[0], v: r[1], secret: !!r[2] } : [r[0], r[1]]; });
      }
    };
  };

  /* ---------- 深链桥（软探测；缺失降级 GuideModal） ---------- */
  U.guideModal = function (title, prompt, note) {
    var body = U.el('<div><div class="sub" style="margin-bottom:10px">' + U.h(note || '当前宿主未提供深链能力，可复制以下提示词发给模型，让模型代为完成。') + '</div>' +
      '<textarea class="input mono" rows="5" readonly style="width:100%;resize:vertical">' + U.h(prompt) + '</textarea></div>');
    var foot = U.el('<div style="display:flex;gap:8px;justify-content:flex-end;width:100%"></div>');
    var copyBtn = U.el('<button class="btn btn-primary">复制提示词</button>');
    var okBtn = U.el('<button class="btn">知道了</button>');
    foot.appendChild(copyBtn); foot.appendChild(okBtn);
    var L = U.modal({ title: title || '手动完成该操作', body: body, foot: foot });
    copyBtn.addEventListener('click', function () { U.copy(prompt, '提示词已复制，粘贴给会话中的模型即可'); });
    okBtn.addEventListener('click', function () { L.close(true); });
    return L;
  };
  /* 原型模拟桥：成功 = 切会话视图并预填输入框；APP.simBridgeOff 时走降级 */
  U.bridge = function (kind, payload) {
    if (window.APP && APP.simBridgeOff) {
      if (kind === 'schedule') {
        U.guideModal('创建宿主定时任务', '请调用 schedule_create，参数：' + JSON.stringify(payload.request, null, 2),
          '宿主未提供 uiWorkspace.startSession 深链（模拟降级）。复制提示词发给模型，创建成功后把 ScheduleId 回填到任务。');
      } else {
        U.guideModal('打开会话', payload.prompt || '请执行 M10 AI Connector 相关操作');
      }
      return false;
    }
    if (window.APP) APP.goto('chat', payload);
    return true;
  };

  /* ---------- busy 按钮（防重入） ---------- */
  U.busy = function (btn, label) {
    var old = btn.textContent;
    btn.disabled = true;
    btn.textContent = label || '处理中…';
    return function restore() { btn.disabled = false; btn.textContent = old; };
  };
})();