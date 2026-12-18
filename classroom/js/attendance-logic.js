// منطق خالص حضور و غیاب (بدون DOM) — قابل آزمایش با Node
export const COUNTDOWN_SEC = 10;
export const DEADLINE_MIN = 10;
export const STATUS_FA = { pending: 'در انتظار تأیید', present: 'حاضر', late: 'تأخیر', absent: 'غایب', needs_review: 'نیازمند بررسی' };

/** countdown: تا باز شدن دوربین · open: مهلت ثبت · closed: نهایی شده · expired: مهلت تمام ولی هنوز نهایی نشده */
export function phase(a, nowMs) {
  if (a.finalized_at) return 'closed';
  if (nowMs < Date.parse(a.camera_opens_at)) return 'countdown';
  if (nowMs <= Date.parse(a.deadline_at)) return 'open';
  return 'expired';
}
export const secondsUntil = (iso, nowMs) => Math.max(0, Math.ceil((Date.parse(iso) - nowMs) / 1000));

export function summarize(records) {
  const c = { pending: 0, present: 0, late: 0, absent: 0, needs_review: 0 };
  for (const r of records) if (r.status in c) c[r.status]++;
  return c;
}
const guard = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // جلوگیری از تزریق فرمول در Excel
  return '"' + s.replace(/"/g, '""') + '"';
};
export function toCsv(rows) {
  const head = ['نام', 'وضعیت', 'تاریخ', 'ساعت شروع', 'شناسه جلسه', 'توضیح اصلاح'];
  const lines = [head.map(guard).join(',')];
  for (const r of rows) lines.push([r.name, STATUS_FA[r.status] ?? r.status, r.date, r.time, r.session_id, r.note ?? ''].map(guard).join(','));
  return '\uFEFF' + lines.join('\r\n');
}
