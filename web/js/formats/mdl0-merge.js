// A model (MDL0) taken apart and written again: used to put a second model with its own skeleton into a
// track's, and to add bones. Bones, matrices, shaders and vertex arrays are referred to by the thing itself
// rather than by its number, so pieces can be added or moved freely and are numbered when written. The
// bytes of every piece stay what they were, apart from those numbers and the offsets.
import { aligned, bytes, groupSize, StringPool, writeGroup } from './nw4r.js';
import { upgradeBRRES } from './brres-version.js';

const ARRAYS = ['pos', 'nrm', 'clr', 'uv', 'furVec', 'furPos'];
const SECTIONS = 14, HEADER = 0x10 + SECTIONS * 4 + 4;
// Where a polygon keeps the numbers of its arrays: [place, kind].
const ARRAY_IDS = [[0x48, 'pos'], [0x4A, 'nrm'], [0x4C, 'clr'], [0x4E, 'clr'], ...Array.from({ length: 8 }, (_, i) => [0x50 + i * 2, 'uv']), [0x60, 'furVec'], [0x62, 'furPos']];
const LINKS = { parent: 0x5C, child: 0x60, next: 0x64, previous: 0x68 };

const viewOf = (data) => new DataView(data.buffer, data.byteOffset, data.byteLength);
const textAt = (data, at) => { let end = at; while (end < data.length && data[end]) end++; return new TextDecoder().decode(data.subarray(at, end)); };
function entries(data, v, at) {
  return Array.from({ length: v.getUint32(at + 4) }, (_, i) => {
    const e = at + 24 + i * 16;
    return { name: textAt(data, at + v.getInt32(e + 8)), at: at + v.getInt32(e + 12) };
  });
}

/** The models of a BRRES: [{ name, at }]. */
export function modelsOf(data) {
  const v = viewOf(data);
  return entries(data, v, v.getUint16(0x0C) + 8).filter((folder) => folder.name === '3DModels(NW4R)').flatMap((folder) => entries(data, v, folder.at));
}

/** One model of a BRRES, taken apart. */
export function readModel(brres, name) {
  const data = upgradeBRRES(brres), v = viewOf(data), m = modelsOf(data).find((model) => model.name === name)?.at;
  if (m === undefined) throw new Error(`Model ${name} not found`);
  const fail = (what) => { throw new Error(`The model "${name}" has ${what} that cannot be read`); };
  const section = (i) => { const offset = v.getInt32(m + 0x10 + i * 4); return offset ? entries(data, v, m + offset) : []; };
  // A copy of a run of bytes. It is written at the same distance from a multiple of 32: the graphics chip
  // reads lists and arrays from those. names: the places in it that lead to a name (counted from `base`).
  const piece = (at, size) => {
    if (size <= 0 || at + size > data.length) fail('a piece');
    return { from: at, phase: at % 32, bytes: data.slice(at, at + size), names: [], pointers: [] };
  };
  const nameIn = (part, field, base) => {
    const offset = v.getInt32(field);
    if (offset) part.names.push({ field: field - part.from, base: base - part.from, text: textAt(data, base + offset) });
  };
  const inside = (part, at) => at >= part.from && at < part.from + part.bytes.length;
  // User data (names and values another program can add), inside its owner or on its own.
  const userData = (part, field, base) => {
    const offset = v.getInt32(field);
    if (!offset) return;
    const at = base + offset;
    let own = part;
    if (!inside(part, at)) { own = piece(at, v.getUint32(at)); part.pointers.push({ field: field - part.from, base: base - part.from, to: own }); }
    const group = at + 4;
    for (let i = 0; i < v.getUint32(group + 4); i++) {
      const e = group + 24 + i * 16, entry = group + v.getInt32(e + 12);
      nameIn(own, e + 8, group); nameIn(own, entry + 0x10, entry);
    }
  };

  const info = m + HEADER, model = { name, version: 11, names: null };
  if (v.getUint32(m + 8) !== 11) fail('a version');
  model.info = { bytes: data.slice(info, info + 0x40), path: v.getInt32(info + 0x18) ? textAt(data, info + v.getInt32(info + 0x18)) : '' };
  const boneList = section(1), byOffset = new Map();
  model.bones = boneList.map(({ name: bone, at }) => {
    const part = piece(at, 0xD0);
    part.name = bone; userData(part, at + 0x6C, at);
    byOffset.set(at, part);
    return part;
  });
  model.bones.forEach((bone) => { for (const [key, field] of Object.entries(LINKS)) { const offset = v.getInt32(bone.from + field); bone[key] = offset ? byOffset.get(bone.from + offset) || fail('a bone') : null; } });
  const boneAt = new Map(model.bones.map((bone) => [v.getUint32(bone.from + 0x0C), bone])), boneOf = (index) => boneAt.get(index) || fail('a bone number');

  // The matrices: one of a bone, or a mix of others.
  const table = info + v.getInt32(info + 0x24);
  model.matrices = Array.from({ length: v.getUint32(table) }, (_, i) => { const bone = v.getInt32(table + 4 + i * 4); return { bone: bone < 0 ? null : boneOf(bone) }; });
  // Matrices can be numbered past the table's end by other programs' leftovers: none of the game's are.
  const matrixOf = (id) => model.matrices[id] || fail('a matrix number');
  model.bones.forEach((bone) => { const id = v.getInt32(bone.from + 0x10); bone.matrix = id < 0 ? null : matrixOf(id); });

  // A bone that hangs from none starts from matrix 0, which is where the whole model is until a bone writes its own there.
  const treeStep = (bone, id) => ({ bone, parent: !bone.parent && !id ? null : matrixOf(id) });
  model.tree = []; model.mix = []; model.draws = {}; model.definitions = [];
  const objects = section(10), materials = section(8), shaderParts = new Map();
  model.shaders = [];
  for (const { at } of section(9)) if (!shaderParts.has(at)) {
    const part = piece(at, v.getUint32(at));
    shaderParts.set(at, part); model.shaders.push(part);
  }
  model.materials = materials.map(({ name: material, at }) => {
    const part = piece(at, v.getUint32(at)), layers = at + v.getInt32(at + 0x30);
    part.name = material;
    part.shader = shaderParts.get(at + v.getInt32(at + 0x28)) || fail('a shader');
    part.layers = [];
    for (let i = 0; i < v.getUint32(at + 0x2C); i++) {
      const layer = layers + i * 0x34;
      if (!inside(part, layer)) fail('a texture layer');
      nameIn(part, layer, layer); nameIn(part, layer + 4, layer);
      part.layers.push({ at: layer - at, texture: v.getInt32(layer) ? textAt(data, layer + v.getInt32(layer)) : '', palette: v.getInt32(layer + 4) ? textAt(data, layer + v.getInt32(layer + 4)) : '' });
    }
    const list = v.getInt32(at + 0x3C);
    if (list && !inside(part, at + list)) fail('a material');
    userData(part, at + 0x38, at);
    return part;
  });
  for (const [i, kind] of ARRAYS.entries()) model[kind] = section(2 + i).map(({ name: array, at }) => {
    const part = piece(at, v.getUint32(at));
    part.name = array; part.id = v.getUint32(at + 0x10);
    if (!inside(part, at + v.getInt32(at + 8))) fail('an array');
    return part;
  });
  const arrayOf = (kind, id) => model[kind].find((part) => part.id === id) || model[kind][id] || fail('an array number');
  model.objects = objects.map(({ name: object, at }) => {
    const part = piece(at, v.getUint32(at)), id = v.getInt32(at + 8);
    part.name = object;
    part.matrix = id < 0 ? null : matrixOf(id);
    part.arrays = ARRAY_IDS.flatMap(([field, kind]) => { const array = v.getInt16(at + field); return array < 0 ? [] : [{ field, kind, array: arrayOf(kind, array) }]; });
    part.matrixUses = [];
    const nodes = v.getInt32(at + 0x64);
    if (nodes) {
      if (!inside(part, at + nodes)) fail('a list of matrices');
      for (let i = 0; i < v.getUint32(at + nodes); i++) part.matrixUses.push({ field: nodes + 4 + i * 2, matrix: matrixOf(v.getUint16(at + nodes + 4 + i * 2)) });
    }
    if (v.getInt32(at + 0x2C)) for (const place of matrixLoads(data, v, at, part.arrays)) {
      if (!inside(part, place)) fail('faces');
      part.matrixUses.push({ field: place - at, matrix: matrixOf(v.getUint16(place)) });
    }
    return part;
  });

  for (const { name: list, at } of section(0)) {
    const draws = [];
    model.definitions.push(list);
    if (list !== 'NodeTree' && list !== 'NodeMix') model.draws[list] = draws;
    for (let p = at; v.getUint8(p) !== 1;) {
      const op = v.getUint8(p);
      if (op === 0) p++;
      else if (op === 2) { model.tree.push(treeStep(boneOf(v.getUint16(p + 1)), v.getUint16(p + 3))); p += 5; }
      else if (op === 3) {
        const count = v.getUint8(p + 3);
        model.mix.push({ matrix: matrixOf(v.getUint16(p + 1)), terms: Array.from({ length: count }, (_, i) => ({ matrix: matrixOf(v.getUint16(p + 4 + i * 6)), weight: v.getFloat32(p + 6 + i * 6) })) });
        p += 4 + count * 6;
      } else if (op === 4) {
        draws.push({ material: model.materials[v.getUint16(p + 1)] || fail('a material number'), object: model.objects[v.getUint16(p + 3)] || fail('an object number'), bone: boneOf(v.getUint16(p + 5)), priority: v.getUint8(p + 7) });
        p += 8;
      } else if (op === 5) { model.mix.push({ matrix: matrixOf(v.getUint16(p + 1)), bone: boneOf(v.getUint16(p + 3)) }); p += 5; }
      else if (op === 6) { model.tree.push({ copy: matrixOf(v.getUint16(p + 1)), from: matrixOf(v.getUint16(p + 3)) }); p += 5; }
      else fail('an instruction');
    }
  }
  if (v.getInt32(m + 0x10 + 13 * 4)) { const holder = { from: m, bytes: new Uint8Array(HEADER), names: [], pointers: [] }; userData(holder, m + 0x10 + 13 * 4, m); model.userData = holder.pointers[0]?.to; }
  return model;
}

// The places in the faces of a polygon that say which matrix to load: the number in the high half of the word.
function matrixLoads(data, v, o, arrays) {
  const low = v.getUint32(o + 0x0C), high = v.getUint32(o + 0x10), start = o + 0x24 + v.getInt32(o + 0x2C), end = start + v.getUint32(o + 0x24);
  const normals = arrays.find((entry) => entry.kind === 'nrm')?.array, three = normals && viewOf(normals.bytes).getUint32(0x14) === 2;
  const size = (kind) => [0, 0, 1, 2][kind];
  let stride = 0;
  for (let i = 0; i < 9; i++) stride += (low >>> i) & 1;
  const kinds = [[low, 9, 1], [low, 11, three ? 3 : 1], [low, 13, 1], [low, 15, 1], ...Array.from({ length: 8 }, (_, i) => [high, i * 2, 1])];
  for (const [word, shift, times] of kinds) {
    const kind = (word >>> shift) & 3;
    if (kind === 1) throw new Error('This model keeps its vertices inside the faces, which cannot be merged');
    stride += size(kind) * times;
  }
  const places = [];
  for (let p = start; p < end;) {
    const op = v.getUint8(p);
    if (op === 0) p++;
    else if (op === 0x08) p += 6;
    else if (op === 0x10) p += 5 + (v.getUint16(p + 1) + 1) * 4;
    else if (op === 0x20 || op === 0x28 || op === 0x30 || op === 0x38) { places.push(p + 1); p += 5; }
    else if (op & 0x80) p += 3 + v.getUint16(p + 1) * stride;
    else throw new Error('The faces of this model cannot be read');
  }
  return places;
}

/** The model as a resource of its own (an MDL0 with its names after it), for changeBRRESResources. */
export function writeModel(model) {
  const names = new StringPool(), chunks = [];
  const place = (part) => { chunks.push(part); return part; };
  const number = (list) => new Map(list.map((item, i) => [item, i]));
  // The game works out for the screen as many matrices as the model says, from the first: those that faces use come first.
  const drawn = new Set(model.objects.flatMap((object) => [object.matrix, ...object.matrixUses.map((use) => use.matrix)]).filter(Boolean)), [zero, ...others] = model.matrices;
  const ordered = [...(zero ? [zero] : []), ...others.filter((matrix) => drawn.has(matrix)), ...others.filter((matrix) => !drawn.has(matrix))];
  const bones = number(model.bones), matrices = number(ordered), materials = number(model.materials), objects = number(model.objects), shaders = number(model.shaders);
  const of = (map, item) => { const i = map.get(item); if (i === undefined) throw new Error('Something of the model is missing'); return i; };
  for (const [what, count] of [['bones', bones.size], ['matrices', matrices.size], ['materials', materials.size], ['objects', objects.size]]) if (count > 65535) throw new Error(`The model has too many ${what}`);

  // The instructions.
  const u16 = (n) => [(n >>> 8) & 255, n & 255], f32 = (n) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, n); return [...new Uint8Array(b.buffer)]; };
  const code = {
    NodeTree: model.tree.map((it) => it.copy ? [6, ...u16(of(matrices, it.copy)), ...u16(of(matrices, it.from))] : [2, ...u16(of(bones, it.bone)), ...u16(it.parent ? of(matrices, it.parent) : 0)]),
    NodeMix: model.mix.map((it) => it.terms ? [3, ...u16(of(matrices, it.matrix)), it.terms.length, ...it.terms.flatMap((t) => [...u16(of(matrices, t.matrix)), ...f32(t.weight)])] : [5, ...u16(of(matrices, it.matrix)), ...u16(of(bones, it.bone))]),
  };
  for (const [list, draws] of Object.entries(model.draws)) code[list] = draws.map((d) => [4, ...u16(of(materials, d.material)), ...u16(of(objects, d.object)), ...u16(of(bones, d.bone)), d.priority]);
  const definitions = ['NodeTree', 'NodeMix', ...Object.keys(model.draws)].filter((list) => code[list].length || model.definitions.includes(list))
    .map((list) => { const flat = code[list].flat(); flat.push(1); return { name: list, bytes: Uint8Array.from(flat), phase: null }; });

  // The groups: what each of the sections lists.
  const links = (key) => {
    const found = new Map();
    for (const material of model.materials) for (const layer of material.layers) if (layer[key]) found.set(layer[key], [...found.get(layer[key]) || [], { material, layer }]);
    return [...found].map(([name, uses]) => ({ name, uses, bytes: new Uint8Array(4 + uses.length * 8), phase: null }));
  };
  const textures = links('texture'), palettes = links('palette');
  const sections = [definitions, model.bones, ...ARRAYS.map((kind) => model[kind]), model.materials, model.materials.map((m) => ({ name: m.name, target: m.shader })), model.objects, textures, palettes];
  for (const list of sections) for (const item of list) names.add(item.name);
  names.add(model.name);
  if (model.info.path) names.add(model.info.path);

  let cursor = HEADER + 0x40;
  const table = cursor; cursor += 4 + ordered.length * 4;
  const groups = sections.map((list) => { if (!list.length) return 0; const at = cursor; cursor += groupSize(list.length); return at; });
  const owned = (parts) => parts.flatMap((part) => [part, ...part.pointers.map((pointer) => pointer.to)]);
  [...textures, ...palettes].forEach(place);
  definitions.forEach(place);
  owned(model.bones).forEach(place); owned(model.materials).forEach(place);
  model.shaders.forEach(place); model.objects.forEach(place);
  ARRAYS.forEach((kind) => model[kind].forEach(place));
  if (model.userData) place(model.userData);
  const at = new Map();
  for (const chunk of chunks) {
    if (chunk.phase === null) cursor = aligned(cursor, chunk.uses ? 4 : 1);
    else cursor += (chunk.phase - cursor % 32 + 32) % 32;
    at.set(chunk, cursor); cursor += chunk.bytes.length;
    for (const { text } of chunk.names || []) names.add(text);
  }
  const end = aligned(cursor, 32), out = new Uint8Array(aligned(names.layout(end), 32)), w = viewOf(out);
  for (const chunk of chunks) out.set(chunk.bytes, at.get(chunk));
  for (const chunk of chunks) {
    const start = at.get(chunk);
    for (const { field, base, text } of chunk.names || []) w.setInt32(start + field, names.at(text) - start - base);
    for (const { field, base, to } of chunk.pointers || []) w.setInt32(start + field, at.get(to) - start - base);
  }

  out.set(bytes('MDL0')); w.setUint32(4, end); w.setUint32(8, 11);
  sections.forEach((list, i) => {
    w.setInt32(0x10 + i * 4, groups[i]);
    if (list.length) writeGroup(w, groups[i], list.map((item) => ({ name: item.name, offset: at.get(item.target || item) })), (name) => names.at(name));
  });
  w.setInt32(0x10 + 13 * 4, model.userData ? at.get(model.userData) : 0);
  w.setInt32(HEADER - 4, names.at(model.name));
  out.set(model.info.bytes, HEADER);
  w.setInt32(HEADER + 4, -HEADER); w.setInt32(HEADER + 0x18, model.info.path ? names.at(model.info.path) - HEADER : 0); w.setInt32(HEADER + 0x24, table - HEADER);
  w.setUint32(HEADER + 0x1C, ordered.reduce((count, matrix, i) => (drawn.has(matrix) ? i + 1 : count), Math.min(1, ordered.length)));
  w.setUint32(table, ordered.length);
  ordered.forEach((matrix, i) => w.setInt32(table + 4 + i * 4, matrix.bone ? of(bones, matrix.bone) : -1));

  // name, id: where a piece keeps its name and its number.
  const named = (part, i, id, name = 8) => { const o = at.get(part); w.setInt32(o + 4, -o); w.setInt32(o + name, names.at(part.name) - o); w.setUint32(o + id, i); return o; };
  model.bones.forEach((bone, i) => {
    const o = named(bone, i, 0x0C);
    w.setInt32(o + 0x10, bone.matrix ? of(matrices, bone.matrix) : -1);
    for (const [key, field] of Object.entries(LINKS)) w.setInt32(o + field, bone[key] ? at.get(bone[key]) - o : 0);
  });
  for (const kind of ARRAYS) model[kind].forEach((array, i) => named(array, i, 0x10, 0x0C));
  model.shaders.forEach((shader, i) => { const o = at.get(shader); w.setInt32(o + 4, -o); w.setUint32(o + 8, i); });
  model.materials.forEach((material, i) => { const o = named(material, i, 0x0C); w.setInt32(o + 0x28, at.get(material.shader) - o); });
  model.objects.forEach((object, i) => {
    const o = named(object, i, 0x3C, 0x38);
    w.setInt32(o + 8, object.matrix ? of(matrices, object.matrix) : -1);
    for (const { field, kind, array } of object.arrays) w.setInt16(o + field, model[kind].indexOf(array));
    for (const { field, matrix } of object.matrixUses) w.setUint16(o + field, of(matrices, matrix));
  });
  for (const link of [...textures, ...palettes]) {
    const o = at.get(link);
    w.setUint32(o, link.uses.length);
    link.uses.forEach(({ material, layer }, i) => { const from = at.get(material); w.setInt32(o + 4 + i * 8, from - o); w.setInt32(o + 8 + i * 8, from + layer.at - o); });
  }
  names.write(out);
  return out;
}

// The matrix that places a bone, as the file keeps it.
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** Adds a bone that does nothing above the given ones (which hang from the same one), to move them all with
 * what they carry: the animation of a skeleton writes its own bones again every frame. */
export function addBoneAbove(model, tops, name) {
  const first = model.bones.find((bone) => tops.includes(bone)), parent = first.parent;
  if (tops.some((bone) => bone.parent !== parent)) throw new Error('These bones do not hang from the same one');
  const bytesOf = new Uint8Array(0xD0), w = viewOf(bytesOf), from = parent && viewOf(parent.bytes);
  w.setUint32(0, 0xD0);
  // Moved, turned and scaled by nothing, the same scale on every axis, with a matrix, shown.
  w.setUint32(0x14, 0x31F);
  for (let i = 0; i < 3; i++) w.setFloat32(0x20 + i * 4, 1);
  for (let i = 0; i < 12; i++) { w.setFloat32(0x70 + i * 4, from ? from.getFloat32(0x70 + i * 4) : IDENTITY[i]); w.setFloat32(0xA0 + i * 4, from ? from.getFloat32(0xA0 + i * 4) : IDENTITY[i]); }
  const bone = { name, bytes: bytesOf, phase: first.phase, names: [], pointers: [], parent, matrix: { bone: null } };
  bone.matrix.bone = bone;
  // The others that hang from the same one keep their order, with the new one in the first one's place.
  const others = besides(first).filter((it) => it === first || !tops.includes(it)).map((it) => (it === first ? bone : it));
  chain(parent, others); chain(bone, model.bones.filter((it) => tops.includes(it)));
  // The game works out the bones in order: this one comes before those it carries.
  model.bones.splice(model.bones.indexOf(first), 0, bone);
  model.matrices.push(bone.matrix);
  const place = Math.min(...model.tree.flatMap((it, i) => (it.bone && tops.includes(it.bone) ? [i] : [])));
  if (!Number.isFinite(place)) throw new Error('The skeleton of this model cannot be read');
  const above = model.tree[place].parent;
  for (const it of model.tree) if (it.bone && tops.includes(it.bone)) it.parent = bone.matrix;
  model.tree.splice(place, 0, { bone, parent: above });
  return bone;
}
// The bones linked beside one, and itself.
function besides(bone) {
  let first = bone;
  while (first.previous) first = first.previous;
  const list = [];
  for (let it = first; it; it = it.next) list.push(it);
  return list;
}
function chain(parent, list) {
  if (parent) parent.child = list[0] || null;
  list.forEach((bone, i) => { bone.parent = parent; bone.previous = list[i - 1] || null; bone.next = list[i + 1] || null; });
}

// Whether a bone leaves things where they are.
function still(bone) { const w = viewOf(bone.bytes); return IDENTITY.every((value, i) => Math.abs(w.getFloat32(0x70 + i * 4) - value) < 1e-6); }

/** Puts everything of `added` into `model`. Names already taken get a number, both in lower and upper case. */
export function mergeModels(model, added) {
  for (const key of ['bones', 'materials', 'objects', ...ARRAYS]) {
    const taken = new Set(model[key].map((item) => item.name.toLowerCase()));
    for (const item of added[key]) {
      const stem = item.name;
      for (let n = 2; taken.has(item.name.toLowerCase()); n++) item.name = `${stem}_${n}`;
      taken.add(item.name.toLowerCase());
    }
  }
  const a = viewOf(model.info.bytes), b = viewOf(added.info.bytes);
  // Vertices and faces; what the matrices are needed for; the box around it all.
  for (const field of [0x10, 0x14]) a.setUint32(field, a.getUint32(field) + b.getUint32(field));
  for (const field of [0x20, 0x21]) a.setUint8(field, a.getUint8(field) | b.getUint8(field));
  for (let i = 0; i < 3; i++) {
    a.setFloat32(0x28 + i * 4, Math.min(a.getFloat32(0x28 + i * 4), b.getFloat32(0x28 + i * 4)));
    a.setFloat32(0x34 + i * 4, Math.max(a.getFloat32(0x34 + i * 4), b.getFloat32(0x34 + i * 4)));
  }
  // The first bones of the added model start from where the whole track is. When the bone that writes its place there
  // moves it, they are worked out before that bone.
  const first = model.tree.findIndex((it) => it.bone && it.bone.matrix === model.matrices[0]);
  if (first >= 0 && !still(model.tree[first].bone)) {
    model.tree.splice(first, 0, ...added.tree.filter((it) => it.bone && !it.bone.parent));
    added.tree = added.tree.filter((it) => !it.bone || it.bone.parent);
  }
  for (const key of ['bones', 'matrices', 'tree', 'mix', 'materials', 'shaders', 'objects', ...ARRAYS]) for (const item of added[key]) model[key].push(item);
  for (const [list, draws] of Object.entries(added.draws)) model.draws[list] = [...model.draws[list] || [], ...draws];
  return model;
}

/** Leaves out the mixes of matrices that no face uses: those of a model deleted earlier are still in the file. */
export function dropUnusedMixes(model) {
  const used = new Set(model.objects.flatMap((object) => [object.matrix, ...object.matrixUses.map((use) => use.matrix)]));
  for (const mix of model.mix) for (const term of mix.terms || []) if (used.has(mix.matrix)) used.add(term.matrix);
  const kept = (matrix) => matrix.bone || matrix === model.matrices[0] || used.has(matrix);
  model.mix = model.mix.filter((mix) => kept(mix.matrix));
  model.matrices = model.matrices.filter(kept);
  return model;
}

/** Textures or palettes of a BRRES, each as a resource of its own: { folder, name, data } for changeBRRESResources.
 * wanted: the names to take, all of them without it. */
export function copyImages(brres, folder, wanted) {
  const data = upgradeBRRES(brres), v = viewOf(data), field = folder === 'Textures(NW4R)' ? 0x30 : 0x20;
  return entries(data, v, v.getUint16(0x0C) + 8).filter((it) => it.name === folder).flatMap((it) => entries(data, v, it.at)).filter((it) => !wanted || wanted(it.name)).map(({ name, at }) => {
    const size = v.getUint32(at + 4), text = bytes(name), out = new Uint8Array(aligned(size + 4 + text.length + 1, 32)), w = viewOf(out);
    out.set(data.subarray(at, at + size));
    w.setInt32(0x0C, 0); w.setInt32(0x14, size + 4); w.setInt32(field, 0); w.setInt32(field + 4, 0);
    w.setUint32(size, text.length); out.set(text, size + 4);
    return { folder, name, data: out };
  });
}
