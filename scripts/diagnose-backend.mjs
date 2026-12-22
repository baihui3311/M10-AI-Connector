/* diagnose-backend：现场诊断包（零依赖，拷到目标机任何目录用 node 运行）
   输出：Node 版本与 node:sqlite 可用性 / 宿主与已装插件版本与路径 /
        直接 spawn 安装副本 server.mjs 的 stdio initialize / tools/list / plugin_settings /
        dashboard_stats（含与不含 __m10_audit 两种形态）真实结果与 stderr / 数据目录可写性。
   末尾输出人读结论（命中哪条根因）。不含任何清库逻辑。
   用法：node diagnose-backend.mjs [DSH工作区路径（默认 D:\deepseek-harness）] */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const argWorkspace = process.argv[2] || 'D:\\deepseek-harness';
const profilesDir = path.join(process.env.USERPROFILE || '', '.dsh', 'profiles');
const dataDir = path.join(process.env.LOCALAPPDATA || process.env.APPDATA || '', 'dsh-ai-connector');
const findings = [];
const note = (s) => findings.push(s);

console.log('════ dsh-ai-connector 现场诊断 ════');
console.log('[1] Node:', process.versions.node);
let sqliteOk = false;
try { createRequire(import.meta.url)('node:sqlite'); sqliteOk = true; console.log('    node:sqlite 可用 ✓'); }
catch (e) { console.log('    ✗ node:sqlite 不可用——Node < 22.5 → server.mjs spawn 即崩（最可能根因）'); note('根因①：升级 Node ≥ 22.19/24（或使用 DSH 宿主自带 runtime）'); }
if (Number(process.versions.node.split('.')[0]) < 22) note('根因①强化：Node 主版本 < 22，必须升级');
console.log('[2] 数据目录:', dataDir, fs.existsSync(dataDir) ? '存在 ✓' : '不存在（首次使用时创建）');
try { fs.accessSync(dataDir, fs.constants.W_OK); console.log('    可写 ✓'); } catch { console.log('    ✗ 不可写——检查权限/杀毒（根因③：以管理员运行一次或修正 ACL）'); note('根因③：数据目录不可写'); }
if (fs.existsSync(path.join(dataDir, 'meta.db'))) console.log('    meta.db 存在（数据保留）✓');

// 探测已装插件（profiles 下各 profile 的 node_modules 内副本）
console.log('[3] 已装 dsh-ai-connector:');
let serverMjs = null;
try {
  for (const prof of fs.readdirSync(profilesDir)) {
    const pj = path.join(profilesDir, prof, 'node_modules', 'dsh-ai-connector', 'package.json');
    if (fs.existsSync(pj)) {
      const v = JSON.parse(fs.readFileSync(pj, 'utf8')).version;
      const sm = path.join(profilesDir, prof, 'node_modules', 'dsh-ai-connector', 'dist', 'server.mjs');
      console.log('    profile', prof, '→ version', v, '| server.mjs:', fs.existsSync(sm) ? '存在 ✓' : '缺失 ✗');
      if (!serverMjs && fs.existsSync(sm)) serverMjs = sm;
    }
  }
  if (!serverMjs) { console.log('    ✗ 未找到已装副本（插件未安装或损坏）'); note('根因④：插件未安装/损坏——重新 add'); }
} catch (e) { console.log('    读取失败:', e.message); }

/* ---- 宿主版本 ---- */
try {
  const wsPkg = JSON.parse(fs.readFileSync(path.join(argWorkspace, 'package.json'), 'utf8'));
  console.log('[4] 宿主工作区:', argWorkspace, '| version', wsPkg.version || '?');
} catch { console.log('[4] 宿主工作区 package.json 不可读（路径参数可自定义）'); }

/* ---- 直接 spawn 安装副本 server.mjs（最小 stdio MCP 客户端，零依赖）---- */
if (serverMjs) {
  console.log('[5] spawn 安装副本 server.mjs（stdio initialize/tools/list/plugin_settings，含/不含 __m10_audit）:');
  const home = fs.mkdtempSync(path.join(process.env.TEMP || '.', 'diag-home-'));
  const child = spawn(process.execPath, [serverMjs], { cwd: home, env: { ...process.env, AI_CONNECTOR_HOME: path.join(home, 'data') }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  let stderrBuf = '';
  const pending = new Map();
  let msgId = 0;
  const send = (obj) => { child.stdin.write(JSON.stringify(obj) + '\n'); };
  const request = (method, params) => new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    send({ jsonrpc: '2.0', id, method, params: params ?? {} });
  });
  child.stderr.on('data', (d) => { stderrBuf += d.toString(); });
  child.stdout.on('data', (d) => {
    buf += d.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
      } catch { /* 非JSON行忽略 */ }
    }
  });
  const callTool = (name, args) => request('tools/call', { name, arguments: args });
  await new Promise((r) => setTimeout(r, 800)); // 等 server 就绪
  const init = await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'diag', version: '0.0.0' } });
  const serverInfoV = init?.result?.serverInfo?.version;
  console.log('    initialize: serverInfo.version =', serverInfoV, serverInfoV ? '✓' : '✗');
  const tools = await request('tools/list', {});
  console.log('    tools/list:', (tools?.result?.tools ?? []).length, '个工具');
  const ps = await callTool('plugin_settings', { action: 'get' });
  const psText = (() => { try { return JSON.parse(ps?.result?.content?.[0]?.text ?? '{}'); } catch { return {}; } })();
  console.log('    plugin_settings.version =', psText.version, '| ok =', psText.ok);
  const dsNoMarker = await callTool('dashboard_stats', { org_id: 'org_default' });
  const dsNoMarkerText = (() => { try { return JSON.parse(dsNoMarker?.result?.content?.[0]?.text ?? '{}'); } catch { return {}; } })();
  console.log('    dashboard_stats(无 marker): isError =', dsNoMarker?.result?.isError ?? false, '| ok =', dsNoMarkerText.ok, '| version =', dsNoMarkerText.version);
  const dsMarker = await callTool('dashboard_stats', { org_id: 'org_default', __m10_audit: { source: 'panel', actor: 'diag' } });
  const dsMarkerErr = dsMarker?.error?.message || (dsMarker?.result?.isError ? (dsMarker?.result?.content?.[0]?.text || '') : '');
  const dsMarkerOk = (() => { try { return JSON.parse(dsMarker?.result?.content?.[0]?.text ?? '{}').ok; } catch { return false; } })();
  console.log('    dashboard_stats(带 __m10_audit): isError =', dsMarker?.result?.isError ?? '?', '| ok =', dsMarkerOk, dsMarkerErr ? '| err = ' + String(dsMarkerErr).slice(0, 100) : '');
  if (dsMarkerErr && /invalid|param|unknown|unexpected|additional/i.test(dsMarkerErr + ' ' + String(dsMarker?.error?.message ?? ''))) note('根因②：宿主/mcp-client 拒绝 __m10_audit marker → 升级插件 ≥ 0.4.3（已内置降级重试）');
  if (!serverInfoV) note('根因①（强化）：server 无 initialize 响应——Node runtime 或 spawn 失败，见上方 stderr');
  console.log('    server stderr:', stderrBuf.trim() ? stderrBuf.trim().slice(0, 300) : '（空）');
  child.kill();
  fs.rmSync(home, { recursive: true, force: true });
}

/* ---- 结论 ---- */
console.log('\n════ 结论 ════');
if (findings.length) findings.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
else console.log('  未命中已知根因——请把本输出完整发回协助分析。');
console.log('（本诊断不含任何清库逻辑；数据目录只读探测）');
