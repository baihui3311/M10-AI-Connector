/* 小助手（glue 侧，独立于 server 的 src/util.ts） */
export function fmtDate(v) {
  if (typeof v === 'string' && v.length >= 14) return v.slice(5, 19);
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v ?? '');
  const d = new Date(n);
  const p = (x) => (x < 10 ? '0' : '') + x;
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
