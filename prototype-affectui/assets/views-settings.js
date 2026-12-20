/* ============================================================
   P6 设置 — 组织管理 / 插件默认值 / 保留策略 / 元数据位置 / 关于
   v2.1：新增组织管理卡（§14.1）· 全键 i18n
   ============================================================ */
(function () {
  'use strict';
  var h = AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  /* ---------- 组织管理卡（v2.1 §14.1 / 界面稿 §8） ---------- */
  function orgDialog(org, draw) {
    var nameF = AUI.field({ label: t('p6.org.f.name'), required: true }, AUI.textField({ value: org ? org.name : '', placeholder: t('p6.org.f.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var slugLocked = !!org; // 编辑时 slug 不可改（提示「启用后不可改」的落地：创建后锁定）
    var slugF = AUI.field({ label: 'slug', required: true, hint: t('p6.org.f.slugHint') }, AUI.textField({ value: org ? org.slug : '', placeholder: 'subsidiary', disabled: slugLocked }).root);
    var slugInput = slugF.root.querySelector('input');
    var enabled = AUI.switch({ checked: org ? org.status === 'enabled' : false, label: t('p6.org.f.enable'), desc: t('p6.org.f.enableDesc') });
    AUI.dialog({
      title: org ? t('p6.org.editTitle', { name: org.name }) : t('p6.org.newTitle'), size: 'sm',
      body: h('div', { class: 'form-grid' }, nameF.root, slugF.root, enabled.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('common.save'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.orgName')); okAll = false; }
          if (!slugLocked && !/^[a-z][a-z0-9-]{1,31}$/.test(slugInput.value.trim())) { slugF.setError(t('err.orgSlug')); okAll = false; }
          if (!okAll) return;
          if (org) { org.name = nameInput.value.trim(); org.status = enabled.input.checked ? 'enabled' : 'disabled'; }
          else {
            var slug = slugInput.value.trim();
            if (DB.orgs.some(function (o) { return o.slug === slug; })) { slugF.setError(t('err.orgSlugDup')); return; }
            DB.orgs.push({ id: 'org_' + Date.now(), name: nameInput.value.trim(), nameEn: '', slug: slug,
              status: enabled.input.checked ? 'enabled' : 'disabled', createdAt: NOW + 0 });
          }
          saveDB();
          AUI.toast(t('toast.orgSaved'), 'success');
          d.close(); draw(); APP.rebuildNav(); APP.refreshBadges();
        } }
      ]
    });
  }

  function toggleOrg(org, draw) {
    if (org.locked || org.id === 'org_default') { AUI.toast(t('toast.orgDefaultLocked'), 'warning'); return; }
    var nConn = DB.api.concat(DB.mcp).filter(function (c) { return (c.orgId || 'org_default') === org.id; }).length;
    var nTask = DB.tasks.filter(function (x) { return (x.orgId || 'org_default') === org.id; }).length;
    function apply(on) {
      org.status = on ? 'enabled' : 'disabled';
      saveDB();
      AUI.toast(on ? t('toast.orgOn', { name: orgDisplayName(org.id) }) : t('toast.orgOff', { name: orgDisplayName(org.id) }), on ? 'success' : 'warning');
      draw(); APP.rebuildNav(); APP.refreshBadges();
    }
    if (org.status === 'enabled') {
      AUI.confirm({
        title: t('p6.org.disableTitle', { name: orgDisplayName(org.id) }),
        body: AUI.banner({ tone: 'warning', text: t('p6.org.disableWarn', { conn: nConn, tasks: nTask }) }),
        desc: t('p6.org.disableNote'),
        confirmLabel: t('p6.org.disableBtn'), danger: true,
        onConfirm: function () { apply(false); }
      });
    } else apply(true);
  }

  function deleteOrg(org, draw) {
    var nConn = DB.api.concat(DB.mcp).filter(function (c) { return (c.orgId || 'org_default') === org.id; }).length;
    var nLog = LOGS.filter(function (l) { return (l.orgId || 'org_default') === org.id; }).length;
    var empty = !nConn && !nLog && !DB.tasks.some(function (x) { return (x.orgId || 'org_default') === org.id; }) && !DB.tickets.some(function (x) { return (x.orgId || 'org_default') === org.id; });
    var btn = AUI.button(t('common.delete'), { variant: 'ghost', icon: 'trash',
      title: empty ? t('p6.org.delTitle') : t('p6.org.delBlocked', { conn: nConn, logs: nLog }),
      disabled: !empty,
      onClick: function () {
        if (!empty) return;
        AUI.confirm({
          title: t('p6.org.delConfirmTitle', { name: orgDisplayName(org.id) }),
          desc: t('p6.org.delConfirmDesc'),
          confirmLabel: t('common.delete'), danger: true,
          onConfirm: function () {
            DB.orgs = DB.orgs.filter(function (o) { return o !== org; });
            if (CTX().org === org.id) { CTX().org = 'org_default'; try { localStorage.setItem('ai-connector.org', CTX().org); } catch (e) {} }
            saveDB();
            AUI.toast(t('toast.orgDeleted'), 'success');
            draw(); APP.rebuildNav(); APP.goto(APP.view); APP.refreshBadges();
          }
        });
      } });
    return btn;
  }

  function orgCard(draw) {
    var rows = DB.orgs.map(function (o) {
      var nConn = DB.api.concat(DB.mcp).filter(function (c) { return (c.orgId || 'org_default') === o.id; }).length;
      var isCurrent = CTX().org === o.id;
      return h('div', { class: 'rowlist__row', style: 'cursor:default' },
        h('span', { class: 'rowlist__main' },
          h('span', { class: 'rowlist__title' },
            orgDisplayName(o.id),
            (o.locked || o.id === 'org_default') ? h('span', { class: 'muted', style: 'font-size:11px;margin-left:6px', text: t('p6.org.defaultTag') }) : null,
            isCurrent ? h('span', { style: 'margin-left:6px' }, AUI.badge(t('p6.org.current'), 'info', { size: 'sm' })) : null),
          h('span', { class: 'rowlist__sub' },
            h('span', { class: 'mono', text: o.slug }),
            o.createdAt ? ' · ' + t('p6.org.createdAt', { time: AUI.date(o.createdAt) }) : '')),
        h('span', { class: 'rowlist__meta' },
          AUI.badge(o.status === 'enabled' ? t('common.state.enabled') : t('common.state.disabled'), o.status === 'enabled' ? 'success' : 'neutral', { dot: true, size: 'sm' }),
          h('span', { text: t('p6.org.connCount', { n: nConn }) }),
          AUI.button(t('common.edit'), { variant: 'ghost', onClick: function () { orgDialog(o, draw); } }),
          (o.locked || o.id === 'org_default')
            ? h('span', { class: 'muted', style: 'font-size:11px', title: t('p6.org.lockHint'), text: '🔒' })
            : AUI.button(o.status === 'enabled' ? t('p6.org.disable') : t('p6.org.enable'), { variant: 'ghost', onClick: function () { toggleOrg(o, draw); } }),
          deleteOrg(o, draw)));
    });
    return AUI.card({
      title: t('p6.org.title'), desc: t('p6.org.desc'),
      action: AUI.button(t('p6.org.new'), { variant: 'primary', icon: 'plus', onClick: function () { orgDialog(null, draw); } }),
      body: h('div', { class: 'rowlist' }, rows),
      foot: h('span', { class: 'muted', style: 'font-size:12px', text: t('p6.org.foot', { n: DB.orgs.length }) })
    });
  }

  function render() {
    var info = execTool('plugin_settings', { action: 'get' });
    var s = info.settings;
    var mount = h('div');
    function draw() { mount.innerHTML = ''; mount.appendChild(build()); }
    function build() {
      /* 卡 1：插件默认值 */
      var timeoutTf = AUI.textField({ value: s.apiTimeout, type: 'number', min: 1000, max: 120000 });
      var timeoutF = AUI.field({ label: t('p6.def.timeout'), hint: t('p6.def.timeoutHint') }, timeoutTf.root);
      var retrySel = AUI.select({ options: [[0, t('dlg.retries', { n: 0 })], [1, t('dlg.retries', { n: 1 })], [2, t('dlg.retries', { n: 2 })], [3, t('dlg.retries', { n: 3 })], [4, t('dlg.retries', { n: 4 })], [5, t('dlg.retries', { n: 5 })]], value: s.apiRetries });
      var stratSel = AUI.select({ options: [['fixed', t('strat.fixed')], ['exp', t('strat.exp')]], value: s.apiStrategy });
      var mcpRetrySel = AUI.select({ options: [[0, t('dlg.retries', { n: 0 })], [1, t('dlg.retries', { n: 1 })], [2, t('dlg.retries', { n: 2 })], [3, t('dlg.retries', { n: 3 })]], value: s.mcpRetries });
      var saveDefaults = AUI.button(t('p6.def.save'), { variant: 'primary', onClick: function () {
        var v = Number(timeoutTf.input.value);
        if (!(v >= 1000 && v <= 120000)) { timeoutF.setError(t('err.apiTimeout')); return; }
        timeoutF.setError(null);
        execTool('plugin_settings', { action: 'set', apiTimeout: v, apiRetries: Number(retrySel.select.value),
          apiStrategy: stratSel.select.value, mcpRetries: Number(mcpRetrySel.select.value) });
        AUI.toast(t('toast.defaultsSaved'), 'success');
      } });
      var defaultsCard = AUI.card({
        title: t('p6.def.title'), desc: t('p6.def.desc'),
        body: h('div', { class: 'form-grid' },
          timeoutF.root,
          h('div', { class: 'form-grid', 'data-cols': '2' },
            AUI.field({ label: t('p6.def.apiRetries') }, retrySel.root).root,
            AUI.field({ label: t('p6.def.apiStrategy') }, stratSel.root).root,
            AUI.field({ label: t('p6.def.mcpRetries') }, mcpRetrySel.root).root,
            AUI.field({ label: t('p6.def.testCap') }, h('div', { class: 'mono', style: 'font-size:13px;color:var(--aui-muted);padding:8px 0', text: s.testCap + 's（' + t('p6.def.readonly') + '）' })).root)),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' }, saveDefaults)
      });

      /* 卡 2：保留策略 */
      var logSel = AUI.select({ options: [[7, t('p6.days', { n: 7 })], [30, t('p6.days', { n: 30 })], [90, t('p6.days', { n: 90 })], [180, t('p6.days', { n: 180 })]], value: s.logDays });
      var payloadSel = AUI.select({ options: [[3, t('p6.days', { n: 3 })], [7, t('p6.days', { n: 7 })], [14, t('p6.days', { n: 14 })]], value: s.payloadDays });
      var saveRetention = AUI.button(t('p6.retention.save'), { variant: 'primary', onClick: function () {
        execTool('plugin_settings', { action: 'set', logDays: Number(logSel.select.value), payloadDays: Number(payloadSel.select.value) });
        AUI.toast(t('toast.retentionSaved'), 'success');
      } });
      var retentionCard = AUI.card({
        title: t('p6.retention.title'), desc: t('p6.retention.desc'),
        body: h('div', { class: 'form-grid' },
          h('div', { class: 'form-grid', 'data-cols': '2' },
            AUI.field({ label: t('p6.retention.logs') }, logSel.root).root,
            AUI.field({ label: t('p6.retention.payload') }, payloadSel.root).root),
          AUI.banner({ tone: 'info', icon: 'clock', text: h('span', {}, t('p6.retention.lastClean', { time: s.lastClean, n: AUI.fmt(s.cleaned) })) })),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' }, saveRetention)
      });

      /* 卡 3：元数据位置（只读） */
      function pathRow(label, p) {
        return h('div', { style: 'display:grid;gap:4px' },
          h('span', { style: 'font-size:12px;color:var(--aui-muted)', text: label }),
          h('div', { style: 'display:flex;gap:6px;align-items:center' },
            h('span', { class: 'mono', style: 'font-size:12px;word-break:break-all;flex:1;padding:7px 10px;border-radius:var(--aui-radius);background:var(--aui-subtle)', text: p }),
            AUI.button('', { icon: 'copy', iconOnly: true, variant: 'ghost', title: t('p6.path.copy'), onClick: function () { AUI.copy(p, label + ' · ' + t('common.copied')); } })));
      }
      var pathsCard = AUI.card({
        title: t('p6.path.title'), desc: t('p6.path.desc'),
        body: h('div', { style: 'display:grid;gap:10px' },
          pathRow('meta.db', info.meta_db_path),
          pathRow('data.db', info.data_db_path),
          pathRow(t('p6.path.exports'), info.exports_dir))
      });

      /* 卡 4：关于 */
      var resetBtn = AUI.button(t('p6.about.reset'), { variant: 'destructive', icon: 'refresh', onClick: function () {
        AUI.confirm({
          title: t('p6.about.resetTitle'),
          desc: t('p6.about.resetDesc'),
          confirmLabel: t('p6.about.reset'), danger: true,
          onConfirm: function () { resetDB(); }
        });
      } });
      var aboutCard = AUI.card({
        title: t('p6.about.title'), desc: t('p6.about.desc'),
        body: h('div', { style: 'display:grid;gap:10px' },
          AUI.kv([
            [t('p6.about.version'), AUI.badge('v' + info.version, 'info')],
            [t('p6.about.tools'), t('p6.about.toolsVal', { n: info.tools })],
            [t('p6.about.base'), t('p6.about.baseVal')],
            [t('p6.about.ui'), t('p6.about.uiVal')]
          ]),
          h('p', { class: 'muted', style: 'margin:0;font-size:12px;line-height:1.6', text: t('p6.about.demo') })),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' }, resetBtn)
      });

      draw._cards = true;
      return AUI.shell({
        title: t('p6.title'),
        subtitle: t('p6.subtitle'),
        body: [orgCard(draw),
          h('div', { style: 'display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));align-items:start' },
            defaultsCard, retentionCard, pathsCard, aboutCard)],
        footer: h('span', { text: t('p6.foot', { version: info.version, tools: info.tools, tz: AUI.tzName() }) })
      });
    }
    draw();
    return mount;
  }

  VIEWS.settings = { label: function () { return t('nav.settings'); }, icon: 'settings', render: render };
})();