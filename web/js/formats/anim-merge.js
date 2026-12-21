// The animations the game can play at once on a track's model (course_model.brres, vrcorn_model.brres).
//
// It loads every animation in the file, by number and whatever their names, into a fixed number of
// places per kind: 4 for the bones (CHR0), 4 for the colours (CLR0), 8 for the moving textures (SRT0), 4
// for the texture swaps (PAT0) and 4 for the shapes (SHP0). One more than that and the track never
// loads. The bones and the shapes are worse: their places are meant for fading from one animation of a
// character to the next, so of several only the last one is seen and the rest stand still. Tracks with
// more than that get them joined: each animation is repeated until they all end together.
import { evalTrack } from './brres.js';
import { writeCHR0, writeCLR0, writeSHP0, writeSRT0 } from './anim-write.js';
import { writePAT0 } from './pat0.js';
import { isConst, trackKeys } from './nw4r.js';

export const MOTION_KINDS = {
  chr: { most: 1, folder: 'AnmChr(NW4R)', write: writeCHR0 },
  shp: { most: 1, folder: 'AnmShp(NW4R)', write: writeSHP0 },
  srt: { most: 8, folder: 'AnmTexSrt(NW4R)', write: writeSRT0 },
  clr: { most: 4, folder: 'AnmClr(NW4R)', write: writeCLR0 },
  pat: { most: 4, folder: 'AnmTexPat(NW4R)', write: writePAT0 },
};
const LONGEST = 65534;

// How often each animation is repeated so that they end together, and the common length: [{ times, stretch }].
// Lengths that have no short common multiple are brought to one by playing some a little faster or slower.
export function commonLength(animations) {
  const loops = animations.filter((a) => a.loop !== false), floor = Math.max(...animations.map((a) => a.frames));
  const at = (length) => animations.map((a) => {
    if (a.loop === false) return { times: 1, stretch: 1 };
    const times = Math.max(1, Math.round(length / a.frames));
    return { times, stretch: length / (times * a.frames) };
  });
  const lengths = new Set([floor]);
  for (const { frames } of loops) for (let k = Math.ceil(floor / frames), n = 0; k * frames <= LONGEST && n < 400; k++, n++) lengths.add(k * frames);
  let best = null;
  for (const length of [...lengths].sort((a, b) => a - b)) {
    const plan = at(length), off = Math.max(...plan.map((p) => Math.abs(p.stretch - 1)));
    // A change of speed up to one in fifty does not show; beyond that a longer animation is the lesser evil.
    const cost = Math.max(0, off - .02) * 100 + length / floor * .05 + off;
    if (!best || cost < best.cost - 1e-9) best = { cost, length, plan };
  }
  return { length: best.length, plan: best.plan };
}

// A track repeated `times`, each turn `stretch` as long. Keys are kept; each turn starts and ends where the
// animation does, even when its own first and last keys are elsewhere.
function repeatTrack(track, frames, { times, stretch }) {
  if (!track || isConst(track)) return track;
  if (times === 1 && Math.abs(stretch - 1) < 1e-9) return track;
  const turn = trackKeys(track).filter((key) => key.f >= 0 && key.f <= frames);
  if (!turn.length || turn[0].f > 0) turn.unshift({ f: 0, v: evalTrack(track, 0), t: 0 });
  if (turn.at(-1).f < frames) turn.push({ f: frames, v: evalTrack(track, frames), t: 0 });
  const keys = [];
  for (let n = 0; n < times; n++) for (const key of turn) {
    const next = { f: (key.f + n * frames) * stretch, v: key.v, t: (key.t || 0) / stretch }, last = keys.at(-1);
    if (last && last.f === next.f && Math.abs(last.v - next.v) < 1e-6 && Math.abs(last.t - next.t) < 1e-6) continue;
    keys.push(next);
  }
  return { keys };
}

const each = (tracks, frames, plan) => tracks && tracks.map((track) => repeatTrack(track, frames, plan));
const REPEAT = {
  chr: (bone, frames, plan) => ({ ...bone, scale: each(bone.scale, frames, plan), rot: each(bone.rot, frames, plan), trans: each(bone.trans, frames, plan) }),
  shp: (shape, frames, plan) => ({ ...shape, targets: shape.targets.map((target) => ({ ...target, track: repeatTrack(target.track, frames, plan) })) }),
  srt: (textures, frames, plan) => textures.map((tex) => ({ ...tex, scale: each(tex.scale, frames, plan), rot: repeatTrack(tex.rot, frames, plan), trans: each(tex.trans, frames, plan) })),
  clr: (targets, frames, { times, stretch }, length) => targets.map((target) => target.colors.length < 2 ? target : { ...target,
    colors: Array.from({ length: length + 1 }, (_, f) => target.colors[Math.min(target.colors.length - 1, f >= times * frames * stretch ? frames : Math.round(f / stretch) % frames)]) }),
  pat: (slots, frames, { times, stretch }) => slots.map((slot) => {
    if (slot.keys.length < 2) return slot;
    const first = slot.keys.filter((key) => key.frame <= 0).at(-1) || slot.keys[0];
    const turn = [{ ...first, frame: 0 }, ...slot.keys.filter((key) => key.frame > 0 && key.frame < frames)];
    return { ...slot, keys: Array.from({ length: times }, (_, n) => turn.map((key) => ({ ...key, frame: (key.frame + n * frames) * stretch }))).flat() };
  }),
};
const ENTRIES = { chr: 'bones', shp: 'entries', srt: 'materials', clr: 'materials', pat: 'materials' };

// One animation that does what all of these do. A bone or material more than one of them moves keeps the last.
export function joinAnimations(kind, animations, name) {
  const { length, plan } = commonLength(animations), field = ENTRIES[kind], entries = new Map();
  animations.forEach((animation, i) => { for (const [target, value] of animation[field]) entries.set(target, REPEAT[kind](value, animation.frames, plan[i], length)); });
  return { ...animations[0], name, frames: length, loop: true, [field]: entries };
}

// What the game would not play as it is: [{ kind, count, most }], which includes bones and shapes an earlier
// version wrote wrong. limits: false for a model that is not the track's own: an object plays one of its
// animations at a time, so they stay apart.
export function motionProblems(brres, { limits = true } = {}) {
  const found = [];
  for (const [kind, { most }] of Object.entries(MOTION_KINDS)) {
    const list = [...(brres[kind]?.values() || [])];
    if ((limits && list.length > most) || list.some((animation) => animation.legacy)) found.push({ kind, count: list.length, most });
  }
  return found;
}

// The changes ([{ folder, name, data }]) that leave no more animations than the game plays.
export function joinedMotion(brres, { limits = true } = {}) {
  const changes = [];
  for (const { kind } of motionProblems(brres, { limits })) {
    const { folder, write } = MOTION_KINDS[kind], most = limits ? MOTION_KINDS[kind].most : Infinity;
    const list = [...brres[kind].values()], gone = new Set(), fresh = new Set(list.filter((animation) => animation.legacy));
    const join = (group) => {
      // The game's own are called "course", "course2"…
      const name = group.find((animation) => /^course\d*$/.test(animation.name))?.name || (most === 1 ? 'course' : group[0].name);
      const joined = joinAnimations(kind, group, name);
      for (const old of group) { list.splice(list.indexOf(old), 1); fresh.delete(old); gone.add(old.name); }
      list.push(joined); fresh.add(joined);
    };
    if (most === 1 && list.length > 1) join([...list]);
    while (list.length > most) {
      // The two that fit together best. Texture matrices of different programs cannot share an animation.
      let best = null;
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        if (kind === 'srt' && list[a].texMtxMode !== list[b].texMtxMode) continue;
        const { length, plan } = commonLength([list[a], list[b]]), cost = length / Math.max(list[a].frames, list[b].frames) + Math.max(...plan.map((p) => Math.abs(p.stretch - 1))) * 20;
        if (!best || cost < best.cost) best = { cost, pair: [list[a], list[b]] };
      }
      if (!best) break;
      join(best.pair);
    }
    const kept = new Set(list.map((animation) => animation.name));
    for (const name of gone) if (!kept.has(name)) changes.push({ folder, name, data: null });
    for (const animation of fresh) changes.push({ folder, name: animation.name, data: write(animation) });
  }
  return changes;
}
