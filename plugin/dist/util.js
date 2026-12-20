/* 通用助手：时间 / ID / 脱敏 / mini JSONPath / 安全 JSON */
import { pad } from "./common.js";
export const DAY_MS = 86400000;
export function dayKey(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}`;
}
export function nowMs() { return Date.now(); }
export function ok(o = {}) { return { ok: true, ...o }; }
export function err(code, message) { return { ok: false, error: { code, message } }; }
/** 密钥类字段脱敏（展示用） */
export function maskValue(v) {
    if (typeof v === 'string' && v.length > 0)
        return '••••';
    return v;
}
const SECRET_KEY = /token|key|secret|password|authorization|cookie/i; // H3：authorization/cookie 同样脱敏
export function maskCfg(cfg) {
    const out = {};
    for (const [k, v] of Object.entries(cfg ?? {}))
        out[k] = k === 'keyName' || k === 'inject' || !SECRET_KEY.test(k) ? v : maskValue(v);
    return out;
}
export function maskHeaders(headers) {
    return headers.map(([k, v]) => [k, SECRET_KEY.test(k) ? '••••••••' : v]);
}
export function trunc(s, n = 200) {
    const str = typeof s === 'string' ? s : JSON.stringify(s) ?? '';
    return str.length > n ? str.slice(0, n - 1) + '…' : str;
}
/** 解析 mini JSONPath：$.a.b[0].c / $.a；支持数组索引与纯对象取值。返回 undefined 表示无匹配。 */
export function pickPath(root, path) {
    if (!path || path === '$' || path === '$.')
        return root;
    const m = /^\$\.?(.*)$/.exec(path.trim());
    if (!m)
        return undefined;
    let cur = root;
    for (const segRaw of m[1].split('.')) {
        if (!segRaw)
            continue;
        const segs = segRaw.match(/^([^\[\]]+)|\[(\d+)\]/g) ?? [];
        const parts = [];
        const re = /([^\.\[\]]+)|\[(\d+)\]/g;
        let mm;
        while ((mm = re.exec(segRaw))) {
            if (mm[1] !== undefined)
                parts.push({ name: mm[1] });
            else
                parts.push({ idx: Number(mm[2]) });
        }
        void segs;
        for (const p of parts) {
            if (cur == null)
                return undefined;
            if (p.name !== undefined)
                cur = cur[p.name];
            else if (Array.isArray(cur))
                cur = cur[p.idx];
            else
                return undefined;
        }
    }
    return cur;
}
/** 深度截断 JSON（报文存储上限保护） */
export function clipJson(v, maxChars = 20000) {
    try {
        const s = JSON.stringify(v);
        if (s == null)
            return v;
        if (s.length <= maxChars)
            return v;
        return { _clipped: true, preview: s.slice(0, maxChars) };
    }
    catch {
        return String(v);
    }
}
export function safeJsonParse(s) {
    try {
        return { ok: true, value: JSON.parse(s) };
    }
    catch {
        return { ok: false };
    }
}
export function isRecord(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}
export function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
