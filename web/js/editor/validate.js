// Track validator: finds problems that crash the game or break races, with quick fixes where possible.

import { parseBRRES } from '../formats/brres.js';
import { GAME_VERSIONS, KIND_NAMES, oldResources, upgradeBRRES } from '../formats/brres-version.js';
import { findFile, listFiles } from '../formats/u8.js';
import { cameraRouteIssues } from '../formats/kmp.js';
import { missingRequiredSettings, objectNeedsRoute, routeRequired } from '../data/route-objects.js';
import { OBJECT_FILES } from '../data/object-files.js';
import { introIndex, selectionIndex } from './cameras.js';
import { geometryIssues } from './geometry-check.js';
import { solidBothSides, wallsFacingAway } from './collision-sides.js';
import { KCL_MAX_TRIANGLES } from './collision.js';
import { usageIssues } from './track-limits.js';
import { fixIntroShots, introShotIssues } from './intro-keys.js';
import { GOAL_VIEW } from './trackgen.js';

// Original goal cameras stay within 550 units of the kart; a place on the track is much farther.
const GOAL_VIEW_REACH = 2000;

const segCross = (a, b, c, d) => {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};

// Track model animations: a CHR0 that moves bones missing from the model can crash the game,
// and Mario Kart Wii plays at most 8 SRT0 animations. Cached per course_model.brres buffer.
const animationIssueCache = new WeakMap();
function trackModelAnimationIssues(szs) {
  const node = szs && findFile(szs, 'course_model.brres');
  if (!node?.data) return [];
  if (animationIssueCache.has(node.data)) return animationIssueCache.get(node.data);
  const out = [];
  try {
    const brres = parseBRRES(node.data);
    const model = brres.models.find((m) => m.name === 'course') || brres.models[0];
    const bones = new Set(model?.bones.map((b) => b.name));
    for (const chr of brres.chr.values()) {
      const missing = [...chr.bones.keys()].filter((name) => !bones.has(name));
      if (missing.length) out.push(['error', `Track model animation ${chr.name} moves bones the model does not have (${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}): the game may crash. Delete it from the Track model list.`, true]);
    }
    if (brres.srt.size > 8) out.push(['warning', `course_model.brres has ${brres.srt.size} texture animations (SRT0); Mario Kart Wii plays at most 8.`]);
  } catch { /* unreadable models are reported elsewhere */ }
  animationIssueCache.set(node.data, out);
  return out;
}

// Models and animations saved in a version for other games (BrawlCrate can write several): the game
// crashes while it loads the track. Cached per buffer, with the converted file (null if it cannot be).
const versionCache = new WeakMap();
export function oldVersionFiles(szs) {
  if (!szs) return [];
  return listFiles(szs).filter(({ node }) => node.data).flatMap(({ path, node }) => {
    let found = versionCache.get(node.data);
    if (!found) {
      found = { old: oldResources(node.data), data: null, why: '' };
      if (found.old.length) try { found.data = upgradeBRRES(node.data); } catch (e) { found.why = e.message; }
      versionCache.set(node.data, found);
    }
    return found.old.length ? [{ path, name: node.name, node, ...found }] : [];
  });
}

export function validate(doc, ops, objectNames) {
  const k = doc.kmp;
  const issues = [];
  // crash: the game crashes or freezes with this; other errors break races or the track without crashing.
  const add = (level, msg, key = null, fix = null, crash = false) => issues.push({ level, msg, key: key !== null ? String(key) : null, fix, crash });
  const crash = (msg, key = null, fix = null) => add('error', msg, key, fix, true);
  // Battle arenas (end positions, or start positions per player) and the demo and mission scenes
  // have no laps: they need no checkpoints, and arenas no item routes. Checked on the game's tracks.
  const arena = k.MSPT.length > 0 || k.KTPT.some((t) => t.playerIndex >= 0);
  const scene = /(_demo|_mission)(_d)?\.(szs|kmp|wlz|wbz|wu8)$/i.test(doc.fileName || '');
  const race = !arena && !scene;
  for (const [level, msg, crashes] of trackModelAnimationIssues(doc.szs)) add(level, msg, null, null, !!crashes);

  for (const { path, name, old, data, why } of oldVersionFiles(doc.szs)) {
    const list = old.slice(0, 3).map((r) => `${KIND_NAMES[r.kind]} "${r.name}" (version ${r.version}, the game reads ${GAME_VERSIONS[r.kind]})`).join(', ');
    crash(`${name} was saved in a version for other games: ${list}${old.length > 3 ? ` and ${old.length - 3} more` : ''}. Mario Kart Wii crashes while loading the track.${data ? ' Saving the track converts it too.' : ` ${why}`}`, null,
      data ? { label: 'Convert for Mario Kart Wii', run: () => doc.changeArchiveFile(`Convert ${name} for the game`, path, data) } : null);
  }

  // Stage info
  const st = k.STGI[0];
  if (!st) add('error', 'Missing stage info (STGI).');
  else if (st.laps < 1 || st.laps > 9) add('warning', `Lap count ${st.laps} is unusual (1-9 expected).`, st.uid);

  // Start positions
  if (!k.KTPT.length) crash('No start position (KTPT): the game freezes, it cannot place the karts.', null, { label: 'Add at view center', run: () => ops.add('KTPT', ops.settings.viewCenter()) });

  // Grouped routes
  const groupChecks = (kind, label, required, emptyFix = null) => {
    const groups = k[kind];
    if (!groups.length) {
      // A track without item routes still runs (old_mario_gc_b): shells and Bullet Bills just do not follow the road.
      const message = { CKPT: 'Lap counting will not work.', ENPT: 'CPU karts will not know where to go.', ITPT: 'Homing items and Bullet Bills will not follow the road.' }[kind];
      if (required) add(kind === 'ITPT' ? 'warning' : 'error', `${label}: no groups. ${message}`, null, emptyFix);
      return;
    }
    const total = groups.reduce((s, g) => s + g.points.length, 0);
    if (total > 255) crash(`${label}: ${total} points (maximum 255): the game freezes while loading the track.`);
    if (groups.length > 255) add('error', `${label}: too many groups (${groups.length}).`);
    groups.forEach((g, gi) => {
      if (!g.points.length) add('error', `${label}: group ${gi} is empty.`, g.uid);
      if (g.prev.length > 6 || g.next.length > 6) add('error', `${label}: group ${gi} has more than 6 links.`, g.uid);
      for (const v of [...g.prev, ...g.next]) if (v >= groups.length) add('error', `${label}: group ${gi} links to missing group ${v}.`, g.uid);
      // Arenas link their enemy routes as a free network, one way or both: not a lap to follow.
      if (arena && kind === 'ENPT') return;
      if (!g.next.length) add('warning', `${label}: group ${gi} has no "next" group (dead end).`, g.uid, { label: 'Link groups in sequence', run: () => ops.autoLinkGroups(kind) });
      if (!g.prev.length) add('warning', `${label}: group ${gi} has no "previous" group.`, g.uid, { label: 'Link groups in sequence', run: () => ops.autoLinkGroups(kind) });
      // Symmetric links
      for (const n of g.next) if (groups[n] && !groups[n].prev.includes(gi)) add('warning', `${label}: group ${gi} → ${n} but group ${n} does not list ${gi} as previous.`, g.uid);
    });
  };
  groupChecks('ENPT', 'Enemy routes', !scene);
  groupChecks('ITPT', 'Item routes', race, k.ENPT.length ? { label: 'Copy from enemy routes', run: () => ops.itemRouteFromEnemy() } : null);
  groupChecks('CKPT', 'Checkpoints', race, k.ENPT.length ? { label: 'Generate from enemy routes', run: () => ops.checkpointsFromEnemy({ every: 2 }) } : null);

  // Checkpoints
  const allCk = k.CKPT.flatMap((g) => g.points);
  if (allCk.length) {
    const laps = allCk.filter((c) => c.type === 0);
    if (!laps.length) add('error', 'No lap checkpoint (type 0): laps will never be counted.', allCk[0].uid, {
      label: 'Make the first checkpoint the lap checkpoint', run: () => doc.change('Lap checkpoint', () => { allCk[0].type = 0; }),
    });
    else if (k.CKPT[0].points[0]?.type !== 0) add('warning', 'The first checkpoint of the first group is not the lap checkpoint.', k.CKPT[0].points[0]?.uid);
    if (laps.length > 1) add('info', `${laps.length} lap checkpoints (normally only one).`, laps[1].uid);
    const keys = [...new Set(allCk.filter((c) => c.type !== 0 && c.type !== 0xFF).map((c) => c.type))].sort((a, b) => a - b);
    // The game's own tracks skip key checkpoint numbers (boardcross, old_mario_64): a note only.
    keys.forEach((t, i) => { if (t !== i + 1) add('info', `Key checkpoints are not sequential (found ${t}, expected ${i + 1}).`); });
    if (!keys.length && allCk.length > 4) add('info', 'No key checkpoints: players may take shortcuts without penalty.');
    if (!k.JGPT.length) crash('No respawn points (JGPT): falling off the track crashes the game or soft-locks it.', null, {
      label: 'Create respawns from checkpoints', run: () => ops.respawnsFromCheckpoints(4),
    });
    for (const cp of allCk) {
      if (k.JGPT.length && cp.respawn >= k.JGPT.length) crash(`Checkpoint uses missing respawn ${cp.respawn}: the game can crash when a kart respawns there.`, cp.uid, { label: 'Reassign respawns', run: () => ops.assignRespawns() });
      const w = Math.hypot(cp.right[0] - cp.left[0], cp.right[1] - cp.left[1]);
      if (w < 100) add('warning', 'Checkpoint is extremely narrow.', cp.uid);
    }
    // Quads between consecutive checkpoints must not be crossed (bow-tie) and must face the same way.
    k.CKPT.forEach((g, gi) => {
      g.points.forEach((cp, i) => {
        const nx = g.points[i + 1];
        if (!nx) return;
        if (segCross(cp.left, nx.left, cp.right, nx.right) || segCross(cp.left, cp.right, nx.left, nx.right)) {
          add('error', `Crossed checkpoints in group ${gi} (${i} → ${i + 1}): the quad between them is twisted.`, nx.uid);
        }
        const d1 = [cp.right[0] - cp.left[0], cp.right[1] - cp.left[1]], d2 = [nx.right[0] - nx.left[0], nx.right[1] - nx.left[1]];
        if (d1[0] * d2[0] + d1[1] * d2[1] < 0) add('warning', `Checkpoint ${i + 1} of group ${gi} faces the opposite way from the previous one.`, nx.uid, {
          label: 'Swap left/right of this checkpoint', run: () => { doc.select(nx.uid); ops.swapCheckpointSides(true); },
        });
      });
    });
    // Orientation vs enemy route: checkpoints must face the driving direction.
    if (k.ENPT.length) {
      let against = 0, total = 0;
      for (const cp of allCk) {
        const mx = (cp.left[0] + cp.right[0]) / 2, mz = (cp.left[1] + cp.right[1]) / 2;
        const dir = ops.nearestEnemyDir(mx, mz);
        if (!dir) continue;
        const fx = cp.right[1] - cp.left[1], fz = -(cp.right[0] - cp.left[0]);
        total++;
        if (fx * dir[0] + fz * dir[1] < 0) against++;
      }
      if (total && against > total / 2) add('error', `${against}/${total} checkpoints face against the enemy route: left and right are probably swapped.`, null, {
        label: 'Swap left/right of all checkpoints', run: () => ops.swapCheckpointSides(false),
      });
    }
  }

  // Objects
  const routeCount = k.POTI.length;
  const documentation = ops.objectDocumentation;
  const objectName = (o) => documentation?.(o.objectId)?.label || objectNames?.[o.objectId] || `Object 0x${o.objectId.toString(16)}`;
  const routeFix = { label: 'Create a route for each', run: () => ops.addMissingObjectRoutes() };
  const objectRoutes = new Set(), cameraRoutes = new Set();
  k.GOBJ.forEach((o) => {
    if (o.route !== 0xFFFF && o.route >= routeCount) (routeRequired(o.objectId, documentation) ? crash : (m, key) => add('error', m, key))(`Object uses missing route ${o.route}.`, o.uid);
    if (o.route !== 0xFFFF) objectRoutes.add(o.route);
    if (objectNeedsRoute(o, documentation)) crash(`${objectName(o)} must follow a route but has none: the game crashes (invalid read from 0x00000000).`, o.uid, routeFix);
    for (const setting of missingRequiredSettings(o, documentation)) {
      add('warning', `${objectName(o)}: setting ${setting.index} (${setting.label}) is required by its documentation but is 0.`, o.uid);
    }
    if (objectNames && Object.keys(objectNames).length > 5 && !objectNames[o.objectId]) add('warning', `Unknown object ID 0x${o.objectId.toString(16)}.`, o.uid);
  });
  // Files the game loads for each object type. Files the editor copies from the tracks folder when
  // saving, or that Common.szs provides, count as present (ops.objectFilesAvailable).
  if (doc.szs) for (const id of new Set(k.GOBJ.map((o) => o.objectId))) {
    const missing = (OBJECT_FILES[id] || []).filter((path) => !findFile(doc.szs, path));
    if (!missing.length || ops.objectFilesAvailable?.(id)) continue;
    const first = k.GOBJ.find((o) => o.objectId === id), models = missing.filter((path) => /\.(brres|kcl)$/i.test(path));
    if (models.length) crash(`${objectName(first)} needs ${models.join(', ')}, which the SZS does not contain: the game can crash when it loads the object. Add the file with File › SZS contents.`, first.uid);
    const others = missing.filter((path) => !models.includes(path));
    if (others.length) add('warning', `${objectName(first)} needs ${others.join(', ')}, which the SZS does not contain (effects or animations of the object).`, first.uid);
  }
  if (k.GOBJ.length > 1000) add('warning', `${k.GOBJ.length} objects: may cause lag or memory problems.`);
  if (!k.GOBJ.some((o) => o.objectId === 0x65)) add('info', 'No item boxes on the track.');

  k.POTI.forEach((r, i) => {
    // One-point routes are on the game's own tracks (sound objects): a problem only where it moves something.
    if (r.points.length < 2) add('warning', `Route ${i} has fewer than 2 points: what follows it does not move.`, r.uid);
    // Cameras report their own smooth routes (cameraRouteIssues).
    else if (r.smooth && r.points.length < 3 && objectRoutes.has(i)) crash(`Route ${i} is smooth with only ${r.points.length} points: the game freezes while loading the track. Add a point or turn smoothing off.`, r.uid);
  });

  k.AREA.forEach((a) => {
    if (a.camera !== 0xFF && a.camera >= k.CAME.length) add('error', `Area links missing camera ${a.camera}.`, a.uid);
    else if (a.type === 0 && a.camera === 0xFF) add('warning', 'Camera area without a camera: choose the camera it switches to.', a.uid);
    if (a.route !== 0xFF && a.route >= routeCount) add('error', `Area links missing route ${a.route}.`, a.uid);
    if (a.enemyPoint !== 0xFF && a.type === 4 && a.enemyPoint >= k.ENPT.reduce((n, g) => n + g.points.length, 0)) add('error', `Area links missing enemy point ${a.enemyPoint}.`, a.uid);
  });
  k.CAME.forEach((c) => {
    if (c.next !== 0xFF && c.next >= k.CAME.length) add('error', `Camera links missing next camera ${c.next}.`, c.uid);
    // Only cameras that move along a route read it (old_koopa_gba has a fixed camera linking a missing one).
    if (c.route !== 0xFF && c.route >= routeCount) add([2, 4, 5, 6].includes(c.type) ? 'error' : 'warning', `Camera uses missing route ${c.route}${[2, 4, 5, 6].includes(c.type) ? '' : ' (this camera type does not use it)'}.`, c.uid);
    if (c.route !== 0xFF) cameraRoutes.add(c.route);
    if (c.type > 9) add('warning', `Camera type ${c.type} is unknown to the game.`, c.uid);
  });
  for (const r of cameraRoutes) if (objectRoutes.has(r) && k.POTI[r]) add('warning', `Route ${r} is used by both a camera and an object: this can freeze the game. Give each its own route.`, k.POTI[r].uid);
  if (k.CAME.length) {
    const intro = introIndex(k), selection = selectionIndex(k);
    if (intro !== 0xFF && intro >= k.CAME.length) add('warning', `The intro starts with camera ${intro}, which does not exist.`);
    if (selection !== 0xFF && selection >= k.CAME.length) add('warning', `The track selection camera ${selection} does not exist.`);
    const goals = k.CAME.filter((c) => c.type === 0);
    if (goals.length > 1) add('warning', `${goals.length} goal cameras (type 0): the game expects one.`, goals[1].uid);
  }
  for (const issue of cameraRouteIssues(k)) crash(issue.message, k.CAME[issue.index].uid);
  for (const goal of k.CAME.filter((c) => c.type === 0 && [...c.viewStart, ...c.viewEnd].some((v) => Math.abs(v) > GOAL_VIEW_REACH))) {
    add('warning', 'The goal camera aims at a place on the track instead of near the kart: the kart can leave the picture when the race ends.', goal.uid, {
      label: 'Use the view of the original tracks',
      run: () => doc.change('Goal camera view', () => { Object.assign(goal, GOAL_VIEW, { viewStart: [...GOAL_VIEW.viewStart], viewEnd: [...GOAL_VIEW.viewEnd] }); }),
    });
  }
  if (!k.CAME.length) add('warning', 'No cameras: the intro and the replay/goal camera will not work properly.');
  for (const { index, problems } of introShotIssues(k)) {
    add('warning', `Intro camera ${index} plays differently in the game than in the preview: ${problems.join('; ')}.`, k.CAME[index].uid,
      { label: 'Fix intro cameras', run: () => doc.change('Fix intro cameras', () => fixIntroShots(k)) });
  }

  k.JGPT.forEach((j, i) => { if (j.id !== i) add('info', `Respawn ${i} has ID ${j.id} (usually equal to the index).`, j.uid, { label: 'Renumber IDs', run: () => ops.renumberIds() }); });

  if (k.STGI.length > 1) add('warning', `${k.STGI.length} stage info entries: the game expects one.`);
  if (st && st.pole > 1) add('warning', `Pole position ${st.pole} is not defined (0 = left, 1 = right).`, st.uid);
  if (st && st.distance > 1) add('warning', `Start mode ${st.distance} is not defined (0 = normal, 1 = narrow).`, st.uid);

  // Collision
  if (!doc.kcl) add('warning', 'No collision (course.kcl) loaded.');
  else {
    if (doc.kcl.count > 65534) add('error', 'Too many collision triangles for a KCL.');
    // Cannon activators (KCL type 0x11) shoot to CNPT[flag >> 5]; fall boundaries 0x70 need ice.brres.
    let cannons = 0, ice = false;
    for (const flag of doc.kcl.flags || []) {
      if ((flag & 0x1F) === 0x11) cannons = Math.max(cannons, (flag >> 5) + 1);
      else if (flag === 0x70) ice = true;
    }
    if (cannons > k.CNPT.length) crash(`The collision has cannon ${cannons - 1}, but the KMP has ${k.CNPT.length} cannon destination${k.CNPT.length === 1 ? '' : 's'} (CNPT): the game crashes when a kart touches it.`);
    if (ice && doc.szs && !findFile(doc.szs, 'ice.brres')) add('warning', 'The collision uses a fall boundary that needs ice.brres, which the SZS does not contain: the Wii may freeze when a kart falls.');
    // Walls turned the wrong way: they look right, but karts go through them. The original tracks have
    // a few on purpose: never more than 4% of the walls met along a race track.
    const { away, met, seen } = wallsFacingAway(doc.kcl, k.ENPT);
    if (away.length) {
      const many = race && met >= 8 && met > (seen + met) * .06, one = away.length === 1;
      issues.push({
        level: many ? 'warning' : 'info', tris: away,
        msg: `${away.length.toLocaleString()} wall triangle${one ? '' : 's'} of the collision face${one ? 's' : ''} away from the road. A wall is solid only from the side it faces: coming from the road, karts go through ${one ? 'it' : 'them'}.`,
        fix: doc.kcl.count + away.length <= KCL_MAX_TRIANGLES ? { label: 'Make them solid from both sides', run: () => doc.change('Walls solid from both sides', () => doc.setKCL(solidBothSides(doc.kcl, away).kcl, true)) } : null,
      });
    }
    if (doc.heights) {
      for (const s of k.KTPT) {
        const y = doc.heights.groundBelow(s.pos[0], s.pos[2], s.pos[1] + 200, 0);
        if (y === null && !scene) add('warning', 'Start position has no road below it.', s.uid);
      }
      for (const j of k.JGPT) {
        const y = doc.heights.groundBelow(j.pos[0], j.pos[2], j.pos[1] + 500, 0);
        if (y === null) add('warning', 'Respawn point has no ground below it.', j.uid);
      }
      for (const issue of geometryIssues(doc)) add(issue.level, issue.msg, issue.key);
    }
  }
  for (const issue of usageIssues(doc)) add(issue.level, issue.msg);
  return issues;
}
