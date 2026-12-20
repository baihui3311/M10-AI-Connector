/* 时区：IANA 归一（tzmap 兜底）· 服务器侧按所选时区格式化 · host_schedule_request 契约（v2.2） */

export interface TzEntry { iana: string; win: string; zh: string; en: string }

export const TZLIST: TzEntry[] = [
  { iana: 'Asia/Shanghai', win: 'China Standard Time', zh: '中国标准时间', en: 'China Standard Time' },
  { iana: 'Asia/Tokyo', win: 'Japan Standard Time', zh: '日本标准时间', en: 'Japan Standard Time' },
  { iana: 'Asia/Seoul', win: 'Korea Standard Time', zh: '韩国标准时间', en: 'Korea Standard Time' },
  { iana: 'Asia/Singapore', win: 'Singapore Standard Time', zh: '新加坡标准时间', en: 'Singapore Standard Time' },
  { iana: 'Asia/Kolkata', win: 'India Standard Time', zh: '印度标准时间', en: 'India Standard Time' },
  { iana: 'Etc/UTC', win: 'UTC', zh: '协调世界时', en: 'UTC' },
  { iana: 'Europe/London', win: 'GMT Standard Time', zh: '格林尼治标准时间', en: 'GMT Standard Time' },
  { iana: 'Europe/Berlin', win: 'W. Europe Standard Time', zh: '西欧标准时间', en: 'W. Europe Standard Time' },
  { iana: 'America/New_York', win: 'Eastern Standard Time', zh: '美国东部标准时间', en: 'Eastern Standard Time' },
  { iana: 'America/Chicago', win: 'Central Standard Time', zh: '美国中部标准时间', en: 'Central Standard Time' },
  { iana: 'America/Denver', win: 'Mountain Standard Time', zh: '美国山地标准时间', en: 'Mountain Standard Time' },
  { iana: 'America/Los_Angeles', win: 'Pacific Standard Time', zh: '美国太平洋标准时间', en: 'Pacific Standard Time' },
  { iana: 'America/Anchorage', win: 'Alaskan Standard Time', zh: '阿拉斯加标准时间', en: 'Alaskan Standard Time' },
  { iana: 'Pacific/Honolulu', win: 'Hawaiian Standard Time', zh: '夏威夷标准时间', en: 'Hawaiian Standard Time' },
];

const TZMAP: Record<string, string> = {};
for (const z of TZLIST) TZMAP[z.win] = z.iana;

const IANA_RE = /^[A-Za-z]+(?:[\/_][A-Za-z0-9_+\-]+)*$/;

/** Windows 名→IANA 兜底归一；IANA 直传透传校验；缺失回落 Etc/UTC（宿主 domain 实测口径） */
export function resolveIanaTz(nameOrId: string): string {
  if (!nameOrId) return 'Etc/UTC';
  if (TZLIST.some(z => z.iana === nameOrId)) return nameOrId;
  if (TZMAP[nameOrId]) return TZMAP[nameOrId];
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: nameOrId });
    if (IANA_RE.test(nameOrId)) return nameOrId;
  } catch { /* fallthrough */ }
  return 'Etc/UTC';
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string, frac: boolean): Intl.DateTimeFormat {
  const key = tz + (frac ? '#f' : '');
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', ...(frac ? { fractionalSecondDigits: 3 } : {}),
    });
    fmtCache.set(key, f);
  }
  return f;
}
function parts(ts: number, tz: string, frac = false): { y: number; mo: number; d: number; h: number; mi: number; s: number; f?: string } {
  const o: Record<string, string> = {};
  fmt(tz, frac).formatToParts(new Date(ts)).forEach(p => { o[p.type] = p.value; });
  return { y: +o['year'], mo: +o['month'], d: +o['day'], h: +o['hour'], mi: +o['minute'], s: +o['second'], f: o['fractionalSecond'] };
}
function p2(n: number): string { return (n < 10 ? '0' : '') + n; }

/** 服务器侧显示层：按 IANA 时区渲染（存储恒为 ms 时间戳/UTC） */
export function fmtTs(ts: number, tz: string): string {
  const p = parts(ts, tz);
  return `${p.y}-${p2(p.mo)}-${p2(p.d)} ${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}`;
}
export function tzOffsetLabel(ts: number, tz: string): string {
  const p = parts(ts, tz);
  let mins = Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - ts) / 60000);
  const sign = mins < 0 ? '-' : '+';
  mins = Math.abs(mins);
  return `UTC${sign}${p2(Math.floor(mins / 60))}:${p2(mins % 60)}`;
}
/** 所选时区「今日 00:00」的 UTC 时间戳（日界与分桶口径，功能稿 §2.1/§14.3） */
export function zonedDayStart(ts: number, tz: string): number {
  const off = offsetAt(ts, tz);
  const local = new Date(ts + off);
  const g = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return g - offsetAt(g, tz);
}
function offsetAt(ts: number, tz: string): number {
  const p = parts(ts, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - ts;
}
/** M17：滚动 24 小时桶（近 24h 语义；标签取各桶起点在所选时区的小时） */
export function hourlyBuckets(dayStart: number, now: number, tz: string): Array<{ label: string; from: number; to: number }> {
  void dayStart;
  const out: Array<{ label: string; from: number; to: number }> = [];
  // 从当前整点回溯 24 桶（滚动窗口；边界用 Intl 求偏移，DST 由 Intl 处理——L6）
  const top = now - (now % 3600000) + 3600000;
  for (let i = 24; i >= 1; i--) {
    const to = top - (i - 1) * 3600000;
    const from = to - 3600000;
    const p = parts(from, tz);
    out.push({ label: p2(p.h), from, to });
  }
  return out;
}
export function dailyBuckets(now: number, tz: string, days = 7): Array<{ label: string; from: number; to: number }> {
  const out: Array<{ label: string; from: number; to: number }> = [];
  // L6：逐日以 zonedDayStart 求界（DST 切换日不靠固定 86400000 算术）
  let cursor = zonedDayStart(now, tz);
  const bounds: number[] = [cursor];
  for (let i = 1; i < days; i++) {
    cursor = zonedDayStart(cursor - 3600000, tz);
    bounds.unshift(cursor);
  }
  for (let i = 0; i < bounds.length; i++) {
    const from = bounds[i];
    const to = i + 1 < bounds.length ? bounds[i + 1] : from + 86400000;
    const p = parts(from, tz);
    out.push({ label: `${p.mo}-${p.d}`, from, to });
  }
  return out;
}

/* ---------- host_schedule_request（v2.2 契约：与宿主 schedule_create 校验逐字段对齐） ---------- */

export interface ScheduleSpec {
  type: 'daily' | 'weekly' | 'every' | 'cron';
  time?: string; weekdays?: number[]; seconds?: number; expr?: string;
}

export const MAX_SCHEDULE_TITLE = 120;
export const MIN_EVERY_SECONDS = 60;

function normalizeTime(t: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec((t ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]), s = Number(m[3] ?? 0);
  if (h > 23 || mi > 59 || s > 59) return null;
  return `${p2(h)}:${p2(mi)}:${p2(s)}`;
}

export interface ScheduleRequestResult {
  ok: true;
  title: string; prompt: string;
  selector: Record<string, unknown>;
}
export interface ScheduleRequestError { ok: false; error: { code: string; message: string } }

/** 构造 host_schedule_request：平铺 title/prompt + 恰一个选择器键；time_zone 必带 IANA；title 截断 120 */
export function buildHostScheduleRequest(
  taskName: string, taskId: string, spec: ScheduleSpec, timeZone: string,
): ScheduleRequestResult | ScheduleRequestError {
  let title = `M10 AI Connector · ${taskName}`;
  if (title.length > MAX_SCHEDULE_TITLE) title = title.slice(0, MAX_SCHEDULE_TITLE - 1) + '…';
  const prompt = `执行 M10 AI Connector 采集任务 ${taskId}`;
  const tz = resolveIanaTz(timeZone || 'Asia/Shanghai');
  const keys = [spec.type].filter(Boolean);
  if (keys.length !== 1) return { ok: false, error: { code: 'invalid_rule', message: 'exactly one schedule selector is required' } };
  if (spec.type === 'daily') {
    const time = normalizeTime(spec.time ?? '');
    if (!time) return { ok: false, error: { code: 'invalid_rule', message: 'daily.time must be HH:mm(:ss)' } };
    return { ok: true, title, prompt, selector: { daily: { time, time_zone: tz } } };
  }
  if (spec.type === 'weekly') {
    const time = normalizeTime(spec.time ?? '');
    if (!time) return { ok: false, error: { code: 'invalid_rule', message: 'weekly.time must be HH:mm(:ss)' } };
    const wd = Array.from(new Set((spec.weekdays ?? []).map(Number).filter(n => n >= 1 && n <= 7))).sort((a, b) => a - b);
    if (!wd.length) return { ok: false, error: { code: 'invalid_rule', message: 'weekly.weekdays required (ISO 1=Mon..7=Sun)' } };
    return { ok: true, title, prompt, selector: { weekly: { time, time_zone: tz, weekdays: wd } } };
  }
  if (spec.type === 'every') {
    const s = Number(spec.seconds);
    if (!Number.isSafeInteger(s) || s < MIN_EVERY_SECONDS) {
      return { ok: false, error: { code: 'frequency_too_high', message: `every_seconds must be an integer >= ${MIN_EVERY_SECONDS}` } };
    }
    return { ok: true, title, prompt, selector: { every_seconds: s } };
  }
  // cron
  const expr = (spec.expr ?? '').trim();
  if (!/^[\d\*\/\,\-\s]+$/.test(expr) || expr.split(/\s+/).length !== 5) {
    return { ok: false, error: { code: 'invalid_rule', message: 'cron.expression must be a 5-field vixie cron' } };
  }
  return { ok: true, title, prompt, selector: { cron: { expression: expr, time_zone: tz } } };
}
