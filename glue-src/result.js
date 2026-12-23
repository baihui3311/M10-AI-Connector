/* result：glue 自有 callId 品牌与 JSON 抽取（R5 对齐宿主 0.3.0 包装层语义，范式 dsh-sqlite-backup 同构） */
export const GLUE_CALL_PREFIX = 'glue-ai-connector-';
export function isOwnCall(exec) {
  return typeof exec.callId === 'string' && exec.callId.startsWith(GLUE_CALL_PREFIX);
}
/** 从宿主 execute 结果中抽取工具 JSON。
 *  R5 根因修复：宿主 0.3.0-rc.4 的 result.value 是包装层（{ content: [{text: JSON}] }），
 *  真正出参在 value.content[].text——旧实现见 value 是对象即直返，面板/命令面拿到包装对象
 *  （无 stats 等字段）→ P1 读 yesterdaySame 抛 TypeError（真实宿主截图复现）。
 *  解析顺序：value.content 文本 → result.content 文本 → 'Error: ' 前缀 → isError → value 字符串/出参形状兜底。 */
export function extractToolJson(result) {
  const valueBlocks = result?.value?.content;
  const blocks = Array.isArray(valueBlocks) ? valueBlocks : result?.content;
  const text = (blocks ?? []).map(b => (typeof b?.text === 'string' ? b.text : '')).join('');
  try { return JSON.parse(text); } catch { /* fallthrough */ }
  if (text.startsWith('Error: ')) {
    try { return JSON.parse(text.slice(7)); } catch { /* fallthrough */ }
  }
  if (result?.isError) return { ok: false, error: { code: 'tool_error', message: (text || '工具执行失败').slice(0, 200) } };
  const v = result?.value;
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch { /* fallthrough */ }
  }
  if (v && typeof v === 'object' && (v.ok === true || v.ok === false)) return v; // 已是出参形状（旧宿主/直返兼容）
  return { ok: false, error: { code: 'parse', message: String(text).slice(0, 200) || '工具无文本结果' } };
}
/** 附加式投影：原始内容在前，卡片追加在后（S-4） */
export function additiveContent(base, cardText) {
  const arr = Array.isArray(base) ? base : [];
  return [...arr, { type: 'text', text: '\n' + cardText }];
}

/* ══ 宿主工具执行形态自适应（0.4.8 固化，另一台电脑真机故障修复；范式 dsh-sqlite-backup v0.3.3 glue/host-tool.ts 同构）══
 * 开发 monorepo 宿主（0.2.x）：ctx.tools.execute(exec) 单调用形态
 *   { callId, name, arguments: 对象, agent?, signal } → Promise<ToolExecutionResult>；
 * 打包版宿主（dsh-tools 0.3.0-rc.x）：batch 形态
 *   { calls: [{ id, name, arguments: JSON 字符串 }], signal, agent? } → { results: [{ callId, result }] }。
 * 单调用形态在打包宿主被 executeToolBatch 解构 input.calls=undefined → ToolBatchExecutionError
 * （面板全部数据接口报「Tool batch execution failed」，命令族/模型侧不受影响的根因同此）。
 * 形态探测：打包版 ToolsService 独有 selectRoot（monorepo 版无）→ 存在（function/对象）即判 batch；
 * 读取失败保守回退 single（探测永不抛）。 */

/** 探测宿主 tools.execute 的输入形态：'batch'（打包版）| 'single'（monorepo 版）。 */
export function detectExecuteShape(tools) {
  try {
    const s = tools?.selectRoot;
    return (typeof s === 'function' || (s && typeof s === 'object')) ? 'batch' : 'single';
  } catch { return 'single'; }
}

/** 执行一个宿主工具调用（形态自适应），返回两版宿主对齐的执行结果形状 { isError, value, content }，对上层调用方透明。
 *  call 形状与既有调用方一致：{ callId, name, arguments: 对象, agent?, signal }。
 *  single 原样透传（agent undefined 不带键，宿主按可选处理）；batch 序列化 arguments 并从 results[0].result 提取还原。 */
export async function executeHostToolCall(tools, call) {
  if (detectExecuteShape(tools) !== 'batch') {
    return await tools.execute({
      callId: call.callId,
      name: call.name,
      arguments: call.arguments,
      ...(call.agent === undefined ? {} : { agent: call.agent }),
      signal: call.signal,
    });
  }
  const outcome = await tools.execute({
    calls: [{ id: call.callId, name: call.name, arguments: JSON.stringify(call.arguments ?? {}) }],
    ...(call.agent === undefined ? {} : { agent: call.agent }),
    signal: call.signal,
  });
  const one = outcome?.results?.[0]?.result;
  if (!one) {
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: { code: 'tool_error', message: '宿主工具批量执行无结果' } }) }] };
  }
  return { isError: one.isError === true, value: one.value, content: one.content };
}
