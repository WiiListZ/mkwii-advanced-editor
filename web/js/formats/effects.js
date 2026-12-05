// Mario Kart Wii particle effects (NW4R, version 9): BREFF (emitters and their particles) and
// BREFT (the textures those particles draw). Both are edited in place: every editable value has a
// fixed size, so offsets inside the files never move.
//
// Both files: 0x10-byte header, then a block ("REFF"/"REFT", size, offset of the entry table from
// 0x18, two reserved words, name). Table: size, entry count, then per entry a length-prefixed name,
// the entry offset (from the table) and its size.

import { decodeTextureAt, encodeTextureLevels, TEXTURE_FORMATS } from './brres.js';

const magic = (d, o = 0) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]);
export const isBREFF = (d) => d?.length > 0x40 && magic(d) === 'REFF';
export const isBREFT = (d) => d?.length > 0x40 && magic(d) === 'REFT';
const view = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const cstr = (d, o, n) => { let s = ''; for (let i = 0; i < n && d[o + i]; i++) s += String.fromCharCode(d[o + i]); return s; };

function entries(d) {
  const v = view(d);
  const table = 0x18 + v.getUint32(0x18);
  const count = v.getUint16(table + 4);
  const list = [];
  let p = table + 8;
  for (let i = 0; i < count && p + 2 < d.length; i++) {
    const n = v.getUint16(p);
    const name = cstr(d, p + 2, n);
    list.push({ name, offset: table + v.getUint32(p + 2 + n), size: v.getUint32(p + 6 + n) });
    p += 10 + n;
  }
  return { name: cstr(d, 0x28, v.getUint16(0x24)), entries: list };
}

// ---- BREFT ---------------------------------------------------------------------------------------
// Entry: 0x20-byte image header (width, height, image size, format, palette, mipmaps), then GX data.

export function parseBREFT(data) {
  const v = view(data);
  const { name, entries: list } = entries(data);
  return {
    name,
    textures: list.map((e) => ({
      name: e.name,
      offset: e.offset,
      width: v.getUint16(e.offset + 4),
      height: v.getUint16(e.offset + 6),
      imageSize: v.getUint32(e.offset + 8),
      format: data[e.offset + 0x0c],
      paletteSize: v.getUint32(e.offset + 0x10),
      mipmaps: data[e.offset + 0x14],
      dataOffset: e.offset + 0x20,
    })),
  };
}

export const breftTextureSupported = (tex) => [0, 1, 2, 3, 4, 5, 6, 14].includes(tex.format);

export function decodeBREFTTexture(data, tex) {
  if (!TEXTURE_FORMATS[tex.format] || [8, 9, 10].includes(tex.format)) return null; // palette textures: not shown
  return decodeTextureAt(data, tex.dataOffset, tex.width, tex.height, tex.format);
}

export function replaceBREFTTexture(data, textureName, rgba) {
  const tex = parseBREFT(data).textures.find((t) => t.name === textureName);
  if (!tex) throw new Error(`Texture ${textureName} not found`);
  if (rgba.length !== tex.width * tex.height * 4) throw new Error(`The image must be ${tex.width} × ${tex.height} pixels`);
  const out = data.slice();
  // The image size covers the base level and its mipmaps.
  encodeTextureLevels(out, tex.dataOffset, Math.min(tex.dataOffset + tex.imageSize, out.length), rgba, tex.width, tex.height, tex.format, Math.max(1, tex.mipmaps));
  return out;
}

// ---- BREFF ---------------------------------------------------------------------------------------
// Entry (one emitter): reserved word, emitter description size, the description (EmitterDesc), the
// particle parameter size and the particle parameters, then animations (not edited here).

// Offsets inside EmitterDesc.
export const EMITTER_FIELDS = [
  { key: 'emitLife', label: 'Emitter life (frames)', at: 8, type: 'u16', hint: '65535 = forever' },
  { key: 'ptclLife', label: 'Particle life (frames)', at: 10, type: 'u16' },
  { key: 'ptclLifeRandom', label: 'Particle life random (%)', at: 12, type: 's8' },
  { key: 'emitEmit', label: 'Particles per emission', at: 16, type: 'f32' },
  { key: 'emitStart', label: 'Start delay (frames)', at: 20, type: 'u16' },
  { key: 'emitInterval', label: 'Emission interval (frames)', at: 24, type: 'u16' },
  { key: 'emitEmitRandom', label: 'Emission count random (%)', at: 15, type: 's8' },
  { key: 'velPowerRadiationDir', label: 'Speed outwards', at: 56, type: 'f32' },
  { key: 'velPowerYAxis', label: 'Speed upwards (Y)', at: 60, type: 'f32' },
  { key: 'velPowerRandomDir', label: 'Speed in random directions', at: 64, type: 'f32' },
  { key: 'velPowerNormalDir', label: 'Speed along the emitter normal', at: 68, type: 'f32' },
  { key: 'velDiffusionEmitterNormal', label: 'Spread around the normal (rad)', at: 72, type: 'f32' },
  { key: 'velPowerSpecDir', label: 'Speed in the set direction', at: 76, type: 'f32' },
  { key: 'velDiffusionSpecDir', label: 'Spread around the set direction (rad)', at: 80, type: 'f32' },
  { key: 'scale', label: 'Emitter scale', at: 96, type: 'vec3' },
  { key: 'rotate', label: 'Emitter rotation (rad)', at: 108, type: 'vec3' },
  { key: 'translate', label: 'Emitter position', at: 120, type: 'vec3' },
];

// Offsets inside the particle parameters.
export const PARTICLE_FIELDS = [
  { key: 'color1Primary', label: 'Colour 1', at: 0, type: 'rgba' },
  { key: 'color1Secondary', label: 'Colour 1 (secondary)', at: 4, type: 'rgba' },
  { key: 'color2Primary', label: 'Colour 2', at: 8, type: 'rgba' },
  { key: 'color2Secondary', label: 'Colour 2 (secondary)', at: 12, type: 'rgba' },
  { key: 'size', label: 'Particle size', at: 16, type: 'vec2' },
  { key: 'scale', label: 'Particle scale', at: 24, type: 'vec2' },
  { key: 'rotate', label: 'Particle rotation (rad)', at: 32, type: 'vec3' },
];

// Texture names follow a fixed block of texture transforms and flags; each is a length-prefixed string.
const PARTICLE_TEXTURE_NAMES = 0x88;

function readField(v, d, base, f) {
  const o = base + f.at;
  switch (f.type) {
    case 'u16': return v.getUint16(o);
    case 's8': return v.getInt8(o);
    case 'f32': return v.getFloat32(o);
    case 'vec2': return [v.getFloat32(o), v.getFloat32(o + 4)];
    case 'vec3': return [v.getFloat32(o), v.getFloat32(o + 4), v.getFloat32(o + 8)];
    case 'rgba': return [d[o], d[o + 1], d[o + 2], d[o + 3]];
  }
}

function writeField(v, d, base, f, value) {
  const o = base + f.at;
  const num = (x) => { const n = Number(x); if (!Number.isFinite(n)) throw new Error(`${f.label}: not a number`); return n; };
  switch (f.type) {
    case 'u16': v.setUint16(o, Math.max(0, Math.min(65535, Math.round(num(value))))); break;
    case 's8': v.setInt8(o, Math.max(-128, Math.min(127, Math.round(num(value))))); break;
    case 'f32': v.setFloat32(o, num(value)); break;
    case 'vec2': value.forEach((x, i) => v.setFloat32(o + i * 4, num(x))); break;
    case 'vec3': value.forEach((x, i) => v.setFloat32(o + i * 4, num(x))); break;
    case 'rgba': value.forEach((x, i) => { d[o + i] = Math.max(0, Math.min(255, Math.round(num(x)))); }); break;
  }
}

export function parseBREFF(data) {
  const v = view(data);
  const { name, entries: list } = entries(data);
  return {
    name,
    emitters: list.map((e) => {
      const emitterSize = v.getUint32(e.offset + 4);
      const emitter = e.offset + 8;
      const particleSize = v.getUint32(emitter + emitterSize);
      const particle = emitter + emitterSize + 4;
      const textures = [];
      for (let p = particle + PARTICLE_TEXTURE_NAMES, i = 0; i < 3 && p + 2 <= particle + particleSize; i++) {
        const n = v.getUint16(p);
        if (n > 64 || p + 2 + n > particle + particleSize) break;
        const texture = n ? cstr(data, p + 2, n) : "";
        if (texture) textures.push(texture);
        p += 2 + n;
      }
      return {
        name: e.name, offset: e.offset, size: e.size, emitter, particle, textures,
        values: {
          emitter: Object.fromEntries(EMITTER_FIELDS.map((f) => [f.key, readField(v, data, emitter, f)])),
          particle: Object.fromEntries(PARTICLE_FIELDS.map((f) => [f.key, readField(v, data, particle, f)])),
        },
      };
    }),
  };
}

// Rebuilds the file with this list of entries, each { name, bytes }. Layout, from the files: the
// entry table right after the block's name, then the entries, keeping what is before the table.
// `align`: where the entries start in the file (a BREFT's textures at 32 bytes, as GX reads them).
export function rebuildBREFF(data, list, align = 4) {
  const v = view(data), table = 0x18 + v.getUint32(0x18);
  const names = list.map(({ name }) => [...name].map((c) => c.charCodeAt(0)));
  // Name lengths include their terminating zero, padded as the original table does.
  const tableSize = 8 + names.reduce((sum, name) => sum + 2 + (name.length + 1) + 8, 0);
  const pad = (n) => (n + 3) & ~3;
  const place = (n) => { const abs = table + pad(n); return abs + ((align - (abs % align)) % align) - table; };
  const start = place(tableSize);
  let at = start;
  const offsets = list.map(({ bytes }) => { const o = place(at); at = o + pad(bytes.length); return o; });
  const out = new Uint8Array(table + at), w = view(out);
  out.set(data.subarray(0, table));
  w.setUint32(table, start);
  w.setUint16(table + 4, list.length);
  let p = table + 8;
  list.forEach(({ bytes }, i) => {
    w.setUint16(p, names[i].length + 1);
    out.set(names[i], p + 2);
    p += 2 + names[i].length + 1;
    w.setUint32(p, offsets[i]);
    w.setUint32(p + 4, bytes.length);
    p += 8;
    out.set(bytes, table + offsets[i]);
  });
  // The sizes at the start of the file and of its block, which counts from after its header.
  w.setUint32(8, out.length);
  w.setUint32(0x14, out.length - 0x18);
  return out;
}

export const entryList = (data) => entries(data).entries.map((e) => ({ name: e.name, bytes: data.slice(e.offset, e.offset + e.size) }));

// A copy of an emitter under a new name, after the original. How the game picks an effect's
// emitters is not documented, so a new one may only play if the game asks for its name.
export function duplicateBREFFEmitter(data, name, copyName) {
  const list = entryList(data), index = list.findIndex((e) => e.name === name);
  if (index < 0) throw new Error(`Emitter ${name} not found`);
  if (list.some((e) => e.name === copyName)) throw new Error(`There is already an emitter ${copyName}`);
  if (!/^[A-Za-z0-9_.-]{1,48}$/.test(copyName)) throw new Error('Emitter names use letters, digits, _ . and -');
  list.splice(index + 1, 0, { name: copyName, bytes: list[index].bytes.slice() });
  return rebuildBREFF(data, list);
}

export function removeBREFFEmitter(data, name) {
  const list = entryList(data), index = list.findIndex((e) => e.name === name);
  if (index < 0) throw new Error(`Emitter ${name} not found`);
  if (list.length < 2) throw new Error('An effect needs at least one emitter');
  list.splice(index, 1);
  return rebuildBREFF(data, list);
}

// Returns a copy of the BREFF with one emitter or particle value changed.
export function setBREFFValue(data, emitterName, group, key, value) {
  const fields = group === 'emitter' ? EMITTER_FIELDS : PARTICLE_FIELDS;
  const field = fields.find((f) => f.key === key);
  const emitter = parseBREFF(data).emitters.find((e) => e.name === emitterName);
  if (!field || !emitter) throw new Error(`Unknown effect value ${emitterName}.${key}`);
  const out = data.slice();
  writeField(view(out), out, group === 'emitter' ? emitter.emitter : emitter.particle, field, value);
  return out;
}

export const rebuildBREFT = (data, list) => rebuildBREFF(data, list, 32);

// The texture names an emitter's particles draw, in its entry's own bytes: [{ at, length, name }].
function particleTextureNames(bytes) {
  const v = view(bytes), emitterSize = v.getUint32(4), particleSize = v.getUint32(8 + emitterSize);
  const particle = 8 + emitterSize + 4, out = [];
  for (let p = particle + PARTICLE_TEXTURE_NAMES, i = 0; i < 3 && p + 2 <= particle + particleSize; i++) {
    const n = v.getUint16(p);
    if (n > 64 || p + 2 + n > particle + particleSize) break;
    out.push({ at: p + 2, length: n, name: n ? cstr(bytes, p + 2, n) : '' });
    p += 2 + n;
  }
  return out;
}

// A name of the same length as `name` that `taken` does not hold (its last characters changed), so
// that the emitter keeps its size when one of its texture names changes.
function sameLengthName(name, taken) {
  const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let k = 1; k <= Math.min(3, name.length); k++) {
    const stem = name.slice(0, name.length - k);
    for (let i = 0; i < digits.length ** k; i++) {
      let suffix = '', n = i;
      for (let j = 0; j < k; j++) { suffix = digits[n % digits.length] + suffix; n = Math.floor(n / digits.length); }
      if (!taken.has(stem + suffix)) return stem + suffix;
    }
  }
  throw new Error(`No free name like ${name}`);
}

// Brings an emitter of another effect (source BREFF and its BREFT) into this one: in place of the
// emitter `replace` (which keeps its name, so the game still plays it where it asked for it), or as a
// new emitter named `as`. The textures it draws come with it into this BREFT: one already there with
// the same pixels is shared, one of the same name with other pixels arrives under a name of the same
// length. Returns { breff, breft, textures: names added, renamed: { from: to } }.
export function importBREFFEmitter({ breff, breft, sourceBreff, sourceBreft, emitter, replace = null, as = null }) {
  const list = entryList(breff), source = entryList(sourceBreff).find((e) => e.name === emitter);
  if (!source) throw new Error(`Emitter ${emitter} not found`);
  let bytes = source.bytes.slice();
  const name = replace || as || emitter;
  if (!replace) {
    if (list.some((e) => e.name === name)) throw new Error(`There is already an emitter ${name}`);
    if (!/^[A-Za-z0-9_.-]{1,48}$/.test(name)) throw new Error('Emitter names use letters, digits, _ . and -');
  } else if (!list.some((e) => e.name === replace)) throw new Error(`Emitter ${replace} not found`);
  // Its textures.
  const used = particleTextureNames(bytes).filter((t) => t.name);
  const textures = breft ? entryList(breft) : [];
  const sourceTextures = sourceBreft ? entryList(sourceBreft) : [];
  const taken = new Set(textures.map((t) => t.name)), added = [], renamed = {};
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  for (const t of used) {
    const incoming = sourceTextures.find((e) => e.name === t.name);
    const present = textures.find((e) => e.name === t.name);
    if (!incoming) { if (!present) throw new Error(`Texture ${t.name} of ${emitter} was not found in its effect`); continue; }
    if (present && same(present.bytes, incoming.bytes)) continue;
    let target = t.name;
    if (present) {
      target = renamed[t.name] || sameLengthName(t.name, taken);
      renamed[t.name] = target;
      for (let i = 0; i < target.length; i++) bytes[t.at + i] = target.charCodeAt(i);
    }
    if (!taken.has(target)) { textures.push({ name: target, bytes: incoming.bytes.slice() }); taken.add(target); added.push(target); }
  }
  if (added.length && !breft) throw new Error('This effect has no texture file (BREFT) for the textures of the emitter');
  const index = replace ? list.findIndex((e) => e.name === replace) : list.length;
  list.splice(index, replace ? 1 : 0, { name, bytes });
  return { breff: rebuildBREFF(breff, list), breft: added.length ? rebuildBREFT(breft, textures) : breft, textures: added, renamed };
}
