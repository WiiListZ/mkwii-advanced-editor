// The versions of the resources in a BRRES. Mario Kart Wii was made with one version of each: every
// model and animation its tracks use has it (checked on the 73,000 resources of its archives; only
// three leftovers it never loads, old_mario_gc_hayasi, _narita and _yabuki, are older). Another program can
// write older ones (BrawlCrate asks for the version of a model, 8 to 11): the game takes their offsets
// for those of its own version and crashes while the track loads. The versions hold the same data at
// slightly different places, so a file is brought to the game's without losing anything:
//   - model: two offsets for fur (version 10) and one for user data (11) in the header, one more offset at
//     0x34 of a material and the ids of the fur arrays at 0x60 of a polygon (both 10);
//   - animations and scenes: an offset for user data in the header;
//   - textures and palettes: version 1 is laid out as 3; version 2 has its fields 4 bytes later.
import { dictionary } from './nw4r.js';

export const GAME_VERSIONS = { MDL0: 11, TEX0: 3, PLT0: 3, CHR0: 5, SRT0: 5, CLR0: 4, PAT0: 4, SHP0: 4, VIS0: 4, SCN0: 5 };
const OLDEST = { MDL0: 8, TEX0: 1, PLT0: 1, CHR0: 3, SRT0: 4, CLR0: 3, PAT0: 3, SHP0: 3, VIS0: 3, SCN0: 4 };
export const KIND_NAMES = { MDL0: 'model', TEX0: 'texture', PLT0: 'palette', CHR0: 'bone animation', SRT0: 'texture animation', CLR0: 'colour animation', PAT0: 'texture swap animation', SHP0: 'shape animation', VIS0: 'visibility animation', SCN0: 'scene (lights and fog)' };
// Where the header of an animation got its offset for user data.
const USER_DATA_SLOT = { CHR0: 0x14, SRT0: 0x14, CLR0: 0x14, VIS0: 0x14, SHP0: 0x18, PAT0: 0x24, SCN0: 0x28 };
// The game reads its own textures of every version (draw_demo has version 2).
const READ_ANYWAY = ['TEX0', 'PLT0'];

const isBRRES = (data) => data?.length > 0x20 && data[0] === 0x62 && data[1] === 0x72 && data[2] === 0x65 && data[3] === 0x73;
const text = (data, at) => { let end = at; while (end < data.length && data[end]) end++; return new TextDecoder().decode(data.subarray(at, end)); };
const magic = (data, at) => String.fromCharCode(data[at], data[at + 1], data[at + 2], data[at + 3]);

// The entries of an index group: where their name and data offsets are, and the data.
function entries(v, at) {
  return Array.from({ length: v.getUint32(at + 4) }, (_, i) => {
    const e = at + 24 + i * 16;
    return { nameField: e + 8, dataField: e + 12, name: at + v.getInt32(e + 8), offset: at + v.getInt32(e + 12) };
  });
}
// The root group and the group of every folder: [{ at, items }].
function folders(v) {
  const root = v.getUint16(0x0C) + 8;
  return [{ at: root, items: entries(v, root) }, ...entries(v, root).map((f) => ({ at: f.offset, items: entries(v, f.offset) }))];
}
function resourcesOf(data, v) {
  return folders(v).slice(1).flatMap(({ items }) => items).map((it) => ({ at: it.offset, kind: magic(data, it.offset), name: text(data, it.name), version: v.getUint32(it.offset + 8) }));
}

// The resources of an older version than the game's: [{ kind, name, version }], none for a file that is
// not a BRRES. all: also the textures and palettes, which the game reads anyway.
export function oldResources(data, { all = false } = {}) {
  if (!isBRRES(data)) return [];
  try {
    return resourcesOf(data, new DataView(data.buffer, data.byteOffset, data.byteLength))
      .filter((r) => r.version < GAME_VERSIONS[r.kind] && (all || !READ_ANYWAY.includes(r.kind))).map(({ kind, name, version }) => ({ kind, name, version }));
  } catch { return []; }
}

// The BRRES with everything in the game's versions; the same array when it already is.
export function upgradeBRRES(data) {
  return oldResources(data, { all: true }).length ? rewrite(data) : data;
}

// Textures (and palettes) whose names differ only in capitals, such as "wall" and "Wall": the game tells them
// apart, but the conversion tools keep each in a file of its own and Windows does not, so one would take
// the place of the other. New names for the later ones: { TEX0: Map(old → new), PLT0: Map }.
export function clashingNames(data) {
  const found = { TEX0: new Map(), PLT0: new Map() };
  if (!isBRRES(data)) return found;
  const list = resourcesOf(data, new DataView(data.buffer, data.byteOffset, data.byteLength));
  for (const kind of ['TEX0', 'PLT0']) {
    const names = list.filter((r) => r.kind === kind).map((r) => r.name), all = new Set(names.map((n) => n.toLowerCase())), seen = new Set();
    for (const name of names) {
      if (!seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); continue; }
      let n = 2;
      while (all.has(`${name}_${n}`.toLowerCase())) n++;
      found[kind].set(name, `${name}_${n}`); all.add(`${name}_${n}`.toLowerCase());
    }
  }
  return found;
}
// The BRRES with those textures and palettes renamed, everywhere they are named.
export function separateNames(data, rename = clashingNames(data)) {
  return rename.TEX0.size || rename.PLT0.size ? rewrite(data, { rename }) : data;
}

// rename: see clashingNames. room: bytes put before every resource (a multiple of 32), for tests: what is read afterwards tells
// whether every offset of the file was found.
export function rewrite(data, { room = 0, rename = null } = {}) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength), resources = resourcesOf(data, v);
  // Bytes to put in at a place of the original: [place, how many or the bytes, value]; every offset of the
  // file: where it is, what it is counted from, what it points to; the lengths that grow.
  const inserts = [], pointers = [], lengths = [], versions = [];
  const point = (field, base) => { const offset = v.getInt32(field); if (offset) pointers.push([field, base, base + offset]); };
  const group = (at) => { const items = entries(v, at); for (const it of items) { point(it.nameField, at); point(it.dataField, at); } return items; };
  // A place that names a texture or a palette, which may be renamed; the groups of names to index again.
  const renamed = [], regrouped = new Set();
  const named = (field, base, kind) => {
    const offset = v.getInt32(field), next = offset && rename?.[kind].get(text(data, base + offset));
    if (!next) return point(field, base);
    renamed.push([field, base, next]);
  };
  const namedGroup = (at, kind) => {
    const items = entries(v, at);
    for (const it of items) { named(it.nameField, at, kind); point(it.dataField, at); if (rename?.[kind].has(text(data, it.name))) regrouped.add(at); }
    return items;
  };
  // User data (BrawlCrate can add it to bones, materials, textures...): values with names.
  const userData = (field, base) => {
    const offset = v.getInt32(field);
    if (!offset) return;
    point(field, base);
    for (const { offset: e } of group(base + offset + 4)) { point(e + 4, e); point(e + 0x10, e); }
  };
  for (const folder of group(v.getUint16(0x0C) + 8)) {
    const first = entries(v, folder.offset)[0], kind = first && magic(data, first.offset);
    if (kind === 'TEX0' || kind === 'PLT0') namedGroup(folder.offset, kind); else group(folder.offset);
  }

  for (const { at, kind, name, version } of resources) {
    point(at + 0x0C, at);
    if (room) inserts.push([at, room, 0]);
    const latest = GAME_VERSIONS[kind];
    if (!latest) { if (version || room) continue; throw new Error(`${name} is of a kind the editor does not know (${kind}).`); }
    if (version < OLDEST[kind] || version > latest) throw new Error(`The ${KIND_NAMES[kind]} "${name}" has version ${version}, which cannot be converted.`);
    if (kind === 'MDL0') { model(at, version); continue; }
    if (kind === 'TEX0' || kind === 'PLT0') {
      const shift = kind === 'TEX0' && version === 2 ? 4 : 0;
      if (kind === 'PLT0' && version === 2) throw new Error(`The palette "${name}" has version 2, which cannot be converted.`);
      // Changed in place below: only the offsets that leave the texture matter here.
      named(at + 0x14 + shift, at, kind);
      if (version === latest) { point(at + (kind === 'TEX0' ? 0x30 : 0x20), at); userData(at + (kind === 'TEX0' ? 0x34 : 0x24), at); }
      else versions.push([at, latest, shift]);
      continue;
    }
    const slot = USER_DATA_SLOT[kind], old = version < latest;
    // Offsets of the header up to the slot, then the name and the path of the original file.
    for (let field = 0x10; field < slot; field += 4) point(at + field, at);
    if (!old) userData(at + slot, at);
    const names = at + slot + (old ? 0 : 4);
    point(names, at); point(names + 4, at);
    const items = v.getInt32(at + 0x10) ? group(at + v.getInt32(at + 0x10)) : [];
    if (kind === 'SHP0') {
      const table = at + v.getInt32(at + 0x14), count = v.getUint16(names + 10);
      for (let i = 0; i < count; i++) point(table + i * 4, table);
      for (const { offset: e } of items) point(e + 4, e);
    } else if (kind === 'PAT0') {
      for (const [field, counter] of [[0x14, names + 12], [0x18, names + 14]]) {
        const table = at + v.getInt32(at + field);
        for (let i = 0; i < v.getUint16(counter); i++) named(table + i * 4, table, field === 0x14 ? 'TEX0' : 'PLT0');
      }
      for (const { offset: e } of items) point(e, e);
    } else if (kind === 'SCN0') {
      for (const section of items) for (const { offset: e } of group(section.offset)) {
        point(e + 4, e); point(e + 8, e);
        if (text(data, section.name) !== 'LightSet(NW4R)') continue;
        point(e + 20, e);
        for (let i = 0; i < data[e + 26]; i++) point(e + 28 + i * 4, e + 28);
      }
    } else for (const { offset: e } of items) point(e, e);
    if (!old) continue;
    inserts.push([at + slot, 4, 0], [at + v.getUint32(at + 4), 28, 0]);
    lengths.push([at + 4, 32]); versions.push([at, latest, 0]);
  }

  function model(m, version) {
    const old = version < 10, count = old ? 11 : version === 10 ? 13 : 14, field = (i) => m + 0x10 + i * 4, starts = [];
    const lists = Array.from({ length: Math.min(count, 13) }, (_, i) => {
      const offset = v.getInt32(field(i));
      if (!offset) return [];
      point(field(i), m); starts.push(m + offset);
      const links = i - (old ? 9 : 11); // the textures and the palettes it uses
      return links === 0 || links === 1 ? namedGroup(m + offset, links ? 'PLT0' : 'TEX0') : group(m + offset);
    });
    if (count === 14) userData(field(13), m);
    point(field(count), m);
    const info = field(count) + 4, short = v.getUint32(info) < 0x40;
    point(info + 4, info); point(info + 0x18, info); point(info + 0x24, info);
    const [, bones, positions, normals, colors, uvs] = lists, rest = old ? 6 : 8, fur = old ? [] : [...lists[6], ...lists[7]];
    const mats = lists[rest], shaders = lists[rest + 1], objects = lists[rest + 2];
    for (const { offset: b } of bones) { point(b + 4, b); point(b + 8, b); for (let k = 0x5C; k < 0x6C; k += 4) point(b + k, b); userData(b + 0x6C, b); }
    for (const { offset: a } of [...positions, ...normals, ...colors, ...uvs, ...fur]) { point(a + 4, a); point(a + 8, a); point(a + 0x0C, a); }
    for (const { offset: s } of new Map(shaders.map((s) => [s.offset, s])).values()) point(s + 4, s);
    for (const { offset: o } of mats) {
      const list = o + (old ? 0x38 : 0x3C);
      for (const k of [4, 8, 0x28, 0x30]) point(o + k, o);
      if (!old) point(o + 0x34, o);
      userData(o + (old ? 0x34 : 0x38), o); point(list, o);
      const layers = o + v.getInt32(o + 0x30);
      for (let i = 0; i < v.getUint32(o + 0x2C); i++) { const l = layers + i * 0x34; named(l, l, 'TEX0'); named(l + 4, l, 'PLT0'); }
      if (!old) continue;
      // The display list stays on a multiple of 32 bytes, as the graphics chip needs.
      inserts.push([o + 0x34, 4, 0], [v.getInt32(list) ? o + v.getInt32(list) : o + v.getUint32(o), 28, 0]); lengths.push([o, 32]);
    }
    for (const { offset: o } of objects) {
      point(o + 4, o); point(o + 0x20, o + 0x18); point(o + 0x2C, o + 0x24); point(o + 0x38, o); point(o + (old ? 0x60 : 0x64), o);
      if (!old) continue;
      inserts.push([o + 0x60, 4, 0xFF], [o + 0x18 + v.getInt32(o + 0x20), 28, 0]); lengths.push([o, 32]);
    }
    // Where each texture and palette is used: pairs of a material and its layer.
    for (const { offset: l } of [...lists[rest + 3], ...lists[rest + 4]]) for (let i = 0; i < v.getUint32(l); i++) { point(l + 4 + i * 8, l); point(l + 8 + i * 8, l); }
    if (version === GAME_VERSIONS.MDL0) return;
    let grown = (14 - count) * 4;
    if (old) inserts.push([field(6), 8, 0]);
    inserts.push([field(count), 4, 0]);
    if (short) {
      // The header of the oldest models ends before the box around them.
      const box = new DataView(new ArrayBuffer(24));
      for (let k = 0; k < 6 && positions.length; k++) box.setFloat32(k * 4, positions.reduce((sum, { offset: p }) => (k < 3 ? Math.min : Math.max)(sum, v.getFloat32(p + 0x20 + k * 4)), k < 3 ? Infinity : -Infinity));
      inserts.push([info + 0x28, new Uint8Array(box.buffer)]); lengths.push([info, 24]); grown += 24;
    }
    const pad = (32 - grown % 32) % 32;
    if (pad) inserts.push([Math.min(...starts), pad, 0]);
    lengths.push([m + 4, grown + pad + (old ? 32 * (mats.length + objects.length) : 0)]); versions.push([m, GAME_VERSIONS.MDL0, 0]);
  }

  const size = ([, bytes]) => (typeof bytes === 'number' ? bytes : bytes.length);
  inserts.sort((a, b) => a[0] - b[0]);
  const places = [], sums = [];
  let sum = 0;
  for (const insert of inserts) { sum += size(insert); if (places.at(-1) === insert[0]) sums[sums.length - 1] = sum; else { places.push(insert[0]); sums.push(sum); } }
  // Where a place of the original is now: after everything put in before it or right there.
  const moved = (at) => {
    let low = 0, high = places.length;
    while (low < high) { const middle = (low + high) >> 1; if (places[middle] <= at) low = middle + 1; else high = middle; }
    return at + (low ? sums[low - 1] : 0);
  };
  // New names go at the end, each after its length as in the file's own table of names.
  const strings = new Map();
  let end = data.length + sum;
  for (const [, , name] of renamed) if (!strings.has(name)) { const bytes = new TextEncoder().encode(name); strings.set(name, { at: end + 4, bytes }); end += 4 + ((bytes.length + 4) & ~3); }
  const out = new Uint8Array((end + 31) & ~31), w = new DataView(out.buffer);
  let from = 0, to = 0;
  for (const insert of [...inserts, [data.length, 0, 0]]) {
    out.set(data.subarray(from, insert[0]), to); to += insert[0] - from; from = insert[0];
    if (typeof insert[1] === 'number') out.fill(insert[2], to, to + insert[1]); else out.set(insert[1], to);
    to += size(insert);
  }
  for (const [field, base, target] of pointers) w.setInt32(moved(field), moved(target) - moved(base));
  for (const { at, bytes } of strings.values()) { w.setUint32(at - 4, bytes.length); out.set(bytes, at); }
  for (const [field, base, name] of renamed) w.setInt32(moved(field), strings.get(name).at - moved(base));
  for (const at of regrouped) dictionary(entries(w, moved(at)).map((it) => text(out, it.name))).forEach((node, i) => {
    const e = moved(at) + 8 + i * 16;
    w.setUint16(e, node.bit); w.setUint16(e + 4, node.left); w.setUint16(e + 6, node.right);
  });
  for (const [at, more] of lengths) w.setUint32(moved(at), v.getUint32(at) + more);
  for (const [at, version, shift] of versions) {
    const now = moved(at);
    // A version 2 texture: its first offset (user data) goes after the others.
    if (shift) { const first = w.getInt32(now + 0x10); out.copyWithin(now + 0x10, now + 0x14, now + 0x34); w.setInt32(now + 0x30, 0); w.setInt32(now + 0x34, first); }
    w.setUint32(now + 8, version);
  }
  w.setUint32(8, out.length);
  return out;
}
