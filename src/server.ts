/* MCP stdio server 入口：37 工具 + instructions + 父进程存活轮询 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Store, resolveDataHome } from './store.ts';
import { VERSION } from './version.ts';
import { buildTools } from './tools.ts';
import { closeAllUpstreams } from './upstream.ts';
import { PRESET_TEXT } from './preset.ts';

// R11：数据目录初始化失败（权限/杀毒拦截目录创建）给出可读错误而非裸堆栈；目录按实际解析输出（0.4.9 平台惯例化，不再硬编码 %LOCALAPPDATA% 文案）
let store: import('./store.ts').Store;
try {
  store = new Store();
} catch (e) {
  console.error('[dsh-ai-connector] 数据目录初始化失败：' + String((e as Error).message ?? e));
  let homeForMsg = '';
  try { homeForMsg = resolveDataHome(); } catch { homeForMsg = process.env.AI_CONNECTOR_HOME || '<数据目录>'; }
  console.error('[dsh-ai-connector] 请检查 ' + homeForMsg + ' 的写权限（杀毒/EDR 可能拦截目录创建），或以管理员运行一次宿主。');
  process.exit(1);
}
const { tools, dispatch } = buildTools(store);
void tools;

const server = new Server(
  { name: 'ai_connector', version: VERSION }, // P1：运行时读包内 package.json（单一来源）
  {
    capabilities: { tools: {} },
    instructions: PRESET_TEXT,
  },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.filter(t => !t.internal).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
}));

server.setRequestHandler(CallToolRequestSchema, async req => {
  const name = String(req.params.name ?? '');
  const args = (req.params.arguments ?? {}) as Record<string, unknown>;
  return dispatch(name, args);
});

// M11：stdio 断开即退出（宿主快速重启窗口不留双 server 进程）
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
process.on('exit', () => { store.close(); });
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
function shutdown(): void {
  closeAllUpstreams().finally(() => { try { store.close(); } catch { /* ignore */ } process.exit(0); });
}

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // 父进程存活轮询（2s）：宿主被强杀时随动退出（范式同款兜底）
  const parent = process.ppid;
  const timer = setInterval(() => {
    try { if (process.ppid !== parent) { shutdown(); } } catch { /* ignore */ }
  }, 2000);
  timer.unref?.();
}

main().catch(e => {
  console.error('[ai-connector] server 启动失败：', e);
  process.exit(1);
});
