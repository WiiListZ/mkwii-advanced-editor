// Which side of the collision is solid. The game stops a kart only when it comes from the side a
// triangle's normal points to (b - a) × (c - a): from behind, it goes through. Two triangles with the
// same corners that face opposite ways (reversedTwins) make a wall solid from both sides, as on
// Nintendo's tracks.

import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { appendCollisionTriangles, collisionNormal as unitNormal, deleteCollisionTriangles, flipCollisionTriangles, KCL_DRIFT as DRIFT, reversedTwins } from './collision.js';
import { KCL_WALL_TYPES } from './kcl-highlight.js';

// Surfaces that stop or carry something; the others (fall boundaries, cannons, triggers) are crossed.
export const KCL_SOLID_TYPES = new Set([...KCL_WALL_TYPES, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0A, 0x0B, 0x13, 0x16, 0x17, 0x1D]);

// These triangles and the other side of those that have one.
export function withTwins(kcl, selected) {
  const twins = reversedTwins(kcl), out = new Set(selected);
  for (const t of selected) if (twins[t] >= 0) out.add(twins[t]);
  return [...out];
}

// Makes triangles solid from both sides: each one without a twin gets a copy facing the other way,
// with the same flag. Returns the collision, the triangles with their other sides, and how many came.
export function solidBothSides(kcl, selected) {
  const twins = reversedTwins(kcl), tris = [...new Set(selected)].filter((t) => t >= 0 && t < kcl.count);
  const single = tris.filter((t) => twins[t] < 0), v = kcl.verts;
  const all = withTwins(kcl, tris);
  if (!single.length) return { kcl, tris: all, added: 0 };
  const corner = (t, c) => Array.from(v.subarray(t * 9 + c * 3, t * 9 + c * 3 + 3));
  const next = appendCollisionTriangles(kcl, single.map((t) => [corner(t, 0), corner(t, 2), corner(t, 1)]), single.map((t) => kcl.flags[t]));
  return { kcl: next, tris: [...all, ...single.map((_, i) => kcl.count + i)], added: single.length };
}

// Makes triangles solid on the side that `eye` sees, and only there. Joined triangles are one wall
// and turn together, so a wall round a corner keeps one solid side; the side is the one that fills
// more of the view. A closed solid faces outwards, or inwards when the eye is inside it. Of a pair
// solid from both sides, the triangle facing away goes.
export function solidTowards(kcl, selected, eye) {
  const twins = reversedTwins(kcl), drop = [], chosen = new Set(withTwins(kcl, selected).filter((t) => t >= 0 && t < kcl.count));
  for (const t of chosen) if (twins[t] > t && chosen.has(twins[t])) drop.push(twins[t]);
  for (const t of drop) chosen.delete(t);
  const v = kcl.verts, tris = [...chosen], at = new Map(tris.map((t, i) => [t, i]));

  // Triangles that share an edge, and whether they already face the same side of the wall.
  const point = (t, c) => [0, 1, 2].map((a) => Math.round(v[t * 9 + c * 3 + a] / DRIFT)).join(',');
  const edges = new Map();
  for (const t of tris) {
    const p = [point(t, 0), point(t, 1), point(t, 2)];
    for (let c = 0; c < 3; c++) {
      const a = p[c], b = p[(c + 1) % 3], key = a < b ? `${a}|${b}` : `${b}|${a}`, list = edges.get(key);
      if (list) list.push({ t, forward: a < b }); else edges.set(key, [{ t, forward: a < b }]);
    }
  }
  const joined = tris.map(() => []), open = new Uint8Array(tris.length);
  for (const list of edges.values()) {
    if (list.length !== 2 || list[0].t === list[1].t) { for (const { t } of list) open[at.get(t)] = 1; continue; }
    const same = list[0].forward !== list[1].forward;
    joined[at.get(list[0].t)].push([at.get(list[1].t), same]);
    joined[at.get(list[1].t)].push([at.get(list[0].t), same]);
  }

  const turn = new Int8Array(tris.length), flip = []; // 1: as it is, -1: turned, to face as its wall does
  const rel = (t, c) => [0, 1, 2].map((a) => v[t * 9 + c * 3 + a] - eye[a]);
  for (let first = 0; first < tris.length; first++) {
    if (turn[first]) continue;
    turn[first] = 1;
    const wall = [first];
    let view = 0, volume = 0, closed = true;
    for (let k = 0; k < wall.length; k++) {
      const i = wall[k], t = tris[i], [a, b, c] = [rel(t, 0), rel(t, 1), rel(t, 2)];
      if (open[i]) closed = false;
      const det = a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
      const la = Math.hypot(...a), lb = Math.hypot(...b), lc = Math.hypot(...c);
      const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
      // The solid angle it fills from the eye, positive when its solid side is the one seen.
      view -= turn[i] * 2 * Math.atan2(det, la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(a, c) * lb);
      volume += turn[i] * det;
      for (const [j, same] of joined[i]) if (!turn[j]) { turn[j] = same ? turn[i] : -turn[i]; wall.push(j); }
    }
    // Seen from outside, the two sides of a closed solid fill the same view.
    const facing = closed && Math.abs(view) < 1 ? volume : view;
    for (const i of wall) if (turn[i] * (facing < 0 ? -1 : 1) < 0) flip.push(tris[i]);
  }
  if (!flip.length && !drop.length) return { kcl, tris, turned: 0, removed: 0 };
  let next = flip.length ? flipCollisionTriangles(kcl, flip) : kcl;
  if (!drop.length) return { kcl: next, tris, turned: flip.length, removed: 0 };
  next = deleteCollisionTriangles(next, drop);
  const gone = drop.sort((a, b) => a - b);
  const moved = (t) => { let n = 0; while (n < gone.length && gone[n] < t) n++; return t - n; };
  return { kcl: next, tris: tris.map(moved), turned: flip.length, removed: gone.length };
}

// These triangles and the ones joined to them that lie flat with them (`allowed`), facing the same
// way or, with `either`, whichever way they face.
function sameWall(kcl, from, allowed, either = false) {
  const v = kcl.verts, point = (t, c) => [0, 1, 2].map((a) => Math.round(v[t * 9 + c * 3 + a] / DRIFT)).join(',');
  const edgesOf = (t) => { const p = [point(t, 0), point(t, 1), point(t, 2)]; return [0, 1, 2].map((c) => { const a = p[c], b = p[(c + 1) % 3]; return a < b ? `${a}|${b}` : `${b}|${a}`; }); };
  const edges = new Map();
  for (let t = 0; t < kcl.count; t++) if (allowed(t)) for (const e of edgesOf(t)) { const list = edges.get(e); if (list) list.push(t); else edges.set(e, [t]); }
  const out = new Set(from);
  for (const first of from) {
    const n = unitNormal(v, first), queue = [first];
    if (!n) continue;
    while (queue.length) for (const e of edgesOf(queue.pop())) for (const u of edges.get(e) || []) {
      const m = out.has(u) ? null : unitNormal(v, u);
      const alike = m && n[0] * m[0] + n[1] * m[1] + n[2] * m[2];
      if (!m || (either ? Math.abs(alike) : alike) < 0.95) continue;
      out.add(u);
      queue.push(u);
    }
  }
  return [...out];
}

// The whole flat walls (or floors) these triangles are part of, among those of the same surface type.
export function flatWalls(kcl, selected) {
  const types = new Set(selected.map((t) => kcl.flags[t] & 0x1F));
  return sameWall(kcl, selected, (t) => types.has(kcl.flags[t] & 0x1F) && (!kcl.valid || kcl.valid[t]), true);
}

// ---- Walls karts would go through ---------------------------------------------------------------
const REACH = 4000, STEP = 600, LOOKS = 500, RAYS = 24, HEIGHT = 80;
const awayCache = new WeakMap();

// Looks around from the enemy route, at the height of a kart, for the first solid thing on every
// side: a wall met from behind there, and seen from its front from nowhere along the route, lets
// karts through where the player sees a wall. Tried on the original tracks, where it finds next to
// nothing. Returns { away: triangles, met: how many of them were met, seen: how
// many walls face the road }.
export function wallsFacingAway(kcl, enemyRoutes) {
  const none = { away: [], met: 0, seen: 0 };
  if (!kcl?.count || !enemyRoutes?.length) return none;
  let mark = 0;
  for (let t = 0; t < kcl.count; t++) mark = (mark * 31 + (kcl.flags[t] & 0x1F) + 1) | 0;
  const key = enemyRoutes.map((group) => `${group.points.map((p) => p.pos.map(Math.round).join(',')).join(';')}>${group.next}`).join('|');
  let known = awayCache.get(kcl.verts);
  if (known?.mark !== mark) awayCache.set(kcl.verts, known = { mark, ...solidTree(kcl) });
  if (known.key === key) return known.found;

  const { tris, tree } = known;
  let found = none;
  if (tris.length) {
    const ray = new Ray(), away = new Set(), front = new Set();
    const look = (x, y, z, angle) => {
      ray.origin.set(x, y, z);
      ray.direction.set(Math.cos(angle), 0, Math.sin(angle));
      const hits = tree.raycast(ray, DoubleSide).filter((hit) => hit.distance <= REACH);
      if (!hits.length) return;
      const nearest = Math.min(...hits.map((hit) => hit.distance));
      const met = hits.filter((hit) => hit.distance < nearest + DRIFT).map((hit) => tris[Math.floor(hit.face.a / 3)]);
      const facing = met.map((t) => { const n = unitNormal(kcl.verts, t); return n ? { t, up: n[1], along: n[0] * ray.direction.x + n[2] * ray.direction.z } : null; }).filter(Boolean);
      if (facing.some((f) => f.along < 0)) { for (const f of facing) front.add(f.t); return; }
      // Not a slope seen from under it, nor a wall met edge on.
      for (const f of facing) if (Math.abs(f.up) < 0.5 && f.along > 0.1 && KCL_WALL_TYPES.has(kcl.flags[f.t] & 0x1F)) away.add(f.t);
    };
    const down = new Vector3(0, -1, 0);
    const stretches = enemyRoutes.flatMap((group) => {
      const last = group.points[group.points.length - 1];
      return [...group.points.slice(1).map((p, i) => [group.points[i].pos, p.pos]),
        ...(group.next || []).flatMap((n) => last && enemyRoutes[n]?.points[0] ? [[last.pos, enemyRoutes[n].points[0].pos]] : [])];
    });
    const far = ([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const step = Math.max(STEP, stretches.reduce((sum, stretch) => sum + far(stretch), 0) / LOOKS);
    for (const [a, b] of stretches) {
      const steps = Math.max(1, Math.round(far([a, b]) / step));
      for (let s = 0; s < steps; s++) {
        const [x, y, z] = [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * s / steps);
        ray.origin.set(x, y + 400, z);
        ray.direction.copy(down);
        const ground = tree.raycastFirst(ray, DoubleSide);
        if (!ground || ground.distance > 1500) continue;
        for (let r = 0; r < RAYS; r++) look(x, y + 400 - ground.distance + HEIGHT, z, r / RAYS * Math.PI * 2);
      }
    }
    const seen = [...front].filter((t) => KCL_WALL_TYPES.has(kcl.flags[t] & 0x1F)).length;
    const met = [...away].filter((t) => !front.has(t));
    // The rest of the same flat wall, which no look happened to meet, goes with what was met.
    const rest = met.length ? sameWall(kcl, met, (t) => !front.has(t) && KCL_WALL_TYPES.has(kcl.flags[t] & 0x1F) && (!kcl.valid || kcl.valid[t])) : [];
    found = { away: rest.sort((a, b) => a - b), met: met.length, seen };
  }
  Object.assign(known, { key, found });
  return found;
}

// The solid triangles of the collision, and a tree of them to look through.
function solidTree(kcl) {
  const tris = [];
  for (let t = 0; t < kcl.count; t++) if ((!kcl.valid || kcl.valid[t]) && KCL_SOLID_TYPES.has(kcl.flags[t] & 0x1F)) tris.push(t);
  if (!tris.length) return { tris, tree: null };
  const position = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => position.set(kcl.verts.subarray(t * 9, t * 9 + 9), i * 9));
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setIndex(new BufferAttribute(Uint32Array.from({ length: tris.length * 3 }, (_, i) => i), 1));
  return { tris, tree: new MeshBVH(geometry) };
}
