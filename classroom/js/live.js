// اتاق صوتی/تصویری (LiveKit، معماری SFU) + پخش زنده (اتاق جدا، فقط‌تماشا)
import { S, subscribe } from './state.js';
import { h, $, toast, errMsg, clear } from './ui.js';

const LK = () => {
  if (!window.LivekitClient) throw new Error('کتابخانه صدا/تصویر (LiveKit) بارگذاری نشد؛ فایل vendor/livekit-client.umd.js را بررسی کنید.');
  return window.LivekitClient;
};
let room = null, liveRoom = null, closing = false, retries = 0, hooks = {};
const tiles = new Map();
export const getRoom = () => room;
export const canPublish = () => !!room?.localParticipant?.permissions?.canPublish;

export async function callFn(body) {
  const { data, error } = await S.sb.functions.invoke('livekit-token', { body: { classroom_id: S.classroom.id, ...body } });
  if (error) {
    let m = error.message; try { m = (await error.context.json()).error || m; } catch { /* */ }
    throw new Error(m);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

const QUAL = { excellent: '●●●', good: '●●○', poor: '●○○', lost: '✕' };
function tile(p) {
  if (tiles.has(p.identity)) return tiles.get(p.identity);
  let role = ''; try { role = JSON.parse(p.metadata || '{}').role; } catch { /* */ }
  const el = h('div', { class: 'tile' + (role === 'teacher' ? ' teacher' : ''), 'data-id': p.identity });
  const mic = h('span', {}, '🎤'), q = h('span', {}, '');
  el.append(h('div', { class: 'noV' }, '👤'), h('div', { class: 'nm' }, h('span', {}, p.name || p.identity), mic, q));
  $('#videoGrid').append(el);
  const t = { el, mic, q }; tiles.set(p.identity, t); refreshMic(p); return t;
}
function refreshMic(p) {
  const t = tiles.get(p.identity); if (!t) return;
  t.mic.textContent = p.isMicrophoneEnabled ? '🎤' : '🔇';
}
function removeTile(id) { tiles.get(id)?.el.remove(); tiles.delete(id); }
function setBadge(text, cls) { const b = $('#connBadge'); if (b) { b.textContent = text; b.className = 'badge ' + cls; } }

export function updateControls() {
  const can = canPublish() || S.isTeacher;
  const mic = $('#micBtn'), cam = $('#camBtn');
  if (!mic) return;
  mic.disabled = cam.disabled = !can;
  mic.title = cam.title = can ? '' : 'معلم هنوز اجازه‌ی صحبت نداده است';
  const lp = room?.localParticipant;
  mic.textContent = lp?.isMicrophoneEnabled ? '🎤 روشن' : '🔇 خاموش';
  cam.textContent = lp?.isCameraEnabled ? '📷 روشن' : '📷 خاموش';
}

export async function connectClass(h_ = {}) {
  hooks = h_; closing = false;
  const { Room, RoomEvent, Track, VideoPresets } = LK();
  const { token, url } = await callFn({ action: 'token', mode: 'class' });
  room = new Room({
    adaptiveStream: true, dynacast: true,
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    videoCaptureDefaults: { resolution: VideoPresets.h360.resolution },
    publishDefaults: { simulcast: true },
  });
  const audioBox = h('div', { hidden: true }); document.body.append(audioBox);
  room
    .on(RoomEvent.ConnectionStateChanged, (s) => {
      const m = { connected: ['متصل', 'ok'], reconnecting: ['در حال اتصال مجدد…', 'warn'], disconnected: ['قطع', 'bad'], connecting: ['در حال اتصال…', 'warn'] }[s] || [s, 'warn'];
      setBadge(m[0], m[1]);
    })
    .on(RoomEvent.Reconnected, () => toast('اتصال دوباره برقرار شد', 'ok'))
    .on(RoomEvent.Disconnected, () => {
      tiles.forEach((_, id) => removeTile(id)); audioBox.remove();
      if (closing) return;
      const wait = Math.min(15000, 1000 * 2 ** retries++);
      toast('ارتباط قطع شد؛ تلاش مجدد…', 'bad');
      setTimeout(() => { if (!closing) connectClass(hooks).catch((e) => toast(errMsg(e), 'bad')); }, wait);
    })
    .on(RoomEvent.ParticipantConnected, (p) => tile(p))
    .on(RoomEvent.ParticipantDisconnected, (p) => removeTile(p.identity))
    .on(RoomEvent.TrackSubscribed, (track, pub, p) => {
      const t = tile(p);
      if (track.kind === 'video') { t.el.querySelector('.noV')?.remove(); t.el.prepend(track.attach()); }
      else audioBox.append(track.attach());
      refreshMic(p);
    })
    .on(RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((e) => e.remove()))
    .on(RoomEvent.TrackMuted, (pub, p) => { refreshMic(p); updateControls(); })
    .on(RoomEvent.TrackUnmuted, (pub, p) => { refreshMic(p); updateControls(); })
    .on(RoomEvent.ActiveSpeakersChanged, (sp) => {
      const ids = new Set(sp.map((s) => s.identity));
      tiles.forEach((t, id) => t.el.classList.toggle('speaking', ids.has(id)));
    })
    .on(RoomEvent.ConnectionQualityChanged, (q, p) => { const t = tiles.get(p.identity); if (t) t.q.textContent = QUAL[q] || ''; })
    .on(RoomEvent.LocalTrackPublished, (pub, p) => {
      const t = tile(p);
      if (pub.track.kind === 'video') { t.el.querySelector('.noV')?.remove(); t.el.querySelector('video')?.remove(); t.el.prepend(pub.track.attach()); }
      refreshMic(p); updateControls();
    })
    .on(RoomEvent.LocalTrackUnpublished, (pub) => {
      updateControls();
      if (pub.source === Track.Source.Camera) hooks.onCameraLost && hooks.onCameraLost();
    })
    .on(RoomEvent.ParticipantPermissionsChanged, (prev, p) => {
      if (p === room.localParticipant) { updateControls(); hooks.onPermission && hooks.onPermission(canPublish()); }
    })
    .on(RoomEvent.AudioPlaybackStatusChanged, () => { const b = $('#audioBtn'); if (b) b.hidden = room.canPlaybackAudio; })
    .on(RoomEvent.MediaDevicesError, (e) => { toast('دسترسی دوربین/میکروفون: ' + errMsg(e), 'bad'); hooks.onDeviceError && hooks.onDeviceError(e); });

  await room.connect(url, token);
  retries = 0;
  tile(room.localParticipant); room.remoteParticipants.forEach((p) => tile(p));
  updateControls();
  const ab = $('#audioBtn'); if (ab) ab.hidden = room.canPlaybackAudio;
}
export const startAudio = () => room?.startAudio();

/** روشن/خاموش کردن رسانه‌ی خود. خطای مجوز مرورگر را برمی‌گرداند تا راهنما نشان داده شود. */
export async function setMedia({ mic, cam }) {
  if (!room) return { ok: false, err: new Error('اتصال برقرار نیست') };
  try {
    if (mic !== undefined) await room.localParticipant.setMicrophoneEnabled(mic);
    if (cam !== undefined) await room.localParticipant.setCameraEnabled(cam);
    updateControls(); return { ok: true };
  } catch (err) { updateControls(); return { ok: false, err }; }
}
export function permissionHelp(err) {
  const n = err?.name || '';
  if (n === 'NotAllowedError' || /permission|denied/i.test(errMsg(err)))
    return 'مرورگر اجازه‌ی دوربین/میکروفون را نداده است. روی نماد قفل کنار آدرس بزنید، «دوربین» و «میکروفون» را روی «اجازه» بگذارید و صفحه را دوباره باز کنید.';
  if (n === 'NotFoundError') return 'دوربین یا میکروفونی روی این دستگاه پیدا نشد.';
  return 'خطا در دسترسی به دوربین/میکروفون: ' + errMsg(err);
}
export const setStudentPublish = (identity, allow) => callFn({ action: 'publish', identity, allow });
export const setAllStudentsPublish = (allow) => callFn({ action: 'publish', all_students: true, allow });
export const muteStudent = (identity, muted = true) => callFn({ action: 'mute', identity, muted });

export async function disconnectAll() {
  closing = true;
  await stopWatching(); await liveRoom?.disconnect(); liveRoom = null;
  await room?.disconnect(); room = null; tiles.clear();
}

/* ---------------- پخش زنده ---------------- */
let watching = null;
export async function startLive() {
  const { error } = await S.sb.from('live_streams').insert({ classroom_id: S.classroom.id, session_id: S.session.id, started_by: S.user.id, is_recorded: false });
  if (error) throw error;
  const { token, url } = await callFn({ action: 'token', mode: 'live' });
  liveRoom = new (LK().Room)({ audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true } });
  await liveRoom.connect(url, token);
  await liveRoom.localParticipant.setCameraEnabled(true);
  await liveRoom.localParticipant.setMicrophoneEnabled(true);
}
export async function stopLive() {
  await S.sb.from('live_streams').update({ ended_at: new Date().toISOString() }).eq('classroom_id', S.classroom.id).is('ended_at', null);
  await liveRoom?.disconnect(); liveRoom = null;
}
export async function watchLive(container) {
  await stopWatching();
  const { Room, RoomEvent } = LK();
  const { token, url } = await callFn({ action: 'token', mode: 'live' });
  watching = new Room({ adaptiveStream: true });
  watching.on(RoomEvent.TrackSubscribed, (track) => {
    const el = track.attach(); if (track.kind === 'video') { el.style.width = '100%'; el.style.borderRadius = '12px'; }
    container.append(el);
  }).on(RoomEvent.TrackUnsubscribed, (t) => t.detach().forEach((e) => e.remove()));
  await watching.connect(url, token);
  await watching.startAudio().catch(() => {});
}
export async function stopWatching() { await watching?.disconnect(); watching = null; }
