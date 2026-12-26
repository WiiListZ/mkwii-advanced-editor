// Collision highlight modes (Lorenzi's KMP Editor's "Highlight" list). The flag of a triangle holds
// its type (bits 0-4), variant (5-7), BLIGHT light (8-10), wheel depth (11-12) and collision effect
// (13-15: trickable, not drivable, soft wall).
export const KCL_WALL_TYPES = new Set([0x0C, 0x0D, 0x0F, 0x14, 0x19, 0x1C, 0x1E, 0x1F]);
export const KCL_HIGHLIGHT_NONE = { mode: 'none', type: -1, variant: -1, light: -1, depth: -1, effect: -1, min: -1, max: -1 };
const upness = (v, t) => {
  const o = t * 9, ax = v[o + 3] - v[o], ay = v[o + 4] - v[o + 1], az = v[o + 5] - v[o + 2];
  const bx = v[o + 6] - v[o], by = v[o + 7] - v[o + 1], bz = v[o + 8] - v[o + 2];
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  return ny / (Math.hypot(nx, ny, nz) || 1);
};
export function kclHighlightTest(hl) {
  if (!hl || hl.mode === 'none') return null;
  const wall = (flag) => KCL_WALL_TYPES.has(flag & 0x1F);
  switch (hl.mode) {
    case 'trickable': return (flag) => (flag & 0x2000) !== 0;
    // A wall lying almost flat: karts driving on it are bounced as by a wall.
    case 'horizontalWalls': return (flag, t, v) => wall(flag) && upness(v, t) > 0.9;
    // Walls karts would go through from the road; the viewport finds them (wallsFacingAway).
    case 'facingAway': return (_flag, t) => !!hl.away?.has(t);
    // Walls with the soft-wall bit: bikes do not barrel-roll off them.
    case 'barrelRoll': return (flag) => wall(flag) && (flag & 0x8000) !== 0;
    case 'slopedWalls': return (flag, t, v) => wall(flag) && upness(v, t) > 0;
    case 'custom': {
      if ([hl.type, hl.variant, hl.light, hl.depth, hl.effect].every((x) => x < 0)) return () => false;
      return (flag) => (hl.type < 0 || (flag & 0x1F) === hl.type) && (hl.variant < 0 || ((flag >> 5) & 7) === hl.variant)
        && (hl.light < 0 || ((flag >> 8) & 7) === hl.light) && (hl.depth < 0 || ((flag >> 11) & 3) === hl.depth)
        && (hl.effect < 0 || ((flag >> 13) & 7) === hl.effect);
    }
    case 'triangles': return (_flag, t) => hl.min >= 0 && t >= hl.min && t <= (hl.max < 0 ? hl.min : hl.max);
    default: return null;
  }
}
