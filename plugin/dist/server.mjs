/* MCP stdio server 入口：37 工具 + instructions + 父进程存活轮询 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Store } from "./store.js";
import { buildTools } from "./tools.js";
import { closeAllUpstreams } from "./upstream.js";
import { PRESET_TEXT } from "./preset.js";
const store = new Store();
const { tools, dispatch } = buildTools(store);
void tools;
const server = new Server({ name: 'ai_connector', version: '0.3.3' }, {
    capabilities: { tools: {} },
    instructions: PRESET_TEXT,
});
server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.filter(t => !t.internal).map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
}));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = String(req.params.name ?? '');
    const args = (req.params.arguments ?? {});
    return dispatch(name, args);
});
// M11：stdio 断开即退出（宿主快速重启窗口不留双 server 进程）
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
process.on('exit', () => { store.close(); });
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
function shutdown() {
    closeAllUpstreams().finally(() => { try {
        store.close();
    }
    catch { /* ignore */ } process.exit(0); });
}
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    // 父进程存活轮询（2s）：宿主被强杀时随动退出（范式同款兜底）
    const parent = process.ppid;
    const timer = setInterval(() => {
        try {
            if (process.ppid !== parent) {
                shutdown();
            }
        }
        catch { /* ignore */ }
    }, 2000);
    timer.unref?.();
}
main().catch(e => {
    console.error('[ai-connector] server 启动失败：', e);
    process.exit(1);
});
