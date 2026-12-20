/* ============================================================
   P2 API 配置 / P3 MCP 配置 — 连接器 CRUD / 端点与工具映射 /
   连接测试 / 试调用（call_start + 轮询）/ 采集任务与宿主定时绑定
   v2.1：数据按当前组织过滤 · 全键 i18n · 时间显示随所选时区
   ============================================================ */
(function () {
  'use strict';
  var h = AUI.h;
  window.VIEWS = window.VIEWS || {};
  var RUN = window.RUN = {};
  function t(k, p) { return window.t(k, p); }

  var AUTH_KEY = { none: 'common.auth.none', bearer: 'common.auth.bearer', apikey: 'common.auth.apikey', basic: 'common.auth.basic', oauth2: 'common.auth.oauth2' };
  var TRANS_KEY = { stdio: 'p3.trans.stdio', sse: 'p3.trans.sse', http: 'p3.trans.http' };

  /* ---------- 通用行编辑器（参数 / 映射 / env / headers） ---------- */
  RUN.kvEditor = function (opts) {
    var wrap = h('div', { class: 'kvrows' });
    function addRow(data) {
      data = data || {};
      var row = h('div', { class: 'kvrows__row', 'data-cols': opts.cols, style: opts.grid || null });
      var inputs = {};
      opts.fields.forEach(function (f) {
        if (f.type === 'select') {
          var ctl = AUI.select({ options: f.options, value: data[f.key] != null ? String(data[f.key]) : f.def, size: 'sm',
            onChange: opts.onRow ? function (v) { opts.onRow(inputs, v, f.key); } : null });
          inputs[f.key] = ctl.select;
          row.appendChild(ctl.root);
        } else {
          var tf = AUI.textField({ value: data[f.key], placeholder: f.ph, type: f.type === 'password' ? 'password' : 'text', size: 'sm' });
          inputs[f.key] = tf.input;
          row.appendChild(tf.root);
        }
      });
      var del = AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('common.delRow'), onClick: function () { row.remove(); } });
      del.classList.add('kvrows__del');
      row.appendChild(del);
      row._inputs = inputs;
      wrap.appendChild(row);
      if (opts.onRow) opts.fields.forEach(function (f) { if (f.type === 'select') opts.onRow(inputs, inputs[f.key].value, f.key); });
    }
    (opts.rows || []).forEach(addRow);
    var root = h('div', { style: 'display:grid;gap:6px' }, wrap,
      h('div', {}, AUI.button(opts.addLabel || t('common.addRow'), { icon: 'plus', variant: 'ghost', onClick: function () { addRow(); } })));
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

  RUN.mapEditor = function (rows) {
    var ed = RUN.kvEditor({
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
    var ed = RUN.kvEditor({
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
        return { name: o.name, pos: o.pos, type: o.type, def: o.def, required: old ? old.required : false };
      });
    } };
  }

  function paramMapEditor(rows) {
    return RUN.kvEditor({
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

  /* ---------- 写入配置块（端点 / 工具共用） ---------- */
  function writeConfig(init) {
    init = init || {};
    var rootTf = AUI.textField({ value: init.root, placeholder: t('dlg.write.rootPh') });
    var tableSel = AUI.select({
      options: [['', t('dlg.write.noTable')]].concat(TABLES.map(function (tb) { return [tb.name, tb.label]; })),
      value: init.table || ''
    });
    var modeSel = AUI.select({ options: [['insert', t('dlg.write.insert')], ['upsert', t('dlg.write.upsert')]], value: init.mode || 'insert' });
    var keyTf = AUI.textField({ value: init.matchKey, placeholder: 'order_no' });
    var keyField = AUI.field({ label: t('dlg.write.matchKey'), hint: t('dlg.write.matchKeyHint') }, keyTf.root);
    function syncMode() { keyField.root.style.display = modeSel.select.value === 'upsert' ? '' : 'none'; }
    modeSel.select.addEventListener('change', syncMode);
    syncMode();
    var maps = RUN.mapEditor(init.mappings);
    var root = h('div', { class: 'form-section' },
      AUI.sectionTitle(t('dlg.write.title')),
      h('div', { class: 'form-grid', 'data-cols': '2' },
        AUI.field({ label: t('dlg.write.root'), hint: t('dlg.write.rootHint') }, rootTf.root).root,
        AUI.field({ label: t('dlg.write.table') }, tableSel.root).root,
        AUI.field({ label: t('dlg.write.mode') }, modeSel.root).root,
        keyField.root),
      AUI.field({ label: t('dlg.write.maps'), hint: t('dlg.write.mapsHint') }, maps.root).root);
    return { root: root, value: function () {
      return { root: rootTf.input.value.trim(), table: tableSel.select.value, mode: modeSel.select.value,
        matchKey: modeSel.select.value === 'upsert' ? keyTf.input.value.trim() : '', mappings: maps.value() };
    } };
  }

  /* ---------- 试调用 / 重试：进度 + 结果 ---------- */
  RUN.resultNodes = function (res) {
    var nodes = [];
    if (res.status === 'completed') {
      nodes.push(AUI.result('success', t('run.done'),
        t('run.doneSub', { dur: AUI.fmt(res.duration_ms),
          write: res.dry_run ? t('run.dryNoWrite') : (res.rows_written != null ? t('run.wrote', { n: res.rows_written, table: res.table }) : t('run.noTable')) }),
        null));
    } else if (res.status === 'rejected') {
      nodes.push(AUI.result('warning', t('run.rejected'), res.error ? res.error.message : t('run.rejectedSub')));
    } else {
      nodes.push(AUI.result('danger', t('run.failed', { code: res.error && res.error.code ? ' · ' + res.error.code : '' }),
        res.error ? res.error.message : t('run.unknown')));
    }
    var links = h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px' });
    if (res.log_id) links.appendChild(AUI.button(t('run.viewLog', { id: res.log_id }), { icon: 'logs', onClick: function () { APP.goto('logs', { open: res.log_id }); } }));
    if (res.ticket_id) links.appendChild(AUI.button(t('run.viewTicket', { id: res.ticket_id }), { icon: 'exceptions', onClick: function () { APP.goto('exceptions', { open: res.ticket_id }); } }));
    if (links.children.length) nodes.push(links);
    return nodes;
  };

  RUN.runDialog = function (opts) {
    var prog = AUI.progress();
    var body = h('div', { style: 'display:grid;gap:12px' },
      opts.intro ? h('p', { class: 'muted', style: 'margin:0;font-size:13px', text: opts.intro }) : null,
      prog.root);
    var stop = null;
    var dlg = AUI.dialog({
      title: opts.title, desc: opts.desc, size: 'sm', body: body,
      buttons: [{ label: t('common.cancel'), onClick: function (d) { d.close(); } }],
      onClose: function () { if (stop) stop(); }
    });
    stop = AUI.poll(opts.callId, {
      onProgress: function (res) { prog.update(res); },
      onDone: function (res) {
        prog.finish();
        body.innerHTML = '';
        RUN.resultNodes(res).forEach(function (n) { body.appendChild(n); });
        dlg.foot.innerHTML = '';
        (opts.extraButtons ? opts.extraButtons(res) : []).forEach(function (b) {
          dlg.foot.appendChild(AUI.button(b.label, { variant: b.variant || 'secondary', icon: b.icon, onClick: function () { b.onClick(dlg); } }));
        });
        dlg.foot.appendChild(AUI.button(t('common.close'), { onClick: function () { dlg.close(); } }));
        if (opts.onDone) opts.onDone(res);
        APP.refreshBadges();
      },
      onError: function (e) {
        body.innerHTML = '';
        body.appendChild(AUI.result('danger', t('run.pollFail'), e.message));
      }
    });
    return dlg;
  };

  /* ---------- 宿主定时绑定引导 ---------- */
  RUN.guideModal = function (task, after) {
    var req = execTool('task_update', { id: task.id }); // 取最新 host_schedule_request
    var payload = req.ok ? req.host_schedule_request : null;
    var tcl = AUI.tcl({
      name: 'schedule_create', icon: 'clock', open: true,
      summary: t('guide.summary'), statusText: t('guide.pending'),
      sections: [{ label: t('guide.args'), code: payload }]
    });
    var dlg = AUI.dialog({
      title: t('guide.title', { id: task.id }),
      desc: t('guide.desc'),
      body: h('div', { style: 'display:grid;gap:10px' }, tcl,
        h('p', { class: 'muted', style: 'margin:0;font-size:12px', text: t('guide.hint', { prompt: payload.prompt }) })),
      buttons: [
        { label: t('guide.copyReq'), icon: 'copy', onClick: function () { AUI.copy(JSON.stringify(payload, null, 2), t('guide.copied')); } },
        { label: t('guide.simulate'), variant: 'primary', icon: 'link', onClick: function (d) {
          var sid = 'SCH-' + Math.random().toString(16).slice(2, 6);
          var r = execTool('task_update', { id: task.id, host_schedule_id: sid });
          if (r.ok) { AUI.toast(t('guide.backfilled', { sid: sid }), 'success'); d.close(); if (after) after(); APP.refreshBadges(); }
          else AUI.toast(r.error.message, 'danger');
        } }
      ]
    });
    return dlg;
  };

  /* ---------- 调度表单块 ---------- */
  function scheduleFields(init) {
    init = init || { type: 'daily', time: '08:00:00' };
    var typeSel = AUI.select({ options: [['daily', t('sched.daily')], ['weekly', t('sched.weekly')], ['every', t('sched.every')], ['cron', 'Cron']], value: init.type });
    var timeTf = AUI.textField({ value: init.time || '08:00:00', placeholder: 'HH:MM:SS' });
    var secTf = AUI.textField({ value: init.seconds || 300, type: 'number', min: 30 });
    var exprTf = AUI.textField({ value: init.expr || '0 6 * * 1', placeholder: 'm h d M w' });
    var wdWrap = h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' });
    var wdChecks = [];
    var wdNames = [t('sched.mon'), t('sched.tue'), t('sched.wed'), t('sched.thu'), t('sched.fri'), t('sched.sat'), t('sched.sun')];
    wdNames.forEach(function (lb, i) {
      var cb = h('input', { type: 'checkbox', checked: (init.weekdays || [1, 3, 5]).indexOf(i + 1) >= 0, style: 'accent-color:var(--aui-info)' });
      wdChecks.push(cb);
      wdWrap.appendChild(h('label', { style: 'display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--aui-ink)' }, cb, lb));
    });
    var timeField = AUI.field({ label: t('sched.time') }, timeTf.root);
    var wdField = AUI.field({ label: t('sched.wd') }, wdWrap);
    var secField = AUI.field({ label: t('sched.sec'), hint: t('sched.secHint') }, secTf.root);
    var exprField = AUI.field({ label: 'Cron', hint: t('sched.cronHint') }, exprTf.root);
    function sync() {
      var ty = typeSel.select.value;
      timeField.root.style.display = (ty === 'daily' || ty === 'weekly') ? '' : 'none';
      wdField.root.style.display = ty === 'weekly' ? '' : 'none';
      secField.root.style.display = ty === 'every' ? '' : 'none';
      exprField.root.style.display = ty === 'cron' ? '' : 'none';
    }
    typeSel.select.addEventListener('change', sync); sync();
    var root = h('div', { class: 'form-grid', 'data-cols': '2' },
      AUI.field({ label: t('sched.type') }, typeSel.root).root,
      timeField.root, wdField.root, secField.root, exprField.root);
    return { root: root, value: function () {
      var ty = typeSel.select.value;
      if (ty === 'daily') return { type: ty, time: timeTf.input.value.trim() || '08:00:00' };
      if (ty === 'weekly') return { type: ty, time: timeTf.input.value.trim() || '08:00:00',
        weekdays: wdChecks.map(function (c, i) { return c.checked ? i + 1 : 0; }).filter(Boolean) };
      if (ty === 'every') return { type: ty, seconds: Math.max(30, Number(secTf.input.value) || 300) };
      return { type: 'cron', expr: exprTf.input.value.trim() || '0 6 * * 1' };
    } };
  }
  function scheduleText(s) {
    if (s.type === 'daily') return t('sched.txtDaily', { time: s.time });
    if (s.type === 'weekly') return t('sched.txtWeekly', { days: (s.weekdays || []).map(function (d) { return [t('sched.mon'), t('sched.tue'), t('sched.wed'), t('sched.thu'), t('sched.fri'), t('sched.sat'), t('sched.sun')][d - 1]; }).join('/'), time: s.time });
    if (s.type === 'every') return t('sched.txtEvery', { n: s.seconds });
    return t('sched.txtCron', { expr: s.expr });
  }
  RUN.scheduleText = scheduleText;

  /* ---------- 采集任务子页（API / MCP 共用） ---------- */
  function tasksTab(kind, rerender) {
    var res = execTool('task_list', { kind: kind });
    var items = res.items;
    var newBtn = AUI.button(t('task.new'), { variant: 'primary', icon: 'plus', onClick: function () { taskDialog(kind, null, rerender); } });
    var table = items.length ? AUI.table({
      columns: [
        { label: t('task.col.name'), render: function (x) { return h('div', { class: 'cell-main' }, h('span', { class: 'cell-title', text: x.name }), h('span', { class: 'cell-sub mono', text: x.task_id + ' → ' + x.target_name })); } },
        { label: t('task.col.conn'), render: function (x) { return x.connector; } },
        { label: t('task.col.sched'), render: function (x) { return h('span', { class: 'num', text: scheduleText(x.schedule) }); } },
        { label: t('task.col.host'), render: function (x) {
          return x.host_schedule_id ? AUI.badge(x.host_schedule_id, 'success', { size: 'sm' })
            : (x.enabled ? AUI.badge(t('task.unbound'), 'warning', { dot: true, size: 'sm' }) : AUI.badge(t('task.unbound'), 'neutral', { size: 'sm' }));
        } },
        { label: t('task.col.lastRun'), class: 'num', render: function (x) {
          return x.last_run ? h('span', {}, h('span', { title: AUI.full(x.last_run) + '（' + AUI.tzName() + '）', text: AUI.full(x.last_run) }), ' ',
            x.last_ok ? AUI.badge(t('common.st.success'), 'success', { size: 'sm' }) : AUI.badge(t('common.st.fail'), 'danger', { size: 'sm' })) : '—';
        } },
        { label: t('common.enable'), width: '56px', render: function (x) {
          var sw = AUI.switch({ checked: x.enabled, size: 'sm', ariaLabel: t('common.enable') + ' ' + x.name, onChange: function (on) {
            execTool('task_update', { id: x.task_id, enabled: on });
            AUI.toast(on ? (x.host_schedule_id ? t('toast.taskOn') : t('toast.taskOnUnbound')) : t('toast.taskOff'), on && !x.host_schedule_id ? 'warning' : 'success');
            rerender(); APP.refreshBadges();
          } });
          return sw.root;
        } },
        { label: t('task.col.ops'), width: '150px', render: function (x) {
          return h('div', { class: 'cell-ops' },
            AUI.button('', { icon: 'play', iconOnly: true, variant: 'ghost', title: t('task.runNow'), onClick: function () {
              var r = execTool('call_start', { task_id: x.task_id });
              if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
              RUN.runDialog({ title: t('task.runTitle', { name: x.name }), desc: t('task.runDesc', { cid: r.call_id }), callId: r.call_id, onDone: rerender });
            } }),
            !x.host_schedule_id ? AUI.button(t('task.bind'), { variant: 'ghost', onClick: function () { RUN.guideModal(findTask(x.task_id), rerender); } }) : null,
            AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('task.edit'), onClick: function () { taskDialog(kind, findTask(x.task_id), rerender); } }),
            AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('task.del'), onClick: function () {
              AUI.confirm({
                title: t('task.delTitle', { id: x.task_id }),
                desc: x.host_schedule_id ? t('task.delDescBound', { sid: x.host_schedule_id }) : t('task.delDescFree'),
                confirmLabel: t('common.delete'), danger: true,
                onConfirm: function () {
                  var r = execTool('task_delete', { id: x.task_id });
                  AUI.toast(r.ok ? (x.host_schedule_id ? t('toast.taskDelBound', { sid: x.host_schedule_id }) : t('toast.taskDel')) : r.error.message, r.ok ? 'success' : 'danger');
                  rerender(); APP.refreshBadges();
                }
              });
            } }));
        } }
      ],
      rows: items
    }) : AUI.empty({ title: t('task.emptyTitle', { kind: kind }), text: t('task.emptyText'), action: newBtn });
    return AUI.panel({
      title: t('task.title', { kind: kind }), subtitle: t('task.sub'),
      actions: newBtn, body: table,
      footer: h('span', {}, t('task.foot', { total: res.total, unbound: res.unbound_enabled }))
    });
  }

  function taskDialog(kind, task, rerender) {
    var org = CTX().org;
    var pool = (kind === 'API' ? DB.api : DB.mcp).filter(function (c) { return (c.orgId || 'org_default') === org && c.enabled; });
    var nameF = AUI.field({ label: t('task.f.name'), required: true }, AUI.textField({ value: task ? task.name : '', placeholder: t('task.f.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var connSel = AUI.select({ options: pool.map(function (c) { return [c.id, c.name]; }), value: task ? task.connectorId : (pool[0] && pool[0].id) });
    var targetSel = AUI.select({ options: [] });
    function fillTargets() {
      var c = findConnector(connSel.select.value);
      targetSel.select.innerHTML = '';
      if (!c) return;
      var opts = kind === 'API'
        ? c.c.interfaces.filter(function (i) { return i.enabled; }).map(function (i) { return [i.id, i.name + ' · ' + i.method + ' ' + i.path]; })
        : c.c.tools.filter(function (x) { return x.checked && x.mapping !== 'invalid'; }).map(function (x) { return [x.name, x.name + ' · ' + x.desc]; });
      opts.forEach(function (o) { targetSel.select.appendChild(h('option', { value: o[0], text: o[1], selected: task && task.target === o[0] })); });
    }
    connSel.select.addEventListener('change', fillTargets); fillTargets();
    var sched = scheduleFields(task ? task.schedule : null);
    var dlg = AUI.dialog({
      title: task ? t('task.editTitle', { id: task.id }) : t('task.newTitle', { kind: kind }),
      desc: task ? null : t('task.newDesc'),
      body: h('div', { class: 'form-grid' }, nameF.root,
        h('div', { class: 'form-grid', 'data-cols': '2' },
          AUI.field({ label: t('task.f.conn'), required: true }, connSel.root).root,
          AUI.field({ label: kind === 'API' ? t('task.f.endpoint') : t('task.f.tool'), required: true }, targetSel.root).root),
        AUI.sectionTitle(t('sched.section', { tz: AUI.tzParts(Date.now()) ? 'Asia/Shanghai' : 'Asia/Shanghai' })), sched.root),
      buttons: [
        { label: t('common.cancel') },
        { label: task ? t('common.save') : t('task.create'), variant: 'primary', onClick: function (d) {
          if (!nameInput.value.trim()) { nameF.setError(t('err.taskName')); nameInput.focus(); return; }
          var args = { name: nameInput.value.trim(), connector_id: connSel.select.value, target: targetSel.select.value, schedule: sched.value() };
          var r = task ? execTool('task_update', { id: task.id, name: args.name, schedule: args.schedule }) : execTool('task_create', args);
          if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
          d.close(); rerender(); APP.refreshBadges();
          if (!task) { AUI.toast(t('toast.taskCreated'), 'success'); RUN.guideModal(findTask(r.task.task_id), rerender); }
          else AUI.toast(t('toast.saved'), 'success');
        } }
      ]
    });
  }

  /* ---------- 连接测试 ---------- */
  function testAction(c, isApi, btn, after) {
    AUI.setLoading(btn, true);
    var timer = setTimeout(function () {
      var r = execTool(isApi ? 'api_test' : 'mcp_test', { id: c.id });
      AUI.setLoading(btn, false);
      if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
      var x = r.result;
      if (x.ok) {
        AUI.toast(t('toast.testOk', { cost: x.cost, extra: x.server ? ' · ' + x.server + ' · ' + t('p3.protocol', { v: x.protocol }) : '' }), 'success');
      } else {
        AUI.dialog({
          title: t('toast.testFailTitle', { name: c.name }), size: 'sm',
          body: h('div', { style: 'display:grid;gap:10px' },
            AUI.result('danger', t('test.cat', { cat: x.category, cost: x.cost }), x.msg),
            h('p', { style: 'margin:0;font-size:13px;color:var(--aui-ink)', text: x.advice })),
          buttons: [{ label: t('common.ok'), variant: 'primary' }]
        });
      }
      if (after) after();
    }, 500);
    APP.track(function () { clearTimeout(timer); });
  }

  /* ---------- 试调用 ---------- */
  function trialDialog(c, isApi, rerender) {
    var targets = isApi
      ? c.interfaces.filter(function (i) { return i.enabled; }).map(function (i) { return [i.name, i.name + ' · ' + i.method + ' ' + i.path]; })
      : c.tools.filter(function (x) { return x.checked && x.mapping !== 'invalid'; }).map(function (x) { return [x.name, x.name + ' · ' + x.desc]; });
    if (!targets.length) { AUI.toast(isApi ? t('toast.noEndpoints') : t('toast.noTools'), 'warning'); return; }
    var sel = AUI.select({ options: targets });
    var dry = AUI.switch({ checked: true, label: t('run.dryLabel'), desc: t('run.dryDesc') });
    AUI.dialog({
      title: t('run.trialTitle', { name: c.name }), size: 'sm',
      desc: t('run.trialDesc'),
      body: h('div', { class: 'form-grid' }, AUI.field({ label: isApi ? t('task.f.endpoint') : t('task.f.tool') }, sel.root).root, dry.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('run.start'), variant: 'primary', icon: 'play', onClick: function (d) {
          var r = execTool('call_start', { connector_id: c.id, target: sel.select.value, dry_run: dry.input.checked });
          if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
          d.close();
          RUN.runDialog({ title: t('run.trialTarget', { target: sel.select.value }), desc: t('run.callId', { cid: r.call_id }), callId: r.call_id, onDone: rerender });
        } }
      ]
    });
  }

  /* ---------- 端点编辑 ---------- */
  function endpointDialog(c, ep, rerender) {
    var nameF = AUI.field({ label: t('dlg.ep.name'), required: true }, AUI.textField({ value: ep ? ep.name : '', placeholder: t('dlg.ep.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var methodSel = AUI.select({ options: [['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['DELETE', 'DELETE']], value: ep ? ep.method : 'GET' });
    var pathF = AUI.field({ label: t('dlg.ep.path'), required: true, hint: t('dlg.ep.pathHint') }, AUI.textField({ value: ep ? ep.path : '', placeholder: '/open/api/orders/{id}' }).root);
    var pathInput = pathF.root.querySelector('input');
    var params = paramEditor(ep ? ep.params : []);
    var wc = writeConfig(ep || {});
    var enabled = AUI.switch({ checked: ep ? ep.enabled : true, label: t('dlg.ep.enable'), desc: t('dlg.ep.enableDesc') });
    AUI.dialog({
      title: ep ? t('dlg.ep.editTitle', { name: ep.name }) : t('dlg.ep.newTitle', { name: c.name }), size: 'lg',
      body: h('div', { class: 'form-grid' },
        h('div', { class: 'form-grid', 'data-cols': '2' }, nameF.root,
          AUI.field({ label: t('dlg.ep.method') }, methodSel.root).root),
        pathF.root,
        AUI.sectionTitle(t('dlg.ep.paramsTitle')), params.root,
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
            params: params.value(), enabled: enabled.input.checked, root: w.root, table: w.table, mode: w.mode, matchKey: w.matchKey, mappings: w.mappings };
          if (ep) payload.id = ep.id;
          var r = execTool('endpoint_save', { connector_id: c.id, endpoint: payload });
          if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
          AUI.toast(t('toast.epSaved'), 'success'); d.close(); rerender();
        } }
      ]
    });
  }

  /* ---------- 工具映射编辑 ---------- */
  function toolDialog(c, tool, rerender) {
    var schemaTable = tool.schema.length ? AUI.table({
      columns: [
        { label: t('dlg.tool.colParam'), class: 'mono', render: function (x) { return x.name; } },
        { label: t('dlg.tool.colType'), class: 'mono', render: function (x) { return x.type; } },
        { label: t('dlg.tool.colReq'), render: function (x) { return x.required ? AUI.badge(t('dlg.map.req'), 'warning', { size: 'sm' }) : AUI.badge(t('dlg.map.opt'), 'neutral', { size: 'sm' }); } },
        { label: t('dlg.tool.colDesc'), render: function (x) { return x.desc; } }
      ], rows: tool.schema
    }) : h('p', { class: 'muted', style: 'font-size:13px;margin:0', text: t('dlg.tool.noSchema') });
    var pm = paramMapEditor(tool.paramMap);
    var wc = writeConfig(tool);
    var checked = AUI.switch({ checked: tool.checked, label: t('dlg.tool.check'), desc: t('dlg.tool.checkDesc') });
    AUI.dialog({
      title: t('dlg.tool.title', { name: tool.name }), size: 'lg', desc: tool.desc,
      body: h('div', { class: 'form-grid' },
        tool.mapping === 'invalid' ? AUI.banner({ tone: 'danger', text: t('dlg.tool.invalid') }) : null,
        AUI.sectionTitle(t('dlg.tool.schemaTitle', { time: c.discoveredAt ? AUI.full(c.discoveredAt) : '—' })), schemaTable,
        AUI.sectionTitle(t('dlg.tool.pmapTitle')), pm.root,
        wc.root, checked.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('dlg.tool.save'), variant: 'primary', onClick: function (d) {
          var w = wc.value();
          var r = execTool('mcp_tool_map', { id: c.id, tool: tool.name, checked: checked.input.checked,
            paramMap: pm.value(), root: w.root, table: w.table, mode: w.mode, matchKey: w.matchKey, mappings: w.mappings });
          if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
          AUI.toast(t('toast.mapSaved'), 'success'); d.close(); rerender();
        } }
      ]
    });
  }

  /* ---------- 连接器表单（新建 / 编辑） ---------- */
  function apiForm(c, rerender) {
    var nameF = AUI.field({ label: t('dlg.api.name'), required: true }, AUI.textField({ value: c ? c.name : '', placeholder: t('dlg.api.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var urlF = AUI.field({ label: t('dlg.api.url'), required: true }, AUI.textField({ value: c ? c.baseUrl : '', placeholder: 'https://api.example.com' }).root);
    var urlInput = urlF.root.querySelector('input');
    var descTf = AUI.textField({ value: c ? c.desc : '', placeholder: t('dlg.api.descPh') });
    var authSel = AUI.select({ options: Object.keys(AUTH_KEY).map(function (k) { return [k, t(AUTH_KEY[k])]; }), value: c ? c.auth : 'none' });
    var authWrap = h('div', { class: 'form-grid', 'data-cols': '2' });
    var authInputs = {};
    function authField(key, label, opts) {
      opts = opts || {};
      var tf = AUI.textField({ value: opts.value || '', placeholder: opts.ph, type: opts.secret ? 'password' : 'text' });
      authInputs[key] = tf.input;
      return AUI.field({ label: label, required: opts.required, hint: opts.hint }, tf.root).root;
    }
    function fillAuth() {
      authWrap.innerHTML = ''; authInputs = {};
      var a = authSel.select.value, cfg = (c && c.auth === a) ? c.authCfg : {};
      var secretHint = c ? t('dlg.api.secretHint') : null;
      if (a === 'bearer') authWrap.appendChild(authField('token', t('dlg.api.token'), { secret: true, required: !c, value: cfg.token, ph: 'Bearer Token', hint: secretHint }));
      else if (a === 'apikey') {
        authWrap.appendChild(authField('keyName', t('dlg.api.keyName'), { value: cfg.keyName || 'X-API-Key', required: true }));
        authWrap.appendChild(authField('keyValue', t('dlg.api.keyValue'), { secret: true, required: !c, value: cfg.keyValue, hint: secretHint }));
        var inj = AUI.select({ options: [['header', t('dlg.api.injHeader')], ['query', t('dlg.api.injQuery')]], value: cfg.inject || 'header' });
        authInputs.inject = inj.select;
        authWrap.appendChild(AUI.field({ label: t('dlg.api.injPos') }, inj.root).root);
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
    var timeoutTf = AUI.textField({ value: c ? c.timeout : DB.settings.apiTimeout, type: 'number', min: 1000, max: 120000 });
    var retrySel = AUI.select({ options: [[0, t('dlg.retries', { n: 0 })], [1, t('dlg.retries', { n: 1 })], [2, t('dlg.retries', { n: 2 })], [3, t('dlg.retries', { n: 3 })], [4, t('dlg.retries', { n: 4 })], [5, t('dlg.retries', { n: 5 })]], value: c ? c.retries : DB.settings.apiRetries });
    var stratSel = AUI.select({ options: [['fixed', t('strat.fixed')], ['exp', t('strat.exp')]], value: c ? c.strategy : DB.settings.apiStrategy });
    var timeoutF = AUI.field({ label: t('dlg.api.timeout'), hint: t('dlg.api.timeoutHint') }, timeoutTf.root);
    AUI.dialog({
      title: c ? t('dlg.api.editTitle', { name: c.name }) : t('dlg.api.newTitle'),
      desc: c ? null : t('dlg.api.newDesc'),
      body: h('div', { class: 'form-grid' },
        nameF.root, urlF.root, AUI.field({ label: t('dlg.api.desc') }, descTf.root).root,
        AUI.sectionTitle(t('dlg.api.authTitle')), AUI.field({ label: t('dlg.api.authType') }, authSel.root).root, authWrap,
        AUI.sectionTitle(t('dlg.api.policyTitle')),
        h('div', { class: 'form-grid', 'data-cols': '2' }, timeoutF.root,
          AUI.field({ label: t('dlg.api.retries'), hint: t('dlg.api.retriesHint') }, retrySel.root).root,
          AUI.field({ label: t('dlg.api.strategy') }, stratSel.root).root)),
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
          var args = { name: nameInput.value.trim(), base_url: url, desc: descTf.input.value.trim(),
            auth: authSel.select.value, auth_cfg: cfg, timeout: timeout, retries: Number(retrySel.select.value), strategy: stratSel.select.value };
          var r = c ? execTool('api_update', Object.assign({ id: c.id }, args)) : execTool('api_create', args);
          if (!r.ok) {
            if (r.error.code === 'duplicate') nameF.setError(r.error.message);
            else AUI.toast(r.error.message, 'danger');
            return;
          }
          AUI.toast(c ? t('toast.apiSaved') : t('toast.apiCreated'), 'success');
          d.close(); rerender(); APP.refreshBadges();
        } }
      ]
    });
  }

  function mcpForm(c, rerender) {
    var nameF = AUI.field({ label: t('dlg.mcp.name'), required: true }, AUI.textField({ value: c ? c.name : '', placeholder: t('dlg.mcp.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var descTf = AUI.textField({ value: c ? c.desc : '', placeholder: t('dlg.api.descPh') });
    var transSel = AUI.select({ options: Object.keys(TRANS_KEY).map(function (k) { return [k, t(TRANS_KEY[k])]; }), value: c ? c.transport : 'stdio' });
    var cmdTf = AUI.textField({ value: c ? c.command : '', placeholder: 'npx / uvx / node …' });
    var argsTf = AUI.textField({ value: c ? (c.args || []).join(' ') : '', placeholder: '-y @modelcontextprotocol/server-filesystem /data' });
    var workdirTf = AUI.textField({ value: c ? c.workdir : '', placeholder: '/opt/uap' });
    var urlF = AUI.field({ label: t('dlg.mcp.url'), required: true }, AUI.textField({ value: c ? c.url : '', placeholder: 'https://kb.example.com/mcp' }).root);
    var urlInput = urlF.root.querySelector('input');
    var cmdF = AUI.field({ label: t('dlg.mcp.command'), required: true }, cmdTf.root);
    var headers = RUN.kvEditor({ cols: 3, addLabel: t('dlg.mcp.addHeader'), fields: [{ key: 'k', ph: t('dlg.mcp.headerName') }, { key: 'v', ph: t('dlg.mcp.headerVal') }],
      rows: (c ? c.headers || [] : []).map(function (x) { return { k: x[0], v: x[1] }; }) });
    var env = RUN.kvEditor({ cols: 4, grid: 'minmax(0,1fr) minmax(0,1.4fr) 88px 32px', addLabel: t('dlg.mcp.addEnv'),
      fields: [{ key: 'k', ph: t('dlg.mcp.envName') }, { key: 'v', ph: t('dlg.mcp.envVal') }, { key: 'secret', type: 'select', options: [['0', t('dlg.mcp.envPlain')], ['1', t('dlg.mcp.envSecret')]], def: '0' }],
      rows: (c ? c.env || [] : []).map(function (e) { return { k: e.k, v: e.secret ? '' : e.v, secret: e.secret ? '1' : '0' }; }) });
    var stdioWrap = h('div', { class: 'form-grid' }, cmdF.root,
      AUI.field({ label: t('dlg.mcp.args'), hint: t('dlg.mcp.argsHint') }, argsTf.root).root,
      AUI.field({ label: t('dlg.mcp.workdir') }, workdirTf.root).root);
    var httpWrap = h('div', { class: 'form-grid' }, urlF.root, AUI.field({ label: t('dlg.mcp.headers') }, headers.root).root);
    function syncTrans() {
      var ty = transSel.select.value;
      stdioWrap.style.display = ty === 'stdio' ? '' : 'none';
      httpWrap.style.display = ty === 'stdio' ? 'none' : '';
    }
    transSel.select.addEventListener('change', syncTrans); syncTrans();
    AUI.dialog({
      title: c ? t('dlg.mcp.editTitle', { name: c.name }) : t('dlg.mcp.newTitle'),
      desc: c ? null : t('dlg.mcp.newDesc'),
      body: h('div', { class: 'form-grid' },
        nameF.root, AUI.field({ label: t('dlg.api.desc') }, descTf.root).root,
        AUI.sectionTitle(t('dlg.mcp.transTitle')), AUI.field({ label: t('dlg.mcp.trans') }, transSel.root).root,
        stdioWrap, httpWrap,
        AUI.sectionTitle(t('dlg.mcp.envTitle')), AUI.field({ label: 'env', hint: t('dlg.mcp.envHint') }, env.root).root),
      buttons: [
        { label: t('common.cancel') },
        { label: c ? t('common.save') : t('dlg.api.create'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.apiName')); okAll = false; } else nameF.setError(null);
          var ty = transSel.select.value;
          if (ty === 'stdio' && !cmdTf.input.value.trim()) { cmdF.setError(t('err.mcpCmd')); okAll = false; } else cmdF.setError(null);
          if (ty !== 'stdio' && !/^https?:\/\/.+/.test(urlInput.value.trim())) { urlF.setError(t('err.apiUrl')); okAll = false; } else urlF.setError(null);
          if (!okAll) return;
          var envVal = env.value().map(function (e) { return { k: e.k, v: e.v, secret: e.secret === '1' }; })
            .filter(function (e) { return e.k; });
          if (c) {
            // 密钥留空不改：合并旧值
            envVal = envVal.map(function (e) {
              var old = (c.env || []).filter(function (x) { return x.k === e.k; })[0];
              if (e.secret && !e.v && old) return old;
              return e;
            });
          }
          var args = { name: nameInput.value.trim(), desc: descTf.input.value.trim(), transport: ty,
            command: cmdTf.input.value.trim(), args: argsTf.input.value.trim() ? argsTf.input.value.trim().split(/\s+/) : [],
            workdir: workdirTf.input.value.trim(), url: urlInput.value.trim(),
            headers: headers.value().map(function (x) { return [x.k, x.v]; }), env: envVal };
          var r = c ? execTool('mcp_update', Object.assign({ id: c.id }, args)) : execTool('mcp_create', args);
          if (!r.ok) {
            if (r.error.code === 'duplicate') nameF.setError(r.error.message);
            else AUI.toast(r.error.message, 'danger');
            return;
          }
          AUI.toast(c ? t('toast.apiSaved') : t('toast.mcpCreated'), 'success');
          d.close(); rerender(); APP.refreshBadges();
        } }
      ]
    });
  }

  /* ---------- 删除连接器 ---------- */
  function deleteConnector(c, isApi, rerender) {
    if (c.enabled) { AUI.toast(t('toast.delEnabledFirst'), 'warning'); return; }
    var tasks = DB.tasks.filter(function (x) { return (x.orgId || 'org_default') === CTX().org && x.connectorId === c.id; });
    var bound = tasks.filter(function (x) { return x.hostScheduleId; });
    AUI.confirm({
      title: t('dlg.delConnTitle', { name: c.name }),
      desc: t('dlg.delConnDesc', { eps: isApi ? c.interfaces.length : c.tools.filter(function (x) { return x.checked; }).length,
        tasks: tasks.length, bound: bound.length, boundNote: bound.length ? t('dlg.delConnBound', { n: bound.length }) : '' }),
      confirmLabel: t('common.delete'), danger: true,
      onConfirm: function () {
        var r = execTool(isApi ? 'api_delete' : 'mcp_delete', { id: c.id });
        if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
        AUI.toast(t('toast.connDeleted', { eps: isApi ? r.endpoints_deleted : r.tool_mappings_deleted, tasks: r.tasks_deleted,
          orphan: r.orphan_schedules.length ? ' · ' + t('toast.orphan', { list: r.orphan_schedules.join(', ') }) : '' }), 'success');
        rerender(); APP.refreshBadges();
      }
    });
  }

  /* ---------- 启停开关 ---------- */
  function enableSwitch(c, isApi, rerender) {
    return AUI.switch({
      checked: c.enabled, size: 'sm', ariaLabel: t('common.enable') + ' ' + c.name,
      onChange: function (on) {
        function apply() {
          execTool(isApi ? 'api_update' : 'mcp_update', { id: c.id, enabled: on });
          AUI.toast(on ? t('toast.connOn', { name: c.name }) : t('toast.connOff', { name: c.name }), on ? 'success' : 'warning');
          rerender(); APP.refreshBadges();
        }
        if (on && (!c.lastTest || !c.lastTest.ok)) {
          rerender(); // 先回滚开关视觉，确认后再真正启用
          AUI.confirm({
            title: t('dlg.enableNoTestTitle'),
            desc: t('dlg.enableNoTestDesc', { name: c.name, last: c.lastTest ? t('dlg.enableLastFail', { cat: c.lastTest.category }) : t('dlg.enableNever') }),
            confirmLabel: t('dlg.enableAnyway'),
            onConfirm: function () { apply(); }
          });
        } else apply();
      }
    }).root;
  }

  /* ---------- 详情抽屉 ---------- */
  function connectorDrawer(c, isApi, rerender) {
    var today = LOGS.filter(function (l) { return (l.orgId || 'org_default') === CTX().org && l.connectorId === c.id && l.ts >= AUI.dayStart(NOW); });
    var okN = today.filter(function (l) { return l.status === 'success'; }).length;
    var openTk = DB.tickets.filter(function (x) { return (x.orgId || 'org_default') === CTX().org && x.connectorId === c.id && (x.status === 'pending' || x.status === 'processing'); });
    var drawer;
    function refresh() { drawer.close(); connectorDrawer(findConnector(c.id).c, isApi, rerender); }

    var kvItems = [
      ['ID', h('span', { class: 'mono', text: c.id })],
      ['org', h('span', { text: orgDisplayName(c.orgId || 'org_default') })],
      [t('common.type'), AUI.badge(isApi ? 'API' : 'MCP', isApi ? 'info' : 'purple')],
      [t('common.state'), c.enabled ? AUI.badge(t('common.state.enabled'), 'success', { dot: true }) : AUI.badge(t('common.state.disabled'), 'neutral', { dot: true })],
      isApi ? ['Base URL', h('span', { class: 'mono', text: c.baseUrl })] : [t('p3.trans'), t(TRANS_KEY[c.transport])],
      isApi ? [t('drawer.auth'), t(AUTH_KEY[c.auth])] : (c.transport === 'stdio' ? [t('drawer.command'), h('span', { class: 'mono', text: c.command + ' ' + (c.args || []).join(' ') })] : ['URL', h('span', { class: 'mono', text: c.url })]),
      isApi ? [t('drawer.policy'), c.timeout + 'ms · ' + t('drawer.retriesN', { n: c.retries }) + ' · ' + t(c.strategy === 'exp' ? 'strat.exp' : 'strat.fixed')] : [t('drawer.sessionTimeout'), c.sessionTimeout + 's'],
      [t('drawer.today'), t('drawer.todayVal', { n: AUI.fmt(today.length), rate: today.length ? (okN / today.length * 100).toFixed(1) : '—' })],
      [t('drawer.lastTest'), c.lastTest ? (c.lastTest.ok ? t('drawer.testOk', { cost: c.lastTest.cost, time: AUI.hm(c.lastTest.time) }) : t('drawer.testFail', { cat: c.lastTest.category, time: AUI.hm(c.lastTest.time) })) : t('drawer.neverTested')]
    ];
    var body = h('div', { style: 'display:grid;gap:14px' },
      openTk.length ? AUI.banner({ tone: 'danger', text: t('drawer.openExceptions', { n: openTk.length }), action: AUI.button(t('drawer.viewExceptions'), { size: 'sm', onClick: function () { APP.goto('exceptions', { open: openTk[0].id }); } }) }) : null,
      AUI.kv(kvItems),
      c.lastTest && !c.lastTest.ok ? AUI.result('danger', c.lastTest.category, c.lastTest.msg) : null);

    if (isApi) {
      var epTable = c.interfaces.length ? AUI.table({
        columns: [
          { label: t('drawer.epCol'), render: function (i) { return h('div', { class: 'cell-main' }, h('span', { class: 'cell-title', text: i.name }), h('span', { class: 'cell-sub mono', text: i.method + ' ' + i.path })); } },
          { label: t('drawer.writeCol'), render: function (i) { return i.table ? h('span', { class: 'mono', text: i.table + ' · ' + i.mode }) : '—'; } },
          { label: '', width: '40px', render: function (i) {
            return AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('task.edit'), onClick: function () { endpointDialog(c, i, refresh); } });
          } }
        ], rows: c.interfaces
      }) : AUI.empty({ title: t('drawer.noEndpoints'), bare: true });
      body.appendChild(h('div', { style: 'display:grid;gap:8px' },
        h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
          AUI.sectionTitle(t('drawer.endpoints', { n: c.interfaces.length })),
          AUI.button(t('drawer.addEndpoint'), { icon: 'plus', variant: 'ghost', onClick: function () { endpointDialog(c, null, refresh); } })),
        epTable));
    } else {
      var refreshToolsBtn = AUI.button(t('drawer.refreshTools'), { icon: 'refresh', variant: 'ghost', onClick: function () {
        var r = execTool('mcp_tools_refresh', { id: c.id });
        if (!r.ok) { AUI.toast(r.error.message, 'warning'); return; }
        AUI.toast(t('toast.toolsFound', { n: r.total, time: AUI.hm(r.discovered_at) }), 'success');
        refresh();
      } });
      var toolRows = c.tools.map(function (x) {
        var row = h('div', { class: 'rowlist__row', style: 'cursor:default' },
          h('span', { style: 'flex:none;display:inline-flex' }, (function () {
            var sw = AUI.switch({ checked: x.checked, size: 'sm', ariaLabel: t('dlg.tool.check') + ' ' + x.name, onChange: function (on) {
              var r = execTool('mcp_tool_map', { id: c.id, tool: x.name, checked: on });
              if (!r.ok) { AUI.toast(r.error.message, 'danger'); return; }
              AUI.toast(t('toast.toolChecked', { name: x.name, state: on ? t('toast.checkedOn') : t('toast.checkedOff') }), 'success');
              rerender();
            } });
            return sw.root;
          })()),
          h('span', { class: 'rowlist__main' },
            h('span', { class: 'rowlist__title mono', style: x.mapping === 'invalid' ? 'color:var(--aui-danger)' : null, text: x.name }),
            h('span', { class: 'rowlist__sub', text: x.desc })),
          h('span', { class: 'rowlist__meta' },
            x.mapping === 'configured' ? AUI.badge(t('p3.mapped'), 'success', { size: 'sm' }) : (x.mapping === 'invalid' ? AUI.badge(t('p3.invalid'), 'danger', { size: 'sm' }) : AUI.badge(t('p3.unmapped'), 'neutral', { size: 'sm' })),
            AUI.button(t('p3.mapBtn'), { variant: 'ghost', onClick: function () { toolDialog(c, x, refresh); } })));
        return row;
      });
      body.appendChild(h('div', { style: 'display:grid;gap:8px' },
        h('div', { style: 'display:flex;align-items:center;justify-content:space-between' },
          AUI.sectionTitle(t('drawer.tools', { on: c.tools.filter(function (x) { return x.checked; }).length, total: c.tools.length })), refreshToolsBtn),
        c.tools.length ? h('div', { class: 'rowlist' }, toolRows) : AUI.empty({ title: t('drawer.noTools'), text: t('drawer.noToolsHint'), bare: true })));
    }

    var testBtn = AUI.button(t('common.test'), { icon: 'zap', onClick: function () { testAction(c, isApi, testBtn, refresh); } });
    drawer = AUI.drawer({
      title: c.name, subtitle: c.desc, body: body,
      footer: h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
        testBtn,
        AUI.button(t('common.trial'), { icon: 'play', onClick: function () { trialDialog(c, isApi, rerender); } }),
        AUI.button(t('common.edit'), { icon: 'edit', onClick: function () { (isApi ? apiForm : mcpForm)(c, function () { rerender(); refresh(); }); } }),
        AUI.button(t('common.viewLogs'), { icon: 'logs', variant: 'ghost', onClick: function () { APP.goto('logs', { connector: c.id }); } }))
    });
    return drawer;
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
      var org = CTX().org;
      var list = (isApi ? DB.api : DB.mcp).filter(function (c) { return (c.orgId || 'org_default') === org; });
      var taskCount = DB.tasks.filter(function (x) { return (x.orgId || 'org_default') === org && x.kind === kind; }).length;
      var seg = AUI.seg({
        items: [{ key: 'connectors', label: t('p2.tab.connectors'), count: list.length }, { key: 'tasks', label: t('p2.tab.tasks'), count: taskCount }],
        active: state.tab, onChange: function (k) { state.tab = k; draw(); }
      });
      var body;
      if (state.tab === 'tasks') {
        body = tasksTab(kind, draw);
      } else {
        var kwTf = AUI.textField({ placeholder: t('p2.searchPh'), value: state.kw, onInput: function (v) { state.kw = v; drawTable(); } });
        var statusSel = AUI.select({ options: [['', t('common.allStates')], ['on', t('common.state.enabled')], ['off', t('common.state.disabled')]], value: state.status, onChange: function (v) { state.status = v; drawTable(); } });
        var extraSel = isApi
          ? AUI.select({ options: [['', t('p2.allAuth')]].concat(Object.keys(AUTH_KEY).map(function (k) { return [k, t(AUTH_KEY[k])]; })), value: state.extra, onChange: function (v) { state.extra = v; drawTable(); } })
          : AUI.select({ options: [['', t('p3.allTrans')]].concat(Object.keys(TRANS_KEY).map(function (k) { return [k, t(TRANS_KEY[k])]; })), value: state.extra, onChange: function (v) { state.extra = v; drawTable(); } });
        var newBtn = AUI.button(t(isApi ? 'p2.newBtn' : 'p3.newBtn'), { variant: 'primary', icon: 'plus', onClick: function () { (isApi ? apiForm : mcpForm)(null, draw); } });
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
            tableWrap.appendChild(AUI.empty({ title: t('p2.emptyTitle'), text: t('p2.emptyText', { kind: kind }), action: newBtn }));
            return;
          }
          tableWrap.appendChild(AUI.table({
            columns: [
              { label: t('p2.col.conn'), render: function (c) {
                return h('div', { class: 'cell-main' },
                  h('span', { class: 'cell-title', text: c.name }),
                  h('span', { class: 'cell-sub', text: c.desc }));
              } },
              { label: isApi ? t('p2.col.auth') : t('p2.col.trans'), render: function (c) { return AUI.badge(t(isApi ? AUTH_KEY[c.auth] : TRANS_KEY[c.transport]), 'neutral', { size: 'sm' }); } },
              { label: isApi ? 'Base URL' : t('p2.col.addr'), class: 'mono', render: function (c) {
                var s = isApi ? c.baseUrl : (c.transport === 'stdio' ? c.command + ' ' + (c.args || []).join(' ') : c.url);
                return h('span', { class: 'cell-sub mono', style: 'max-width:220px;display:inline-block;vertical-align:middle', title: s, text: s });
              } },
              { label: isApi ? t('p2.col.endpoints') : t('p2.col.tools'), class: 'num', render: function (c) {
                return isApi ? String(c.interfaces.length) : c.tools.filter(function (x) { return x.checked; }).length + ' / ' + c.tools.length;
              } },
              { label: t('p2.col.today'), class: 'num', render: function (c) {
                return AUI.fmt(LOGS.filter(function (l) { return (l.orgId || 'org_default') === org && l.connectorId === c.id && l.ts >= AUI.dayStart(NOW); }).length);
              } },
              { label: t('p2.col.lastTest'), render: function (c) {
                if (!c.lastTest) return AUI.badge(t('p2.neverTested'), 'neutral', { size: 'sm' });
                return c.lastTest.ok ? AUI.badge(t('p2.testOk', { cost: c.lastTest.cost }), 'success', { size: 'sm' }) : AUI.badge(c.lastTest.category, 'danger', { size: 'sm' });
              } },
              { label: t('common.enable'), width: '56px', render: function (c) { return enableSwitch(c, isApi, draw); } },
              { label: t('p2.col.ops'), width: '118px', render: function (c) {
                var tb = AUI.button('', { icon: 'zap', iconOnly: true, variant: 'ghost', title: t('common.test'), onClick: function () { testAction(c, isApi, tb, draw); } });
                return h('div', { class: 'cell-ops' }, tb,
                  AUI.button('', { icon: 'edit', iconOnly: true, variant: 'ghost', title: t('common.edit'), onClick: function () { (isApi ? apiForm : mcpForm)(c, draw); } }),
                  AUI.button('', { icon: 'trash', iconOnly: true, variant: 'ghost', title: t('common.delete'), onClick: function () { deleteConnector(c, isApi, draw); } }));
              } }
            ],
            rows: rows,
            onRowClick: function (c) { connectorDrawer(c, isApi, draw); }
          }));
        }
        drawTable();
        var enabledN = list.filter(function (c) { return c.enabled; }).length;
        var todayN = LOGS.filter(function (l) { return (l.orgId || 'org_default') === org && l.ts >= AUI.dayStart(NOW) && (isApi ? l.type === 'API' : l.type === 'MCP'); }).length;
        body = h('div', { style: 'display:grid;gap:12px' },
          AUI.filterBar([
            { label: t('p2.f.keyword'), control: kwTf.root, span: 2 },
            { label: t('p2.f.status'), control: statusSel.root },
            { label: isApi ? t('p2.f.auth') : t('p3.f.trans'), control: extraSel.root }
          ], newBtn),
          AUI.panel({
            title: t(isApi ? 'p2.panelTitle' : 'p3.panelTitle', { kind: kind }), subtitle: t(isApi ? 'p2.panelSub' : 'p3.panelSub'),
            body: tableWrap,
            footer: h('span', {}, t('p2.foot', { total: list.length, on: enabledN, today: AUI.fmt(todayN) }))
          }));
      }
      return AUI.shell({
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
      if (f && (f.c.orgId || 'org_default') === CTX().org) connectorDrawer(f.c, isApi, draw);
    }
    return mount;
  }

  VIEWS.api = { label: function () { return t('nav.api'); }, icon: 'api', render: function (m, p) { return renderConnectors('API', p); } };
  VIEWS.mcp = { label: function () { return t('nav.mcp'); }, icon: 'mcp', render: function (m, p) { return renderConnectors('MCP', p); } };
})();