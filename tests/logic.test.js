import test from 'node:test';
import assert from 'node:assert/strict';
import { phase, secondsUntil, summarize, toCsv } from '../classroom/js/attendance-logic.js';
import { replay, rowKey } from '../classroom/js/board-logic.js';

const t0 = Date.parse('2026-01-01T10:00:00Z');
const att = { camera_opens_at: new Date(t0 + 10e3).toISOString(), deadline_at: new Date(t0 + 600e3).toISOString(), finalized_at: null };

test('مراحل حضور و غیاب: شمارش معکوس ۱۰ ثانیه، مهلت ۱۰ دقیقه', () => {
  assert.equal(phase(att, t0 + 1e3), 'countdown');
  assert.equal(phase(att, t0 + 10e3), 'open');
  assert.equal(phase(att, t0 + 600e3), 'open');
  assert.equal(phase(att, t0 + 601e3), 'expired');
  assert.equal(phase({ ...att, finalized_at: 'x' }, t0), 'closed');
  assert.equal(secondsUntil(att.camera_opens_at, t0 + 3e3), 7);
  assert.equal(secondsUntil(att.camera_opens_at, t0 + 99e3), 0);
});
test('خلاصه وضعیت‌ها', () => {
  const s = summarize([{ status: 'present' }, { status: 'absent' }, { status: 'absent' }, { status: 'needs_review' }]);
  assert.deepEqual(s, { pending: 0, present: 1, late: 0, absent: 2, needs_review: 1 });
});
test('CSV: BOM، کوتیشن و جلوگیری از تزریق فرمول', () => {
  const csv = toCsv([{ name: '=HYPERLINK("x")', status: 'present', date: 'd', time: 't', session_id: 's', note: 'a"b' }]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  assert.ok(csv.includes('"a""b"'));
  assert.ok(csv.includes('"حاضر"'));
});

const row = (id, op, sid, data, page = 1, doc = null) => ({ id, op, stroke_id: sid, author_id: 'u', page, document_id: doc, data });
test('بازپخش تخته: ادغام تکه‌ها با ترتیب seq حتی اگر نامرتب برسند', () => {
  const rows = [
    row(2, 'stroke', 'A', { tool: 'pen', color: '#fff', width: 3, seq: 1, pts: [[3, 3]] }),
    row(1, 'stroke', 'A', { tool: 'pen', color: '#fff', width: 3, seq: 0, pts: [[1, 1], [2, 2]] }),
  ];
  const out = replay(rows, null, 1);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].points, [[1, 1], [2, 2], [3, 3]]);
});
test('undo و clear و جداسازی صفحه/سند', () => {
  const s = (id, sid, page = 1, doc = null) => row(id, 'stroke', sid, { tool: 'pen', color: 'r', width: 2, pts: [[0, 0]] }, page, doc);
  let rows = [s(1, 'A'), s(2, 'B'), row(3, 'undo', 'U', { target: 'A' }), s(4, 'C', 2), s(5, 'D', 1, 'doc1')];
  assert.deepEqual(replay(rows, null, 1).map((x) => x.id), ['B']);
  assert.deepEqual(replay(rows, null, 2).map((x) => x.id), ['C']);
  assert.deepEqual(replay(rows, 'doc1', 1).map((x) => x.id), ['D']);
  rows = [...rows, row(6, 'clear', 'K', {})];
  assert.deepEqual(replay(rows, null, 1), []);
  assert.deepEqual(replay(rows, null, 2).map((x) => x.id), ['C']); // پاک‌کردن صفحه ۱ روی صفحه ۲ اثر ندارد
});
test('کلید یکتا برای حذف تکرار پیام‌های بازتابی', () => {
  assert.equal(rowKey(row(1, 'stroke', 'A', { seq: 2 })), 'stroke:A:2');
  assert.equal(rowKey(row(1, 'clear', 'K', {})), 'clear:K:0');
});
