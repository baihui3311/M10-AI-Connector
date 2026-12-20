/* ============================================================
   P6 设置（client 版）：组织管理卡 + 默认值 / 保留策略 / 元数据 / 关于
   ============================================================ */
(function () {
  'use strict';

  var NS = window.__M10_AIC__; // R2/L13：段内从 window 取 NS（vm contextify quirk 兜底）
  var h = window.AUI.h;
  window.VIEWS = window.VIEWS || {};
  function t(k, p) { return window.t(k, p); }

  /* ---------- 组织管理卡（v2.1 §14.1） ---------- */
  function orgDialog(org, draw) {
    var nameF = window.AUI.field({ label: t('p6.org.f.name'), required: true }, window.AUI.textField({ value: org ? org.name : '', placeholder: t('p6.org.f.namePh') }).root);
    var nameInput = nameF.root.querySelector('input');
    var slugLocked = !!org;
    var slugF = window.AUI.field({ label: 'slug', required: true, hint: t('p6.org.f.slugHint') }, window.AUI.textField({ value: org ? org.slug : '', placeholder: 'subsidiary', disabled: slugLocked }).root);
    var slugInput = slugF.root.querySelector('input');
    var enabled = window.AUI.switch({ checked: org ? org.status === 'enabled' : false, label: t('p6.org.f.enable'), desc: t('p6.org.f.enableDesc') });
    window.AUI.dialog({
      title: org ? t('p6.org.editTitle', { name: org.name }) : t('p6.org.newTitle'), size: 'sm',
      body: h('div', { class: 'form-grid' }, nameF.root, slugF.root, enabled.root),
      buttons: [
        { label: t('common.cancel') },
        { label: t('common.save'), variant: 'primary', onClick: function (d) {
          var okAll = true;
          if (!nameInput.value.trim()) { nameF.setError(t('err.orgName')); okAll = false; }
          if (!slugLocked && !/^[a-z][a-z0-9-]{1,31}$/.test(slugInput.value.trim())) { slugF.setError(t('err.orgSlug')); okAll = false; }
          if (!okAll) return;
          var p;
          if (org) p = execTool('org_admin', { action: 'update', id: org.id, org: { name: nameInput.value.trim(), name_en: org.name_en || '' } })
            .then(function (r) { return r.ok ? execTool('org_admin', { action: enabled.input.checked ? 'enable' : 'disable', id: org.id }) : r; });
          else p = execTool('org_admin', { action: 'create', org: { name: nameInput.value.trim(), name_en: '', slug: slugInput.value.trim(), enabled: enabled.input.checked } });
          p.then(function (r) {
            if (!r.ok) {
              if (r.error.code === 'duplicate') slugF.setError(t('err.orgSlugDup'));
              else window.AUI.toast(r.error.message, 'danger');
              return;
            }
            window.AUI.toast(t('toast.orgSaved'), 'success');
            d.close(); window.APP.refreshMirror().then(function(){ draw(); window.APP.rebuildNav(); window.APP.refreshBadges(); });
          });
        } }
      ]
    });
  }

  function toggleOrg(org, draw) {
    if (org.locked || org.id === 'org_default') { window.AUI.toast(t('toast.orgDefaultLocked'), 'warning'); return; }
    var nConn = org.connectors != null ? org.connectors : (window.DB.api || []).concat(window.DB.mcp || []).filter(function (c) { return (c.orgId || 'org_default') === org.id; }).length;
    var nTask = (window.DB.tasks || []).filter(function (x) { return (x.orgId || 'org_default') === org.id; }).length;
    function apply(on) {
      execTool('org_admin', { action: on ? 'enable' : 'disable', id: org.id }).then(function (r) {
        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
        window.AUI.toast(on ? t('toast.orgOn', { name: window.orgDisplayName(org.id) }) : t('toast.orgOff', { name: window.orgDisplayName(org.id) }), on ? 'success' : 'warning');
        draw(); window.APP.rebuildNav(); window.APP.refreshBadges();
      });
    }
    if (org.status === 'enabled') {
      window.AUI.confirm({
        title: t('p6.org.disableTitle', { name: window.orgDisplayName(org.id) }),
        body: window.AUI.banner({ tone: 'warning', text: t('p6.org.disableWarn', { conn: nConn, tasks: nTask }) }),
        desc: t('p6.org.disableNote'),
        confirmLabel: t('p6.org.disableBtn'), danger: true,
        onConfirm: function () { apply(false); }
      });
    } else apply(true);
  }

  function deleteOrg(org, draw) {
    var nConn = org.connectors != null ? org.connectors : 0;
    var nLog = 0;
    var btn = window.AUI.button(t('common.delete'), { variant: 'ghost', icon: 'trash',
      title: t('p6.org.delBlocked', { conn: nConn, logs: nLog }),
      disabled: nConn > 0,
      onClick: function () {
        if (nConn > 0) return;
        window.AUI.confirm({
          title: t('p6.org.delConfirmTitle', { name: window.orgDisplayName(org.id) }),
          desc: t('p6.org.delConfirmDesc'),
          confirmLabel: t('common.delete'), danger: true,
          onConfirm: function () {
            execTool('org_admin', { action: 'delete', id: org.id }).then(function (r) {
              if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
              window.AUI.toast(t('toast.orgDeleted'), 'success');
              if (window.CTX().org === org.id) { window.CTX().org = 'org_default'; try { localStorage.setItem('ai-connector.org', window.CTX().org); } catch (e) {} }
              window.APP.refreshMirror().then(function(){ draw(); window.APP.rebuildNav(); window.APP.goto(window.APP.view); window.APP.refreshBadges(); });
            });
          }
        });
      } });
    return btn;
  }

  function orgCard(draw) {
    var wrap = h('div');
    wrap.appendChild(window.AUI.skeletonBlock(4));
    execTool('org_admin', { action: 'list' }).then(function (res) {
      if (!res.ok) { wrap.innerHTML = ''; wrap.appendChild(window.AUI.empty({ title: res.error.message, bare: true })); return; }
      wrap.innerHTML = '';
      var rows = res.orgs.map(function (o) {
        var isCurrent = window.CTX().org === o.id;
        return h('div', { class: 'rowlist__row', style: 'cursor:default' },
          h('span', { class: 'rowlist__main' },
            h('span', { class: 'rowlist__title' },
              window.orgDisplayName(o.id),
              (o.locked || o.id === 'org_default') ? h('span', { class: 'muted', style: 'font-size:11px;margin-left:6px', text: t('p6.org.defaultTag') }) : null,
              isCurrent ? h('span', { style: 'margin-left:6px' }, window.AUI.badge(t('p6.org.current'), 'info', { size: 'sm' })) : null),
            h('span', { class: 'rowlist__sub' },
              h('span', { class: 'mono', text: o.slug }),
              o.created_at ? ' · ' + t('p6.org.createdAt', { time: window.AUI.date(o.created_at) }) : '')),
          h('span', { class: 'rowlist__meta' },
            window.AUI.badge(o.status === 'enabled' ? t('common.state.enabled') : t('common.state.disabled'), o.status === 'enabled' ? 'success' : 'neutral', { dot: true, size: 'sm' }),
            h('span', { text: t('p6.org.connCount', { n: o.connectors || 0 }) }),
            window.AUI.button(t('common.edit'), { variant: 'ghost', onClick: function () { orgDialog(o, draw); } }),
            (o.locked || o.id === 'org_default')
              ? h('span', { class: 'muted', style: 'font-size:11px', title: t('p6.org.lockHint'), text: '🔒' })
              : window.AUI.button(o.status === 'enabled' ? t('p6.org.disable') : t('p6.org.enable'), { variant: 'ghost', onClick: function () { toggleOrg(o, draw); } }),
            deleteOrg(o, draw)));
      });
      wrap.appendChild(window.AUI.card({
        title: t('p6.org.title'), desc: t('p6.org.desc'),
        action: window.AUI.button(t('p6.org.new'), { variant: 'primary', icon: 'plus', onClick: function () { orgDialog(null, draw); } }),
        body: h('div', { class: 'rowlist' }, rows),
        foot: h('span', { class: 'muted', style: 'font-size:12px', text: t('p6.org.foot', { n: res.orgs.length }) })
      }));
    });
    return wrap;
  }

  function render() {
    var mount = h('div');
    mount.appendChild(window.AUI.skeletonBlock(8));
    function draw() { mount.innerHTML = ''; mount.appendChild(build()); }
    function build() {
      var dash = window.DASH || {};
      var s = dash.settings || {};
      var info = { version: dash.version || '0.2.0', tools: dash.tools || 39, meta_db_path: dash.meta_db_path, data_db_path: dash.data_db_path, exports_dir: dash.exports_dir };

      /* v0.2.0 卡：目标数据表 */
      function tableCard() {
        var wrap = h('div');
        function drawT() {
        execTool('target_table_list', { org_id: window.CTX().org }).then(function (res) {
          if (!res.ok) return;
          wrap.innerHTML = '';
          var rows = (res.tables || []).map(function (tb) {
            return Object.assign({}, tb, { rows: tb.rows || 0 });
          });
          var table = window.AUI.table({
            columns: [
              { label: t('p6.tbl.col.name'), class: 'mono', render: function (tb) { return h('span', { class: 'cell-title mono', text: tb.name }); } },
              { label: t('p6.tbl.col.type'), render: function (tb) { return (tb.fields || []).length + ' 列' + (tb.pk ? ' · ' + tb.pk : ''); } },
              { label: t('p6.tbl.rows', { n: 0 }).replace(/0/, ''), class: 'num', render: function (tb) { return window.AUI.fmt(tb.rows || 0); } },
              { label: t('p6.tbl.del'), width: '90px', render: function (tb) {
                return window.AUI.button(t('p6.tbl.del'), { variant: 'ghost', icon: 'trash', onClick: function () {
                  window.AUI.confirm({
                    title: t('p6.tbl.delTitle', { name: tb.name }), desc: t('p6.tbl.delDesc'),
                    confirmLabel: t('p6.tbl.del'), danger: true,
                    onConfirm: function () {
                      execTool('target_table_delete', { org_id: window.CTX().org, table: tb.name }).then(function (r) {
                        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                        window.AUI.toast(t('toast.saved'), 'success'); drawT(); window.APP.rebuildNav();
                      });
                    }
                  });
                } });
              } }
            ],
            rows: rows
          });
          wrap.appendChild(window.AUI.card({
            title: t('p6.tbl.title'), desc: t('p6.tbl.desc'),
            body: table
          }));
        });
      }
      drawT(); // R3/N1：初始渲染链——tableCard() 构造时即发出 target_table_list（此前 drawT 无调用点，卡永远骨架）
      return wrap;
      }
      var tablesWrap = tableCard();
            /* 卡 1：插件默认值 */
      var timeoutTf = window.AUI.textField({ value: s.apiTimeout || 10000, type: 'number', min: 1000, max: 120000 });
      var timeoutF = window.AUI.field({ label: t('p6.def.timeout'), hint: t('p6.def.timeoutHint') }, timeoutTf.root);
      var retrySel = window.AUI.select({ options: [0, 1, 2, 3, 4, 5].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: s.apiRetries != null ? s.apiRetries : 2 });
      var stratSel = window.AUI.select({ options: [['fixed', t('strat.fixed')], ['exp', t('strat.exp')]], value: s.apiStrategy || 'exp' });
      var mcpRetrySel = window.AUI.select({ options: [0, 1, 2, 3].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: s.mcpRetries != null ? s.mcpRetries : 1 });
      // v0.3.0 §15.3-4：Webhook 重试次数（0–5）与退避策略（fixed/exp）
      var whRetrySel = window.AUI.select({ options: [0, 1, 2, 3, 4, 5].map(function (n) { return [n, t('dlg.retries', { n: n })]; }), value: s.webhook_max_retries != null ? s.webhook_max_retries : 3 });
      var whBackSel = window.AUI.select({ options: [['fixed', t('p6.def.backoffFixed')], ['exp', t('p6.def.backoffExp')]], value: s.webhook_backoff || 'exp' });
      var saveDefaults = window.AUI.button(t('p6.def.save'), { variant: 'primary', onClick: function () {
        var v = Number(timeoutTf.input.value);
        if (!(v >= 1000 && v <= 120000)) { timeoutF.setError(t('err.apiTimeout')); return; }
        timeoutF.setError(null);
        execTool('plugin_settings', { action: 'set', apiTimeout: v, apiRetries: Number(retrySel.select.value),
          apiStrategy: stratSel.select.value, mcpRetries: Number(mcpRetrySel.select.value),
          webhook_max_retries: Number(whRetrySel.select.value), webhook_backoff: whBackSel.select.value }).then(function (r) {
          if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
          window.DASH.settings = r.settings;
          window.AUI.toast(t('toast.defaultsSaved'), 'success');
        });
      } });
      var defaultsCard = window.AUI.card({
        title: t('p6.def.title'), desc: t('p6.def.desc'),
        body: h('div', { class: 'form-grid' },
          timeoutF.root,
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: t('p6.def.apiRetries') }, retrySel.root).root,
            window.AUI.field({ label: t('p6.def.apiStrategy') }, stratSel.root).root,
            window.AUI.field({ label: t('p6.def.mcpRetries') }, mcpRetrySel.root).root,
            window.AUI.field({ label: t('p6.def.testCap') }, h('div', { class: 'mono', style: 'font-size:13px;color:var(--aui-muted);padding:8px 0', text: (s.testCap || 30) + 's（' + t('p6.def.readonly') + '）' })).root,
            window.AUI.field({ label: t('p6.def.webhookRetries') }, whRetrySel.root).root,
            window.AUI.field({ label: t('p6.def.webhookBackoff') }, whBackSel.root).root)),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' }, saveDefaults)
      });

      /* 卡 2：保留策略（v0.3.0 增 outbox 保留：§15.3-5，0=不清理） */
      var logSel = window.AUI.select({ options: [[7, t('p6.days', { n: 7 })], [30, t('p6.days', { n: 30 })], [90, t('p6.days', { n: 90 })], [180, t('p6.days', { n: 180 })]], value: s.logDays || 30 });
      var payloadSel = window.AUI.select({ options: [[3, t('p6.days', { n: 3 })], [7, t('p6.days', { n: 7 })], [14, t('p6.days', { n: 14 })]], value: s.payloadDays || 7 });
      var obSentSel = window.AUI.select({ options: [[0, t('p6.days', { n: 0 })], [3, t('p6.days', { n: 3 })], [7, t('p6.days', { n: 7 })], [14, t('p6.days', { n: 14 })]], value: s.outbox_sent_days != null ? s.outbox_sent_days : 7 });
      var obFailSel = window.AUI.select({ options: [[0, t('p6.days', { n: 0 })], [7, t('p6.days', { n: 7 })], [30, t('p6.days', { n: 30 })], [90, t('p6.days', { n: 90 })]], value: s.outbox_failed_days != null ? s.outbox_failed_days : 30 });
      var saveRetention = window.AUI.button(t('p6.retention.save'), { variant: 'primary', onClick: function () {
        execTool('plugin_settings', { action: 'set', logDays: Number(logSel.select.value), payloadDays: Number(payloadSel.select.value),
          outbox_sent_days: Number(obSentSel.select.value), outbox_failed_days: Number(obFailSel.select.value) }).then(function (r) {
          if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
          window.DASH.settings = r.settings;
          window.AUI.toast(t('toast.retentionSaved'), 'success');
        });
      } });
      var retentionCard = window.AUI.card({
        title: t('p6.retention.title'), desc: t('p6.retention.desc'),
        body: h('div', { class: 'form-grid' },
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: t('p6.retention.logs') }, logSel.root).root,
            window.AUI.field({ label: t('p6.retention.payload') }, payloadSel.root).root,
            window.AUI.field({ label: t('p6.def.outboxSent') }, obSentSel.root).root,
            window.AUI.field({ label: t('p6.def.outboxFailed') }, obFailSel.root).root),
          window.AUI.banner({ tone: 'info', icon: 'clock', text: h('span', {}, t('p6.retention.lastClean', { time: s.lastClean || '—', n: window.AUI.fmt(s.cleaned || 0) })) })),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' }, saveRetention)
      });

      /* 卡 3：元数据位置（只读） */
      function pathRow(label, p) {
        return h('div', { style: 'display:grid;gap:4px' },
          h('span', { style: 'font-size:12px;color:var(--aui-muted)', text: label }),
          h('div', { style: 'display:flex;gap:6px;align-items:center' },
            h('span', { class: 'mono', style: 'font-size:12px;word-break:break-all;flex:1;padding:7px 10px;border-radius:var(--aui-radius);background:var(--aui-subtle)', text: p || '—' }),
            window.AUI.button('', { icon: 'copy', iconOnly: true, variant: 'ghost', title: t('p6.path.copy'), onClick: function () { if (p) window.AUI.copy(p, label + ' · ' + t('common.copied')); } })));
      }
      var pathsCard = window.AUI.card({
        title: t('p6.path.title'), desc: t('p6.path.desc'),
        body: h('div', { style: 'display:grid;gap:10px' },
          pathRow('meta.db', info.meta_db_path),
          pathRow('data.db', info.data_db_path),
          pathRow(t('p6.path.exports'), info.exports_dir))
      });

      /* v0.2.0 卡：通知渠道（v0.3.0：SMTP 加密/认证 Select + 删除确认 Modal，§15.3-1/3） */
      function channelDialog(ch, draw) {
        var cfg = ch ? (ch.config || {}) : {};
        var nameF = window.AUI.field({ label: '名称', required: true }, window.AUI.textField({ value: ch ? ch.name : '' }).root);
        var typeSel = window.AUI.select({ options: [['webhook', t('p6.ch.webhook')], ['smtp', t('p6.ch.smtp')]], value: ch ? ch.type : 'webhook' });
        var urlF = window.AUI.field({ label: 'URL', required: true }, window.AUI.textField({ value: cfg.url || '', placeholder: 'https://…' }).root);
        var shnTf = window.AUI.textField({ value: cfg.secret_header_name || '', placeholder: 'X-Webhook-Secret' });
        var shvTf = window.AUI.textField({ value: '', type: 'password', placeholder: cfg.secret_header_value ? '••••（留空=不修改）' : '密钥值' });
        var hostTf = window.AUI.textField({ value: cfg.host || '', placeholder: 'smtp.example.com' });
        var portTf = window.AUI.textField({ value: cfg.port || 25, type: 'number' });
        var encSel = window.AUI.select({ options: [['none', t('p6.ch.enc.none')], ['starttls', t('p6.ch.enc.starttls')], ['tls', t('p6.ch.enc.tls')]], value: cfg.encryption || 'none' });
        var authSel = window.AUI.select({ options: [['plain', t('p6.ch.auth.plain')], ['login', t('p6.ch.auth.login')], ['none', t('p6.ch.auth.none')]], value: cfg.auth_method || 'plain' });
        var userTf = window.AUI.textField({ value: cfg.username || '' });
        var passTf = window.AUI.textField({ value: '', type: 'password', placeholder: cfg.password ? '••••（留空=不修改）' : '密码' });
        var fromTf = window.AUI.textField({ value: cfg.from || '', placeholder: 'connector@example.com' });
        var toTf = window.AUI.textField({ value: cfg.to || '', placeholder: 'ops@example.com' });
        var whWrap = h('div', { class: 'form-grid' }, urlF.root,
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: '密钥头名（可选）' }, shnTf.root).root,
            window.AUI.field({ label: '密钥头值（可选）' }, shvTf.root).root));
        var smtpWrap = h('div', { class: 'form-grid' },
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: 'Host', required: true }, hostTf.root).root,
            window.AUI.field({ label: 'Port' }, portTf.root).root,
            window.AUI.field({ label: t('p6.ch.encryption') }, encSel.root).root,
            window.AUI.field({ label: t('p6.ch.authMethod') }, authSel.root).root,
            window.AUI.field({ label: 'Username' }, userTf.root).root,
            window.AUI.field({ label: 'Password（留空=不修改）' }, passTf.root).root,
            window.AUI.field({ label: 'From', required: true }, fromTf.root).root,
            window.AUI.field({ label: 'To（逗号分隔）', required: true }, toTf.root).root));
        function syncType() {
          var ty = typeSel.select.value;
          whWrap.style.display = ty === 'webhook' ? '' : 'none';
          smtpWrap.style.display = ty === 'smtp' ? '' : 'none';
        }
        function syncAuth() {
          // §15.3-3：匿名（无认证）隐藏用户名/密码
          var anon = authSel.select.value === 'none';
          userTf.root.style.display = anon ? 'none' : '';
          passTf.root.style.display = anon ? 'none' : '';
          // TLS 建议端口 465（仅新建未手填时联动）
          if (encSel.select.value === 'tls' && (!ch || !cfg.port)) portTf.input.value = '465';
        }
        encSel.select.addEventListener('change', syncAuth);
        authSel.select.addEventListener('change', syncAuth);
        typeSel.select.addEventListener('change', syncType); syncType(); syncAuth();
        window.AUI.dialog({
          title: ch ? ch.name : t('p6.ch.new'), size: 'lg',
          body: h('div', { class: 'form-grid' },
            nameF.root, window.AUI.field({ label: '类型' }, typeSel.root).root, whWrap, smtpWrap),
          buttons: [
            { label: t('common.cancel') },
            { label: t('common.save'), variant: 'primary', onClick: function (d) {
              var anon = authSel.select.value === 'none';
              var channel = { type: typeSel.select.value, name: nameF.root.querySelector('input').value.trim(),
                url: urlF.root.querySelector('input').value.trim(),
                secret_header_name: shnTf.input.value.trim(), secret_header_value: shvTf.input.value.trim(),
                host: hostTf.input.value.trim(), port: Number(portTf.input.value) || 25,
                encryption: encSel.select.value, auth_method: authSel.select.value,
                username: anon ? '' : userTf.input.value.trim(), password: anon ? '' : passTf.input.value.trim(),
                from: fromTf.input.value.trim(), to: toTf.input.value.trim(), enabled: true };
              if (ch) channel.id = ch.id;
              execTool('alert_channels', { org_id: window.CTX().org, action: 'save', channel: channel }).then(function (r) {
                if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                window.AUI.toast(t('toast.saved'), 'success'); d.close(); draw(); window.APP.rebuildNav();
              });
            } },
            { label: t('p6.ch.test'), onClick: function (d) {
              var anon = authSel.select.value === 'none';
              var channel = { type: typeSel.select.value, name: nameF.root.querySelector('input').value.trim() || 'test',
                url: urlF.root.querySelector('input').value.trim(),
                secret_header_name: shnTf.input.value.trim(), secret_header_value: shvTf.input.value.trim(),
                host: hostTf.input.value.trim(), port: Number(portTf.input.value) || 25,
                encryption: encSel.select.value, auth_method: authSel.select.value,
                username: anon ? '' : userTf.input.value.trim(), password: anon ? '' : passTf.input.value.trim(),
                from: fromTf.input.value.trim(), to: toTf.input.value.trim() };
              if (ch) channel.id = ch.id;
              execTool('alert_channels', { org_id: window.CTX().org, action: 'test', channel: channel }).then(function (r) {
                if (r.ok && r.status === 'sent') window.AUI.toast(t('p6.ch.status.sent') + ' · ' + (r.detail || ''), 'success');
                else window.AUI.toast((r.error && r.error.message) || t('p6.ch.status.failed'), 'danger');
              });
            } }
          ]
        });
      }
      var lastChList = { channels: [], outbox: [] }; // §15.3-1 删除确认所需的未投递行计数来源
      var channelsWrap = h('div');
      function drawCh() {
        execTool('alert_channels', { org_id: window.CTX().org, action: 'list' }).then(function (res) {
          if (!res.ok) return;
          lastChList = res;
          channelsWrap.innerHTML = '';
          var rows = (res.channels || []).map(function (ch) {
            return h('div', { class: 'rowlist__row', style: 'cursor:default' },
              h('span', { class: 'rowlist__main' },
                h('span', { class: 'rowlist__title' }, ch.name,
                  ' ', window.AUI.badge(ch.type === 'webhook' ? t('p6.ch.webhook') : t('p6.ch.smtp'), 'info', { size: 'sm' })),
                h('span', { class: 'rowlist__sub mono', text: (ch.config && (ch.config.url || ch.config.host)) || '' })),
              h('span', { class: 'rowlist__meta' },
                window.AUI.badge(ch.enabled ? t('common.state.enabled') : t('common.state.disabled'), ch.enabled ? 'success' : 'neutral', { size: 'sm' }),
                window.AUI.button(t('common.edit'), { variant: 'ghost', onClick: function () { channelDialog(ch, drawCh); } }),
                window.AUI.button(t('common.delete'), { variant: 'ghost', icon: 'trash', onClick: function () {
                  // §15.3-1：删除前确认 Modal——警示未投递（pending/failed）行数
                  var undelivered = ((lastChList.outbox || [])).filter(function (x) { return x.channel_id === ch.id && (x.status === 'pending' || x.status === 'failed'); }).length;
                  window.AUI.confirm({
                    title: t('p6.ch.delTitle'),
                    body: window.AUI.banner({ tone: undelivered ? 'warning' : 'info', text: undelivered ? t('p6.ch.delWarn', { n: undelivered }) : t('p6.ch.delWarnNone') }),
                    confirmLabel: t('common.delete'), danger: true,
                    onConfirm: function () {
                      execTool('alert_channels', { org_id: window.CTX().org, action: 'delete', id: ch.id }).then(function (r) {
                        if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
                        window.AUI.toast(t('toast.saved'), 'success'); drawCh();
                      });
                    }
                  });
                } })));
          });
          var outbox = (res.outbox || []).filter(function (x) { return x.status !== 'sent'; }).map(function (x) {
            return h('div', { class: 'rowlist__row', style: 'cursor:default' },
              h('span', { class: 'rowlist__main' },
                h('span', { class: 'rowlist__title', style: 'font-size:12.5px', text: (x.rule || '') + ' · ' + (x.error || '').slice(0, 60) }),
                h('span', { class: 'rowlist__sub mono', text: x.id })),
              h('span', { class: 'rowlist__meta' },
                window.AUI.badge(x.status === 'failed' ? t('p6.ch.status.failed') : t('p6.ch.status.pending'), 'danger', { size: 'sm' }),
                window.AUI.button(t('p6.ch.retry'), { variant: 'ghost', onClick: function () {
                  execTool('alert_channels', { org_id: window.CTX().org, action: 'redeliver', outbox_id: x.id }).then(function () {
                    window.AUI.toast(t('toast.saved'), 'success'); drawCh();
                  });
                } })));
          });
          channelsWrap.appendChild(window.AUI.card({
            title: t('p6.ch.title'), desc: t('p6.ch.desc'),
            action: window.AUI.button(t('p6.ch.new'), { variant: 'primary', icon: 'plus', onClick: function () { channelDialog(null, drawCh); } }),
            body: h('div', { style: 'display:grid;gap:10px' },
              h('div', { class: 'rowlist' }, rows.length ? rows : [window.AUI.empty({ title: t('p6.ch.new'), bare: true })]),
              outbox.length ? h('div', { style: 'display:grid;gap:8px' },
                window.AUI.sectionTitle(t('p6.ch.outbox')), h('div', { class: 'rowlist' }, outbox)) : null)
          }));
        });
      }
      drawCh();
      /* v0.3.0 §15.1：调用配额（组织级）卡 */
      var qEnSw = window.AUI.switch({ checked: Number(s.org_quota_enabled || 0) === 1, label: t('p6.quota.enable'), desc: t('p6.quota.desc') });
      var qLimitTf = window.AUI.textField({ value: s.org_quota_limit != null ? s.org_quota_limit : 0, type: 'number', min: 0 });
      var qScopeApi = window.AUI.switch({ checked: Number(s.quota_scope_api == null ? 1 : s.quota_scope_api) === 1, label: 'API', desc: '' });
      var qScopeMcp = window.AUI.switch({ checked: Number(s.quota_scope_mcp == null ? 1 : s.quota_scope_mcp) === 1, label: 'MCP', desc: '' });
      function syncQOrg() { qLimitTf.root.style.display = qEnSw.input.checked ? '' : 'none'; }
      qEnSw.input.addEventListener('change', syncQOrg); syncQOrg();
      var quotaOrgCard = window.AUI.card({
        title: t('p6.quota.title'), desc: t('p6.quota.desc'),
        body: h('div', { class: 'form-grid' },
          qEnSw.root,
          window.AUI.field({ label: t('p6.quota.limit') }, qLimitTf.root).root,
          h('div', { class: 'form-grid', 'data-cols': '2' },
            window.AUI.field({ label: t('dlg.api.quotaWindow') + ' · API' }, qScopeApi.root).root,
            window.AUI.field({ label: t('dlg.api.quotaWindow') + ' · MCP' }, qScopeMcp.root).root),
          window.AUI.banner({ tone: 'info', text: t('p6.quota.note') })),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' },
          window.AUI.button(t('p6.quota.save'), { variant: 'primary', onClick: function () {
            execTool('plugin_settings', { action: 'set', org_quota_enabled: !!qEnSw.input.checked,
              org_quota_limit: Math.max(0, Math.round(Number(qLimitTf.input.value) || 0)),
              quota_scope_api: !!qScopeApi.input.checked, quota_scope_mcp: !!qScopeMcp.input.checked }).then(function (r) {
              if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
              window.DASH.settings = r.settings;
              window.AUI.toast(t('toast.quotaSaved'), 'success');
            });
          } }))
      });
      /* v0.3.0 §15.2：操作审计卡（保留天数设置 + 最近 5 条预览入口） */
      var auditRetentionSel = window.AUI.select({ options: [[30, t('p6.days', { n: 30 })], [90, t('p6.days', { n: 90 })], [180, t('p6.days', { n: 180 })], [365, t('p6.days', { n: 365 })]], value: s.audit_retention_days || 90 });
      var auditPreview = h('div', { style: 'display:grid;gap:4px' });
      auditPreview.appendChild(window.AUI.skeletonBlock(3));
      execTool('audit_list', { org_id: window.CTX().org, page: 1, page_size: 5, tz: window.CTX().tz }).then(function (res) {
        auditPreview.innerHTML = '';
        if (!res.ok || !(res.items || []).length) { auditPreview.appendChild(h('p', { class: 'muted', style: 'margin:0;font-size:12px', text: t('p4.audit.emptyTitle') })); return; }
        res.items.forEach(function (x) {
          auditPreview.appendChild(h('div', { style: 'display:flex;gap:8px;font-size:12px;align-items:baseline' },
            h('span', { class: 'mono muted', style: 'font-size:11px', text: window.AUI.hm(x.ts) }),
            h('span', { text: x.actor + ' · ' + x.object_type + '.' + (x.object_id || '') + ' · ' + x.action })));
        });
      });
      var auditCard = window.AUI.card({
        title: t('p6.audit.title'), desc: t('p6.audit.desc'),
        action: window.AUI.button(t('p6.audit.viewAll'), { variant: 'ghost', icon: 'logs', onClick: function () { window.APP.goto('logs', { tab: 'audit' }); } }),
        body: h('div', { class: 'form-grid' },
          window.AUI.field({ label: t('p6.audit.retention'), hint: t('p6.audit.retentionNote') }, auditRetentionSel.root).root,
          window.AUI.sectionTitle(t('p6.audit.recent')), auditPreview),
        foot: h('div', { style: 'display:flex;justify-content:flex-end' },
          window.AUI.button(t('common.save'), { variant: 'primary', onClick: function () {
            execTool('plugin_settings', { action: 'set', audit_retention_days: Number(auditRetentionSel.select.value) }).then(function (r) {
              if (!r.ok) { window.AUI.toast(r.error.message, 'danger'); return; }
              window.DASH.settings = r.settings;
              window.AUI.toast(t('toast.auditSaved'), 'success');
            });
          } }))
      });
      /* v0.2.0 卡：宿主定时对账 */
      var reconCard = window.AUI.card({
        title: t('p6.recon.title'), desc: t('p6.recon.desc'),
        action: window.AUI.button(t('p6.recon.btn'), { variant: 'ghost', icon: 'link', onClick: function () {
          var prompt = t('p6.recon.prompt');
          var bridged = false;
          try {
            var ws = window.__AUI_BRIDGE__;
            if (typeof ws === 'function') bridged = ws(prompt);
          } catch (e) { bridged = false; }
          if (!bridged) {
            window.AUI.dialog({
              title: t('p6.recon.title'), size: 'sm',
              body: h('textarea', { readonly: true, style: 'width:100%;min-height:120px;font-family:var(--aui-font-mono);font-size:12px', text: prompt }),
              buttons: [
                { label: t('guide.copyReq'), icon: 'copy', onClick: function () { window.AUI.copy(prompt, t('guide.copied')); } },
                { label: t('common.close'), variant: 'primary' }
              ]
            });
          }
        } }),
        body: h('p', { style: 'margin:0;font-size:12.5px;color:var(--aui-muted);line-height:1.6', text: t('p6.recon.desc') })
      });
            /* 卡 4：关于（H5 残留清理：无契约外重置入口；演示数据随会话存储生命周期管理） */
      var aboutCard = window.AUI.card({
        title: t('p6.about.title'), desc: t('p6.about.desc'),
        body: h('div', { style: 'display:grid;gap:10px' },
          window.AUI.kv([
            [t('p6.about.version'), window.AUI.badge('v' + info.version, 'info')],
            [t('p6.about.tools'), t('p6.about.toolsVal', { n: info.tools })],
            [t('p6.about.base'), t('p6.about.baseVal')],
            [t('p6.about.ui'), t('p6.about.uiVal')]
          ]),
          h('p', { class: 'muted', style: 'margin:0;font-size:12px;line-height:1.6', text: t('p6.about.demo') }))
      });

      return window.AUI.shell({
        title: t('p6.title'),
        subtitle: t('p6.subtitle'),
        body: [tablesWrap, channelsWrap, reconCard, orgCard(draw), quotaOrgCard, auditCard,
          h('div', { style: 'display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));align-items:start' },
            defaultsCard, retentionCard, pathsCard, aboutCard)],
        footer: h('span', { text: t('p6.foot', { version: info.version, tools: info.tools, tz: window.AUI.tzName() }) })
      });
    }
    draw();
    return mount;
  }

  window.VIEWS.settings = { label: function () { return t('nav.settings'); }, icon: 'settings', render: render };
})();