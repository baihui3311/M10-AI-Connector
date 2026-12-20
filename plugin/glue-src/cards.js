/* 文本卡（人类会话面）：/connector 命令族与 post-execute 富渲染（一期中文卡；面板双语） */
import { fmtDate } from './util.js';

function lines(...xs) { return xs.filter(x => x !== undefined && x !== null && x !== '').join('\n'); }

function bar(total, ok, fail, rej) {
  const rate = total ? (ok / total * 100).toFixed(1) : '100.0';
  return `今日调用 ${total} · 成功 ${ok} · 失败 ${fail} · 已拒绝 ${rej} · 成功率 ${rate}%`;
}

export function formatCard(tool, data, opts = {}) {
  if (!data || typeof data !== 'object') return null;
  if (tool === 'api_list' || tool === 'mcp_list') {
    const items = data.items ?? [];
    const head = tool === 'api_list' ? '🔌 API 连接器' : '🛠 MCP Server';
    const body = items.length
      ? items.map(x => `${x.enabled ? '●' : '○'} ${x.name}（${x.id}）${x.desc ? ' · ' + x.desc : ''} · 最近测试：${x.last_test ? (x.last_test.ok ? '通过 ' + x.last_test.cost + 'ms' : '失败(' + (x.last_test.category || '?') + ')') : '未测试'}`).join('\n')
      : '（空）';
    return lines(`${head} ${items.length} 个`, body);
  }
  if (tool === 'list_logs') {
    const items = data.items ?? [];
    const s = data.stats ?? {};
    const body = items.slice(0, 20).map(l =>
      `${fmtDate(l.ts_display || l.ts)} [${l.status === 'success' ? '成功' : l.status === 'fail' ? '失败' : '已拒绝'}] ${l.connector_id}·${l.iface} — ${l.duration}ms${l.rows_written != null ? ` · ${l.rows_written}行` : ''}${l.ticket ? ' · ' + l.ticket : ''}`).join('\n');
    return lines(`📡 调用日志 ${data.total ?? items.length} 条（成功 ${s.success ?? 0} · 失败 ${s.fail ?? 0} · 已拒绝 ${s.rejected ?? 0}）`,
      body || '（无记录）');
  }
  if (tool === 'list_exceptions') {
    const items = data.items ?? [];
    const c = data.counts ?? {};
    const body = items.slice(0, 10).map(t =>
      `⚠ ${t.id} [${t.status === 'pending' ? '待处理' : t.status === 'processing' ? '处理中' : t.status === 'resolved' ? '已解决' : '已忽略'}] ${t.category}·${t.level === 'high' ? '高' : t.level === 'mid' ? '中' : '低'} · ${t.connector_id}·${t.iface} ×${t.count} — ${(t.summary || '').slice(0, 60)}`).join('\n');
    return lines(`🧯 异常工单 ${items.length} 条（待处理 ${c.pending ?? 0} · 处理中 ${c.processing ?? 0} · 今日已解决 ${c.resolved_today ?? 0} · 已忽略 ${c.ignored ?? 0}）`,
      body || '暂无未解决异常，运行良好', opts.all ? '' : '（默认仅未解决；/connector exceptions all 查看全部）');
  }
  if (tool === 'exception_info') {
    const t = data.ticket ?? data;
    return lines(`🛠 异常工单 ${t.id} [${t.status}]`,
      `分类：${t.category} · 级别：${t.level === 'high' ? '高' : t.level === 'mid' ? '中' : '低'} · 发生 ×${t.count}`,
      `来源：${t.connector_id} · ${t.iface}`,
      `摘要：${(t.summary || '').slice(0, 100)}`,
      t.note ? `备注：${t.note}` : undefined,
      `处理：/connector retry ${t.id} 或面板「异常与告警」视图`);
  }
  if (tool === 'call_status') {
    if (data.status === 'running') {
      return lines(`📡 调用 运行中（call_id=${data.call_id}）`, `阶段：${data.phase ?? '排队'} · 耗时 ${data.elapsed_ms ?? 0}ms`, '（未完成可继续用 call_status 轮询）');
    }
    if (data.status === 'completed') {
      return lines(`✅ 调用完成（call_id=${data.call_id}）`,
        `连接器：${data.connector} · 目标：${data.target} · 耗时 ${data.duration_ms}ms${data.dry_run ? ' · dry_run 未写入' : (data.rows_written != null ? ` · 写入 ${data.rows_written} 行 → ${data.table || '?'}` : '')}`,
        data.log_id ? `日志：${data.log_id}` : undefined);
    }
    if (data.status === 'rejected') return lines(`⛔ 调用被拒绝（call_id=${data.call_id}）`, data.error?.message ?? '连接器停用');
    return lines(`❌ 调用失败（call_id=${data.call_id}）`,
      `连接器：${data.connector} · 目标：${data.target}`,
      `错误：${data.error?.code ?? ''} ${data.error?.message ?? ''}`,
      data.ticket_id ? `工单：${data.ticket_id}（/connector retry ${data.ticket_id}）` : undefined,
      data.log_id ? `日志：${data.log_id}` : undefined);
  }
  if (tool === 'plugin_settings') {
    const s = data.settings ?? {};
    return lines('⚙ M10 AI Connector 设置',
      `API 默认：超时 ${s.apiTimeout}ms · 重试 ${s.apiRetries} 次 · 策略 ${s.apiStrategy === 'exp' ? '指数退避' : '固定间隔'} · MCP 重试 ${s.mcpRetries} 次`,
      `保留：日志 ${s.logDays} 天 / 报文 ${s.payloadDays} 天 · outbox sent ${s.outbox_sent_days} 天 / 非 sent ${s.outbox_failed_days} 天（0=不清理） · 审计 ${s.audit_retention_days} 天 · 上次清理 ${s.lastClean || '—'}（清理 ${s.cleaned ?? 0} 条）`,
      `配额：组织级每日 ${Number(s.org_quota_enabled) === 1 ? `启用（上限 ${s.org_quota_limit}，API${Number(s.quota_scope_api) === 1 ? '含' : '不含'}/MCP${Number(s.quota_scope_mcp) === 1 ? '含' : '不含'}）` : '关闭'} · Webhook 重试 ${s.webhook_max_retries} 次（${s.webhook_backoff === 'fixed' ? '固定' : '指数'}退避）`,
      `元数据：${data.meta_db_path}`,
      `版本 v${data.version} · ${data.tools} 个工具`);
  }
  return null;
}

/** /connector 总览卡（组合多个工具出参） */
export function formatOverview(parts) {
  const { dash, unbound } = parts;
  const s = dash.stats;
  return lines('📊 M10 AI Connector 总览',
    `接入：${s.apiEnabled + s.mcpEnabled} 个（API ${s.apiEnabled} · MCP ${s.mcpEnabled}）· ${bar(s.total, s.ok, s.fail, s.rej)}`,
    `待处理异常 ${s.pending}（今日新增 ${s.newToday}）`,
    unbound > 0 ? `⚠ ${unbound} 个启用任务定时未绑定（不会触发）` : undefined,
    dash.alerts?.length ? `🔔 最近告警：${fmtDate(dash.alerts[0].time)} ${dash.alerts[0].rule} · ${dash.alerts[0].desc}` : undefined,
    '命令：/connector api|mcp|call|logs|audit|exceptions|retry|settings');
}

export function formatTasks(tasks) {
  const items = tasks.items ?? [];
  return lines(`🗓 采集任务 ${items.length} 个`,
    items.map(t => `${t.enabled ? '●' : '○'} ${t.task_id} ${t.name} · ${t.connector}/${t.target_name ?? t.target} · ${t.host_schedule_id ? '已绑定 ' + t.host_schedule_id : '⚠ 未绑定宿主定时'}`).join('\n') || '（空）');
}
