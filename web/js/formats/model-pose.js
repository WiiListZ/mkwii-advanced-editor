// Where the vertices of an MDL0 model really are. A vertex of one bone is stored in that bone's own
// space, one shared by several bones in the space the model was rigged in: the bones place both, as
// the animation (CHR0) playing on them leaves them. Plain data, 3 × 4 row-major matrices.

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const DEG = Math.PI / 180;

export function mul34(a, b) {
  const out = new Array(12);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++)
    out[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0);
  return out;
}

export function invert34(m) {
  const [a, b, c, x, d, e, f, y, g, h, i, z] = m;
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-30) return null;
  const n = [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
  return [n[0], n[1], n[2], -(n[0] * x + n[1] * y + n[2] * z),
    n[3], n[4], n[5], -(n[3] * x + n[4] * y + n[5] * z),
    n[6], n[7], n[8], -(n[6] * x + n[7] * y + n[8] * z)];
}

export const point34 = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];

// A bone's scale, rotation (degrees, X then Y then Z) and position as a matrix.
export function srt34(scale, rot, trans) {
  const [sx, cx, sy, cy, sz, cz] = rot.flatMap((v) => [Math.sin(v * DEG), Math.cos(v * DEG)]);
  return [
    cy * cz * scale[0], (sx * sy * cz - cx * sz) * scale[1], (cx * sy * cz + sx * sz) * scale[2], trans[0],
    cy * sz * scale[0], (sx * sy * sz + cx * cz) * scale[1], (cx * sy * sz - sx * cz) * scale[2], trans[1],
    -sy * scale[0], sx * cy * scale[1], cx * cy * scale[2], trans[2],
  ];
}

// What CHR0 animations do to a bone's rest values, or null when none moves it. tracks: [scale, rot, trans].
function animatedLocal(bone, animations, frame, evalTrack) {
  let found = null;
  for (const animation of animations) found = animation.bones.get(bone.name) || found;
  if (!found) return null;
  const at = (tracks, rest) => (tracks ? tracks.map((track, i) => evalTrack(track, frame) ?? rest[i]) : rest);
  return srt34(at(found.scale, bone.scale), at(found.rot, bone.rot), at(found.trans, bone.trans));
}

// The matrix of every bone at one frame of the animations of its file.
export function boneWorlds(model, animations, evalTrack, frame = 0) {
  const worlds = [];
  const resolve = (index, depth = 0) => {
    if (worlds[index]) return worlds[index];
    const bone = model.bones[index], parent = depth < 1000 ? model.bones[bone.parent] : null;
    const moved = animatedLocal(bone, animations, frame, evalTrack);
    if (!parent) return worlds[index] = moved || bone.world;
    const above = resolve(bone.parent, depth + 1);
    if (moved) return worlds[index] = mul34(above, moved);
    if (above === parent.world) return worlds[index] = bone.world;
    const inverse = invert34(parent.world);
    return worlds[index] = inverse ? mul34(above, mul34(inverse, bone.world)) : bone.world;
  };
  model.bones.forEach((_, index) => resolve(index));
  return worlds;
}

// The bones that place the vertices of a matrix: [bone index, weight]. Empty for a vertex of none.
export function matrixBones(model, id) {
  const rigid = id >= 0 ? model.boneMatrix.get(id) : undefined;
  if (rigid !== undefined) return [[rigid, 1]];
  if (model.envBone.has(id)) return [[model.envBone.get(id), 1]];
  const list = (model.weights.get(id) || []).map(({ id: own, w }) => [model.boneMatrix.get(own) ?? model.envBone.get(own) ?? 0, w]);
  const sum = list.reduce((total, entry) => total + entry[1], 0);
  return sum ? list.map(([bone, w]) => [bone, w / sum]) : [];
}

// From a vertex as the file stores it to where it is, for one matrix.
export function vertexMatrix(model, id, worlds) {
  const rigid = id >= 0 ? model.boneMatrix.get(id) : undefined;
  if (rigid !== undefined) return worlds[rigid] || IDENTITY;
  const bones = matrixBones(model, id);
  if (!bones.length) return IDENTITY;
  const out = new Array(12).fill(0);
  for (const [index, weight] of bones) {
    const bone = model.bones[index];
    if (!bone) return IDENTITY;
    const m = mul34(worlds[index], bone.inverse);
    for (let i = 0; i < 12; i++) out[i] += m[i] * weight;
  }
  return out;
}

const plain = (m) => m === IDENTITY || m.every((value, i) => Math.abs(value - IDENTITY[i]) < 1e-6);

// The corners of a polygon where the 3D view shows them at the first frame. The stored positions
// themselves when no bone moves them, as in most track models.
export function posedPositions(model, part, worlds) {
  const matrices = new Map();
  let moved = false;
  for (const id of new Set(part.mtx)) {
    const m = vertexMatrix(model, id, worlds);
    if (plain(m)) continue;
    matrices.set(id, m); moved = true;
  }
  if (!moved) return part.positions;
  const out = Float32Array.from(part.positions);
  for (let i = 0; i < part.mtx.length; i++) {
    const m = matrices.get(part.mtx[i]);
    if (m) out.set(point34(m, out[i * 3], out[i * 3 + 1], out[i * 3 + 2]), i * 3);
  }
  return out;
}
