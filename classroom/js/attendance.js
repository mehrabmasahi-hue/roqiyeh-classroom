// حضور و غیاب: معلم شروع می‌کند → هشدار قرمز + ۱۰ ثانیه → دوربین → اعلام حضور → تأیید معلم → مهلت ۱۰ دقیقه
import { S, now, subscribe, loadNames, nameOf } from './state.js';
import { h, $, clear, toast, beep, faTime, faDate, errMsg } from './ui.js';
import { phase, secondsUntil, summarize, STATUS_FA, toCsv } from './attendance-logic.js';
import { setMedia, permissionHelp, setAllStudentsPublish, setStudentPublish, canPublish } from './live.js';

let active = null, tick = 0, finalizing = false, studentRec = null;

/* ================= معلم ================= */
export async function initTeacherAttendance(root, reportRoot) {
  const box = h('div'); root.append(box);
  const rep = h('div'); reportRoot.append(rep);
  let recs = [];

  async function load() {
    const { data } = await S.sb.from('attendance_sessions').select('*').eq('session_id', S.session.id).is('finalized_at', null).order('started_at', { ascending: false }).limit(1);
    active = data?.[0] || null; await loadRecs();
  }
  async function loadRecs() {
    recs = [];
    if (active) { const r = await S.sb.from('attendance_records').select('*').eq('attendance_id', active.id); recs = r.data || []; await loadNames(recs.map((x) => x.student_id)); }
    render();
  }
  async function start() {
    const { error } = await S.sb.rpc('start_attendance', { sid: S.session.id });
    if (error) return toast(errMsg(error), 'bad');
    try { await setAllStudentsPublish(true); } catch (e) { toast('اجازه‌ی دوربین به دانش‌آموزان داده نشد: ' + errMsg(e), 'bad'); }
    await load();
  }
  async function finalize(force) {
    if (!active || finalizing) return; finalizing = true;
    const { error } = await S.sb.rpc('finalize_attendance', { aid: active.id, force });
    finalizing = false;
    if (error) return toast(errMsg(error), 'bad');
    try { await setAllStudentsPublish(false); if (S.speakerId) await setStudentPublish(S.speakerId, true); } catch { /* */ }
    toast('حضور و غیاب نهایی شد؛ غایب‌ها ثبت شدند', 'ok'); active = null; clearInterval(tick); render(); renderReport();
  }
  async function confirm(r, st) {
    const { error } = await S.sb.rpc('confirm_attendance', { rid: r.id, st });
    if (error) toast(errMsg(error), 'bad');
  }
  async function correct(r) {
    const st = window.prompt('وضعیت جدید را بنویسید: present (حاضر) / late (تأخیر) / absent (غایب)', 'present');
    if (!['present', 'late', 'absent'].includes(st)) return;
    const note = window.prompt('توضیح اصلاح (الزامی):'); if (!note) return;
    const { error } = await S.sb.rpc('correct_attendance', { rid: r.id, st, note });
    if (error) toast(errMsg(error), 'bad'); else { toast('اصلاح ثبت شد', 'ok'); renderReport(); }
  }

  function render() {
    clear(box); clearInterval(tick);
    if (!active) { box.append(h('button', { class: 'pri', onclick: start }, '📋 شروع حضور و غیاب'), h('p', { class: 'muted' }, 'با شروع، صفحه‌ی دانش‌آموزان قرمز می‌شود، ۱۰ ثانیه شمارش معکوس دارد، سپس دوربین باز می‌شود. مهلت ثبت: ۱۰ دقیقه.')); return; }
    const lbl = h('b'), sum = h('p', { class: 'muted' }), list = h('div');
    box.append(lbl, sum, list, h('button', { class: 'dan sm', onclick: () => window.confirm('الان نهایی شود؟ همه‌ی تأییدنشده‌ها غایب می‌شوند.') && finalize(true) }, 'پایان زودهنگام و ثبت غایبین'));
    const paint = () => {
      const ph = phase(active, now());
      lbl.textContent = ph === 'countdown' ? 'شمارش معکوس: ' + secondsUntil(active.camera_opens_at, now()) + ' ثانیه' : ph === 'open' ? 'مهلت باقی‌مانده: ' + Math.floor(secondsUntil(active.deadline_at, now()) / 60) + ':' + String(secondsUntil(active.deadline_at, now()) % 60).padStart(2, '0') : 'مهلت تمام شد';
      if (ph === 'expired') finalize(false);
      const c = summarize(recs); sum.textContent = Object.entries(c).map(([k, v]) => STATUS_FA[k] + ': ' + v).join(' · ');
    };
    for (const r of recs) list.append(h('div', { class: 'item' }, h('span', { class: 'sp' }, nameOf(r.student_id), r.declared_at ? ' 🗣️' : ''),
      h('span', { class: 'badge ' + (r.status === 'present' ? 'ok' : r.status === 'late' || r.status === 'needs_review' ? 'warn' : r.status === 'absent' ? 'bad' : '') }, STATUS_FA[r.status]),
      h('button', { class: 'ok sm', onclick: () => confirm(r, 'present') }, 'حاضر'), h('button', { class: 'sm', onclick: () => confirm(r, 'late') }, 'تأخیر')));
    paint(); tick = setInterval(paint, 1000);
  }

  async function renderReport(openId) {
    clear(rep);
    const { data } = await S.sb.from('attendance_sessions').select('*').eq('classroom_id', S.classroom.id).order('started_at', { ascending: false }).limit(30);
    rep.append(h('h3', {}, 'گزارش حضور و غیاب'));
    for (const a of data || []) rep.append(h('div', { class: 'item' }, h('span', { class: 'sp' }, faDate(a.started_at) + ' · ' + faTime(a.started_at)),
      h('button', { class: 'sm', onclick: () => renderReport(a.id) }, 'نمایش'), h('button', { class: 'sm', onclick: () => exportCsv(a) }, 'CSV')));
    if (openId) {
      const a = data.find((x) => x.id === openId); const r = await S.sb.from('attendance_records').select('*').eq('attendance_id', openId);
      await loadNames((r.data || []).map((x) => x.student_id));
      const t = h('table', {}, h('tr', {}, h('th', {}, 'نام'), h('th', {}, 'وضعیت'), h('th', {}, '')));
      for (const x of r.data || []) t.append(h('tr', {}, h('td', {}, nameOf(x.student_id)), h('td', {}, STATUS_FA[x.status], x.correction_note ? ' (اصلاح: ' + x.correction_note + ')' : ''),
        h('td', {}, a.finalized_at ? h('button', { class: 'sm', onclick: () => correct(x) }, 'اصلاح') : '')));
      rep.append(t);
    }
  }
  async function exportCsv(a) {
    const r = await S.sb.from('attendance_records').select('*').eq('attendance_id', a.id); await loadNames((r.data || []).map((x) => x.student_id));
    const csv = toCsv((r.data || []).map((x) => ({ name: nameOf(x.student_id), status: x.status, date: faDate(a.started_at), time: faTime(a.started_at), session_id: a.session_id, note: x.correction_note })));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    h('a', { href: url, download: 'attendance-' + a.started_at.slice(0, 10) + '.csv' }).click(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  subscribe('att-t-' + S.classroom.id, [
    ['*', 'public', 'attendance_sessions', 'classroom_id=eq.' + S.classroom.id, () => load()],
    ['*', 'public', 'attendance_records', null, (p) => { if (active && p.new?.attendance_id === active.id) loadRecs(); }],
  ]);
  await load(); renderReport();
}

/* ================= دانش‌آموز ================= */
export async function initStudentAttendance(root) {
  const ov = $('#attOverlay'); const status = h('p', { class: 'muted' }, 'هنوز حضور و غیابی انجام نشده است.'); root.append(status);
  let timer = 0, camAsked = false;

  function hide() { ov.hidden = true; clearInterval(timer); camAsked = false; }
  function show(a) {
    active = a; clearInterval(timer); studentRec = null; camAsked = false; beep(600, 300);
    timer = setInterval(() => paint(), 500); paint();
  }
  async function paint() {
    if (!active) return;
    const ph = phase(active, now());
    clear(ov);
    if (ph === 'countdown') {
      ov.className = ''; ov.hidden = false;
      ov.append(h('div', {}, h('h2', {}, '⚠️ معلم درخواست حضور و غیاب کرده است.'), h('div', { class: 'big' }, String(secondsUntil(active.camera_opens_at, now()))), h('p', {}, 'آماده‌ی روشن کردن دوربین باشید.')));
      return;
    }
    if (ph !== 'open') { hide(); status.textContent = studentRec?.status === 'present' || studentRec?.status === 'late' ? 'حضور شما ثبت شد ✅' : 'مهلت حضور و غیاب تمام شد.'; return; }
    if (studentRec && (studentRec.status === 'present' || studentRec.status === 'late')) { hide(); status.textContent = 'حضور شما توسط معلم تأیید شد ✅'; toast('حضور شما تأیید شد ✅', 'ok'); return; }
    ov.className = 'calm'; ov.hidden = false;
    const left = secondsUntil(active.deadline_at, now());
    const msg = h('p', {}); const btn = h('button', { class: 'pri', disabled: !!studentRec?.declared_at, onclick: declare }, studentRec?.declared_at ? 'منتظر تأیید معلم…' : '🙋 اعلام حضور');
    ov.append(h('h3', {}, 'در مقابل دوربین بگویید: «چه معلم، من حاضر هستم.»'), msg, btn, h('p', { class: 'muted', style: 'color:#fff' }, 'مهلت: ' + Math.floor(left / 60) + ' دقیقه'));
    if (!camAsked) {
      camAsked = true;
      if (!canPublish()) { msg.textContent = 'منتظر اجازه‌ی معلم برای دوربین…'; camAsked = false; return; }
      const r = await setMedia({ cam: true, mic: true });
      if (!r.ok) { msg.textContent = permissionHelp(r.err); ov.append(h('button', { onclick: () => { camAsked = false; } }, 'تلاش دوباره')); }
    }
  }
  async function declare() {
    const { error } = await S.sb.rpc('declare_present', { aid: active.id });
    if (error) return toast(errMsg(error), 'bad');
    toast('اعلام شد؛ منتظر تأیید معلم باشید'); const r = await S.sb.from('attendance_records').select('*').eq('attendance_id', active.id).eq('student_id', S.user.id).maybeSingle(); studentRec = r.data; paint();
  }
  async function check() {
    const { data } = await S.sb.from('attendance_sessions').select('*').eq('session_id', S.session.id).is('finalized_at', null).order('started_at', { ascending: false }).limit(1);
    const a = data?.[0]; if (a && phase(a, now()) !== 'expired') { const r = await S.sb.from('attendance_records').select('*').eq('attendance_id', a.id).eq('student_id', S.user.id).maybeSingle(); show(a); studentRec = r.data; }
  }
  subscribe('att-s-' + S.classroom.id, [
    ['INSERT', 'public', 'attendance_sessions', 'classroom_id=eq.' + S.classroom.id, (p) => { show(p.new); S.sb.from('attendance_records').select('*').eq('attendance_id', p.new.id).eq('student_id', S.user.id).maybeSingle().then((r) => { studentRec = r.data; }); }],
    ['UPDATE', 'public', 'attendance_sessions', 'classroom_id=eq.' + S.classroom.id, (p) => { if (active && p.new.id === active.id) { active = p.new; if (p.new.finalized_at) paint(); } }],
    ['UPDATE', 'public', 'attendance_records', 'student_id=eq.' + S.user.id, (p) => { if (active && p.new.attendance_id === active.id) { studentRec = p.new; status.textContent = 'وضعیت شما: ' + STATUS_FA[p.new.status]; paint(); } }],
  ]);
  await check();
}

/** اگر دوربین در زمان حضور و غیاب قطع شد (مثلاً لغو مجوز)، برای بررسی معلم علامت بخورد. */
export async function reportCameraLost() {
  if (S.isTeacher || !active || phase(active, now()) !== 'open') return;
  await S.sb.rpc('report_camera_lost', { aid: active.id });
  toast('دوربین شما قطع شد؛ وضعیت برای بررسی معلم ثبت شد', 'bad');
}
