// تخته سیاه + PDF با حاشیه‌نویسی زنده. همه‌ی مختصات نسبی (۰ تا ۱) هستند تا روی هر صفحه‌ای یکسان دیده شوند.
import { S, subscribe } from './state.js';
import { replay, rowKey } from './board-logic.js';
import { h, $, toast, errMsg, clear } from './ui.js';

const uid = () => crypto.randomUUID();
let rows = [], keyMap = new Map(), localId = 1e15;
let docId = null, page = 1, zoom = 1, pdf = null, ratio = 16 / 10, renderTok = 0;
let tool = 'pen', color = '#ffffff', width = 3, cur = null, redo = [];
let wrap, pdfCv, drawCv, scroll, tools, docs = new Map(), raf = 0;
const imgCache = new Map();
const canDraw = () => S.isTeacher || S.canDraw;

/* ---------- ارسال ---------- */
async function post(list) {
  const mk = list.map((r) => ({ classroom_id: S.classroom.id, session_id: S.session.id, document_id: docId, page,
    author_id: S.user.id, stroke_id: r.stroke_id, op: r.op, data: r.data }));
  const locals = mk.map((r) => { const o = { ...r, id: ++localId, _local: true }; rows.push(o); keyMap.set(rowKey(o), o); return o; });
  schedule();
  const { error } = await S.sb.from('board_annotations').insert(mk);
  if (error) {
    toast('ثبت روی تخته ممکن نشد: ' + errMsg(error), 'bad');
    rows = rows.filter((x) => !locals.includes(x)); locals.forEach((o) => keyMap.delete(rowKey(o))); schedule();
  }
}
function ingest(r) {
  const k = rowKey(r), ex = keyMap.get(k);
  if (ex) { if (ex._local) { ex.id = r.id; delete ex._local; } return; }
  rows.push(r); keyMap.set(k, r); schedule();
}

/* ---------- رسم ---------- */
const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; paint(); }); };
function drawStroke(c, s, W, H) {
  const u = W / 1000;
  c.save(); c.lineCap = c.lineJoin = 'round'; c.strokeStyle = c.fillStyle = s.color || '#fff'; c.lineWidth = (s.width || 3) * u;
  const P = s.points || [];
  if (s.tool === 'eraser') { c.globalCompositeOperation = 'destination-out'; c.lineWidth = (s.width || 3) * 4 * u; }
  if (s.tool === 'pen' || s.tool === 'eraser') {
    if (P.length === 1) { c.beginPath(); c.arc(P[0][0] * W, P[0][1] * H, c.lineWidth / 2, 0, 7); c.fill(); }
    else if (P.length > 1) { c.beginPath(); c.moveTo(P[0][0] * W, P[0][1] * H); for (let i = 1; i < P.length; i++) c.lineTo(P[i][0] * W, P[i][1] * H); c.stroke(); }
  } else if (s.shape && ['line', 'rect', 'ellipse'].includes(s.tool)) {
    const { x0, y0, x1, y1 } = s.shape; c.beginPath();
    if (s.tool === 'line') { c.moveTo(x0 * W, y0 * H); c.lineTo(x1 * W, y1 * H); }
    else if (s.tool === 'rect') c.rect(x0 * W, y0 * H, (x1 - x0) * W, (y1 - y0) * H);
    else c.ellipse(((x0 + x1) / 2) * W, ((y0 + y1) / 2) * H, Math.abs(x1 - x0) * W / 2, Math.abs(y1 - y0) * H / 2, 0, 0, 7);
    c.stroke();
  } else if (s.tool === 'text' && s.text) {
    c.font = `${s.text.size * u}px Vazirmatn,Tahoma,sans-serif`; c.textBaseline = 'top'; c.fillText(s.text.str, s.text.x * W, s.text.y * H);
  } else if (s.tool === 'image' && s.img) {
    let im = imgCache.get(s.img.src);
    if (!im) { im = new Image(); im.onload = schedule; im.src = s.img.src; imgCache.set(s.img.src, im); }
    if (im.complete && im.naturalWidth) c.drawImage(im, s.img.x * W, s.img.y * H, s.img.w * W, s.img.h * H);
  }
  c.restore();
}
function paint() {
  if (!drawCv) return;
  const c = drawCv.getContext('2d'), W = drawCv.width, H = drawCv.height;
  c.clearRect(0, 0, W, H);
  for (const s of replay(rows, docId, page)) if (!cur || s.id !== cur.id) drawStroke(c, s, W, H);
  if (cur) drawStroke(c, cur, W, H);
}
function layout() {
  if (!scroll) return;
  const w = Math.max(200, (scroll.clientWidth - 14) * zoom), hh = w / ratio, dpr = Math.min(2, window.devicePixelRatio || 1);
  wrap.style.width = w + 'px'; wrap.style.height = hh + 'px';
  for (const cv of [pdfCv, drawCv]) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
  paint(); renderPdf();
}
async function renderPdf() {
  wrap.classList.toggle('pdf', !!pdf);
  if (!pdf) { pdfCv.getContext('2d').clearRect(0, 0, pdfCv.width, pdfCv.height); return; }
  const tok = ++renderTok;
  const pg = await pdf.getPage(Math.min(Math.max(1, page), pdf.numPages));
  const base = pg.getViewport({ scale: 1 });
  if (Math.abs(base.width / base.height - ratio) > 0.001) { ratio = base.width / base.height; return layout(); }
  if (tok !== renderTok) return;
  const vp = pg.getViewport({ scale: pdfCv.width / base.width });
  await pg.render({ canvasContext: pdfCv.getContext('2d'), viewport: vp }).promise.catch(() => {});
}

/* ---------- سند و صفحه ---------- */
async function applyState(st) {
  st = st || {};
  const nd = st.doc ?? null, np = st.page || 1;
  if (nd !== docId) {
    docId = nd; pdf = null; ratio = 16 / 10;
    if (nd) {
      try {
        let d = docs.get(nd);
        if (!d) { const r = await S.sb.from('board_documents').select('*').eq('id', nd).single(); d = r.data; docs.set(nd, d); }
        const { data, error } = await S.sb.storage.from('class-files').createSignedUrl(d.storage_path, 3600);
        if (error) throw error;
        pdf = await window.pdfjsLib.getDocument({ url: data.signedUrl }).promise;
      } catch (e) { toast('بارگذاری PDF ناموفق: ' + errMsg(e), 'bad'); docId = null; }
    }
  }
  page = np; color = pdf && color === '#ffffff' ? '#e11d48' : color;
  layout(); refreshTools();
}
async function setState(patch) {
  const next = { doc: docId, page, zoom: 1, ...patch };
  await applyState(next);
  const { error } = await S.sb.from('classroom_sessions').update({ board_state: next }).eq('id', S.session.id);
  if (error) toast(errMsg(error), 'bad');
}

/* ---------- ورودی اشاره‌گر ---------- */
const xy = (e) => { const r = drawCv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
function down(e) {
  if (!canDraw() || e.button > 0) return;
  e.preventDefault(); const [x, y] = xy(e);
  if (tool === 'text') {
    const str = (window.prompt('متن را بنویسید:') || '').trim().slice(0, 200);
    if (str) post([{ stroke_id: uid(), op: 'stroke', data: { tool: 'text', color, width, seq: 0, text: { x, y, size: 7 + width * 2, str } } }]);
    return;
  }
  if (tool === 'image') return;
  drawCv.setPointerCapture(e.pointerId);
  cur = { id: uid(), tool, color, width, points: [[x, y]], sent: 0, seq: 0, shape: ['line', 'rect', 'ellipse'].includes(tool) ? { x0: x, y0: y, x1: x, y1: y } : null };
  cur.timer = setInterval(flush, 120); schedule();
}
function move(e) {
  if (!cur) return; const p = xy(e);
  if (cur.shape) { cur.shape.x1 = p[0]; cur.shape.y1 = p[1]; }
  else { const l = cur.points[cur.points.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.0015) cur.points.push(p); }
  schedule();
}
function flush(final) {
  if (!cur || cur.shape) return;
  const pts = cur.points.slice(cur.sent); if (!pts.length) return;
  cur.sent = cur.points.length;
  post([{ stroke_id: cur.id, op: 'stroke', data: { tool: cur.tool, color: cur.color, width: cur.width, seq: cur.seq++, pts } }]);
}
function up() {
  if (!cur) return; clearInterval(cur.timer);
  if (cur.shape) post([{ stroke_id: cur.id, op: 'stroke', data: { tool: cur.tool, color: cur.color, width: cur.width, seq: 0, shape: cur.shape } }]);
  else flush(true);
  redo = []; const done = cur; cur = null; schedule(); return done;
}

/* ---------- عملیات ---------- */
function undo() {
  const mine = replay(rows, docId, page).filter((s) => s.author === S.user.id);
  const last = mine[mine.length - 1]; if (!last) return;
  redo.push(last); post([{ stroke_id: uid(), op: 'undo', data: { target: last.id } }]);
}
function redoOp() {
  const s = redo.pop(); if (!s) return;
  const data = { tool: s.tool, color: s.color, width: s.width, seq: 0 };
  if (s.points.length) data.pts = s.points; if (s.shape) data.shape = s.shape; if (s.text) data.text = s.text; if (s.img) data.img = s.img;
  post([{ stroke_id: uid(), op: 'stroke', data }]);
}
function clearPage() { if (S.isTeacher && confirm('همه‌ی نوشته‌های این صفحه پاک شود؟')) post([{ stroke_id: uid(), op: 'clear', data: {} }]); }
async function insertImage(file) {
  if (!file || !/^image\/(png|jpe?g|webp)$/.test(file.type)) return toast('فقط تصویر PNG یا JPG', 'bad');
  const bmp = await createImageBitmap(file), k = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  const src = cv.toDataURL('image/jpeg', 0.7);
  if (src.length > 400000) return toast('تصویر بزرگ است؛ تصویر کوچک‌تری انتخاب کنید', 'bad');
  const w = 0.4, hh = w * (cv.height / cv.width) * ratio;
  post([{ stroke_id: uid(), op: 'stroke', data: { tool: 'image', color, width, seq: 0, img: { x: 0.3, y: 0.2, w, h: hh, src } } }]);
}
async function uploadPdf(file) {
  if (!file || file.type !== 'application/pdf') return toast('فقط فایل PDF', 'bad');
  if (file.size > 20 * 1024 * 1024) return toast('حداکثر حجم ۲۰ مگابایت', 'bad');
  const path = `${S.classroom.id}/${uid()}.pdf`;
  const up_ = await S.sb.storage.from('class-files').upload(path, file, { contentType: 'application/pdf' });
  if (up_.error) return toast('بارگذاری نشد: ' + errMsg(up_.error), 'bad');
  const { data, error } = await S.sb.from('board_documents').insert({ classroom_id: S.classroom.id, uploaded_by: S.user.id, title: file.name.slice(0, 80), storage_path: path }).select().single();
  if (error) return toast(errMsg(error), 'bad');
  docs.set(data.id, data); await loadDocs(); setState({ doc: data.id, page: 1 });
}
function savePng() {
  const t = document.createElement('canvas'); t.width = drawCv.width; t.height = drawCv.height;
  const c = t.getContext('2d'); c.fillStyle = pdf ? '#fff' : '#1f5c50'; c.fillRect(0, 0, t.width, t.height);
  if (pdf) c.drawImage(pdfCv, 0, 0); c.drawImage(drawCv, 0, 0);
  t.toBlob((b) => { const a = h('a', { href: URL.createObjectURL(b), download: 'board.png' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); });
}

/* ---------- نوار ابزار ---------- */
let docSel, pageLbl, drawGroup, teacherGroup;
async function loadDocs() {
  const { data } = await S.sb.from('board_documents').select('*').eq('classroom_id', S.classroom.id).order('created_at');
  (data || []).forEach((d) => docs.set(d.id, d));
  if (!docSel) return; clear(docSel);
  docSel.append(h('option', { value: '' }, 'تخته سیاه'));
  (data || []).forEach((d) => docSel.append(h('option', { value: d.id, selected: d.id === docId }, d.title)));
}
function refreshTools() {
  if (!tools) return;
  drawGroup.hidden = !canDraw(); teacherGroup.hidden = !S.isTeacher;
  pageLbl.textContent = pdf ? `صفحه ${page} از ${pdf.numPages}` : '';
  if (docSel) docSel.value = docId || '';
  $$('[data-tool]', tools).forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
}
const $$ = (s, r) => [...r.querySelectorAll(s)];
function buildTools() {
  const tb = (t, label) => h('button', { 'data-tool': t, title: label, onclick: () => { tool = t; if (t === 'image') imgIn.click(); refreshTools(); } }, label);
  const imgIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: (e) => { insertImage(e.target.files[0]); e.target.value = ''; tool = 'pen'; refreshTools(); } });
  const pdfIn = h('input', { type: 'file', accept: 'application/pdf', hidden: true, onchange: (e) => { uploadPdf(e.target.files[0]); e.target.value = ''; } });
  drawGroup = h('span', { class: 'row' },
    tb('pen', '✏️'), tb('eraser', '🧽'), tb('line', '╱'), tb('rect', '▭'), tb('ellipse', '◯'), tb('text', 'T'), tb('image', '🖼'),
    h('input', { type: 'color', value: color, 'aria-label': 'رنگ', oninput: (e) => (color = e.target.value) }),
    h('input', { type: 'range', min: '1', max: '14', value: String(width), 'aria-label': 'ضخامت', oninput: (e) => (width = +e.target.value) }),
    h('button', { title: 'بازگرداندن', onclick: undo }, '↶'), h('button', { title: 'از نو', onclick: redoOp }, '↷'), imgIn);
  docSel = h('select', { 'aria-label': 'سند', style: 'width:auto', onchange: (e) => setState({ doc: e.target.value || null, page: 1 }) });
  pageLbl = h('span', { class: 'muted' });
  teacherGroup = h('span', { class: 'row' },
    h('button', { onclick: clearPage, title: 'پاک کردن صفحه' }, '🗑'), docSel,
    h('button', { onclick: () => pdfIn.click() }, '📄 PDF'), pdfIn,
    h('button', { onclick: () => pdf && page > 1 && setState({ page: page - 1 }) }, '◀'),
    h('button', { onclick: () => pdf && page < pdf.numPages && setState({ page: page + 1 }) }, '▶'));
  tools.append(drawGroup, teacherGroup, pageLbl,
    h('button', { title: 'کوچک‌نمایی', onclick: () => { zoom = Math.max(1, zoom - 0.25); layout(); } }, '➖'),
    h('button', { title: 'بزرگ‌نمایی', onclick: () => { zoom = Math.min(4, zoom + 0.25); layout(); } }, '➕'),
    h('button', { title: 'ذخیره تصویر', onclick: savePng }, '💾'));
}

export async function initBoard(toolsEl, scrollEl) {
  tools = toolsEl; scroll = scrollEl;
  if (window.pdfjsLib) {
    const local = '../vendor/pdf.worker.min.js';
    const ok = await fetch(local, { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = ok ? local : 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  }
  wrap = h('div', { id: 'boardWrap' }); pdfCv = h('canvas', {}); drawCv = h('canvas', { id: 'drawCv' });
  wrap.append(pdfCv, drawCv); scroll.append(wrap);
  drawCv.addEventListener('pointerdown', down); drawCv.addEventListener('pointermove', move);
  drawCv.addEventListener('pointerup', up); drawCv.addEventListener('pointercancel', up);
  new ResizeObserver(() => layout()).observe(scroll);
  buildTools();

  // وضعیت اولیه و ماندگاری: تمام حاشیه‌نویسی‌های این جلسه (صفحه‌به‌صفحه از پایگاه داده)
  const sid = S.session.id, cid = S.classroom.id;
  const perm = await S.sb.from('user_permissions').select('can_draw').eq('classroom_id', cid).eq('user_id', S.user.id).maybeSingle();
  S.canDraw = !!perm.data?.can_draw;
  subscribe('board-' + sid, [
    ['INSERT', 'public', 'board_annotations', 'session_id=eq.' + sid, (p) => ingest(p.new)],
    ['UPDATE', 'public', 'classroom_sessions', 'id=eq.' + sid, (p) => { S.session.board_state = p.new.board_state; if (!S.isTeacher) applyState(p.new.board_state); }],
    ['*', 'public', 'user_permissions', 'classroom_id=eq.' + cid, (p) => { const n = p.new; if (n && n.user_id === S.user.id) { S.canDraw = !!n.can_draw; refreshTools(); } }],
  ]);
  let last = 0;
  for (;;) {
    const { data, error } = await S.sb.from('board_annotations').select('*').eq('session_id', sid).gt('id', last).order('id').limit(1000);
    if (error) { toast(errMsg(error), 'bad'); break; }
    (data || []).forEach(ingest); if (!data || data.length < 1000) break; last = data[data.length - 1].id;
  }
  await loadDocs(); await applyState(S.session.board_state); layout();
}
export const boardCleanup = () => { rows = []; keyMap = new Map(); docId = null; page = 1; pdf = null; redo = []; cur = null; };
