import { S, subscribe, loadNames, nameOf } from './state.js';
import { h, clear, toast, beep, faTime, errMsg } from './ui.js';

export async function initChat(root, onUnread) {
  const cid = S.classroom.id;
  const list = h('div', { class: 'msgs', 'aria-live': 'polite' });
  const input = h('input', { placeholder: 'پیام…', maxlength: '1000', enterkeyhint: 'send' });
  const target = h('select', { 'aria-label': 'گیرنده' });
  const send = h('button', { class: 'pri' }, 'ارسال');
  const note = h('p', { class: 'muted' });
  const msgs = new Map();

  async function setTargets() {
    clear(target);
    target.append(h('option', { value: '' }, 'همه (عمومی)'));
    if (S.isTeacher) {
      const { data } = await S.sb.from('classroom_members').select('user_id').eq('classroom_id', cid);
      await loadNames((data || []).map((d) => d.user_id));
      for (const d of data || []) target.append(h('option', { value: d.user_id }, 'خصوصی: ' + nameOf(d.user_id)));
    } else target.append(h('option', { value: S.classroom.teacher_id }, 'خصوصی به معلم'));
  }
  function applyEnabled() {
    const on = S.classroom.chat_enabled || S.isTeacher;
    input.disabled = send.disabled = !on;
    note.textContent = on ? '' : 'معلم گفت‌وگو را موقتاً بسته است.';
  }
  async function attachment(m) {
    const { data, error } = await S.sb.storage.from('class-files').createSignedUrl(m.file_path, 3600);
    if (error) return h('em', {}, 'پیوست در دسترس نیست');
    const u = data.signedUrl, t = m.file_type || '';
    if (t.startsWith('image/')) return h('a', { href: u, target: '_blank', rel: 'noopener' }, h('img', { src: u, alt: m.file_name || 'تصویر', style: 'max-width:200px;border-radius:10px' }));
    if (t.startsWith('audio/')) return h('audio', { controls: true, src: u, style: 'max-width:200px' });
    if (t.startsWith('video/')) return h('video', { controls: true, src: u, style: 'max-width:220px', playsinline: true });
    return h('a', { href: u, target: '_blank', rel: 'noopener' }, '📎 ' + (m.file_name || 'پیوست'));
  }
  function draw(m) {
    if (msgs.has(m.id)) return; msgs.set(m.id, m);
    const priv = !!m.recipient_id;
    const who = m.sender_id === S.user.id ? 'من' : nameOf(m.sender_id);
    const to = priv ? ' ← ' + (m.recipient_id === S.user.id ? 'من' : nameOf(m.recipient_id)) + ' (خصوصی)' : '';
    const el = h('div', { class: 'msg' + (m.sender_id === S.user.id ? ' me' : '') + (priv ? ' priv' : ''), 'data-id': m.id },
      h('small', {}, who + to + ' · ' + faTime(m.created_at)), m.body);
    if (m.file_path) attachment(m).then((n) => el.append(h('br'), n));
    list.append(el);
  }
  async function add(m) {
    await loadNames([m.sender_id, m.recipient_id]); draw(m);
    list.parentElement && (list.parentElement.scrollTop = list.parentElement.scrollHeight);
    if (m.sender_id !== S.user.id) { beep(880, 100); onUnread && onUnread(); }
  }

  await setTargets(); applyEnabled();
  const { data, error } = await S.sb.from('chat_messages').select('*').eq('classroom_id', cid)
    .order('created_at', { ascending: false }).limit(100);
  if (error) toast(errMsg(error), 'bad');
  const old = (data || []).reverse();
  await loadNames(old.flatMap((m) => [m.sender_id, m.recipient_id]));
  old.forEach(draw);

  subscribe('chat-' + cid, [
    ['INSERT', 'public', 'chat_messages', 'classroom_id=eq.' + cid, (p) => add(p.new)],
    ['DELETE', 'public', 'chat_messages', 'classroom_id=eq.' + cid, (p) => { const el = list.querySelector(`[data-id="${p.old.id}"]`); el && el.remove(); msgs.delete(p.old.id); }],
    ['UPDATE', 'public', 'classrooms', 'id=eq.' + cid, (p) => { S.classroom = { ...S.classroom, ...p.new }; applyEnabled(); }],
  ]);

  async function doSend(file) {
    const body = file ? '' : input.value.trim(); if (!body && !file) return;
    send.disabled = true;
    const row = { classroom_id: cid, sender_id: S.user.id, recipient_id: target.value || null, body };
    if (file) {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60);
      const path = `${cid}/chat/${S.user.id}/${Date.now()}-${safe}`;
      const up = await S.sb.storage.from('class-files').upload(path, file, { contentType: file.type || 'application/octet-stream' });
      if (up.error) { send.disabled = false; return toast('بارگذاری فایل ناموفق: ' + errMsg(up.error), 'bad'); }
      Object.assign(row, { file_path: path, file_name: file.name.slice(0, 120), file_type: file.type || null });
    }
    const { error: e } = await S.sb.from('chat_messages').insert(row);
    send.disabled = false;
    if (e) return toast('ارسال نشد: ' + errMsg(e), 'bad');
    if (!file) { input.value = ''; input.focus(); }
  }
  const fileIn = h('input', { type: 'file', hidden: true, accept: 'image/*,audio/*,video/*,.pdf,.doc,.docx', onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; f && doSend(f); } });
  let rec = null;
  const recBtn = h('button', { title: 'ضبط پیام صوتی', onclick: async () => {
    try {
      if (rec?.state === 'recording') { rec.stop(); return; }
      if (!window.MediaRecorder) return toast('این مرورگر ضبط صدا را پشتیبانی نمی‌کند', 'bad');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); const chunks = [];
      rec = new MediaRecorder(stream);
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = () => { stream.getTracks().forEach((t) => t.stop()); recBtn.textContent = '🎙'; doSend(new File(chunks, 'voice-' + Date.now() + '.webm', { type: rec.mimeType || 'audio/webm' })); };
      rec.start(); recBtn.textContent = '⏹';
    } catch (e) { toast('میکروفون در دسترس نیست: ' + errMsg(e), 'bad'); }
  } }, '🎙');
  const attachBtn = h('button', { title: 'ارسال فایل', onclick: () => fileIn.click() }, '📎');
  send.addEventListener('click', () => doSend());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSend(); });
  root.append(list, note, h('div', { class: 'row' }, target), h('div', { class: 'row' }, attachBtn, recBtn, fileIn, h('div', { class: 'sp' }, input), send));
  root.scrollTop = root.scrollHeight;
}

/** معلم: بستن/باز کردن چت */
export async function setChatEnabled(on) {
  const { error } = await S.sb.from('classrooms').update({ chat_enabled: on }).eq('id', S.classroom.id);
  if (error) toast(errMsg(error), 'bad'); else S.classroom.chat_enabled = on;
}
