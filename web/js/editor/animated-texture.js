// An animated image (GIF) on a texture: its first frame takes the texture's place, the others become
// textures of their own beside it, and a texture-swap animation (PAT0) shows them in turn on every
// material layer that uses the texture. The game plays the course model's PAT0 named "course" and an
// object's PAT0 named after its model, at 60 frames a second.

export const GAME_FPS = 60;

// Names of the extra frames' textures: "<texture>_f1", "<texture>_f2"… (kept within 63 bytes).
export function frameTextureNames(texture, count, taken = new Set()) {
  const names = [texture];
  for (let i = 1; i < count; i++) {
    let name = `${texture.slice(0, 54)}_f${i}`;
    for (let n = 2; taken.has(name) && name !== texture; n++) name = `${texture.slice(0, 50)}_f${i}_${n}`;
    names.push(name);
  }
  return names;
}

// When each image frame starts, in game frames, from its duration in milliseconds, played `speed`
// times as fast. Every frame lasts at least one game frame. Returns the starts and the cycle length.
export function frameStarts(durations, speed = 1) {
  if (!durations.length) throw new Error('The image has no frames');
  if (!(speed > 0)) throw new Error('The speed must be above 0');
  const starts = [];
  let at = 0;
  for (const ms of durations) {
    starts.push(at);
    // A GIF frame without a delay plays for 100 ms in browsers: the same here.
    at += Math.max(1, Math.round(((ms > 0 ? ms : 100) / 1000) * GAME_FPS / speed));
  }
  return { starts, length: at };
}

// The PAT0 to write: `existing` (the animation of that name already in the BRRES, or null) with the
// texture's layers swapped through `names` at `starts`. A new one lasts one cycle; beside an existing
// looping one both repeat over their common length; in one that plays once the cycle repeats within it.
export function patternWithFrames(existing, name, layers, names, { starts, length }, loop = true) {
  // An animation holding only these layers (an earlier image on this texture) is replaced whole.
  const replaced = new Set(layers.map((l) => `${l.material}/${l.slot}`));
  const others = existing && [...existing.materials].some(([material, slots]) => slots.some((s) => !replaced.has(`${material}/${s.index}`)));
  if (existing && !others) existing = null;
  // Beside an animation of another length both loop whole: the length becomes their least common
  // multiple and the animation's own tracks repeat through it (cut at its length when that is too long).
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const common = existing ? existing.frames / gcd(existing.frames, length) * length : length;
  // One that plays once (a driver's expression) keeps its length: the game plays it for that long.
  const frames = existing ? (existing.loop && common <= 65535 ? common : existing.frames) : length;
  if (frames > 65535) throw new Error('The animation is too long for the game (65535 frames at most)');
  const repeat = (slotKeys) => {
    if (!existing || frames === existing.frames) return slotKeys.map((k) => ({ ...k }));
    const out = [];
    for (let cycle = 0; cycle * existing.frames < frames; cycle++) for (const k of slotKeys) {
      const frame = k.frame + cycle * existing.frames;
      if (frame < frames || cycle === 0) out.push({ ...k, frame });
    }
    return out;
  };
  const keys = [];
  for (let cycle = 0; cycle * length < frames || !keys.length; cycle++) {
    starts.forEach((start, i) => {
      const frame = cycle * length + start;
      if (frame < frames || !keys.length) keys.push({ frame, texture: names[i] });
    });
  }
  const materials = new Map([...(existing?.materials || new Map())].map(([material, slots]) => [material, slots.map((s) => ({ ...s, keys: repeat(s.keys) }))]));
  for (const { material, slot } of layers) {
    const slots = (materials.get(material) || []).filter((s) => s.index !== slot);
    slots.push({ index: slot, keys: keys.map((k) => ({ ...k })) });
    materials.set(material, slots.sort((a, b) => a.index - b.index));
  }
  return { name, frames, loop: existing ? existing.loop : loop, materials };
}

// The material layers of a model that show a texture: [{ material, slot }].
export function textureLayers(model, texture) {
  const out = [];
  for (const material of model?.materials || []) (material.layers || []).forEach((layer, slot) => {
    if (layer.texture === texture) out.push({ material: material.name, slot });
  });
  return out;
}

// Above this many bytes of extra frames a track grows enough to risk the game's memory (a rough
// guide: the real limit depends on the whole track).
export const HEAVY_FRAME_BYTES = 1024 * 1024;

// The frames kept from `from` to `to` (included), one every `every`: their indices and how long each
// shows, so that the frames left out lengthen the one before them (the loop keeps its duration within
// the range).
export function keepFrames(durations, { from = 0, to = durations.length - 1, every = 1 } = {}) {
  const last = Math.min(durations.length - 1, Math.max(0, Math.floor(to)));
  const first = Math.min(last, Math.max(0, Math.floor(from)));
  const step = Math.max(1, Math.floor(every));
  const indices = [], kept = [];
  for (let i = first; i <= last; i += step) {
    indices.push(i);
    let ms = 0;
    for (let j = i; j < Math.min(i + step, last + 1); j++) ms += durations[j] > 0 ? durations[j] : 100;
    kept.push(ms);
  }
  return { indices, durations: kept };
}

// How often to keep a frame so that the extra frames weigh at most `limit` bytes.
export function everyToFit(count, frameBytes, limit = HEAVY_FRAME_BYTES) {
  const fits = Math.max(1, Math.floor(limit / Math.max(1, frameBytes)) + 1);
  return Math.max(1, Math.ceil(count / fits));
}
