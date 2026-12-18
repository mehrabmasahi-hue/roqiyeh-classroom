import { errMsg } from './ui.js';
/** وضعیت مشترک برنامه */
export const S = { sb: null, user: null, profile: null, isTeacher: false, classroom: null, session: null,
  skew: 0, names: new Map(), channels: [], canDraw: false };
export const now = () => Date.now() + S.skew;
export const nameOf = (id) => S.names.get(id) || 'ناشناس';

export async function loadNames(ids) {
  const need = [...new Set(ids)].filter((i) => i && !S.names.has(i));
  if (!need.length) return;
  const { data } = await S.sb.from('profiles').select('id,full_name').in('id', need);
  for (const p of data || []) S.names.set(p.id, p.full_name || 'بدون نام');
}
export async function syncClock() {
  try {
    const t0 = Date.now();
    const { data, error } = await S.sb.rpc('server_now');
    if (error) throw error;
    const t1 = Date.now();
    S.skew = Date.parse(data) - (t0 + t1) / 2;
  } catch (e) { console.warn('syncClock', errMsg(e)); }
}
/** اشتراک Realtime با ثبت برای پاک‌سازی؛ onStatus برای نمایش وضعیت اتصال */
export function subscribe(name, specs, onStatus) {
  let ch = S.sb.channel(name);
  for (const [event, schema, table, filter, cb] of specs)
    ch = ch.on('postgres_changes', { event, schema, table, ...(filter ? { filter } : {}) }, cb);
  ch.subscribe((st) => onStatus && onStatus(st));
  S.channels.push(ch); return ch;
}
export function dropChannels() { for (const c of S.channels) S.sb.removeChannel(c); S.channels = []; }
