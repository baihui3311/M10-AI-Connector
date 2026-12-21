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
