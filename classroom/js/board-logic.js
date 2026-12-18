// بازپخش خالص عملیات تخته (stroke / undo / clear) — قابل آزمایش با Node
export const rowKey = (r) => `${r.op}:${r.stroke_id}:${r.data?.seq ?? 0}`;

export function replay(rows, docId, page) {
  const sorted = [...rows].sort((a, b) => a.id - b.id);
  let strokes = new Map();
  for (const r of sorted) {
    if ((r.document_id ?? null) !== (docId ?? null) || r.page !== page) continue;
    if (r.op === 'clear') { strokes = new Map(); continue; }
    if (r.op === 'undo') { strokes.delete(r.data?.target); continue; }
    let s = strokes.get(r.stroke_id);
    if (!s) {
      s = { id: r.stroke_id, author: r.author_id, tool: r.data.tool, color: r.data.color, width: r.data.width,
            shape: null, text: null, img: null, chunks: [] };
      strokes.set(r.stroke_id, s);
    }
    if (r.data.shape) s.shape = r.data.shape;
    if (r.data.text) s.text = r.data.text;
    if (r.data.img) s.img = r.data.img;
    if (r.data.pts) s.chunks.push({ seq: r.data.seq ?? 0, pts: r.data.pts });
  }
  return [...strokes.values()].map((s) => ({
    ...s, points: s.chunks.sort((a, b) => a.seq - b.seq).flatMap((c) => c.pts),
  }));
}
