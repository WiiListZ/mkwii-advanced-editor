// What the screen editor changes in the game's menus and race screens: where a control is (BRCTR), its
// pieces (BRLYT) and the pictures they show (TPL).
//
// A change is kept as "this value of this piece, from this to that", not as new files: the same control is in
// many archives, and the ones with words in them (LAP, TIME) in one version for each language with its own
// measures. Each copy gets the same change made to its own values.
//   { controls: { path: { variant: { standard: { x: [from, to] }, wide: {…} } } },
//     panes: { layout path: { pane: { field: [from, to] } } },
//     materials: { layout path: { material: { field: [from, to] } } },
//     textures: { path: { from: bytes, to: bytes } } }
// These are never changed in place, so the ones before can be kept for Undo.
import { parseBRCTR, parseBRLAN, parseBRLYT } from '../formats/brlyt.js';

export const NO_EDITS = { controls: {}, panes: {}, materials: {}, textures: {} };
export const hasEdits = (edits) => Object.values(edits).some((kind) => Object.keys(kind).length > 0);

// How a value of a copy that differs from the edited one follows the change: moved by as much, or in proportion.
const MOVED = new Set(['x', 'y', 'rot']), SCALED = new Set(['sx', 'sy', 'w', 'h', 'fontW', 'fontH', 'alpha']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function follow(field, own, [from, to]) {
  if (same(own, from)) return to;
  if (MOVED.has(field)) return own + (to - from);
  if (SCALED.has(field) && from) { const value = own * to / from; return field === 'alpha' ? Math.max(0, Math.min(255, Math.round(value))) : value; }
  return to;
}

// ---- Pieces of a layout ------------------------------------------------------------------------
// Two pieces can have the same name: the later ones are told apart by a number.
export function paneKeys(layout) {
  const keys = new Map(), seen = new Map();
  const walk = (pane) => {
    const n = seen.get(pane.name) || 0;
    seen.set(pane.name, n + 1);
    keys.set(n ? `${pane.name}#${n + 1}` : pane.name, pane);
    pane.children.forEach(walk);
  };
  if (layout?.root) walk(layout.root);
  return keys;
}
export const keyOfPane = (layout, pane) => [...paneKeys(layout)].find(([, other]) => other.offset === pane.offset)?.[0] ?? null;

export function paneValues(pane) {
  const values = { x: pane.trans[0], y: pane.trans[1], rot: pane.rot[2], sx: pane.scale[0], sy: pane.scale[1], w: pane.size[0], h: pane.size[1], alpha: pane.alpha, visible: pane.visible };
  if (pane.kind === 'pic') values.colors = pane.colors;
  if (pane.kind === 'wnd') values.colors = pane.content.colors;
  if (pane.kind === 'txt') Object.assign(values, { fontW: pane.fontSize[0], fontH: pane.fontSize[1], topColor: pane.topColor, bottomColor: pane.bottomColor, textOrigin: pane.textOrigin });
  return values;
}
// Where each value is, from the start of the piece.
const F32 = { x: 0x24, y: 0x28, rot: 0x38, sx: 0x3C, sy: 0x40, w: 0x44, h: 0x48, fontW: 0x4C + 24, fontH: 0x4C + 28 };
function writePane(out, view, pane, field, value) {
  const o = pane.offset;
  if (F32[field] !== undefined) view.setFloat32(o + F32[field], value);
  else if (field === 'alpha') out[o + 10] = value;
  else if (field === 'visible') out[o + 8] = (out[o + 8] & ~1) | (value ? 1 : 0);
  else if (field === 'colors') value.forEach((color, i) => out.set(color, (pane.kind === 'wnd' ? pane.contentAt : o + 0x4C) + i * 4));
  else if (field === 'topColor') out.set(value, o + 0x4C + 16);
  else if (field === 'bottomColor') out.set(value, o + 0x4C + 20);
  else if (field === 'textOrigin') out[o + 0x4C + 8] = value;
}
// The colours a picture is drawn with: what its dark and light parts become.
export const materialValues = (material) => ({ black: material.black, white: material.white });
const MATERIAL = { black: 0x14, white: 0x1C };

export function applyLayout(data, panes = {}, materials = {}) {
  const layout = parseBRLYT(data), keys = paneKeys(layout), out = data.slice(), view = new DataView(out.buffer);
  for (const [key, fields] of Object.entries(panes)) {
    const pane = keys.get(key);
    if (!pane) continue;
    const own = paneValues(pane);
    for (const [field, change] of Object.entries(fields)) if (own[field] !== undefined) writePane(out, view, pane, field, follow(field, own[field], change));
  }
  for (const [name, fields] of Object.entries(materials)) {
    const material = layout.materials.find((m) => m.name === name);
    if (material) for (const [field, [, to]] of Object.entries(fields)) to.forEach((value, i) => view.setInt16(material.offset + MATERIAL[field] + i * 2, value));
  }
  return out;
}

// ---- Animations --------------------------------------------------------------------------------
// The animations of a layout (sliding in, being selected, waiting) write the place and size of its pieces again
// on every frame: each goes along with the change, or it would not be seen in the game.
const TRACKS = { x: ['RLPA', 0], y: ['RLPA', 1], rot: ['RLPA', 5], sx: ['RLPA', 6], sy: ['RLPA', 7], w: ['RLPA', 8], h: ['RLPA', 9], alpha: ['RLVC', 16] };
export function applyAnimation(data, panes = {}) {
  const anim = parseBRLAN(data);
  let out = null, view = null;
  for (const [key, fields] of Object.entries(panes)) for (const [field, [from, to]] of Object.entries(fields)) {
    const track = TRACKS[field];
    if (!track || from === to || (!MOVED.has(field) && !from)) continue;
    for (const entry of anim.panes) if (entry.name === key && !entry.material) for (const tag of entry.tags) {
      if (tag.type !== track[0] || tag.target !== track[1]) continue;
      for (const [i, k] of tag.keys.entries()) {
        if (k.at === undefined) continue;
        if (!out) { out = data.slice(); view = new DataView(out.buffer); }
        const value = view.getFloat32(k.at), next = MOVED.has(field) ? value + (to - from) : value * to / from;
        view.setFloat32(k.at, field === 'alpha' ? Math.max(0, Math.min(255, next)) : next);
        // The slope of the curve goes with its height.
        if (!MOVED.has(field)) view.setFloat32(k.at + 4, tag.keys[i].slope * to / from);
      }
    }
  }
  return out || data;
}
// What the animations of a layout change of a piece: fields of paneValues, 'visible' and 'colors'.
export function animatedFields(anims, key) {
  const found = new Set();
  for (const anim of anims) for (const entry of anim.panes) if (entry.name === key && !entry.material) for (const tag of entry.tags) {
    if (tag.type === 'RLVI') found.add('visible');
    else if (tag.type === 'RLVC' && tag.target < 16) found.add('colors');
    else for (const [field, [type, target]] of Object.entries(TRACKS)) if (tag.type === type && tag.target === target) found.add(field);
  }
  return found;
}
// Whether the animations change the colours of a material.
export const animatedColours = (anims, material) => anims.some((anim) => anim.panes.some((entry) => entry.material && entry.name === material && entry.tags.some((tag) => tag.type === 'RLMC')));
// The pictures a material shows: its own, and those its animations change it to.
export function picturesOf(layout, material, anims) {
  const names = material.textures.map((t) => layout.textures[t.index]);
  for (const anim of anims) for (const entry of anim.panes) if (entry.material && entry.name === material.name)
    for (const tag of entry.tags) if (tag.type === 'RLTP') names.push(...tag.keys.map((key) => anim.textures[key.value]));
  return [...new Set(names.filter(Boolean))];
}
// The animations of a layout among the files of an archive: named after it. A longer layout name can begin the same way.
export function animationsOf(paths, layoutPath) {
  const [, folder, name] = layoutPath.match(/^(.*)\/blyt\/([^/]+)\.brlyt$/) || [];
  if (!name) return [];
  const others = paths.filter((p) => p.startsWith(`${folder}/blyt/${name}_`) && p.endsWith('.brlyt')).map((p) => p.slice(`${folder}/blyt/`.length, -6));
  return paths.filter((p) => {
    if (!p.startsWith(`${folder}/anim/${name}_`) || !p.endsWith('.brlan')) return false;
    const file = p.slice(`${folder}/anim/`.length);
    return !others.some((other) => file.startsWith(`${other}_`));
  });
}

// ---- Controls ----------------------------------------------------------------------------------
const PLACE = ['x', 'y', 'z', 'sx', 'sy'];
export function applyControl(data, variants) {
  const control = parseBRCTR(data), out = data.slice(), view = new DataView(out.buffer);
  for (const [name, sets] of Object.entries(variants)) {
    const variant = control.variants.find((v) => v.name === name);
    if (!variant) continue;
    for (const [set, start] of [['standard', 12], ['wide', 32]]) for (const [field, change] of Object.entries(sets[set] || {}))
      view.setFloat32(variant.offset + start + PLACE.indexOf(field) * 4, follow(field, variant[set][field], change));
  }
  return out;
}

// ---- Files -------------------------------------------------------------------------------------
// The files of an archive (path → bytes, paths in lower case) that the changes give: path → new bytes.
export function editedFiles(files, edits) {
  const out = new Map(), paths = [...files.keys()];
  const put = (path, make) => { const own = files.get(path); if (!own) return; const next = make(own); if (next !== own && !next.every((byte, i) => byte === own[i])) out.set(path, next); };
  for (const [path, variants] of Object.entries(edits.controls)) put(path, (data) => applyControl(data, variants));
  for (const path of new Set([...Object.keys(edits.panes), ...Object.keys(edits.materials)])) {
    put(path, (data) => applyLayout(data, edits.panes[path], edits.materials[path]));
    if (edits.panes[path]) for (const anim of animationsOf(paths, path)) put(anim, (data) => applyAnimation(data, edits.panes[path]));
  }
  // A picture is replaced where it is the same one: another language can have its own.
  for (const { from, to } of Object.values(edits.textures)) for (const path of paths) {
    if (!path.endsWith('.tpl')) continue;
    const own = files.get(path);
    if (own.length === from.length && own.every((byte, i) => byte === from[i])) out.set(path, to);
  }
  return out;
}

// `edits` with one more change; a value put back to what it was leaves no trace. where: the names on the way to
// the value, such as ['panes', path, pane, 'x'].
export function withEdit(edits, where, from, to) {
  const [name, ...rest] = where, here = edits[name];
  if (!rest.length) {
    const next = { ...edits }, first = here ? here[0] : from;
    if (same(first, to)) delete next[name]; else next[name] = [first, to];
    return next;
  }
  const inner = withEdit(here || {}, rest, from, to), next = { ...edits };
  if (Object.keys(inner).length || name in NO_EDITS) next[name] = inner; else delete next[name];
  return next;
}
// A picture replaced everywhere it is: the picture `from` (its bytes in the game) with `to`.
export const withPicture = (edits, path, from, to) => {
  const textures = { ...edits.textures };
  if (to) textures[path] = { from, to }; else delete textures[path];
  return { ...edits, textures };
};
export function withoutEdits(edits, where) {
  const [name, ...rest] = where;
  if (!edits || !(name in edits)) return edits;
  const next = { ...edits };
  if (rest.length) { const inner = withoutEdits(edits[name], rest); if (Object.keys(inner).length || name in NO_EDITS) next[name] = inner; else delete next[name]; } else delete next[name];
  return next;
}
export const editAt = (edits, where) => where.reduce((at, name) => at?.[name], edits);
