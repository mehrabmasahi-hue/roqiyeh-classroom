// فهرست دانش‌آموزان، حضور آنلاین (Presence)، درخواست پرسش و مجوزهای موقت
import { S, subscribe, loadNames, nameOf } from './state.js';
import { h, clear, toast, errMsg, beep } from './ui.js';
import { setStudentPublish, muteStudent, setMedia, permissionHelp } from './live.js';

export async function initPeople(root, flagTab) {
  const cid = S.classroom.id;
  let members = [], online = new Set(), reqs = [], perms = new Map(), mine = null;
  const box = h('div'); root.append(box);

  /* حضور آنلاین */
  const pc = S.sb.channel('presence-' + cid, { config: { presence: { key: S.user.id } } });
  pc.on('presence', { event: 'sync' }, () => { online = new Set(Object.keys(pc.presenceState())); render(); })
    .subscribe((st) => { if (st === 'SUBSCRIBED') pc.track({ at: Date.now() }); });
  S.channels.push(pc);

  async function loadAll() {
    if (S.isTeacher) {
      const m = await S.sb.from('classroom_members').select('user_id').eq('classroom_id', cid);
      members = (m.data || []).map((x) => x.user_id);
      const p = await S.sb.from('user_permissions').select('*').eq('classroom_id', cid);
      perms = new Map((p.data || []).map((x) => [x.user_id, x]));
    }
    const q = await S.sb.from('question_requests').select('*').eq('classroom_id', cid).eq('session_id', S.session.id).in('status', ['waiting', 'selected']).order('created_at');
    reqs = q.data || []; mine = reqs.find((r) => r.student_id === S.user.id) || null;
    await loadNames([...members, ...reqs.map((r) => r.student_id)]);
    render();
  }

  async function select(r) {
    const e1 = await S.sb.from('question_requests').update({ status: 'selected' }).eq('id', r.id);
    if (e1.error) return toast(errMsg(e1.error), 'bad');
    await S.sb.from('user_permissions').upsert({ classroom_id: cid, user_id: r.student_id, can_speak: true, can_draw: perms.get(r.student_id)?.can_draw || false });
    try { await setStudentPublish(r.student_id, true); S.speakerId = r.student_id; }
    catch (e) { toast('اجازه‌ی صحبت اعمال نشد: ' + errMsg(e), 'bad'); }
  }
  async function finish(r, status = 'done') {
    await S.sb.from('question_requests').update({ status }).eq('id', r.id);
    await S.sb.from('user_permissions').upsert({ classroom_id: cid, user_id: r.student_id, can_speak: false, can_draw: false });
    try { await setStudentPublish(r.student_id, false); } catch { /* دانش‌آموز ممکن است خارج شده باشد */ }
    if (S.speakerId === r.student_id) S.speakerId = null;
  }
  async function toggleDraw(uid_) {
    const cur = perms.get(uid_)?.can_draw || false;
    const { error } = await S.sb.from('user_permissions').upsert({ classroom_id: cid, user_id: uid_, can_draw: !cur, can_speak: perms.get(uid_)?.can_speak || false });
    if (error) toast(errMsg(error), 'bad'); else { perms.set(uid_, { ...(perms.get(uid_) || {}), can_draw: !cur }); render(); }
  }

  function render() {
    clear(box);
    if (S.isTeacher) {
      box.append(h('h3', {}, 'درخواست‌های پرسش (' + reqs.length + ')'));
      if (!reqs.length) box.append(h('p', { class: 'muted' }, 'درخواستی نیست.'));
      for (const r of reqs) box.append(h('div', { class: 'item' }, h('b', { class: 'sp' }, nameOf(r.student_id)),
        r.status === 'waiting' ? h('button', { class: 'pri sm', onclick: () => select(r) }, 'انتخاب') : [h('span', { class: 'badge ok' }, 'در حال پرسش'), h('button', { class: 'dan sm', onclick: () => finish(r) }, 'پایان پرسش')]));
      box.append(h('h3', {}, 'دانش‌آموزان (' + members.length + ')'));
      for (const id of members) box.append(h('div', { class: 'item' },
        h('span', { title: online.has(id) ? 'آنلاین' : 'آفلاین' }, online.has(id) ? '🟢' : '⚪'), h('span', { class: 'sp' }, nameOf(id)),
        h('button', { class: 'sm', title: 'قطع میکروفون', onclick: () => muteStudent(id, true).catch((e) => toast(errMsg(e), 'bad')) }, '🔇'),
        h('button', { class: 'sm' + (perms.get(id)?.can_draw ? ' ok' : ''), title: 'اجازه‌ی نوشتن روی تخته', onclick: () => toggleDraw(id) }, '✏️')));
    } else {
      box.append(h('h3', {}, 'درخواست پرسش'));
      if (!mine) box.append(h('button', { class: 'pri', onclick: async () => {
        const { error } = await S.sb.from('question_requests').insert({ classroom_id: cid, session_id: S.session.id, student_id: S.user.id });
        if (error) toast(errMsg(error), 'bad'); else toast('درخواست شما برای معلم ارسال شد', 'ok');
      } }, '✋ درخواست پرسش'));
      else if (mine.status === 'waiting') box.append(h('p', {}, 'درخواست شما ثبت شد؛ منتظر انتخاب معلم باشید.'),
        h('button', { onclick: () => S.sb.from('question_requests').update({ status: 'cancelled' }).eq('id', mine.id) }, 'لغو درخواست'));
      else box.append(h('p', { class: 'badge ok' }, 'نوبت شماست!'), h('button', { class: 'pri', onclick: activate }, '🎤 فعال‌سازی میکروفون و دوربین'),
        h('button', { onclick: () => S.sb.from('question_requests').update({ status: 'cancelled' }).eq('id', mine.id) }, 'نمی‌توانم'));
    }
  }
  async function activate() {
    const r = await setMedia({ mic: true, cam: true });
    if (!r.ok) { toast(permissionHelp(r.err), 'bad'); }
    else toast('میکروفون و دوربین روشن شد؛ سؤال خود را بپرسید', 'ok');
  }

  subscribe('q-' + cid, [
    ['*', 'public', 'question_requests', 'classroom_id=eq.' + cid, async (p) => {
      const n = p.new;
      if (S.isTeacher && p.eventType === 'INSERT') { beep(520, 150); toast(nameOf(n.student_id) + ' درخواست پرسش داد'); flagTab && flagTab(); }
      if (!S.isTeacher && n && n.student_id === S.user.id) {
        if (n.status === 'selected') { toast('معلم شما را برای پرسش انتخاب کرد', 'ok'); beep(740, 250); flagTab && flagTab(); }
        if (n.status === 'done') { await setMedia({ mic: false, cam: false }); toast('پرسش شما به پایان رسید'); }
        if (n.status === 'cancelled') await setMedia({ mic: false, cam: false });
      }
      if (S.isTeacher && n?.status === 'cancelled') toast(nameOf(n.student_id) + ' درخواست را لغو کرد');
      loadAll();
    }],
    ['*', 'public', 'classroom_members', 'classroom_id=eq.' + cid, () => S.isTeacher && loadAll()],
  ]);
  await loadAll();
}
