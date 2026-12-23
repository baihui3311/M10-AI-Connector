/* glue 入口：MCP stdio 挂载 + /connector 命令族 + tools/post-execute 卡片 + Web 面板同源路由 */
import { fileURLToPath } from 'node:url';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import * as McpClient from '@deepseek-ai/dsh-mcp-client';
import { formatCard, formatOverview, formatTasks } from './cards.js';
import { GLUE_CALL_PREFIX, isOwnCall, extractToolJson, additiveContent, executeHostToolCall } from './result.js';
import { setupWebPanel, createPanelCallTool } from './web.js';

export const name = 'dsh-ai-connector';
export const inject = ['commands', 'tools'];

const PREFIX = 'mcp__ai_connector__';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function callTool(ctx, tool, args, inv, source = 'command') {
  // 0.4.8：经 executeHostToolCall 形态自适应执行（打包版宿主 batch 形态 / monorepo 单调用形态双兼容）
  const result = await executeHostToolCall(ctx.tools, {
    callId: ToolCallId(`${GLUE_CALL_PREFIX}${tool}-${Date.now()}`),
    name: `${PREFIX}${tool}`,
    // §15.2 审计来源：命令路径 marker（source=command，actor=model）
    arguments: { ...(args ?? {}), __m10_audit: { source, actor: 'model' } },
    agent: inv?.agent,
    signal: inv?.signal,
  });
  return extractToolJson(result);
}
const okText = (t) => ({ kind: 'success', text: t });
const failText = (t) => ({ kind: 'error', text: t });

async function overviewCmd(ctx, inv) {
  const [dash, tasks] = await Promise.all([
    callTool(ctx, 'dashboard_stats', {}, inv),
    callTool(ctx, 'task_list', {}, inv),
  ]);
  const unbound = (tasks.items ?? []).filter(t => t.enabled && !t.host_schedule_id).length;
  return okText(formatOverview({ dash, unbound }) + '\n' + (tasks.items?.length ? '\n' + formatTasks(tasks) : ''));
}

async function apiCmd(ctx, inv, sub, arg) {
  switch ((sub ?? 'list').toLowerCase()) {
    case 'list': {
      const r = await callTool(ctx, 'api_list', arg ? { keyword: arg } : {}, inv);
      return okText(formatCard('api_list', r) + '\n/connector api test|on|off <名称或id> · new 引导新建');
    }
    case 'test': {
      if (!arg) return failText('用法：/connector api test <名称或id>');
      const found = await resolveConnectorId(ctx, 'api_list', arg);
      if (!found) return failText(`未找到连接器：${arg}`);
      const r = await callTool(ctx, 'api_test', { id: found }, inv);
      const t = r.result ?? {};
      return okText(t.ok
        ? `✅ 连接测试通过 · ${t.cost}ms（${found}）`
        : `❌ 连接测试失败 · ${t.category} · ${t.cost ?? '?'}ms\n${t.msg ?? ''}\n建议：${t.advice ?? '—'}`);
    }
    case 'on':
    case 'off': {
      if (!arg) return failText(`用法：/connector api ${sub} <名称或id>`);
      const found = await resolveConnectorId(ctx, 'api_list', arg);
      if (!found) return failText(`未找到连接器：${arg}`);
      const r = await callTool(ctx, 'api_update', { id: found, enabled: sub === 'on' }, inv);
      return r.ok !== false ? okText(`连接器 ${found} 已${sub === 'on' ? '启用' : '停用'}${sub === 'off' ? ' · 后续调用将被拒绝' : ''}`) : failText(r.error?.message ?? '更新失败');
    }
    case 'new':
      return okText('🆕 新建 API 连接器（引导式，由模型多轮完成）\n流程：api_create（默认停用）→ api_test → endpoint_save（映射）→ call_start dry_run → api_update 启用。\n请告诉我：名称、Base URL、认证方式与参数、以及要接入的接口。');
    default:
      return failText('未知子命令。可用：list [关键词] | new | test <名称或id> | on|off <名称或id>');
  }
}

async function mcpCmd(ctx, inv, sub, arg) {
  switch ((sub ?? 'list').toLowerCase()) {
    case 'list': {
      const r = await callTool(ctx, 'mcp_list', arg ? { keyword: arg } : {}, inv);
      return okText(formatCard('mcp_list', r) + '\n/connector mcp test|tools|on|off <名称或id> · new 引导新建');
    }
    case 'test': {
      if (!arg) return failText('用法：/connector mcp test <名称或id>');
      const found = await resolveConnectorId(ctx, 'mcp_list', arg);
      if (!found) return failText(`未找到 Server：${arg}`);
      const r = await callTool(ctx, 'mcp_test', { id: found }, inv);
      const t = r.result ?? {};
      return okText(t.ok ? `✅ 连接测试通过 · ${t.cost}ms${t.server ? ' · ' + t.server : ''}（${found}）` : `❌ 连接测试失败 · ${t.category} · ${t.msg ?? ''}\n建议：${t.advice ?? '—'}`);
    }
    case 'tools': {
      if (!arg) return failText('用法：/connector mcp tools <名称或id>');
      const found = await resolveConnectorId(ctx, 'mcp_list', arg);
      if (!found) return failText(`未找到 Server：${arg}`);
      const r = await callTool(ctx, 'mcp_tools_refresh', { id: found }, inv);
      if (r.ok === false) return failText(r.error?.message ?? '发现失败');
      return okText(`🧰 已发现 ${r.total} 个工具（${found}）：\n` + (r.tools ?? []).map(t => `${t.checked ? '●' : '○'} ${t.name}${t.mapping === 'invalid' ? '（失效）' : ''} · ${t.desc ?? ''}`).join('\n'));
    }
    case 'on':
    case 'off': {
      if (!arg) return failText(`用法：/connector mcp ${sub} <名称或id>`);
      const found = await resolveConnectorId(ctx, 'mcp_list', arg);
      if (!found) return failText(`未找到 Server：${arg}`);
      const r = await callTool(ctx, 'mcp_update', { id: found, enabled: sub === 'on' }, inv);
      return r.ok !== false ? okText(`Server ${found} 已${sub === 'on' ? '启用' : '停用'}`) : failText(r.error?.message ?? '更新失败');
    }
    case 'new':
      return okText('🆕 新建 MCP Server（引导式）\n流程：mcp_create（默认停用）→ mcp_test → mcp_tools_refresh → mcp_tool_map（勾选+映射）→ call_start dry_run → mcp_update 启用。\n请告诉我：名称、传输方式（stdio/SSE/HTTP）与连接参数。');
    default:
      return failText('未知子命令。可用：list [关键词] | new | test <名称或id> | tools <名称或id> | on|off <名称或id>');
  }
}

async function resolveConnectorId(ctx, listTool, nameOrId) {
  const r = await callTool(ctx, listTool, {}, undefined);
  const hit = (r.items ?? []).find(x => x.id === nameOrId || x.name === nameOrId);
  return hit ? hit.id : null;
}

async function callCmd(ctx, inv, conn, target, flags) {
  if (!conn || !target) return failText('用法：/connector call <连接器> <端点或工具> [--dry]');
  const dry = /\-\-dry/.test(flags ?? '');
  const cid = await resolveConnectorId(ctx, 'api_list', conn) ?? await resolveConnectorId(ctx, 'mcp_list', conn);
  if (!cid) return failText(`未找到连接器：${conn}`);
  const start = await callTool(ctx, 'call_start', { connector_id: cid, target, dry_run: dry }, inv);
  if (start.ok === false) return failText(`调用发起失败：${start.error?.message}`);
  let last = start;
  for (let i = 0; i < 8; i++) {
    await sleep(800);
    last = await callTool(ctx, 'call_status', { call_id: start.call_id }, inv);
    if (last.status !== 'running') break;
  }
  return okText(`${formatCard('call_status', last) ?? ''}\ncall_id=${start.call_id}${last.status === 'running' ? '（未完成可继续用 call_status 轮询）' : ''}`);
}

async function logsCmd(ctx, inv, kw) {
  const r = await callTool(ctx, 'list_logs', kw ? { keyword: kw } : {}, inv);
  return okText(formatCard('list_logs', r));
}

async function exceptionsCmd(ctx, inv, arg) {
  const all = (arg ?? '').trim().toLowerCase() === 'all';
  const r = await callTool(ctx, 'list_exceptions', all ? { all: true } : {}, inv);
  return okText(formatCard('list_exceptions', r, { all }) ?? '（无工单）');
}

async function retryCmd(ctx, inv, id, flags) {
  if (!id) return failText('用法：/connector retry <工单号> [--allow-disabled]');
  const allow = /--allow-disabled/.test(flags ?? '');
  const start = await callTool(ctx, 'exception_retry', { id, allow_disabled: allow }, inv);
  if (start.ok === false) return failText(start.error?.code === 'disabled_confirm'
    ? '连接器已停用：重试将临时放行本次调用。确认后执行 /connector retry ' + id + ' --allow-disabled（面板路径会先弹确认框）'
    : `重试发起失败：${start.error?.message}`);
  let last = start;
  for (let i = 0; i < 8; i++) {
    await sleep(800);
    last = await callTool(ctx, 'call_status', { call_id: start.call_id }, inv);
    if (last.status !== 'running') break;
  }
  return okText(`${formatCard('call_status', last) ?? ''}\ncall_id=${start.call_id} · 工单 ${id}`);
}

async function settingsCmd(ctx, inv) {
  const r = await callTool(ctx, 'plugin_settings', { action: 'get' }, inv);
  return okText(formatCard('plugin_settings', r) ?? JSON.stringify(r));
}

/* §15.2：/connector audit [关键词] —— 审计卡（只读，命令族 8→9） */
async function auditCmd(ctx, inv, kw) {
  const r = await callTool(ctx, 'audit_list', kw ? { keyword: kw, page_size: 20 } : { page_size: 20 }, inv);
  if (r.ok === false) return failText(r.error?.message ?? '审计检索失败');
  const items = r.items ?? [];
  const body = items.map(x => `${fmtAudTime(x.ts)} [${x.action}] ${x.object_type}·${x.object_id} — ${x.actor}（${x.source}）${x.summary ? ' · ' + String(x.summary).slice(0, 60) : ''}`).join('\n');
  return okText(`🧾 操作审计 ${r.total ?? items.length} 条（每页 20，audit_list 只读）\n${body || '（暂无审计记录）'}`);
}
function fmtAudTime(ts) {
  const d = new Date(Number(ts));
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function apply(ctx) {
  // 1. 程序化挂载 MCP stdio 条目（import.meta.url 解析已安装包内 dist/server.mjs）
  const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
  const env = {};
  if (process.env.AI_CONNECTOR_HOME) env.AI_CONNECTOR_HOME = process.env.AI_CONNECTOR_HOME;
  ctx.plugin(McpClient, {
    serverName: 'ai_connector',
    transport: 'stdio',
    command: process.execPath,
    args: [serverPath],
    env,
    failOnStartupError: true,
    toolCallTimeoutMs: 60000,
  });

  // 2. /connector 命令族 + post-execute 富渲染（生命周期：先 drain 再释放）
  ctx.effect(function* () {
    const active = [];
    yield async () => { await Promise.allSettled(active); };
    const disposeCmd = ctx.commands.register({
      definitionId: 'ai-connector',
      name: 'connector',
      description: '第三方系统统一接入：/connector [api|mcp|call|logs|audit|exceptions|retry|settings]',
      handler: (inv) => {
        const p = dispatch(ctx, inv);
        active.push(p);
        return p;
      },
    });
    const disposeHook = ctx.on('tools/post-execute', (async (exec, result, next) => {
      const decision = await next();
      if (decision.kind !== 'accept') return decision;
      if (isOwnCall(exec)) return decision;
      if (!exec.name.startsWith(PREFIX) || result.isError) return decision;
      const tool = exec.name.slice(PREFIX.length);
      const text = (result.content ?? []).map(b => (typeof b.text === 'string' ? b.text : '')).join('');
      let data;
      try { data = JSON.parse(text); } catch { return decision; }
      const card = formatCard(tool, data);
      if (!card) return decision;
      const base = decision.content ?? result.content;
      return { kind: 'accept', content: additiveContent(base, card) };
    }));
    yield () => { disposeCmd(); disposeHook(); };
  }, 'dsh-ai-connector lifecycle');

  // 3. Web 面板同源路由（宿主 webServer 缺失时面板面静默缺席，命令面不受影响）；§15.2 面板审计 actor 取账号 name
  const getPanelActor = async () => {
    try {
      const p = await ctx.remote?.account?.getProfile?.();
      return (p && (p.name || p.displayName || p.account)) || 'panel';
    } catch { return 'panel'; }
  };
  setupWebPanel(ctx, createPanelCallTool(ctx.tools, ToolCallId, getPanelActor));
}

async function dispatch(ctx, inv) {
  const raw = (inv.rawInput ?? '').trim();
  const [sub, ...rest] = raw.split(/\s+/);
  const arg = rest.join(' ');
  try {
    switch ((sub ?? '').toLowerCase()) {
      case '': return await overviewCmd(ctx, inv);
      case 'api': { const [s, ...r] = arg.split(/\s+/); return await apiCmd(ctx, inv, s, r.join(' ')); }
      case 'mcp': { const [s, ...r] = arg.split(/\s+/); return await mcpCmd(ctx, inv, s, r.join(' ')); }
      case 'call': { const [c, t, ...f] = arg.split(/\s+/); return await callCmd(ctx, inv, c, t, f.join(' ')); }
      case 'logs': return await logsCmd(ctx, inv, arg || undefined);
      case 'audit': return await auditCmd(ctx, inv, arg || undefined);
      case 'exceptions': return await exceptionsCmd(ctx, inv, arg);
      case 'retry': { const [id, ...fl] = arg.trim().split(/\s+/); return await retryCmd(ctx, inv, id, fl.join(' ')); }
      case 'settings': return await settingsCmd(ctx, inv);
      default:
        return failText('未知子命令。可用：/connector · api · mcp · call · logs · audit · exceptions · retry · settings');
    }
  } catch (e) {
    return failText(`命令执行异常：${String(e?.message ?? e)}`);
  }
}
