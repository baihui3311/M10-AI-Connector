/* 通用助手：时间 / ID / 脱敏 / mini JSONPath / 安全 JSON */
import { pad } from './common.ts';

export const DAY_MS = 86400000;

export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}`;
}

export function nowMs(): number { return Date.now(); }

export function ok(o: Record<string, unknown> = {}) { return { ok: true, ...o }; }
export function err(code: string, message: string) { return { ok: false, error: { code, message } }; }

/** 密钥类字段脱敏（展示用） */
export function maskValue(v: unknown): unknown {
  if (typeof v === 'string' && v.length > 0) return '••••';
  return v;
}
const SECRET_KEY = /token|key|secret|password|authorization|cookie/i; // H3：authorization/cookie 同样脱敏
export function maskCfg(cfg: Record<string, unknown> | undefined | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg ?? {})) out[k] = k === 'keyName' || k === 'inject' || !SECRET_KEY.test(k) ? v : maskValue(v);
  return out;
}
export function maskHeaders(headers: Array<[string, string]>): Array<[string, string]> {
  return headers.map(([k, v]) => [k, SECRET_KEY.test(k) ? '••••••••' : v]);
}

export function trunc(s: unknown, n = 200): string {
  const str = typeof s === 'string' ? s : JSON.stringify(s) ?? '';
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}

/** 解析 mini JSONPath：$.a.b[0].c / $.a；支持数组索引与纯对象取值。返回 undefined 表示无匹配。 */
export function pickPath(root: unknown, path: string): unknown {
  if (!path || path === '$' || path === '$.') return root;
  const m = /^\$\.?(.*)$/.exec(path.trim());
  if (!m) return undefined;
  let cur: unknown = root;
  for (const segRaw of m[1].split('.')) {
    if (!segRaw) continue;
    const segs = segRaw.match(/^([^\[\]]+)|\[(\d+)\]/g) ?? [];
    const parts: Array<{ name?: string; idx?: number }> = [];
    const re = /([^\.\[\]]+)|\[(\d+)\]/g;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(segRaw))) {
      if (mm[1] !== undefined) parts.push({ name: mm[1] });
      else parts.push({ idx: Number(mm[2]) });
    }
    void segs;
    for (const p of parts) {
      if (cur == null) return undefined;
      if (p.name !== undefined) cur = (cur as Record<string, unknown>)[p.name];
      else if (Array.isArray(cur)) cur = cur[p.idx as number];
      else return undefined;
    }
  }
  return cur;
}

/** 深度截断 JSON（报文存储上限保护） */
export function clipJson(v: unknown, maxChars = 20000): unknown {
  try {
    const s = JSON.stringify(v);
    if (s == null) return v;
    if (s.length <= maxChars) return v;
    return { _clipped: true, preview: s.slice(0, maxChars) };
  } catch { return String(v); }
}

export function safeJsonParse(s: string): { ok: true; value: unknown } | { ok: false } {
  try { return { ok: true, value: JSON.parse(s) }; } catch { return { ok: false }; }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function sleep(ms: number): Promise<void> { return new Promise(r => setTimeout(r, ms)); }
