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