// What is where on a drawn screen: the panes noted by LayoutRenderer (`trace`) gathered by control, their
// outlines on the canvas and which one is under the pointer.
import { originOffset } from './layout-render.js';

export const drawn = (item) => item.alpha > .02 && (item.pane.kind === 'pic' || item.pane.kind === 'wnd' || (item.pane.kind === 'txt' && item.pane.fontSize?.[0] > 0));

// The four corners of a pane on the canvas.
export function cornersOf({ pane, size: [w, h], matrix: m }) {
  const [x, y] = originOffset(pane.origin, w, h);
  return [[x, y], [x + w, y], [x + w, y - h], [x, y - h]].map(([px, py]) => [m.a * px + m.c * py + m.e, m.b * px + m.d * py + m.f]);
}
export function boxOf(items) {
  let box = null;
  for (const item of items) for (const [x, y] of cornersOf(item)) box = box ? { l: Math.min(box.l, x), t: Math.min(box.t, y), r: Math.max(box.r, x), b: Math.max(box.b, y) } : { l: x, t: y, r: x, b: y };
  return box;
}
export function contains(item, x, y) {
  const m = item.matrix, det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-9) return false;
  const dx = x - m.e, dy = y - m.f, px = (m.d * dx - m.c * dy) / det, py = (m.a * dy - m.b * dx) / det;
  const [w, h] = item.size, [ox, oy] = originOffset(item.pane.origin, w, h);
  return px >= ox && px <= ox + w && py <= oy && py >= oy - h;
}

// The controls on the screen, first drawn first: { id, control, items }. One drawn twice in the same place of
// its file (two buttons put by the game) is told apart by a number.
export function controlsOf(trace) {
  const found = new Map(), seen = new Map();
  for (const item of trace) {
    if (!item.control) continue;
    if (!found.has(item.control)) {
      const base = `${item.control.path}|${item.control.variant ?? ''}`, n = seen.get(base) || 0;
      seen.set(base, n + 1);
      found.set(item.control, { id: n ? `${base}|${n + 1}` : base, control: item.control, items: [] });
    }
    found.get(item.control).items.push(item);
  }
  return [...found.values()];
}
// The outline of a control: what can be seen of it, or all of it when nothing can.
export const controlBox = (entry) => boxOf(entry.items.filter(drawn)) || boxOf(entry.items.filter((item) => item.pane.kind !== 'pan'));

// The topmost drawn piece under a point; `within`: only of this control.
export function pieceAt(controls, x, y, within = null) {
  for (const entry of [...controls].reverse()) {
    if (within && entry.id !== within) continue;
    const item = [...entry.items].reverse().find((one) => drawn(one) && contains(one, x, y));
    if (item) return { entry, item };
  }
  return null;
}

// A movement on the canvas as one of the pane's own position: its parent can be turned or scaled.
export function movementIn(parent, dx, dy) {
  const det = parent.a * parent.d - parent.b * parent.c;
  if (Math.abs(det) < 1e-9) return [0, 0];
  return [(parent.d * dx - parent.c * dy) / det, (parent.a * dy - parent.b * dx) / det];
}

// The movement that lines a box up with the middle of the screen or with the sides and middle of the others,
// when it is close: { dx, dy, x, y }, x and y being the lines to show.
export function snapped(box, others, width, height, reach) {
  const best = (own, targets) => {
    let found = null;
    for (const from of own) for (const to of targets) { const by = to - from; if (Math.abs(by) <= reach && (!found || Math.abs(by) < Math.abs(found.by))) found = { by, at: to }; }
    return found;
  };
  const across = best([(box.l + box.r) / 2, box.l, box.r], [width / 2, ...others.flatMap((b) => [b.l, (b.l + b.r) / 2, b.r])]);
  const down = best([(box.t + box.b) / 2, box.t, box.b], [height / 2, ...others.flatMap((b) => [b.t, (b.t + b.b) / 2, b.b])]);
  return { dx: across?.by ?? 0, dy: down?.by ?? 0, x: across?.at ?? null, y: down?.at ?? null };
}
