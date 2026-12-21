/* 上游 MCP 客户端引擎：stdio / Streamable HTTP / SSE 三传输，工具发现与调用（会话缓存） */
import { VERSION } from './version.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';

export interface UpstreamCfg {
  transport: string; command: string; args: string[]; workdir: string; url: string;
  headers: Array<[string, string]>; env: Array<{ k: string; v: string; secret?: boolean }>;
  sessionTimeout: number;
}

const sessions = new Map<string, { client: Client; close(): Promise<void> }>();

async function openSession(connectorId: string, cfg: UpstreamCfg): Promise<Client> {
  const hit = sessions.get(connectorId);
  if (hit) return hit.client;
  const client = new Client({ name: 'dsh-ai-connector', version: VERSION }, { capabilities: {} });
  let transport;
  if (cfg.transport === 'stdio') {
    if (!cfg.command) throw Object.assign(new Error('stdio 连接器缺少启动命令'), { kind: 'connect_failed' });
    // M10：用户未配 env 时省略字段（SDK 传 env 即不继承父环境，Windows 下 PATH 丢失）；非空时叠加用户变量
    const userEnv: Record<string, string> = {};
    for (const e of cfg.env ?? []) if (e.k) userEnv[e.k] = e.v;
    const envOpt: { env?: Record<string, string> } = Object.keys(userEnv).length ? { env: { ...process.env, ...userEnv } as Record<string, string> } : {};
    transport = new StdioClientTransport({ command: cfg.command, args: cfg.args ?? [], cwd: cfg.workdir || undefined, ...envOpt });
  } else if (cfg.transport === 'http') {
    if (!cfg.url) throw Object.assign(new Error('http 连接器缺少 Server URL'), { kind: 'connect_failed' });
    const headers: Record<string, string> = {};
    for (const [k, v] of cfg.headers ?? []) headers[k] = v;
    transport = new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers } });
  } else if (cfg.transport === 'sse') {
    if (!cfg.url) throw Object.assign(new Error('sse 连接器缺少 Server URL'), { kind: 'connect_failed' });
    const headers: Record<string, string> = {};
    for (const [k, v] of cfg.headers ?? []) headers[k] = v;
    transport = new SSEClientTransport(new URL(cfg.url), { eventSourceInit: { headers } as unknown as EventSourceInit, requestInit: { headers } });
  } else {
    throw Object.assign(new Error(`未知传输方式：${cfg.transport}`), { kind: 'connect_failed' });
  }
  const entry = {
    client,
    close: async () => { try { await client.close(); } catch { /* ignore */ } },
  };
  try {
    await client.connect(transport);
  } catch (e) {
    entry.close().catch(() => {});
    throw Object.assign(new Error(`上游连接失败：${String((e as Error).message ?? e)}`), { kind: 'connect_failed' });
  }
  // M11：上游断开/出错即驱逐缓存（后续调用重连，不复用死会话）
  (client as unknown as { onclose?: () => void }).onclose = () => {
    if (sessions.get(connectorId) === entry) sessions.delete(connectorId);
  };
  sessions.set(connectorId, entry);
  return client;
}

export async function closeUpstream(connectorId: string): Promise<void> {
  const hit = sessions.get(connectorId);
  if (hit) { sessions.delete(connectorId); await hit.close(); }
}

/** 供发现工具/测试等场景使用：打开（或复用）上游会话 */
export async function openSessionPublic(connectorId: string, cfg: UpstreamCfg): Promise<Client> {
  return openSession(connectorId, cfg);
}

export async function closeAllUpstreams(): Promise<void> {
  for (const [id, entry] of sessions) { sessions.delete(id); await entry.close().catch(() => {}); }
}

/** 有界调用：list_tools 校验存在 → tools/call，带超时 */
export async function callUpstreamTool(
  connectorId: string, cfg: UpstreamCfg, toolName: string, args: Record<string, unknown>, timeoutMs: number,
): Promise<{ ok: boolean; structured: unknown; text: string; isError: boolean; ms: number; error?: { kind: string; message: string } }> {
  const t0 = Date.now();
  let client: Client;
  try {
    client = await openSession(connectorId, cfg);
  } catch (e) {
    return { ok: false, structured: null, text: '', isError: true, ms: Date.now() - t0, error: (e as { kind?: string }).kind
      ? (e as unknown as { kind: string; message: string })
      : { kind: 'connect_failed', message: String((e as Error).message ?? e) } };
  }
  try {
    const listed = await withTimeout(client.listTools(), timeoutMs, 'list_tools 超时');
    const found = (listed.tools ?? []).some(t => t.name === toolName);
    if (!found) {
      return { ok: false, structured: null, text: '', isError: true, ms: Date.now() - t0,
        error: { kind: 'validation_failed', message: `上游未暴露工具 ${toolName}（可能已下线/改名）` } };
    }
    const res = await withTimeout(client.callTool({ name: toolName, arguments: args }), timeoutMs, 'tools/call 超时');
    const content = (res.content ?? []) as Array<{ text?: string }>;
    const text = content.map(b => (typeof b.text === 'string' ? b.text : '')).join('');
    const isError = res.isError === true;
    return { ok: !isError, structured: res.structuredContent ?? null, text, isError, ms: Date.now() - t0 };
  } catch (e) {
    const msg = String((e as Error).message ?? e);
    // M11：调用失败（断连/超时）后驱逐会话缓存
    sessions.delete(connectorId);
    try { await client.close(); } catch { /* ignore */ }
    return { ok: false, structured: null, text: '', isError: true, ms: Date.now() - t0,
      error: { kind: /timed? ?out|abort/i.test(msg) ? 'timeout' : 'connect_failed', message: msg } };
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}（${ms}ms）`)), ms);
    p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}
