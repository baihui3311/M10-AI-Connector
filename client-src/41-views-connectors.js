/* ============================================================
   P2 API 配置 / P3 MCP 配置（client 版）：镜像列表 + 异步详情/写操作
   ============================================================ */
(function () {
  'use strict';

  var h = window.AUI.h;
  window.VIEWS = window.VIEWS || {};
  window.RUN = window.RUN || {};
  function t(k, p) { return window.t(k, p); }
  function todayCountOf(cid) {
    var hit = ((window.DASH && window.DASH.health) || []).filter(function (x) { return x.id === cid; })[0];
    return hit ? hit.today : 0;
  }

  var AUTH_KEY = { none: 'common.auth.none', bearer: 'common.auth.bearer', apikey: 'common.auth.apikey', basic: 'common.auth.basic', oauth2: 'common.auth.oauth2' };
  var TRANS_KEY = { stdio: 'p3.trans.stdio', sse: 'p3.trans.sse', http: 'p3.trans.http' };

  /* ---------- 通用行编辑器 ---------- */
  window.RUN.kvEditor = function (opts) {
    var wrap = h('div', { class: 'kvrows' });
    function addRow(data) {
      data = data || {};
      var row = h('div', { class: 'kvrows__row', 'data-cols': opts.cols, style: opts.grid || null });
      var inputs = {};
      opts.fields.forEach(function (f) {
        if (f.type === 'select') {
          var ctl = window.AUI.select({ options: f.options, value: data[f.key] != null ? String(data[f.key]) : f.def, size: 'sm',
            onChange: opts.onRow ? function (v) { opts.onRow(inputs, v, f.key); } : null });
          inputs[f.key] = ctl.select;
          row.appendChild(ctl.root);
        } else {
          var tf = window.AUI.textField({ value: data[f.key], placeholder: f.ph, type: f.type === 'password' ? 'password' : 'text', size: 'sm' });
          inputs[f.key] = tf.input;
          row.appendChild(tf.root);
        }
      });
      var del = window.AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('common.delRow'), onClick: function () { row.remove(); } });
      del.classList.add('kvrows__del');
      row.appendChild(del);
      row._inputs = inputs;
      wrap.appendChild(row);
      if (opts.onRow) opts.fields.forEach(function (f) { if (f.type === 'select') opts.onRow(inputs, inputs[f.key].value, f.key); });
    }
    (opts.rows || []).forEach(addRow);
    var root = h('div', { style: 'display:grid;gap:6px' }, wrap,
      h('div', {}, window.AUI.button(opts.addLabel || t('common.addRow'), { icon: 'plus', variant: 'ghost', onClick: function () { addRow(); } })));
    return {
      root: root,
      value: function () {
        return Array.prototype.map.call(wrap.children, function (row) {
          var o = {};
          opts.fields.forEach(function (f) { o[f.key] = row._inputs[f.key].value.trim(); });
          return o;
        }).filter(function (o) { return opts.fields.some(function (f) { return o[f.key] !== ''; }); });
      }
    };
  };

  window.RUN.mapEditor = function (rows) {
    var ed = window.RUN.kvEditor({
      cols: 5, grid: 'minmax(0,1.2fr) minmax(0,1fr) 104px 78px 32px', addLabel: t('dlg.map.add'),
      fields: [
        { key: 'src', ph: '$.orderNo' },
        { key: 'target', ph: t('dlg.map.target') },
        { key: 'type', type: 'select', options: [[t('dlg.map.tStr'), t('dlg.map.tStr')], [t('dlg.map.tNum'), t('dlg.map.tNum')], [t('dlg.map.tDate'), t('dlg.map.tDate')], [t('dlg.map.tBool'), t('dlg.map.tBool')]], def: t('dlg.map.tStr') },
        { key: 'required', type: 'select', options: [['1', t('dlg.map.req')], ['0', t('dlg.map.opt')]], def: '0' }
      ],
      rows: (rows || []).map(function (m) { return { src: m.src, target: m.target, type: m.type, required: m.required ? '1' : '0' }; })
    });
    return { root: ed.root, value: function () {
      return ed.value().map(function (o) { return { src: o.src, target: o.target, type: o.type, required: o.required === '1' }; });
    } };
  };

  function paramEditor(rows) {
    var ed = window.RUN.kvEditor({
      cols: 5, grid: 'minmax(0,1fr) 92px 92px minmax(0,1fr) 32px', addLabel: t('dlg.param.add'),
      fields: [
        { key: 'name', ph: t('dlg.param.name') },
        { key: 'pos', type: 'select', options: [['Query', 'Query'], ['Path', 'Path'], ['Body', 'Body'], ['Header', 'Header']], def: 'Query' },
        { key: 'type', type: 'select', options: [[t('dlg.map.tStr'), t('dlg.map.tStr')], [t('dlg.map.tNum'), t('dlg.map.tNum')], [t('dlg.map.tBool'), t('dlg.map.tBool')]], def: t('dlg.map.tStr') },
        { key: 'def', ph: t('dlg.param.def') }
      ],
      rows: rows || []
    });
    return { root: ed.root, value: function () {
      return ed.value().map(function (o) {
        var old = (rows || []).filter(function (r) { return r.name === o.name; })[0];
        return { name: o.name, pos: o.pos, type: o.type, def: o.def, required: old ? !!old.required : false };
      });
    } };
  }

  function paramMapEditor(rows) {
    return window.RUN.kvEditor({
      cols: 4, grid: 'minmax(0,1fr) 104px minmax(0,1.2fr) 32px', addLabel: t('dlg.pmap.add'),
      fields: [
        { key: 'name', ph: t('dlg.param.name') },
        { key: 'source', type: 'select', options: [['fixed', t('dlg.pmap.fixed')], ['expr', t('dlg.pmap.expr')], ['runtime', t('dlg.pmap.runtime')]], def: 'fixed' },
        { key: 'value', ph: '${today-1d}' }
      ],
      rows: rows || [],
      onRow: function (inputs, v, key) {
        if (key !== 'source') return;
        inputs.value.disabled = v === 'runtime';
        inputs.value.placeholder = v === 'runtime' ? t('dlg.pmap.runtimePh') : (v === 'expr' ? '${today-1d}' : t('dlg.pmap.fixedPh'));
      }
    });
  }

  /* ---------- 写入配置块 ---------- */
  function writeConfig(init) {
    init = init || {};
    var rootTf = window.AUI.textField({ value: init.root, placeholder: t('dlg.write.rootPh') });
    var tableSel = window.AUI.select({
      options: [['', t('dlg.write.noTable')]].concat(((window.DASH && window.DASH.tables) || TABLES()).map(function (tb) { return [tb.name, tb.label || tb.name]; })),
      value: init.table || ''
    });
    var modeSel = window.AUI.select({ options: [['insert', t('dlg.write.insert')], ['upsert', t('dlg.write.upsert')]], value: init.mode || 'insert' });
    var keyTf = window.AUI.textField({ value: init.match_key || init.matchKey || '', placeholder: 'order_no' });
    var keyField = window.AUI.field({ label: t('dlg.write.matchKey'), hint: t('dlg.write.matchKeyHint') }, keyTf.root);
    function syncMode() { keyField.root.style.display = modeSel.select.value === 'upsert' ? '' : 'none'; }
    modeSel.select.addEventListener('change', syncMode);
    syncMode();
    // v0.3.0 §15.3-2：Schema 不匹配策略（自动加列（默认）/ 报错；旧端点回显既有值，缺省 auto_add_column）
    var smSel = window.AUI.select({ options: [['auto_add_column', t('dlg.write.schemaAuto')], ['error', t('dlg.write.schemaError')]],
      value: init.on_schema_mismatch || init.onSchemaMismatch || 'auto_add_column' });
    var maps = window.RUN.mapEditor(init.mappings);
    var root = h('div', { class: 'form-section' },
      window.AUI.sectionTitle(t('dlg.write.title')),
      h('div', { class: 'form-grid', 'data-cols': '2' },
        window.AUI.field({ label: t('dlg.write.root'), hint: t('dlg.write.rootHint') }, rootTf.root).root,
        window.AUI.field({ label: t('dlg.write.table') }, tableSel.root).root,
        window.AUI.field({ label: t('dlg.write.mode') }, modeSel.root).root,
        keyField.root,
        window.AUI.field({ label: t('dlg.write.schemaMismatch'), hint: t('dlg.write.schemaHint') }, smSel.root).root),
      window.AUI.field({ label: t('dlg.write.maps'), hint: t('dlg.write.mapsHint') }, maps.root).root);
    return { root: root, value: function () {
      return { root: rootTf.input.value.trim(), table: tableSel.select.value, mode: modeSel.select.value,
        match_key: modeSel.select.value === 'upsert' ? keyTf.input.value.trim() : '', mappings: maps.value(),
        on_schema_mismatch: smSel.select.value };
    } };
  }
  function TABLES() { return ((window.DASH && window.DASH.tables) || []).map(function (x) { return { name: x.name, label: x.label || x.name }; }); }

  /* ---------- v0.3.0 §15.1 配额分组块（P2/P3 连接器编辑 Modal 共用） ---------- */
  function quotaFields(c) {
    var qEn = window.AUI.switch({ checked: c ? !!(c.quota_enabled || c.quotaEnabled) : false, label: t('dlg.api.quotaEnable'), desc: t('dlg.api.quotaEnableDesc') });
    var qLimitTf = window.AUI.textField({ value: c ? (c.quota_limit != null ? c.quota_limit : (c.quotaLimit != null ? c.quotaLimit : 0)) : 0, type: 'number', min: 0 });
    var qWinSel = window.AUI.select({ options: [['day', t('p1.quota.day')], ['hour', t('p1.quota.hour')]], value: c ? (c.quota_window || c.quotaWindow || 'day') : 'day' });
    function syncQ() { qLimitTf.root.style.display = qWinSel.root.style.display = qEn.input.checked ? '' : 'none'; }
    qEn.input.addEventListener('change', syncQ); syncQ();
    var root = h('div', { class: 'form-grid' },
      qEn.root,
      h('div', { class: 'form-grid', 'data-cols': '2' },
        window.AUI.field({ label: t('dlg.api.quotaLimit') }, qLimitTf.root).root,
        window.AUI.field({ label: t('dlg.api.quotaWindow') }, qWinSel.root).root));
    return { root: root, value: function () {
      return { quota_enabled: !!qEn.input.checked, quota_limit: Math.max(0, Math.round(Number(qLimitTf.input.value) || 0)), quota_window: qWinSel.select.value };
    } };
  }

  /* ---------- 试调用 / 重试：进度 + 结果 ---------- */
  window.RUN.resultNodes = function (res) {
    var nodes = [];
    if (res.status === 'completed') {
      nodes.push(window.AUI.result('success', t('run.done'),
        t('run.doneSub', { dur: window.AUI.fmt(res.duration_ms),
          write: res.dry_run ? t('run.dryNoWrite') : (res.rows_written != null ? t('run.wrote', { n: res.rows_written, table: res.table || '' }) : t('run.noTable')) }),
        null));
    } else if (res.status === 'rejected') {
      nodes.push(window.AUI.result('warning', t('run.rejected'), res.error ? res.error.message : t('run.rejectedSub')));
    } else {
      nodes.push(window.AUI.result('danger', t('run.failed', { code: res.error && res.error.code ? ' · ' + res.error.code : '' }),
        res.error ? res.error.message : t('run.unknown')));
    }
    var links = h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px' });
    if (res.log_id) links.appendChild(window.AUI.button(t('run.viewLog', { id: res.log_id }), { icon: 'logs', onClick: function () { window.APP.goto('logs', { open: res.log_id }); } }));
    if (res.ticket_id) links.appendChild(window.AUI.button(t('run.viewTicket', { id: res.ticket_id }), { icon: 'exceptions', onClick: function () { window.APP.goto('exceptions', { open: res.ticket_id }); } }));
    if (links.children.length) nodes.push(links);
    return nodes;
  };

  window.RUN.runDialog = function (opts) {
    var prog = window.AUI.progress();
    var body = h('div', { style: 'display:grid;gap:12px' },
      opts.intro ? h('p', { class: 'muted', style: 'margin:0;font-size:13px', text: opts.intro }) : null,
      prog.root);
    var stop = null;
    var dlg = window.AUI.dialog({
      title: opts.title, desc: opts.desc, size: 'sm', body: body,
      buttons: [{ label: t('common.cancel'), onClick: function (d) { d.close(); } }],
      onClose: function () { if (stop) stop(); }
    });
    stop = window.AUI.poll(opts.callId, {
      onProgress: function (res) { prog.update(res); },
      onDone: function (res) {
        prog.finish();
        body.innerHTML = '';
        window.RUN.resultNodes(res).forEach(function (n) { body.appendChild(n); });
        dlg.foot.innerHTML = '';
        (opts.extraButtons ? opts.extraButtons(res) : []).forEach(function (b) {
          dlg.foot.appendChild(window.AUI.button(b.label, { variant: b.variant || 'secondary', icon: b.icon, onClick: function () { b.onClick(dlg); } }));
        });
        dlg.foot.appendChild(window.AUI.button(t('common.close'), { onClick: function () { dlg.close(); } }));
        if (opts.onDone) opts.onDone(res);
        window.APP.refreshBadges();
      },
      onError: function (e) {
        body.innerHTML = '';
        body.appendChild(window.AUI.result('danger', t('run.pollFail'), e.message));
      }
    });
    return dlg;
  };

  /* ---------- 宿主定时绑定引导 ---------- */
  window.RUN.guideModal = function (task, after) {
    var payload = null;
    execTool('task_update', { org_id: window.CTX().org, id: task.task_id }).then(function (r) {
      payload = r.ok ? r.host_schedule_request : null;
      render();
    });
    function render() {
      var tcl = window.AUI.tcl({
        name: 'schedule_create', icon: 'clock', open: true,
        summary: t('guide.summary'), statusText: payload ? t('guide.pending') : t('common.loading'),
        sections: payload ? [{ label: t('guide.args'), code: payload }] : []
      });
      var dlg = window.AUI.dialog({
        title: t('guide.title', { id: task.task_id }),
        desc: t('guide.desc'),
        body: h('div', { style: 'display:grid;gap:10px' }, tcl,
          h('p', { class: 'muted', style: 'margin:0;font-size:12px', text: t('guide.hint', { prompt: payload ? payload.prompt : '执行 M10 AI Connector 采集任务 ' + task.task_id }) })),
        buttons: [
          { label: t('guide.copyReq'), icon: 'copy', onClick: function () { if (payload) window.AUI.copy(JSON.stringify(payload, null, 2), t('guide.copied')); } },
          { label: t('common.close'), variant: 'primary', onClick: function (d) { d.close(); if (after) after(); } }
        ]
      });
      return dlg;
    }
    return render();
  };

  /* ---------- 调度表单块 ---------- */
  function scheduleFields(init) {
    init = init || { type: 'daily', time: '08:00:00' };
    var typeSel = window.AUI.select({ options: [['daily', t('sched.daily')], ['weekly', t('sched.weekly')], ['every', t('sched.every')], ['cron', 'Cron']], value: init.type });
    var timeTf = window.AUI.textField({ value: init.time || '08:00:00', placeholder: 'HH:MM:SS' });
    var secTf = window.AUI.textField({ value: init.seconds || 300, type: 'number', min: 30 });
    var exprTf = window.AUI.textField({ value: init.expr || '0 6 * * 1', placeholder: 'm h d M w' });
    var wdWrap = h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' });
    var wdChecks = [];
    var wdNames = [t('sched.mon'), t('sched.tue'), t('sched.wed'), t('sched.thu'), t('sched.fri'), t('sched.sat'), t('sched.sun')];
    wdNames.forEach(function (lb, i) {
      var cb = h('input', { type: 'checkbox', checked: (init.weekdays || [1, 3, 5]).indexOf(i + 1) >= 0, style: 'accent-color:var(--aui-info)' });
      wdChecks.push(cb);
      wdWrap.appendChild(h('label', { style: 'display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--aui-ink)' }, cb, lb));
    });
    var timeField = window.AUI.field({ label: t('sched.time') }, timeTf.root);
    var wdField = window.AUI.field({ label: t('sched.wd') }, wdWrap);
    var secField = window.AUI.field({ label: t('sched.sec'), hint: t('sched.secHint') }, secTf.root);
    var exprField = window.AUI.field({ label: 'Cron', hint: t('sched.cronHint') }, exprTf.root);
    function sync() {
      var ty = typeSel.select.value;
      timeField.root.style.display = (ty === 'daily' || ty === 'weekly') ? '' : 'none';
      wdField.root.style.display = ty === 'weekly' ? '' : 'none';
      secField.root.style.display = ty === 'every' ? '' : 'none';
      exprField.root.style.display = ty === 'cron' ? '' : 'none';
    }
    typeSel.select.addEventListener('change', sync); sync();
    var root = h('div', { class: 'form-grid', 'data-cols': '2' },
      window.AUI.field({ label: t('sched.type') }, typeSel.root).root,
      timeField.root, wdField.root, secField.root, exprField.root);
    return { root: root, value: function () {
      var ty = typeSel.select.value;
      if (ty === 'daily') return { type: ty, time: timeTf.input.value.trim() || '08:00:00' };
      if (ty === 'weekly') return { type: ty, time: timeTf.input.value.trim() || '08:00:00',
        weekdays: wdChecks.map(function (c, i) { return c.checked ? i + 1 : 0; }).filter(Boolean) };
      if (ty === 'every') return { type: ty, seconds: Math.max(60, Number(secTf.input.value) || 300) };
      return { type: 'cron', expr: exprTf.input.value.trim() || '0 6 * * 1' };
    } };
  }
  function scheduleText(s) {
    if (s.type === 'daily') return t('sched.txtDaily', { time: s.time });
    if (s.type === 'weekly') return t('sched.txtWeekly', { days: (s.weekdays || []).map(function (d) { return [t('sched.mon'), t('sched.tue'), t('sched.wed'), t('sched.thu'), t('sched.fri'), t('sched.sat'), t('sched.sun')][d - 1]; }).join('/'), time: s.time });
    if (s.type === 'every') return t('sched.txtEvery', { n: s.seconds });
    return t('sched.txtCron', { expr: s.expr });
  }
  window.RUN.scheduleText = scheduleText;

  /* ---------- 采集任务子页 ---------- */
  function tasksTab(kind, rerender) {
    var wrap = h('div');
    wrap.appendChild(window.AUI.skeletonBlock(4));
    execTool('task_list', { org_id: window.CTX().org, kind: kind }).then(function (res) {
      var items = res.items || [];
      wrap.innerHTML = '';
      var newBtn = window.AUI.button(t('task.new'), { variant: 'primary', icon: 'plus', onClick: function () { taskDialog(kind, null, rerender); } });
      var table = items.length ? window.AUI.table({
        columns: [
          { label: t('task.col.name'), render: function (x) { return h('div', { class: 'cell-main' }, h('span', { class: 'cell-title', text: x.name }), h('span', { class: 'cell-sub mono', text: x.task_id + ' → ' + (x.target_name || x.target) })); } },
          { label: t('task.col.conn'), render: function (x) { return x.connector || x.connector_id; } },
          { label: t('task.col.sched'), render: function (x) { return h('span', { class: 'num', text: scheduleText(x.schedule) }); } },
          { label: t('task.col.host'), render: function (x) {
            return x.host_schedule_id ? window.AUI.badge(x.host_schedule_id, 'success', { size: 'sm' })
              : (x.enabled ? window.AUI.badge(t('task.unbound'), 'warning', { dot: true, size: 'sm' }) : window.AUI.badge(t('task.unbound'), 'neutral', { size: 'sm' }));
          } },
          { label: t('task.col.lastRun'), class: 'num', render: function (x) {
            return x.last_run ? h('span', {}, h('span', { title: window.AUI.full(x.last_run) + '（' + window.AUI.tzName() + '）', text: window.AUI.full(x.last_run) }), ' ',
              x.last_ok ? window.AUI.badge(t('common.st.success'), 'success', { size: 'sm' }) : window.AUI.badge(t('common.st.fail'), 'danger', { size: 'sm' })) : '—';
          } },
          { label: t('common.enable'), width: '56px', render: function (x) {
            var sw = window.AUI.switch({ checked: x.enabled, size: 'sm', ariaLabel: t('common.enable') + ' ' + x.name, onChange: function (on) {
              execTool('task_update', { org_id: window.CTX().org, id: x.task_id, enabled: on }).then(function (r) {
                if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); rerender(); return; }
                window.AUI.toast(on ? (x.host_schedule_id ? t('toast.taskOn') : t('toast.taskOnUnbound')) : t('toast.taskOff'), on && !x.host_schedule_id ? 'warning' : 'success');
                window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
              });
            } });
            return sw.root;
          } },
          { label: t('task.col.ops'), width: '150px', render: function (x) {
            return h('div', { class: 'cell-ops' },
              window.AUI.button('', { icon: 'play', iconOnly: true, variant: 'ghost', title: t('task.runNow'), onClick: function () {
                execTool('call_start', { org_id: window.CTX().org, task_id: x.task_id }).then(function (r) {
                  if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                  window.RUN.runDialog({ title: t('task.runTitle', { name: x.name }), desc: t('task.runDesc', { cid: r.call_id }), callId: r.call_id, onDone: rerender });
                });
              } }),
              !x.host_schedule_id ? window.AUI.button(t('task.bind'), { variant: 'ghost', onClick: function () { window.RUN.guideModal(x, rerender); } }) : null,
              window.AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('task.edit'), onClick: function () { taskDialog(kind, x, rerender); } }),
              window.AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('task.del'), onClick: function () {
                window.AUI.confirm({
                  title: t('task.delTitle', { id: x.task_id }),
                  desc: x.host_schedule_id ? t('task.delDescBound', { sid: x.host_schedule_id }) : t('task.delDescFree'),
                  confirmLabel: t('common.delete'), danger: true,
                  onConfirm: function () {
                    execTool('task_delete', { org_id: window.CTX().org, id: x.task_id }).then(function (r) {
                      window.AUI.toast(r.ok ? (x.host_schedule_id ? t('toast.taskDelBound', { sid: x.host_schedule_id }) : t('toast.taskDel')) : r.error.message, r.ok ? 'success' : 'danger');
                      window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
                    });
                  }
                });
              } }));
          } }
        ],
        rows: items
      }) : window.AUI.empty({ title: t('task.emptyTitle', { kind: kind }), text: t('task.emptyText'), action: newBtn });
      wrap.appendChild(window.AUI.panel({
        title: t('task.title', { kind: kind }), subtitle: t('task.sub'),
        actions: newBtn, body: table,
        footer: h('span', {}, t('task.foot', { total: res.total || items.length, unbound: res.unbound_enabled || 0 }))
      }));
    });
    return wrap;
  }

  function taskDialog(kind, task, rerender) {
    var pool = (window.DB && (kind === 'API' ? window.DB.api : window.DB.mcp) || []).filter(function (c) { return c.enabled; });
    var nameF = window.AUI.field({ label: t('task.f.name'), required: true }, window.AUI.textField({ value: task ? task.name : '', placeholder: t('task.f.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var connSel = window.AUI.select({ options: pool.map(function (c) { return [c.id, c.name]; }), value: task ? task.connector_id : (pool[0] && pool[0].id) });
    var targetSel = window.AUI.select({ options: [] });
    function fillTargets() {
      var c = pool.filter(function (x) { return x.id === connSel.select.value; })[0];
      targetSel.select.innerHTML = '';
      if (!c) return;
      var infoTool = kind === 'API' ? 'api_info' : 'mcp_info';
      execTool(infoTool, { org_id: window.CTX().org, id: c.id }).then(function (r) {
        targetSel.select.innerHTML = '';
        if (!r.ok) return;
        var opts = kind === 'API'
          ? (r.endpoints || []).filter(function (i) { return i.enabled !== false; }).map(function (i) { return [i.id, i.name + ' · ' + i.method + ' ' + i.path]; })
          : (r.tools || []).filter(function (x) { return x.checked && x.mapping !== 'invalid'; }).map(function (x) { return [x.name, x.name + ' · ' + (x.desc || '')]; });
        opts.forEach(function (o) { targetSel.select.appendChild(h('option', { value: o[0], text: o[1], selected: task && task.target === o[0] })); });
      });
    }
    connSel.select.addEventListener('change', fillTargets); fillTargets();
    var sched = scheduleFields(task ? task.schedule : null);
    window.AUI.dialog({
      title: task ? t('task.editTitle', { id: task.task_id }) : t('task.newTitle', { kind: kind }),
      desc: task ? null : t('task.newDesc'),
      body: h('div', { class: 'form-grid' }, nameF.root,
        h('div', { class: 'form-grid', 'data-cols': '2' },
          window.AUI.field({ label: t('task.f.conn'), required: true }, connSel.root).root,
          window.AUI.field({ label: kind === 'API' ? t('task.f.endpoint') : t('task.f.tool'), required: true }, targetSel.root).root),
        window.AUI.sectionTitle(t('sched.section', { tz: task && task.time_zone ? task.time_zone : 'Asia/Shanghai' })), sched.root),
      buttons: [
        { label: t('common.cancel') },
        { label: task ? t('common.save') : t('task.create'), variant: 'primary', onClick: function (d) {
          if (!nameInput.value.trim()) { nameF.setError(t('err.taskName')); nameInput.focus(); return; }
          var args = { org_id: window.CTX().org, name: nameInput.value.trim(), connector_id: connSel.select.value, target: targetSel.select.value, schedule: sched.value(), time_zone: task && task.time_zone ? task.time_zone : window.CTX().tz };
          var p = task ? execTool('task_update', { org_id: window.CTX().org, id: task.task_id, name: args.name, schedule: args.schedule, time_zone: args.time_zone })
            : execTool('task_create', args);
          p.then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            d.close(); window.APP.refreshMirror().then(function(){ window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); }); });
            if (!task) { window.AUI.toast(t('toast.taskCreated'), 'success'); window.RUN.guideModal(r.task, rerender); }
            else window.AUI.toast(t('toast.saved'), 'success'); window.APP.refreshMirror();
          });
        } }
      ]
    });
  }

  /* ---------- 连接测试 ---------- */
  function testAction(c, isApi, btn, after) {
    window.AUI.setLoading(btn, true);
    execTool(isApi ? 'api_test' : 'mcp_test', { org_id: window.CTX().org, id: c.id }).then(function (r) {
      window.AUI.setLoading(btn, false);
      if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
      var x = r.result;
      if (x.ok) {
        window.AUI.toast(t('toast.testOk', { cost: x.cost, extra: x.server ? ' · ' + x.server + (x.protocol ? ' · ' + t('p3.protocol', { v: x.protocol }) : '') : '' }), 'success');
      } else {
        window.AUI.dialog({
          title: t('toast.testFailTitle', { name: c.name }), size: 'sm',
          body: h('div', { style: 'display:grid;gap:10px' },
            window.AUI.result('danger', t('test.cat', { cat: x.category, cost: x.cost }), x.msg),
            h('p', { style: 'margin:0;font-size:13px;color:var(--aui-ink)', text: x.advice })),
          buttons: [{ label: t('common.ok'), variant: 'primary' }]
        });
      }
      if (after) after();
    }).catch(function (e) { window.AUI.setLoading(btn, false); window.AUI.toast(String((e && e.message) || e), 'danger'); });
  }

  /* ---------- 试调用 ---------- */
  function trialDialog(c, isApi, rerender) {
    var wrap = h('div');
    wrap.appendChild(window.AUI.skeletonBlock(3));
    var startRef = null;
    var dlg = window.AUI.dialog({
      title: t('run.trialTitle', { name: c.name }), size: 'sm',
      desc: t('run.trialDesc'),
      body: wrap,
      buttons: [
        { label: t('common.cancel') },
        { label: t('run.start'), variant: 'primary', icon: 'play', onClick: function (d) { if (startRef) startRef(d); } }
      ]
    });
    var infoTool = isApi ? 'api_info' : 'mcp_info';
    execTool(infoTool, { org_id: window.CTX().org, id: c.id }).then(function (r) {
      if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); dlg.close(); return; }
      var targets = isApi
        ? (r.endpoints || []).filter(function (i) { return i.enabled !== false; }).map(function (i) { return [i.name, i.name + ' · ' + i.method + ' ' + i.path]; })
        : (r.tools || []).filter(function (x) { return x.checked && x.mapping !== 'invalid'; }).map(function (x) { return [x.name, x.name + ' · ' + (x.desc || '')]; });
      wrap.innerHTML = '';
      if (!targets.length) {
        wrap.appendChild(h('p', { class: 'muted', style: 'font-size:13px;margin:0', text: isApi ? t('toast.noEndpoints') : t('toast.noTools') }));
        var footBtn = dlg.foot.querySelector('.ui-button:last-child');
        if (footBtn) footBtn.disabled = true;
        return;
      }
      // M4c：按目标生成入参表单（runtime / 必填参数可改；call_start.params 透传）
      var paramInputs = {};
      var paramWrap = h('div', { class: 'form-grid', 'data-cols': '2' });
      var targetsInfo = {};
      (isApi ? (r.endpoints || []) : (r.tools || [])).forEach(function (x) {
        var key = isApi ? x.id : x.name;
        var need = [];
        if (isApi) {
          (x.params || []).forEach(function (p) { if (p.required || p.pos === 'Path') need.push({ name: p.name, ph: p.def || '', src: p }); });
        } else {
          (x.param_map || x.paramMap || []).forEach(function (p) { if (p.source === 'runtime') need.push({ name: p.name, ph: t('dlg.pmap.runtimePh'), src: p }); });
        }
        targetsInfo[key] = need;
      });
      function renderParams(key) {
        paramWrap.innerHTML = '';
        paramInputs = {};
        (targetsInfo[key] || []).forEach(function (p) {
          var tf = window.AUI.textField({ value: '', placeholder: p.ph, size: 'sm' });
          paramInputs[p.name] = tf.input;
          paramWrap.appendChild(window.AUI.field({ label: p.name + (p.src && p.src.required ? ' *' : '') }, tf.root).root);
        });
        paramWrap.style.display = Object.keys(paramInputs).length ? '' : 'none';
      }
      var sel = window.AUI.select({ options: targets });
      sel.select.addEventListener('change', function () { renderParams(sel.select.value); });
      renderParams(sel.select.value);
      var dry = window.AUI.switch({ checked: true, label: t('run.dryLabel'), desc: t('run.dryDesc') });
      wrap.appendChild(h('div', { class: 'form-grid' },
        window.AUI.field({ label: isApi ? t('task.f.endpoint') : t('task.f.tool') }, sel.root).root, paramWrap, dry.root));
      startRef = function (d) {
        var params = {};
        Object.keys(paramInputs).forEach(function (k) { if (paramInputs[k].value.trim() !== '') params[k] = paramInputs[k].value.trim(); });
        execTool('call_start', { org_id: window.CTX().org, connector_id: c.id, target: sel.select.value, dry_run: dry.input.checked, params: params }).then(function (r2) {
          if (!r2.ok) { window.AUI.toast(r2.error.message, 'danger'); return; }
          d.close();
          window.RUN.runDialog({ title: t('run.trialTarget', { target: sel.select.value }), desc: t('run.callId', { cid: r2.call_id }), callId: r2.call_id, onDone: rerender });
        });
      };
    }).catch(function (e) { window.AUI.toast(String((e && e.message) || e), 'danger'); dlg.close(); });
  }

  /* ---------- 端点编辑 ---------- */
  function endpointDialog(c, ep, rerender) {
    var nameF = window.AUI.field({ label: t('dlg.ep.name'), required: true }, window.AUI.textField({ value: ep ? ep.name : '', placeholder: t('dlg.ep.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var methodSel = window.AUI.select({ options: [['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['DELETE', 'DELETE']], value: ep ? ep.method : 'GET' });
    var pathF = window.AUI.field({ label: t('dlg.ep.path'), required: true, hint: t('dlg.ep.pathHint') }, window.AUI.textField({ value: ep ? ep.path : '', placeholder: '/open/api/orders/{id}' }).root);
    var pathInput = pathF.root.querySelector('input');
    var params = paramEditor(ep ? ep.params : []);
    var wc = writeConfig(ep || {});
    var enabled = window.AUI.switch({ checked: ep ? ep.enabled !== false : true, label: t('dlg.ep.enable'), desc: t('dlg.ep.enableDesc') });
    window.AUI.dialog({
      title: ep ? t('dlg.ep.editTitle', { name: ep.name }) : t('dlg.ep.newTitle', { name: c.name }), size: 'lg',
      body: h('div', { class: 'form-grid' },
        h('div', { class: 'form-grid', 'data-cols': '2' }, nameF.root,
          window.AUI.field({ label: t('dlg.ep.method') }, methodSel.root).root),
        pathF.root,
        window.AUI.sectionTitle(t('dlg.ep.paramsTitle')), params.root,
        wc.root, enabled.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('dlg.ep.save'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.epName')); okAll = false; }
          if (!pathInput.value.trim() || pathInput.value.trim()[0] !== '/') { pathF.setError(t('err.epPath')); okAll = false; }
          if (!okAll) return;
          var w = wc.value();
          var payload = { name: nameInput.value.trim(), method: methodSel.select.value, path: pathInput.value.trim(),
            params: params.value(), enabled: enabled.input.checked, root: w.root, table: w.table, mode: w.mode, match_key: w.match_key, mappings: w.mappings,
            on_schema_mismatch: w.on_schema_mismatch };
          if (ep) payload.id = ep.id;
          execTool('endpoint_save', { org_id: window.CTX().org, connector_id: c.id, endpoint: payload }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            window.AUI.toast(t('toast.epSaved'), 'success'); d.close(); window.APP.refreshMirror().then(rerender);
          });
        } }
      ]
    });
  }

  /* ---------- 工具映射编辑 ---------- */
  function toolDialog(c, tool, rerender) {
    var schemaRows = (tool.schema && tool.schema.properties)
      ? Object.keys(tool.schema.properties).map(function (k) {
        var p = tool.schema.properties[k];
        return { name: k, type: p.type || 'string', required: (tool.schema.required || []).indexOf(k) >= 0, desc: p.description || '' };
      }) : (tool.schema || []);
    var schemaTable = schemaRows.length ? window.AUI.table({
      columns: [
        { label: t('dlg.tool.colParam'), class: 'mono', render: function (x) { return x.name; } },
        { label: t('dlg.tool.colType'), class: 'mono', render: function (x) { return x.type; } },
        { label: t('dlg.tool.colReq'), render: function (x) { return x.required ? window.AUI.badge(t('dlg.map.req'), 'warning', { size: 'sm' }) : window.AUI.badge(t('dlg.map.opt'), 'neutral', { size: 'sm' }); } },
        { label: t('dlg.tool.colDesc'), render: function (x) { return x.desc; } }
      ], rows: schemaRows
    }) : h('p', { class: 'muted', style: 'font-size:13px;margin:0', text: t('dlg.tool.noSchema') });
    var pm = paramMapEditor(tool.param_map || tool.paramMap || []);
    var wc = writeConfig(tool);
    var checked = window.AUI.switch({ checked: tool.checked, label: t('dlg.tool.check'), desc: t('dlg.tool.checkDesc') });
    window.AUI.dialog({
      title: t('dlg.tool.title', { name: tool.name }), size: 'lg', desc: tool.desc,
      body: h('div', { class: 'form-grid' },
        tool.mapping === 'invalid' ? window.AUI.banner({ tone: 'danger', text: t('dlg.tool.invalid') }) : null,
        window.AUI.sectionTitle(t('dlg.tool.schemaTitle', { time: c.discoveredAt ? window.AUI.full(c.discoveredAt) : '—' })), schemaTable,
        window.AUI.sectionTitle(t('dlg.tool.pmapTitle')), pm.root,
        wc.root, checked.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('dlg.tool.save'), variant: 'primary', onClick: function (d) {
          var w = wc.value();
          execTool('mcp_tool_map', { org_id: window.CTX().org, id: c.id, tool: tool.name, checked: checked.input.checked,
            param_map: pm.value(), root: w.root, table: w.table, mode: w.mode, match_key: w.match_key, mappings: w.mappings,
            on_schema_mismatch: w.on_schema_mismatch }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
            window.AUI.toast(t('toast.mapSaved'), 'success'); d.close(); window.APP.refreshMirror().then(rerender);
          });
        } }
      ]
    });
  }

  /* ---------- 连接器表单 ---------- */
  function apiForm(c, rerender) {
    var nameF = window.AUI.field({ label: t('dlg.api.name'), required: true }, window.AUI.textField({ value: c ? c.name : '', placeholder: t('dlg.api.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var urlF = window.AUI.field({ label: t('dlg.api.url'), required: true }, window.AUI.textField({ value: c ? c.baseUrl : '', placeholder: 'https://api.example.com' }).root);
    var urlInput = urlF.root.querySelector('input');
    var descTf = window.AUI.textField({ value: c ? c.desc : '', placeholder: t('dlg.api.descPh') });
    var authSel = window.AUI.select({ options: Object.keys(AUTH_KEY).map(function (k) { return [k, t(AUTH_KEY[k])]; }), value: c ? c.auth : 'none' });
    var authWrap = h('div', { class: 'form-grid', 'data-cols': '2' });
    var authInputs = {};
    function authField(key, label, opts) {
      opts = opts || {};
      // H4c：编辑态密钥一律置空（placeholder 显示脱敏占位），提交空/哨兵=不修改（server 双保险）
      var val = (opts.secret && c) ? '' : (opts.value || '');
      var tf = window.AUI.textField({ value: val, placeholder: opts.secret ? (c ? '••••（' + t('dlg.api.secretHint') + '）' : opts.ph) : opts.ph, type: opts.secret ? 'password' : 'text' });
      authInputs[key] = tf.input;
      return window.AUI.field({ label: label, required: opts.required, hint: opts.hint }, tf.root).root;
    }
    function fillAuth() {
      authWrap.innerHTML = ''; authInputs = {};
      var a = authSel.select.value, cfg = (c && c.auth === a) ? (c.auth_cfg || c.authCfg || {}) : {};
      var secretHint = c ? t('dlg.api.secretHint') : null;
      if (a === 'bearer') authWrap.appendChild(authField('token', t('dlg.api.token'), { secret: true, required: !c, value: cfg.token, ph: 'Bearer Token', hint: secretHint }));
      else if (a === 'apikey') {
        authWrap.appendChild(authField('keyName', t('dlg.api.keyName'), { value: cfg.keyName || 'X-API-Key', required: true }));
        authWrap.appendChild(authField('keyValue', t('dlg.api.keyValue'), { secret: true, required: !c, value: cfg.keyValue, hint: secretHint }));
        var inj = window.AUI.select({ options: [['header', t('dlg.api.injHeader')], ['query', t('dlg.api.injQuery')]], value: cfg.inject || 'header' });
        authInputs.inject = inj.select;
        authWrap.appendChild(window.AUI.field({ label: t('dlg.api.injPos') }, inj.root).root);
      } else if (a === 'basic') {
        authWrap.appendChild(authField('username', t('dlg.api.username'), { value: cfg.username, required: !c }));
        authWrap.appendChild(authField('password', t('dlg.api.password'), { secret: true, required: !c, value: cfg.password, hint: secretHint }));
      } else if (a === 'oauth2') {
        authWrap.appendChild(authField('tokenUrl', t('dlg.api.tokenUrl'), { value: cfg.tokenUrl, required: true, ph: 'https://…/oauth/token' }));
        authWrap.appendChild(authField('clientId', t('dlg.api.clientId'), { value: cfg.clientId, required: true }));
        authWrap.appendChild(authField('clientSecret', t('dlg.api.clientSecret'), { secret: true, required: !c, value: cfg.clientSecret, hint: secretHint }));
        authWrap.appendChild(authField('scope', 'Scope', { value: cfg.scope, ph: 'approval.read' }));
      }
      authWrap.style.display = a === 'none' ? 'none' : '';
    }
    authSel.select.addEventListener('change', fillAuth); fillAuth();
    var st = (window.DASH && window.DASH.settings) || {};
    var timeoutTf = window.AUI.textField({ value: c ? (c.timeout || c.timeout_ms) : st.apiTimeout || 10000, type: 'number', min: 1000, max: 120000 });
    var retrySel = window.AUI.select({ options: [0, 1, 2, 3, 4, 5].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: c ? c.retries : (st.apiRetries != null ? st.apiRetries : 2) });
    var stratSel = window.AUI.select({ options: [['fixed', t('strat.fixed')], ['exp', t('strat.exp')]], value: c ? c.strategy : (st.apiStrategy || 'exp') });
    var timeoutF = window.AUI.field({ label: t('dlg.api.timeout'), hint: t('dlg.api.timeoutHint') }, timeoutTf.root);
    // v0.3.0 §15.1：配额分组
    var qf = quotaFields(c);
    window.AUI.dialog({
      title: c ? t('dlg.api.editTitle', { name: c.name }) : t('dlg.api.newTitle'),
      desc: c ? null : t('dlg.api.newDesc'),
      body: h('div', { class: 'form-grid' },
        nameF.root, urlF.root, window.AUI.field({ label: t('dlg.api.desc') }, descTf.root).root,
        window.AUI.sectionTitle(t('dlg.api.authTitle')), window.AUI.field({ label: t('dlg.api.authType') }, authSel.root).root, authWrap,
        window.AUI.sectionTitle(t('dlg.api.policyTitle')),
        h('div', { class: 'form-grid', 'data-cols': '2' }, timeoutF.root,
          window.AUI.field({ label: t('dlg.api.retries'), hint: t('dlg.api.retriesHint') }, retrySel.root).root,
          window.AUI.field({ label: t('dlg.api.strategy') }, stratSel.root).root),
        window.AUI.sectionTitle(t('dlg.api.quotaTitle')), qf.root),
      buttons: [
        { label: t('common.cancel') },
        { label: c ? t('common.save') : t('dlg.api.create'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.apiName')); okAll = false; } else nameF.setError(null);
          var url = urlInput.value.trim();
          if (!/^https?:\/\/.+/.test(url)) { urlF.setError(t('err.apiUrl')); okAll = false; } else urlF.setError(null);
          var timeout = Number(timeoutTf.input.value);
          if (!(timeout >= 1000 && timeout <= 120000)) { timeoutF.setError(t('err.apiTimeout')); okAll = false; } else timeoutF.setError(null);
          if (!okAll) return;
          var cfg = {};
          Object.keys(authInputs).forEach(function (k) { cfg[k] = authInputs[k].value.trim(); });
          var args = { org_id: window.CTX().org, name: nameInput.value.trim(), base_url: url, desc: descTf.input.value.trim(),
            auth: authSel.select.value, auth_cfg: cfg, timeout: timeout, retries: Number(retrySel.select.value), strategy: stratSel.select.value,
            quota_enabled: qf.value().quota_enabled, quota_limit: qf.value().quota_limit, quota_window: qf.value().quota_window };
          var p = c ? execTool('api_update', Object.assign({ id: c.id }, args)) : execTool('api_create', args);
          p.then(function (r) {
            if (!r.ok) {
              if (r.error.code === 'duplicate') nameF.setError(r.error.message);
              else window.AUI.toast(r.error.message, 'danger');
              return;
            }
            window.AUI.toast(c ? t('toast.apiSaved') : t('toast.apiCreated'), 'success');
            d.close(); window.APP.refreshMirror().then(function(){ window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); }); });
          });
        } }
      ]
    });
  }

  function mcpForm(c, rerender) {
    var nameF = window.AUI.field({ label: t('dlg.mcp.name'), required: true }, window.AUI.textField({ value: c ? c.name : '', placeholder: t('dlg.mcp.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var descTf = window.AUI.textField({ value: c ? c.desc : '', placeholder: t('dlg.api.descPh') });
    var transSel = window.AUI.select({ options: Object.keys(TRANS_KEY).map(function (k) { return [k, t(TRANS_KEY[k])]; }), value: c ? c.transport : 'stdio' });
    var cmdTf = window.AUI.textField({ value: c ? c.command : '', placeholder: 'npx / uvx / node …' });
    var argsTf = window.AUI.textField({ value: c ? (c.args || []).join(' ') : '', placeholder: '-y @modelcontextprotocol/server-filesystem /data' });
    var workdirTf = window.AUI.textField({ value: c ? c.workdir : '', placeholder: '/opt/uap' });
    var urlF = window.AUI.field({ label: t('dlg.mcp.url'), required: true }, window.AUI.textField({ value: c ? c.url : '', placeholder: 'https://kb.example.com/mcp' }).root);
    var urlInput = urlF.root.querySelector('input');
    var cmdF = window.AUI.field({ label: t('dlg.mcp.command'), required: true }, cmdTf.root);
    var headers = window.RUN.kvEditor({ cols: 3, addLabel: t('dlg.mcp.addHeader'), fields: [{ key: 'k', ph: t('dlg.mcp.headerName') }, { key: 'v', ph: t('dlg.mcp.headerVal') }],
      rows: (c ? c.headers || [] : []).map(function (x) { return { k: Array.isArray(x) ? x[0] : x.k, v: Array.isArray(x) ? x[1] : x.v }; }) });
    var env = window.RUN.kvEditor({ cols: 4, grid: 'minmax(0,1fr) minmax(0,1.4fr) 88px 32px', addLabel: t('dlg.mcp.addEnv'),
      fields: [{ key: 'k', ph: t('dlg.mcp.envName') }, { key: 'v', ph: t('dlg.mcp.envVal') }, { key: 'secret', type: 'select', options: [['0', t('dlg.mcp.envPlain')], ['1', t('dlg.mcp.envSecret')]], def: '0' }],
      rows: (c ? c.env || [] : []).map(function (e) { return { k: e.k, v: e.secret ? '' : e.v, secret: e.secret ? '1' : '0' }; }) }); // H4c：secret 值留空，占位由字段提示
    var stdioWrap = h('div', { class: 'form-grid' }, cmdF.root,
      window.AUI.field({ label: t('dlg.mcp.args'), hint: t('dlg.mcp.argsHint') }, argsTf.root).root,
      window.AUI.field({ label: t('dlg.mcp.workdir') }, workdirTf.root).root);
    var httpWrap = h('div', { class: 'form-grid' }, urlF.root, window.AUI.field({ label: t('dlg.mcp.headers') }, headers.root).root);
    function syncTrans() {
      var ty = transSel.select.value;
      stdioWrap.style.display = ty === 'stdio' ? '' : 'none';
      httpWrap.style.display = ty === 'stdio' ? 'none' : '';
    }
    transSel.select.addEventListener('change', syncTrans); syncTrans();
    // v0.3.0 §15.1：配额分组（P3 与 P2 同款）
    var qf = quotaFields(c);
    window.AUI.dialog({
      title: c ? t('dlg.mcp.editTitle', { name: c.name }) : t('dlg.mcp.newTitle'),
      desc: c ? null : t('dlg.mcp.newDesc'),
      body: h('div', { class: 'form-grid' },
        nameF.root, window.AUI.field({ label: t('dlg.api.desc') }, descTf.root).root,
        window.AUI.sectionTitle(t('dlg.mcp.transTitle')), window.AUI.field({ label: t('dlg.mcp.trans') }, transSel.root).root,
        stdioWrap, httpWrap,
        window.AUI.sectionTitle(t('dlg.mcp.envTitle')), window.AUI.field({ label: 'env', hint: t('dlg.mcp.envHint') }, env.root).root,
        window.AUI.sectionTitle(t('dlg.api.quotaTitle')), qf.root),
      buttons: [
        { label: t('common.cancel') },
        { label: c ? t('common.save') : t('dlg.api.create'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.apiName')); okAll = false; } else nameF.setError(null);
          var ty = transSel.select.value;
          if (ty === 'stdio' && !cmdTf.input.value.trim()) { cmdF.setError(t('err.mcpCmd')); okAll = false; } else cmdF.setError(null);
          if (ty !== 'stdio' && !/^https?:\/\/.+/.test(urlInput.value.trim())) { urlF.setError(t('err.apiUrl')); okAll = false; } else urlF.setError(null);
          if (!okAll) return;
          var envVal = env.value().map(function (e) { return { k: e.k, v: e.v, secret: e.secret === '1' }; }).filter(function (e) { return e.k; });
          var args = { org_id: window.CTX().org, name: nameInput.value.trim(), desc: descTf.input.value.trim(), transport: ty,
            command: cmdTf.input.value.trim(), args: argsTf.input.value.trim() ? argsTf.input.value.trim().split(/\s+/) : [],
            workdir: workdirTf.input.value.trim(), url: urlInput.value.trim(),
            headers: headers.value().map(function (x) { return [x.k, x.v]; }), env: envVal,
            quota_enabled: qf.value().quota_enabled, quota_limit: qf.value().quota_limit, quota_window: qf.value().quota_window };
          var p = c ? execTool('mcp_update', Object.assign({ id: c.id }, args)) : execTool('mcp_create', args);
          p.then(function (r) {
            if (!r.ok) {
              if (r.error.code === 'duplicate') nameF.setError(r.error.message);
              else window.AUI.toast(r.error.message, 'danger');
              return;
            }
            window.AUI.toast(c ? t('toast.apiSaved') : t('toast.mcpCreated'), 'success');
            d.close(); window.APP.refreshMirror().then(function(){ window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); }); });
          });
        } }
      ]
    });
  }

  /* ---------- 删除连接器 ---------- */
  function deleteConnector(c, isApi, rerender) {
    if (c.enabled) { window.AUI.toast(t('toast.delEnabledFirst'), 'warning'); return; }
    var tasks = (window.DB.tasks || []).filter(function (x) { return x.connector_id === c.id; });
    var bound = tasks.filter(function (x) { return x.host_schedule_id; });
    window.AUI.confirm({
      title: t('dlg.delConnTitle', { name: c.name }),
      desc: t('dlg.delConnDesc', { eps: isApi ? (c.endpoints || 0) : (c.toolsChecked || 0),
        tasks: tasks.length, boundNote: bound.length ? t('dlg.delConnBound', { n: bound.length }) : '' }),
      confirmLabel: t('common.delete'), danger: true,
      onConfirm: function () {
        execTool(isApi ? 'api_delete' : 'mcp_delete', { org_id: window.CTX().org, id: c.id }).then(function (r) {
          if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
          window.AUI.toast(t('toast.connDeleted', { eps: isApi ? r.endpoints_deleted : r.tool_mappings_deleted, tasks: r.tasks_deleted,
            orphan: r.orphan_schedules.length ? ' · ' + t('toast.orphan', { list: r.orphan_schedules.join(', ') }) : '' }), 'success');
          window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
        });
      }
    });
  }

  /* ---------- 启停开关 ---------- */
  function enableSwitch(c, isApi, rerender) {
    return window.AUI.switch({
      checked: c.enabled, size: 'sm', ariaLabel: t('common.enable') + ' ' + c.name,
      onChange: function (on) {
        function apply() {
          execTool(isApi ? 'api_update' : 'mcp_update', { org_id: window.CTX().org, id: c.id, enabled: on }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); rerender(); return; }
            window.AUI.toast(on ? t('toast.connOn', { name: c.name }) : t('toast.connOff', { name: c.name }), on ? 'success' : 'warning');
            window.APP.refreshMirror().then(function(){ rerender(); window.APP.refreshBadges(); });
          });
        }
        if (on && (!c.last_test || !c.last_test.ok)) {
          rerender();
          window.AUI.confirm({
            title: t('dlg.enableNoTestTitle'),
            desc: t('dlg.enableNoTestDesc', { name: c.name, last: c.last_test ? t('dlg.enableLastFail', { cat: c.last_test.category }) : t('dlg.enableNever') }),
            confirmLabel: t('dlg.enableAnyway'),
            onConfirm: function () { apply(); }
          });
        } else apply();
      }
    }).root;
  }

  /* ---------- 详情抽屉（异步详情） ---------- */
  function connectorDrawer(c, isApi, rerender) {
    var infoTool = isApi ? 'api_info' : 'mcp_info';
    var drawer;
    function refresh() { drawer.close(); connectorDrawer(findConnector(c.id) ? findConnector(c.id).c : c, isApi, rerender); }
    execTool(infoTool, { org_id: window.CTX().org, id: c.id }).then(function (info) {
      if (!info.ok) { window.AUI.toast(info.error.message, 'danger'); return; }
      var detail = info.connector;
      var endpoints = info.endpoints || [];
      var tools = info.tools || [];
      var openTk = (window.DB.tickets || []).filter(function (x) { return x.connector_id === c.id && (x.status === 'pending' || x.status === 'processing'); });
      var tc = todayCountOf(c.id);
      var kvItems = [
        ['ID', h('span', { class: 'mono', text: c.id })],
        ['org', h('span', { text: window.orgDisplayName(c.orgId || window.CTX().org) })],
        [t('common.type'), window.AUI.badge(isApi ? 'API' : 'MCP', isApi ? 'info' : 'purple')],
        [t('common.state'), c.enabled ? window.AUI.badge(t('common.state.enabled'), 'success', { dot: true }) : window.AUI.badge(t('common.state.disabled'), 'neutral', { dot: true })],
        isApi ? ['Base URL', h('span', { class: 'mono', text: detail.baseUrl })] : [t('p3.trans'), t(TRANS_KEY[detail.transport])],
        isApi ? [t('drawer.auth'), t(AUTH_KEY[detail.auth])] : (detail.transport === 'stdio' ? [t('drawer.command'), h('span', { class: 'mono', text: detail.command + ' ' + (detail.args || []).join(' ') })] : ['URL', h('span', { class: 'mono', text: detail.url })]),
        isApi ? [t('drawer.policy'), detail.timeout + 'ms · ' + t('drawer.retriesN', { n: detail.retries }) + ' · ' + t(detail.strategy === 'exp' ? 'strat.exp' : 'strat.fixed')] : [t('drawer.sessionTimeout'), (detail.sessionTimeout || 60) + 's'],
        [t('drawer.today'), t('drawer.todayVal', { n: window.AUI.fmt(tc), rate: tc ? ((function () { var hit = ((window.DASH && window.DASH.health) || []).filter(function (x) { return x.id === c.id; })[0]; return hit && hit.rate != null ? hit.rate : '—'; })()) : '—' })],
        [t('drawer.lastTest'), detail.lastTest ? (detail.lastTest.ok ? t('drawer.testOk', { cost: detail.lastTest.cost, time: window.AUI.hm(detail.lastTest.time) }) : t('drawer.testFail', { cat: detail.lastTest.category, time: window.AUI.hm(detail.lastTest.time) })) : t('drawer.neverTested')]
      ];
      var body = h('div', { style: 'display:grid;gap:14px' },
        openTk.length ? window.AUI.banner({ tone: 'danger', text: t('drawer.openExceptions', { n: openTk.length }), action: window.AUI.button(t('drawer.viewExceptions'), { size: 'sm', onClick: function () { window.APP.goto('exceptions', { open: openTk[0].id }); } }) }) : null,
        window.AUI.kv(kvItems),
        detail.lastTest && !detail.lastTest.ok ? window.AUI.result('danger', detail.lastTest.category, detail.lastTest.msg) : null);

      if (isApi) {
        var epTable = endpoints.length ? window.AUI.table({
          columns: [
            { label: t('drawer.epCol'), render: function (i) { return h('div', { class: 'cell-main' }, h('span', { class: 'cell-title', text: i.name }), h('span', { class: 'cell-sub mono', text: i.method + ' ' + i.path })); } },
            { label: t('drawer.writeCol'), render: function (i) { return i.table ? h('span', { class: 'mono', text: i.table + ' · ' + i.mode }) : '—'; } },
            { label: '', width: '40px', render: function (i) {
              return window.AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('task.edit'), onClick: function () { endpointDialog(detail, i, refresh); } });
            } }
          ], rows: endpoints
        }) : window.AUI.empty({ title: t('drawer.noEndpoints'), bare: true });
        body.appendChild(h('div', { style: 'display:grid;gap:8px' },
          h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
            window.AUI.sectionTitle(t('drawer.endpoints', { n: endpoints.length })),
            window.AUI.button(t('drawer.addEndpoint'), { icon: 'plus', variant: 'ghost', onClick: function () { endpointDialog(detail, null, refresh); } })),
          epTable));
      } else {
        var refreshToolsBtn = window.AUI.button(t('drawer.refreshTools'), { icon: 'refresh', variant: 'ghost', onClick: function () {
          execTool('mcp_tools_refresh', { org_id: window.CTX().org, id: c.id }).then(function (r) {
            if (!r.ok) { window.AUI.toast(r.error.message, 'warning'); return; }
            window.AUI.toast(t('toast.toolsFound', { n: r.total, time: window.AUI.hm(r.discovered_at) }), 'success');
            refresh();
          });
        } });
        var toolRows = tools.map(function (x) {
          return h('div', { class: 'rowlist__row', style: 'cursor:default' },
            h('span', { style: 'flex:none;display:inline-flex' }, (function () {
              var sw = window.AUI.switch({ checked: x.checked, size: 'sm', ariaLabel: t('dlg.tool.check') + ' ' + x.name, onChange: function (on) {
                execTool('mcp_tool_map', { org_id: window.CTX().org, id: c.id, tool: x.name, checked: on }).then(function (r) {
                  if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                  window.AUI.toast(t('toast.toolChecked', { name: x.name, state: on ? t('toast.checkedOn') : t('toast.checkedOff') }), 'success');
                  rerender();
                });
              } });
              return sw.root;
            })()),
            h('span', { class: 'rowlist__main' },
              h('span', { class: 'rowlist__title mono', style: x.mapping === 'invalid' ? 'color:var(--aui-danger)' : null, text: x.name }),
              h('span', { class: 'rowlist__sub', text: x.desc })),
            h('span', { class: 'rowlist__meta' },
              x.mapping === 'configured' ? window.AUI.badge(t('p3.mapped'), 'success', { size: 'sm' }) : (x.mapping === 'invalid' ? window.AUI.badge(t('p3.invalid'), 'danger', { size: 'sm' }) : window.AUI.badge(t('p3.unmapped'), 'neutral', { size: 'sm' })),
              window.AUI.button(t('p3.mapBtn'), { variant: 'ghost', onClick: function () { toolDialog(detail, x, refresh); } })));
        });
        body.appendChild(h('div', { style: 'display:grid;gap:8px' },
          h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
            window.AUI.sectionTitle(t('drawer.tools', { on: tools.filter(function (x) { return x.checked; }).length, total: tools.length })), refreshToolsBtn),
          tools.length ? h('div', { class: 'rowlist' }, toolRows) : window.AUI.empty({ title: t('drawer.noTools'), text: t('drawer.noToolsHint'), bare: true })));
      }

      var testBtn = window.AUI.button(t('common.test'), { icon: 'zap', onClick: function () { testAction(detail, isApi, testBtn, refresh); } });
      drawer = window.AUI.drawer({
        title: c.name, subtitle: c.desc, body: body,
        footer: h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
          testBtn,
          window.AUI.button(t('common.trial'), { icon: 'play', onClick: function () { trialDialog(detail, isApi, rerender); } }),
          window.AUI.button(t('common.edit'), { icon: 'edit', onClick: function () { (isApi ? apiForm : mcpForm)(Object.assign({}, detail, { endpoints: undefined, tools: undefined }), function () { rerender(); refresh(); }); } }),
          window.AUI.button(t('common.viewLogs'), { icon: 'logs', variant: 'ghost', onClick: function () { window.APP.goto('logs', { connector: c.id }); } }))
      });
    });
    return { close: function () { if (drawer) drawer.close(); } };
  }

  /* ---------- 主渲染 ---------- */
  function renderConnectors(kind, payload) {
    var isApi = kind === 'API';
    var state = { tab: (payload && payload.tab) || 'connectors', kw: '', status: '', extra: '' };
    var mount = h('div');
    function draw() {
      mount.innerHTML = '';
      mount.appendChild(build());
    }
    function build() {
      var org = window.CTX().org;
      var list = ((isApi ? window.DB && window.DB.api : window.DB && window.DB.mcp) || []).slice(); // R6：DB 镜像未初始化（如桌面态首屏 403）时降级空列表，不抛 Uncaught
      var taskCount = (window.DB.tasks || []).filter(function (x) { return x.kind === kind; }).length;
      var seg = window.AUI.seg({
        items: [{ key: 'connectors', label: t('p2.tab.connectors'), count: list.length }, { key: 'tasks', label: t('p2.tab.tasks'), count: taskCount }],
        active: state.tab, onChange: function (k) { state.tab = k; draw(); }
      });
      var body;
      if (state.tab === 'tasks') {
        body = tasksTab(kind, draw);
      } else {
        var kwTimer = null;
        var kwTf = window.AUI.textField({ placeholder: t('p2.searchPh'), value: state.kw, onInput: function (v) {
          state.kw = v;
          // L10：关键词搜索 300ms 防抖
          if (kwTimer) clearTimeout(kwTimer);
          kwTimer = setTimeout(drawTable, 300);
        } });
        var statusSel = window.AUI.select({ options: [['', t('common.allStates')], ['on', t('common.state.enabled')], ['off', t('common.state.disabled')]], value: state.status, onChange: function (v) { state.status = v; drawTable(); } });
        var extraSel = isApi
          ? window.AUI.select({ options: [['', t('p2.allAuth')]].concat(Object.keys(AUTH_KEY).map(function (k) { return [k, t(AUTH_KEY[k])]; })), value: state.extra, onChange: function (v) { state.extra = v; drawTable(); } })
          : window.AUI.select({ options: [['', t('p3.allTrans')]].concat(Object.keys(TRANS_KEY).map(function (k) { return [k, t(TRANS_KEY[k])]; })), value: state.extra, onChange: function (v) { state.extra = v; drawTable(); } });
        var newBtn = window.AUI.button(t(isApi ? 'p2.newBtn' : 'p3.newBtn'), { variant: 'primary', icon: 'plus', onClick: function () { (isApi ? apiForm : mcpForm)(null, draw); } });
        var tableWrap = h('div');
        function filtered() {
          return list.filter(function (c) {
            var kw = state.kw.toLowerCase();
            if (kw && (c.name + c.desc + (c.baseUrl || c.url || c.command || '')).toLowerCase().indexOf(kw) < 0) return false;
            if (state.status === 'on' && !c.enabled) return false;
            if (state.status === 'off' && c.enabled) return false;
            if (state.extra && (isApi ? c.auth : c.transport) !== state.extra) return false;
            return true;
          });
        }
        function drawTable() {
          var rows = filtered();
          tableWrap.innerHTML = '';
          if (!rows.length) {
            tableWrap.appendChild(window.AUI.empty({ title: t('p2.emptyTitle'), text: t('p2.emptyText', { kind: kind }), action: newBtn }));
            return;
          }
          tableWrap.appendChild(window.AUI.table({
            columns: [
              { label: t('p2.col.conn'), render: function (c) {
                return h('div', { class: 'cell-main' },
                  h('span', { class: 'cell-title', text: c.name }),
                  h('span', { class: 'cell-sub', text: c.desc }));
              } },
              { label: isApi ? t('p2.col.auth') : t('p2.col.trans'), render: function (c) { return window.AUI.badge(t(isApi ? AUTH_KEY[c.auth] : TRANS_KEY[c.transport]), 'neutral', { size: 'sm' }); } },
              { label: isApi ? 'Base URL' : t('p2.col.addr'), class: 'mono', render: function (c) {
                var s = isApi ? c.baseUrl : (c.transport === 'stdio' ? c.command + ' ' + (c.args || []).join(' ') : c.url);
                return h('span', { class: 'cell-sub mono', style: 'max-width:220px;display:inline-block;vertical-align:middle', title: s, text: s });
              } },
              { label: isApi ? t('p2.col.endpoints') : t('p2.col.tools'), class: 'num', render: function (c) {
                return isApi ? String(c.endpoints || 0) : (c.toolsChecked || 0) + ' / ' + (c.toolsTotal || 0);
              } },
              { label: t('p2.col.today'), class: 'num', render: function (c) { return window.AUI.fmt(todayCountOf(c.id)); } },
              { label: t('p2.col.lastTest'), render: function (c) {
                var lt = c.last_test;
                if (!lt) return window.AUI.badge(t('p2.neverTested'), 'neutral', { size: 'sm' });
                return lt.ok ? window.AUI.badge(t('p2.testOk', { cost: lt.cost }), 'success', { size: 'sm' }) : window.AUI.badge(lt.category, 'danger', { size: 'sm' });
              } },
              { label: t('common.enable'), width: '56px', render: function (c) { return enableSwitch(c, isApi, draw); } },
              { label: t('p2.col.ops'), width: '118px', render: function (c) {
                var tb = window.AUI.button('', { icon: 'zap', iconOnly: true, variant: 'ghost', title: t('common.test'), onClick: function () { testAction(c, isApi, tb, draw); } });
                return h('div', { class: 'cell-ops' }, tb,
                  window.AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('common.edit'), onClick: function () { (isApi ? apiForm : mcpForm)(c, draw); } }),
                  window.AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('common.delete'), onClick: function () { deleteConnector(c, isApi, draw); } }));
              } }
            ],
            rows: rows,
            onRowClick: function (c) { connectorDrawer(c, isApi, draw); }
          }));
        }
        drawTable();
        var enabledN = list.filter(function (c) { return c.enabled; }).length;
        var todayN = list.reduce(function (acc, c) { return acc + todayCountOf(c.id); }, 0);
        body = h('div', { style: 'display:grid;gap:12px' },
          window.AUI.filterBar([
            { label: t('p2.f.keyword'), control: kwTf.root, span: 2 },
            { label: t('p2.f.status'), control: statusSel.root },
            { label: isApi ? t('p2.f.auth') : t('p3.f.trans'), control: extraSel.root }
          ], newBtn),
          window.AUI.panel({
            title: t(isApi ? 'p2.panelTitle' : 'p3.panelTitle', { kind: kind }), subtitle: t(isApi ? 'p2.panelSub' : 'p3.panelSub'),
            body: tableWrap,
            footer: h('span', {}, t('p2.foot', { total: list.length, on: enabledN, today: window.AUI.fmt(todayN) }))
          }));
      }
      return window.AUI.shell({
        title: t(isApi ? 'p2.title' : 'p3.title'),
        subtitle: t(isApi ? 'p2.subtitle' : 'p3.subtitle'),
        actions: seg.root,
        body: body,
        footer: h('span', { text: t(isApi ? 'p2.flow' : 'p3.flow') })
      });
    }
    draw();
    if (payload && payload.open) {
      var f = findConnector(payload.open);
      if (f) connectorDrawer(f.c, isApi, draw);
    }
    return mount;
  }

  window.VIEWS.api = { label: function () { return t('nav.api'); }, icon: 'api', render: function (m, p) { return renderConnectors('API', p); } };
  window.VIEWS.mcp = { label: function () { return t('nav.mcp'); }, icon: 'mcp', render: function (m, p) { return renderConnectors('MCP', p); } };
})();