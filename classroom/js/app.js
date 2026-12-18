import { S, syncClock, subscribe, dropChannels, loadNames } from './state.js';
import { $, h, clear, toast, errMsg } from './ui.js';
import { initChat, setChatEnabled } from './chat.js';
import { initBoard, boardCleanup } from './board.js';
import { initPeople } from './people.js';
import { initTeacherAttendance, initStudentAttendance, reportCameraLost } from './attendance.js';
import * as live from './live.js';

const app = $('#app');

async function boot() {
  // پیکربندی از همان config.js ریشه‌ی سایت (OC_SUPABASE_CONFIG) خوانده می‌شود
  const c0 = window.OC_SUPABASE_CONFIG || {};
  const cfg = window.CLASSROOM_CONFIG || { SUPABASE_URL: c0.url, SUPABASE_ANON_KEY: c0.anonKey };
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || /YOUR_|PASTE_/.test(cfg.SUPABASE_URL + cfg.SUPABASE_ANON_KEY)) return setupNeeded();
  if (!window.supabase) return fatal('کتابخانه Supabase بارگذاری نشد (vendor/supabase-v2.js). صفحه را دوباره باز کنید.');
  S.sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { realtime: { params: { eventsPerSecond: 20 } } });
  const { data } = await S.sb.auth.getSession();
  S.sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') authView(); });
  data.session ? afterLogin(data.session.user) : authView();
}
const fatal = (m) => { clear(app); app.append(h('div', { class: 'card' }, h('p', { class: 'err' }, m))); };
const setupNeeded = () => fatal('تنظیمات Supabase هنوز وارد نشده است. فایل config.js در ریشه‌ی سایت را (آدرس پروژه و کلید Publishable) پر کنید.');

/* ---------- ورود ---------- */
function authView() {
  dropChannels(); clear(app);
  const email = h('input', { type: 'email', placeholder: 'ایمیل', autocomplete: 'email', dir: 'ltr' });
  const pass = h('input', { type: 'password', placeholder: 'رمز عبور (حداقل ۸ نویسه)', autocomplete: 'current-password', dir: 'ltr' });
  const name = h('input', { placeholder: 'نام و نام خانوادگی (برای ثبت‌نام)' });
  const msg = h('p', { class: 'err' });
  const run = (fn) => async () => { msg.textContent = ''; const { error } = await fn(); if (error) msg.textContent = errMsg(error); };
  app.append(h('div', { class: 'card' }, h('h2', {}, '🏫 کلاس هوشمند رقیه نریمانی'), name, h('br'), email, h('br'), pass, msg,
    h('div', { class: 'row' },
      h('button', { class: 'pri', onclick: run(async () => { const r = await S.sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value }); if (!r.error) afterLogin(r.data.user); return r; }) }, 'ورود'),
      h('button', { onclick: run(async () => {
        if (!name.value.trim()) return { error: { message: 'نام را وارد کنید' } };
        const r = await S.sb.auth.signUp({ email: email.value.trim(), password: pass.value, options: { data: { full_name: name.value.trim() } } });
        if (!r.error) { if (r.data.session) afterLogin(r.data.user); else msg.textContent = 'ثبت‌نام انجام شد. ایمیل خود را برای تأیید بررسی کنید و سپس وارد شوید.'; }
        return r.error ? r : { error: null };
      }) }, 'ثبت‌نام دانش‌آموز')),
    h('hr'), h('p', { class: 'muted' }, 'دانش‌آموز بدون ایمیل؟ فقط نام را بنویسید:'),
    h('button', { onclick: run(async () => {
      if (name.value.trim().length < 2) return { error: { message: 'نام را کامل وارد کنید' } };
      const r = await S.sb.auth.signInAnonymously({ options: { data: { full_name: name.value.trim(), display_name: name.value.trim() } } });
      if (!r.error) afterLogin(r.data.user);
      return r;
    }) }, 'ورود مهمان با نام'),
    h('p', { class: 'muted' }, 'حساب معلم فقط توسط مدیر سامانه ساخته می‌شود.'), h('a', { href: '../' }, '← بازگشت به بازی‌ها و درس‌ها')));
}
async function afterLogin(user) {
  S.user = user;
  const { data, error } = await S.sb.from('profiles').select('*').eq('id', user.id).single();
  if (error) return fatal('پروفایل پیدا نشد: ' + errMsg(error));
  S.profile = data; S.isTeacher = ['teacher', 'admin'].includes(data.role); S.names.set(user.id, data.full_name || 'من');
  await syncClock();
  const code = new URLSearchParams(location.search).get('code');
  if (code && !S.isTeacher) { const { error: je } = await S.sb.rpc('join_classroom', { code }); if (je) toast(errMsg(je), 'bad'); else history.replaceState(null, '', location.pathname); }
  homeView();
}

/* ---------- خانه ---------- */
async function homeView() {
  await leaveRoom(); clear(app);
  const list = h('div'), msg = h('p', { class: 'err' });
  const top = h('div', { class: 'row' }, h('h2', { class: 'sp' }, 'سلام ' + (S.profile.full_name || '') + (S.isTeacher ? ' (معلم)' : '')), h('button', { onclick: () => S.sb.auth.signOut() }, 'خروج'));
  app.append(h('div', { class: 'wrap' }, top, list, msg));
  const wrapEl = app.firstChild;
  if (S.isTeacher) {
    const t = h('input', { placeholder: 'عنوان کلاس جدید' });
    wrapEl.append(h('div', { class: 'card' }, t, h('br'), h('button', { class: 'pri', onclick: async () => {
      if (!t.value.trim()) return;
      const { error } = await S.sb.from('classrooms').insert({ teacher_id: S.user.id, title: t.value.trim() });
      error ? (msg.textContent = errMsg(error)) : homeView();
    } }, 'ایجاد کلاس')));
  } else {
    const c = h('input', { placeholder: 'کد کلاس (از معلم بگیرید)', dir: 'ltr' });
    wrapEl.append(h('div', { class: 'card' }, c, h('br'), h('button', { class: 'pri', onclick: async () => {
      const { error } = await S.sb.rpc('join_classroom', { code: c.value });
      error ? (msg.textContent = errMsg(error)) : homeView();
    } }, 'ورود به کلاس با کد')));
  }
  wrapEl.append(h('a', { href: '../' }, '← بازی‌ها و درس‌ها'));
  const { data, error } = await S.sb.from('classrooms').select('*').order('created_at');
  if (error) return (msg.textContent = errMsg(error));
  if (!data.length) list.append(h('p', { class: 'muted' }, S.isTeacher ? 'هنوز کلاسی نساخته‌اید.' : 'هنوز عضو کلاسی نیستید.'));
  for (const c of data) list.append(h('div', { class: 'card', style: 'max-width:none' }, h('div', { class: 'row' }, h('b', { class: 'sp' }, c.title),
    S.isTeacher ? h('span', { class: 'badge' }, 'کد: ' + c.join_code) : null, h('button', { class: 'pri', onclick: () => roomView(c) }, 'ورود'))));
}

/* ---------- اتاق ---------- */
async function leaveRoom() {
  boardCleanup(); dropChannels(); S.classroom = null; S.session = null; S.canDraw = false; S.speakerId = null;
  await live.disconnectAll().catch(() => {});
  $('#attOverlay').hidden = true;
}
async function roomView(c) {
  await leaveRoom(); S.classroom = c; clear(app);
  const body = h('div', { class: 'wrap' }); app.append(body);
  const bar = h('div', { class: 'row' }, h('h3', { class: 'sp' }, c.title), h('button', { onclick: homeView }, 'خروج از کلاس'));
  body.append(bar);
  async function openSession() {
    const { data } = await S.sb.from('classroom_sessions').select('*').eq('classroom_id', c.id).is('ended_at', null).maybeSingle();
    return data;
  }
  const sess = await openSession();
  if (sess) return enterLive(sess);
  if (S.isTeacher) {
    body.append(h('div', { class: 'card' }, h('p', {}, 'کلاس هنوز شروع نشده است.'), h('button', { class: 'pri', onclick: async () => {
      const { data, error } = await S.sb.rpc('start_session', { c: c.id });
      if (error) return toast(errMsg(error), 'bad');
      enterLive(await openSession());
    } }, '▶ شروع کلاس')));
  } else {
    body.append(h('div', { class: 'card' }, h('p', {}, '⏳ منتظر شروع کلاس توسط معلم…')));
    subscribe('wait-' + c.id, [['*', 'public', 'classroom_sessions', 'classroom_id=eq.' + c.id, async () => { const s = await openSession(); if (s) { dropChannels(); enterLive(s); } }]]);
  }
}

async function enterLive(session) {
  S.session = session; clear(app); dropChannels();
  const c = S.classroom, T = S.isTeacher;
  const tabsDef = T ? [['chat', '💬 چت'], ['people', '👥 دانش‌آموزان'], ['att', '📋 حضور'], ['rep', '📊 گزارش'], ['live', '📡 پخش'], ['set', '⚙️ تنظیمات']]
                    : [['chat', '💬 چت'], ['people', '✋ پرسش'], ['att', '📋 حضور'], ['live', '📡 پخش']];
  const panes = {}, tabBtns = {};
  const tabs = h('nav', { class: 'tabs', role: 'tablist' });
  for (const [id, label] of tabsDef) {
    panes[id] = h('div', { class: 'tabp', id: 'tab-' + id, hidden: id !== 'chat' });
    tabBtns[id] = h('button', { role: 'tab', class: id === 'chat' ? 'on' : '', onclick: () => pick(id) }, label); tabs.append(tabBtns[id]);
  }
  const pick = (id) => { for (const k in panes) { panes[k].hidden = k !== id; tabBtns[k].classList.toggle('on', k === id); } tabBtns[id].querySelector('.dot')?.remove(); };
  const flag = (id) => () => { if (!tabBtns[id].classList.contains('on') && !tabBtns[id].querySelector('.dot')) tabBtns[id].append(h('i', { class: 'dot' })); };

  const endBtn = T ? h('button', { class: 'dan', onclick: async () => {
    if (!confirm('کلاس برای همه پایان یابد؟')) return;
    const { error } = await S.sb.rpc('end_session', { c: c.id }); if (error) toast(errMsg(error), 'bad'); else homeView();
  } }, '⏹ پایان کلاس') : null;
  const room = h('div', { class: 'room' },
    h('header', { class: 'rbar' }, h('button', { onclick: homeView, 'aria-label': 'خروج' }, '→'), h('b', {}, c.title),
      h('span', { id: 'connBadge', class: 'badge warn' }, 'در حال اتصال…'), h('span', { id: 'liveBadge', class: 'badge bad', hidden: true }, '● پخش زنده'), h('span', { class: 'sp' }),
      h('button', { id: 'audioBtn', hidden: true, onclick: () => live.startAudio() }, '🔊 فعال‌سازی صدا'),
      h('button', { id: 'micBtn', disabled: true, onclick: async () => { const lp = live.getRoom().localParticipant; const r = await live.setMedia({ mic: !lp.isMicrophoneEnabled }); if (!r.ok) toast(live.permissionHelp(r.err), 'bad'); } }, '🔇 خاموش'),
      h('button', { id: 'camBtn', disabled: true, onclick: async () => { const lp = live.getRoom().localParticipant; const r = await live.setMedia({ cam: !lp.isCameraEnabled }); if (!r.ok) toast(live.permissionHelp(r.err), 'bad'); } }, '📷 خاموش'), endBtn),
    h('div', { class: 'rbody' },
      h('section', { class: 'stage' }, h('div', { id: 'videoGrid', class: 'vgrid' }), h('div', { id: 'boardTools', class: 'btools' }), h('div', { id: 'boardScroll', class: 'bscroll' })),
      h('aside', { class: 'panel' }, tabs, ...Object.values(panes))));
  app.append(room);

  // پایان کلاس توسط معلم → همه به خانه
  subscribe('sess-' + session.id, [['UPDATE', 'public', 'classroom_sessions', 'id=eq.' + session.id, (p) => { if (p.new.ended_at && !T) { toast('کلاس پایان یافت'); homeView(); } }]]);

  initChat(panes.chat, flag('chat')).catch((e) => toast(errMsg(e), 'bad'));
  initBoard($('#boardTools'), $('#boardScroll')).catch((e) => toast('تخته: ' + errMsg(e), 'bad'));
  initPeople(panes.people, flag('people')).catch((e) => toast(errMsg(e), 'bad'));
  if (T) { initTeacherAttendance(panes.att, panes.rep).catch((e) => toast(errMsg(e), 'bad')); }
  else { initStudentAttendance(panes.att).catch((e) => toast(errMsg(e), 'bad')); }
  liveTab(panes.live, c);
  if (T) settingsTab(panes.set, c);
  live.connectClass({ onCameraLost: reportCameraLost }).catch((e) => { toast('اتصال صدا/تصویر برقرار نشد: ' + errMsg(e), 'bad'); const b = $('#connBadge'); if (b) { b.textContent = 'بدون صدا/تصویر'; b.className = 'badge bad'; } });
}

/* ---------- پخش زنده ---------- */
function liveTab(root, c) {
  const box = h('div'); root.append(box);
  let current = null;
  async function refresh() {
    const { data } = await S.sb.from('live_streams').select('*').eq('classroom_id', c.id).is('ended_at', null).maybeSingle();
    current = data; const lb = $('#liveBadge'); if (lb) lb.hidden = !data; render();
  }
  function render() {
    clear(box);
    const view = h('div');
    if (S.isTeacher) {
      box.append(current ? h('button', { class: 'dan', onclick: async () => { await live.stopLive(); refresh(); } }, '⏹ توقف پخش زنده')
        : h('button', { class: 'pri', onclick: async () => { try { await live.startLive(); } catch (e) { toast(errMsg(e), 'bad'); } refresh(); } }, '📡 شروع پخش زنده'),
        h('p', { class: 'muted' }, 'پخش زنده در یک اتاق جدا و فقط‌تماشا انجام می‌شود. ضبط انجام نمی‌شود.'));
    } else {
      if (!current) box.append(h('p', { class: 'muted' }, 'پخش زنده‌ای در جریان نیست.'));
      else box.append(h('p', { class: 'badge bad' }, '● زنده'), h('button', { class: 'pri', onclick: () => live.watchLive(view).catch((e) => toast(errMsg(e), 'bad')) }, '▶ تماشا'), view);
    }
  }
  subscribe('live-' + c.id, [['*', 'public', 'live_streams', 'classroom_id=eq.' + c.id, async () => { await refresh(); if (!current && !S.isTeacher) live.stopWatching(); }]]);
  refresh();
}

/* ---------- تنظیمات معلم ---------- */
function settingsTab(root, c) {
  const on = h('input', { type: 'checkbox', checked: c.chat_enabled, onchange: (e) => setChatEnabled(e.target.checked) });
  root.append(h('label', { class: 'row' }, on, 'چت برای دانش‌آموزان فعال باشد'), h('p', {}, 'کد ورود دانش‌آموزان: ', h('b', { dir: 'ltr' }, c.join_code)),
    h('p', { class: 'muted' }, 'سیاست نگهداری: پیام‌ها و فایل‌ها تا زمانی که کلاس را حذف نکنید باقی می‌مانند؛ پخش زنده ضبط نمی‌شود.'));
}

boot().catch((e) => fatal(errMsg(e)));
