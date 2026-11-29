// Lining up in the 2D map: the move that brings the grabbed element onto the X and the Z of the
// nearest elements within `reach` (world units), and the lines it lines up on (null where none).
// align: { x, z } of the grabbed element when the drag started, xs / zs of the other elements.
export function alignMove(align, delta, reach) {
  const nearest = (value, list) => {
    let best = null;
    for (const v of list) if (Math.abs(v - value) <= reach && (best === null || Math.abs(v - value) < Math.abs(best - value))) best = v;
    return best;
  };
  const gx = nearest(align.x + delta[0], align.xs), gz = nearest(align.z + delta[1], align.zs);
  return { delta: [gx === null ? delta[0] : gx - align.x, gz === null ? delta[1] : gz - align.z], x: gx, z: gz };
}
