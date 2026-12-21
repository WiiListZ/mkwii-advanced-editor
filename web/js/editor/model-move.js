// Moving, turning and scaling parts of an MDL0 model. Parts that stand still are moved vertex by
// vertex. A model with a skeleton cannot be: its vertices are stored in the space of their bones, and
// its animation writes the bones again every frame. The bone above all of them is moved instead, one
// no animation touches, which carries the whole model and its animation with it.

import * as THREE from 'three';
import { parseBRRES, transformBRRESParts, translateBRRESParts } from '../formats/brres.js';
import { invert34, matrixBones, mul34, point34, vertexMatrix } from '../formats/model-pose.js';
import { setBRRESBoneRestTransform } from './brres-bones.js';

const RAD = 180 / Math.PI;
const m4 = (m) => new THREE.Matrix4().set(...m, 0, 0, 0, 1);

// { center, translation, rotation (quaternion), scale } as a 3 × 4 matrix of the model's space.
export function moveMatrix({ center, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }) {
  const turn = new THREE.Matrix4().compose(new THREE.Vector3(...center).add(new THREE.Vector3(...translation)), new THREE.Quaternion(...rotation), new THREE.Vector3(...scale))
    .multiply(new THREE.Matrix4().makeTranslation(-center[0], -center[1], -center[2]));
  const e = turn.elements;
  return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]];
}

// How to move these vertices of a model. selected: polygon index → the indices of its positions.
// bones: the highest bones that hold nothing else, of a skeleton that is animated or bends its
// model; vertices: the positions left to move one by one, as `selected`.
export function planModelMove(brres, model, selected) {
  const animated = new Set([...brres.chr.values()].flatMap((animation) => [...animation.bones.keys()]));
  const shapes = new Set([...(brres.shp?.values() || [])].flatMap((animation) => [...animation.shapes]));
  const info = model.bones.map((bone) => ({ direct: false, missing: false, special: animated.has(bone.name), children: [] }));
  const roots = [];
  model.bones.forEach((bone, index) => (info[bone.parent] ? info[bone.parent].children : roots).push(index));
  const shaped = (part) => shapes.has(model.arrays.pos.get(part.positionArrayId)?.name);
  const bonesOf = new Map();
  const bones = (id) => { if (!bonesOf.has(id)) bonesOf.set(id, matrixBones(model, id).map(([bone]) => bone)); return bonesOf.get(id); };
  const bends = (id) => !(id >= 0 && model.boneMatrix.has(id));
  model.objects.forEach((part, index) => {
    if (!part.triangles) return;
    const chosen = selected.get(index), seen = new Set(), morph = shaped(part);
    for (let i = 0; i < part.mtx.length; i++) {
      const id = part.mtx[i], inside = !!chosen?.has(part.positionIds[i]), key = `${id}:${inside}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const bone of bones(id)) if (info[bone]) {
        if (inside) info[bone].direct = true; else info[bone].missing = true;
        if (morph || bends(id)) info[bone].special = true;
      }
    }
  });
  const whole = new Map();
  const summary = (index, depth = 0) => {
    if (whole.has(index)) return whole.get(index);
    const own = info[index], all = { used: own.direct, missing: own.missing, special: own.special };
    whole.set(index, all);
    if (depth < 1000) for (const child of own.children) {
      const below = summary(child, depth + 1);
      all.used ||= below.used; all.missing ||= below.missing; all.special ||= below.special;
    }
    return all;
  };
  let tops = [];
  const find = (index) => {
    const all = summary(index), own = info[index];
    if (!all.used || !all.special) return;
    if (!all.missing && (own.special || !own.direct)) tops.push(index);
    else own.children.forEach(find);
  };
  roots.forEach(find);
  // A vertex that follows a bone of the list and another one outside it: that bone is not moved.
  let covered;
  const cover = () => {
    covered = new Set();
    const add = (index) => { if (!covered.has(index)) { covered.add(index); info[index].children.forEach(add); } };
    tops.forEach(add);
  };
  for (cover(); ; cover()) {
    const split = [...bonesOf.values()].find((list) => list.some((bone) => covered.has(bone)) && !list.every((bone) => covered.has(bone)));
    if (!split) break;
    const above = (index) => { for (let i = index, n = 0; i >= 0 && n < 1000; i = model.bones[i].parent, n++) if (tops.includes(i)) return i; return -1; };
    const out = new Set(split.map(above));
    tops = tops.filter((index) => !out.has(index));
  }
  const vertices = new Map();
  for (const [index, ids] of selected) {
    const part = model.objects[index];
    if (!part) throw new Error('Model part not found');
    const left = new Set();
    for (let i = 0; i < part.mtx.length; i++) {
      if (!ids.has(part.positionIds[i])) continue;
      const list = bones(part.mtx[i]);
      if (!list.length || !list.every((bone) => covered.has(bone))) left.add(part.positionIds[i]);
    }
    if (!left.size) continue;
    if (shaped(part)) throw new Error('This is a piece of a model with a shape animation, which only moves as a whole: select all of it (a click without Alt)');
    vertices.set(index, left);
  }
  return { bones: tops, vertices, animated };
}

// The values of a bone after `matrix` moves what it carries, or null when a scale, a turn and a
// position cannot say it (scaled unevenly after being turned) or an animation sets them.
function movedBone(model, index, matrix, animated) {
  const bone = model.bones[index];
  if (animated.has(bone.name)) return null;
  const above = model.bones[bone.parent]?.world, inverse = above && invert34(above);
  if (above && !inverse) return null;
  const inside = above ? mul34(inverse, mul34(matrix, above)) : matrix;
  const rest = new THREE.Matrix4().compose(new THREE.Vector3(...bone.trans), new THREE.Quaternion().setFromEuler(new THREE.Euler(...bone.rot.map((v) => v / RAD), 'ZYX')), new THREE.Vector3(...bone.scale));
  const local = m4(inside).multiply(rest);
  const trans = new THREE.Vector3(), turn = new THREE.Quaternion(), scale = new THREE.Vector3();
  local.decompose(trans, turn, scale);
  const again = new THREE.Matrix4().compose(trans, turn, scale), size = Math.max(...scale.toArray().map(Math.abs));
  if (!(size > 0) || [0, 1, 2, 4, 5, 6, 8, 9, 10].some((i) => Math.abs(again.elements[i] - local.elements[i]) > size * 1e-4)) return null;
  const angles = new THREE.Euler().setFromQuaternion(turn, 'ZYX');
  return { scale: scale.toArray(), rot: [angles.x * RAD, angles.y * RAD, angles.z * RAD], trans: trans.toArray() };
}

// Moves parts of a model ({ center, translation, rotation, scale }, in the space the 3D view shows).
// Returns { data }, or { parents }: names of bones that first need a bone above them to carry the
// move (addParentBones), in a file made before imports had one.
export function moveModelParts(data, modelName, selected, move) {
  const brres = parseBRRES(data), model = brres.models.find((m) => m.name === modelName);
  if (!model) throw new Error('Model not found');
  const plan = planModelMove(brres, model, selected), matrix = moveMatrix(move);
  const parents = plan.bones.filter((index) => !movedBone(model, index, matrix, plan.animated)).map((index) => model.bones[index].name);
  if (parents.length) return { parents };
  const allowed = [...plan.vertices.keys()], written = new Map(), jobs = [];
  for (const [index, ids] of plan.vertices) {
    const array = model.objects[index].positionArrayId, seen = written.get(array) || new Set();
    const left = [...ids].filter((id) => !seen.has(id));
    written.set(array, seen);
    if (!left.length) continue;
    left.forEach((id) => seen.add(id));
    jobs.push({ partIndex: index, positionIndices: left });
  }
  // All the polygons in one pass over the file.
  if (jobs.length) data = move.rotation || move.scale ? transformBRRESParts(data, modelName, jobs, move, allowed)
    : translateBRRESParts(data, modelName, jobs, move.translation, allowed);
  for (const index of plan.bones) {
    const now = plan.bones.length > 1 ? parseBRRES(data).models.find((m) => m.name === modelName) : model;
    data = setBRRESBoneRestTransform(data, modelName, index, movedBone(now, index, matrix, plan.animated));
  }
  return { data: plan.bones.length ? growBounds(data, modelName, [...selected.keys()]) : data };
}

// The model's box, which the game skips drawing by, around where these parts are now.
function growBounds(data, modelName, parts) {
  const model = parseBRRES(data).models.find((m) => m.name === modelName), box = partsBounds(model, parts);
  if (!box) return data;
  const out = data.slice(), view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  // Room around it for what the animation does.
  const room = Math.max(...box.max.map((v, a) => v - box.min[a])) * .5;
  for (let a = 0; a < 3; a++) {
    view.setFloat32(model.boundsOffset + a * 4, Math.min(model.min[a], box.min[a] - room));
    view.setFloat32(model.boundsOffset + 12 + a * 4, Math.max(model.max[a], box.max[a] + room));
  }
  return out;
}

// The box of these polygons where the 3D view shows them, or null.
export function partsBounds(model, parts) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const index of parts) {
    const posed = model?.objects[index]?.posed;
    if (posed) for (let i = 0; i < posed.length; i++) { const a = i % 3, v = posed[i]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
  }
  return min.every(Number.isFinite) ? { min, max } : null;
}

// Every position of these polygons, for moveModelParts.
export const wholeParts = (model, parts) => new Map(parts.filter((index) => model.objects[index]?.triangles).map((index) => [index, new Set(model.objects[index].positionIndices)]));

// Draws a move on the model shown in the 3D view before it is written: `set` takes the move so far
// (or null: as it was). targets: [{ mesh, vertexIndices }].
export function previewModelMove(brres, model, plan, targets) {
  const spaces = targets.map(({ mesh, vertexIndices }) => {
    const part = mesh.userData.modelPart, own = plan.vertices.get(mesh.userData.partIndex), attr = mesh.geometry.attributes.position, places = new Map();
    // Without bones in the view (a model that has no animation), what its bones carry is moved here too.
    const start = attr.array.slice(), indices = [...vertexIndices].filter((i) => !mesh.isSkinnedMesh || own?.has(part.positionIds[i]));
    for (const i of indices) {
      const id = part.mtx[i];
      if (places.has(id)) continue;
      let place = null;
      if (mesh.isSkinnedMesh) {
        const rigid = id >= 0 ? model.boneMatrix.get(id) : undefined;
        place = rigid === undefined ? vertexMatrix(model, id, model.pose) : mul34(model.pose[rigid], model.bones[rigid].inverse);
      } else if (mesh.userData.billboard) place = vertexMatrix(model, id, model.pose);
      const back = place && invert34(place);
      places.set(id, back ? { place, back } : null);
    }
    return { mesh, part, attr, start, indices, places };
  });
  const holders = [], skeleton = targets.find(({ mesh }) => mesh.isSkinnedMesh)?.mesh.skeleton;
  if (skeleton) for (const index of plan.bones) {
    const bone = skeleton.bones[index];
    let holder = bone.parent;
    if (!holder.userData.placement) {
      const above = holder;
      holder = new THREE.Group();
      holder.userData.placement = true;
      holder.matrixAutoUpdate = false;
      above.add(holder);
      holder.add(bone);
    }
    const above = model.pose[model.bones[index].parent];
    holders.push({ holder, above, back: above && invert34(above), start: holder.matrix.clone() });
  }
  return { set(move) {
    const matrix = move && moveMatrix(move);
    for (const { attr, start, indices, places, part } of spaces) {
      if (!indices.length) continue;
      const local = new Map();
      if (matrix) for (const [id, space] of places) local.set(id, space ? mul34(space.back, mul34(matrix, space.place)) : matrix);
      for (const i of indices) {
        const x = start[i * 3], y = start[i * 3 + 1], z = start[i * 3 + 2];
        const p = matrix ? point34(local.get(part.mtx[i]), x, y, z) : [x, y, z];
        attr.setXYZ(i, p[0], p[1], p[2]);
      }
      attr.needsUpdate = true;
    }
    for (const { holder, above, back, start } of holders) {
      holder.matrix.copy(start);
      if (matrix) holder.matrix.premultiply(m4(above ? mul34(back, mul34(matrix, above)) : matrix));
      holder.matrixWorldNeedsUpdate = true;
    }
  } };
}
