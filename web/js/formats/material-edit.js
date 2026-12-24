// Changes MDL0 material settings in place. Every value lives in a fixed-size field or a register
// write of the material's display lists, so nothing in the file moves. Values come back through
// parseBRRES, which reads the same registers to draw the material.

import { parseBRRES } from './brres.js';

const BLEND = 0x41, ZMODE = 0x40, DSTALPHA = 0x42, ALPHA = 0xF3, MASK = 0xFE;

// Every BP write of a material's display lists, with where its 24-bit value is stored.
function bpWrites(data, material, version) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), o = material.offset;
  const lists = [];
  const dl = view.getInt32(o + (version >= 10 ? 0x3C : 0x38)), shader = view.getInt32(o + 0x28);
  if (dl) lists.push([o + dl, o + dl + 0x180]);
  if (shader) {
    const size = view.getUint32(o + shader);
    if (size >= 0x20 && size <= 0x1000) lists.push([o + shader + 0x20, o + shader + size]);
  }
  const writes = [];
  for (const [start, end] of lists) {
    let p = start, mask = 0xFFFFFF;
    while (p < end) {
      const op = data[p];
      if (op === 0) { p++; continue; }
      if (op === 0x61) {
        if (p + 5 > end) break;
        const reg = data[p + 1], value = (data[p + 2] << 16) | (data[p + 3] << 8) | data[p + 4];
        if (reg === MASK) mask = value;
        else { writes.push({ reg, at: p + 2, value, mask }); mask = 0xFFFFFF; }
        p += 5;
      } else if (op === 0x10) {
        if (p + 5 > end) break;
        p += 5 + (view.getUint16(p + 1) + 1) * 4;
      } else if (op === 0x08) p += 6;
      else break;
    }
  }
  return writes;
}

function setBits(data, writes, reg, shift, count, value, filter = () => true) {
  const list = writes.filter((w) => w.reg === reg && filter(w));
  if (!list.length) throw new Error(`This material does not store register 0x${reg.toString(16)}`);
  const field = ((1 << count) - 1) << shift;
  for (const write of list) {
    if ((write.mask & field) !== field) continue;
    write.value = (write.value & ~field) | ((value << shift) & field);
    data[write.at] = (write.value >> 16) & 255; data[write.at + 1] = (write.value >> 8) & 255; data[write.at + 2] = write.value & 255;
  }
}

const isKonst = (w) => !!(w.value & 0x800000);

function setColorRegister(data, writes, index, rgba, konst) {
  const filter = (w) => isKonst(w) === konst;
  const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const [r, g, b, a] = rgba.map(clampByte);
  if (!writes.some((w) => w.reg === 0xE0 + index * 2 && filter(w))) throw new Error(`This material does not store colour ${index}`);
  setBits(data, writes, 0xE0 + index * 2, 0, 11, r, filter);
  setBits(data, writes, 0xE0 + index * 2, 12, 11, a, filter);
  setBits(data, writes, 0xE1 + index * 2, 0, 11, b, filter);
  setBits(data, writes, 0xE1 + index * 2, 12, 11, g, filter);
}

export const CULL_MODES = [[0, 'Both sides'], [2, 'Front only'], [1, 'Back only'], [3, 'Hidden']];
export const COMPARE = [[0, 'Never'], [1, 'Less'], [2, 'Equal'], [3, 'Less or equal'], [4, 'Greater'], [5, 'Not equal'], [6, 'Greater or equal'], [7, 'Always']];
export const ALPHA_OPS = [[0, 'And'], [1, 'Or'], [2, 'Xor'], [3, 'Xnor']];
export const WRAP_MODES = [[0, 'Clamp'], [1, 'Repeat'], [2, 'Mirror']];
export const MIN_FILTERS = [[0, 'Nearest'], [1, 'Linear'], [2, 'Nearest, nearest mipmap'], [3, 'Linear, nearest mipmap'], [4, 'Nearest, linear mipmap'], [5, 'Linear, linear mipmap']];
export const MAG_FILTERS = [[0, 'Nearest'], [1, 'Linear']];
export const ANISOTROPY = [[0, '1×'], [1, '2×'], [2, '4×']];
export const DIFFUSE_FUNCTIONS = [[0, 'None'], [1, 'Signed'], [2, 'Clamped']];
export const ATTENUATION = [[0, 'None (directional)'], [1, 'Specular'], [3, 'Spotlight']];
export const BLEND_FACTORS = [[0, 'Zero'], [1, 'One'], [2, 'Source colour'], [3, 'Inverse source colour'], [4, 'Source alpha'], [5, 'Inverse source alpha'], [6, 'Target alpha'], [7, 'Inverse target alpha']];

const chanBase = (o, version) => o + (version >= 10 ? 0x1A8 : 0x1A4) + 8 + 8 * 20 + 8 * 52;

// patch: cull, translucent, blend { enabled, src, dst }, alpha { ref, comp, ref1, comp1, op },
// depthWrite, depthTest, depthFunc, earlyZ, dstAlpha { enabled, value },
// color: [{ index, rgba, konst }], channel: [{ index, rgba, ambient, color, alpha }] (color/alpha:
// the light channel's control { enabled, matSrc, ambSrc, diffuse, attn, lights }),
// layer: [{ index, wrapS, wrapT, minFilter, magFilter, lodBias, anisotropy, biasClamp, edgeLod }],
// srt: [{ index, scale: [x, y], rot, trans: [x, y] }].
export function setBRRESMaterial(data, modelName, materialName, patch) {
  const out = data.slice(), view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const model = parseBRRES(data).models.find((m) => m.name === modelName);
  const material = model?.materials.find((m) => m.name === materialName);
  if (!material) throw new Error(`Material ${materialName} not found`);
  const writes = bpWrites(out, material, model.version);
  if (patch.cull !== undefined) {
    if (![0, 1, 2, 3].includes(patch.cull)) throw new Error('Invalid culling');
    view.setUint32(material.offset + 0x18, patch.cull);
  }
  if (patch.translucent !== undefined) {
    const flags = view.getUint32(material.offset + 0x10);
    view.setUint32(material.offset + 0x10, patch.translucent ? (flags | 0x80000000) >>> 0 : (flags & 0x7FFFFFFF) >>> 0);
  }
  if (patch.blend) {
    if (patch.blend.enabled !== undefined) setBits(out, writes, BLEND, 0, 1, patch.blend.enabled ? 1 : 0);
    if (patch.blend.dst !== undefined) setBits(out, writes, BLEND, 5, 3, patch.blend.dst);
    if (patch.blend.src !== undefined) setBits(out, writes, BLEND, 8, 3, patch.blend.src);
  }
  if (patch.alpha) {
    if (patch.alpha.ref !== undefined) setBits(out, writes, ALPHA, 0, 8, Math.max(0, Math.min(255, Math.round(patch.alpha.ref))));
    if (patch.alpha.comp !== undefined) setBits(out, writes, ALPHA, 16, 3, patch.alpha.comp);
    if (patch.alpha.ref1 !== undefined) setBits(out, writes, ALPHA, 8, 8, Math.max(0, Math.min(255, Math.round(patch.alpha.ref1))));
    if (patch.alpha.comp1 !== undefined) setBits(out, writes, ALPHA, 19, 3, patch.alpha.comp1);
    if (patch.alpha.op !== undefined) setBits(out, writes, ALPHA, 22, 2, patch.alpha.op);
  }
  if (patch.depthFunc !== undefined) setBits(out, writes, ZMODE, 1, 3, patch.depthFunc);
  // Depth before texturing is faster, but pixels the alpha test throws away then still hide what is behind.
  if (patch.earlyZ !== undefined) out[material.offset + 0x1C] = patch.earlyZ ? 1 : 0;
  if (patch.dstAlpha) {
    if (patch.dstAlpha.enabled !== undefined) setBits(out, writes, DSTALPHA, 8, 1, patch.dstAlpha.enabled ? 1 : 0);
    if (patch.dstAlpha.value !== undefined) setBits(out, writes, DSTALPHA, 0, 8, Math.max(0, Math.min(255, Math.round(patch.dstAlpha.value))));
  }
  const layers = view.getUint32(material.offset + 0x2C), layerBase = material.offset + view.getInt32(material.offset + 0x30);
  const oneOf = (v, list) => { if (!list.some(([id]) => id === v)) throw new Error('Invalid texture setting'); return v; };
  for (const l of patch.layer || []) {
    if (!(l.index >= 0 && l.index < layers)) throw new Error(`The material has no texture ${l.index}`);
    const at = layerBase + l.index * 0x34;
    if (l.wrapS !== undefined) view.setUint32(at + 0x18, oneOf(l.wrapS, WRAP_MODES));
    if (l.wrapT !== undefined) view.setUint32(at + 0x1C, oneOf(l.wrapT, WRAP_MODES));
    if (l.minFilter !== undefined) view.setUint32(at + 0x20, oneOf(l.minFilter, MIN_FILTERS));
    if (l.magFilter !== undefined) view.setUint32(at + 0x24, oneOf(l.magFilter, MAG_FILTERS));
    if (l.lodBias !== undefined) { if (!Number.isFinite(l.lodBias)) throw new Error('Invalid LOD bias'); view.setFloat32(at + 0x28, l.lodBias); }
    if (l.anisotropy !== undefined) view.setUint32(at + 0x2C, oneOf(l.anisotropy, ANISOTROPY));
    if (l.biasClamp !== undefined) out[at + 0x30] = l.biasClamp ? 1 : 0;
    if (l.edgeLod !== undefined) out[at + 0x31] = l.edgeLod ? 1 : 0;
  }
  const srtBase = material.offset + (model.version >= 10 ? 0x1A8 : 0x1A4);
  for (const t of patch.srt || []) {
    if (!(t.index >= 0 && t.index < 8) || !material.srt[t.index]?.enabled) throw new Error(`Texture ${t.index} has no SRT to edit`);
    const at = srtBase + 8 + t.index * 20, cur = material.srt[t.index];
    const scale = t.scale ?? cur.scale, rot = t.rot ?? cur.rot, trans = t.trans ?? cur.trans;
    if (![...scale, rot, ...trans].every(Number.isFinite)) throw new Error('Invalid texture SRT');
    view.setFloat32(at, scale[0]); view.setFloat32(at + 4, scale[1]); view.setFloat32(at + 8, rot);
    view.setFloat32(at + 12, trans[0]); view.setFloat32(at + 16, trans[1]);
    // The flags say which parts are identity, so the game can skip them.
    const bits = 1 | (scale[0] === 1 && scale[1] === 1 ? 2 : 0) | (rot === 0 ? 4 : 0) | (trans[0] === 0 && trans[1] === 0 ? 8 : 0);
    const flags = view.getUint32(srtBase), shift = t.index * 4;
    view.setUint32(srtBase, ((flags & ~(15 << shift)) | (bits << shift)) >>> 0);
  }
  if (patch.depthWrite !== undefined) setBits(out, writes, ZMODE, 4, 1, patch.depthWrite ? 1 : 0);
  if (patch.depthTest !== undefined) setBits(out, writes, ZMODE, 0, 1, patch.depthTest ? 1 : 0);
  for (const { index, rgba, konst = false } of patch.color || []) setColorRegister(out, writes, index, rgba, konst);
  const chans = out[material.offset + 0x15];
  for (const { index, rgba, ambient, color, alpha } of patch.channel || []) {
    if (!(index >= 0 && index < Math.min(2, chans || 2))) throw new Error(`The material has no light channel ${index}`);
    const base = chanBase(material.offset, model.version) + index * 0x14;
    const bytes = (at, list) => list.forEach((value, c) => { out[at + c] = Math.max(0, Math.min(255, Math.round(value))); });
    if (rgba) bytes(base + 4, rgba);
    if (ambient) bytes(base + 8, ambient);
    for (const [ctrl, at] of [[color, base + 12], [alpha, base + 16]]) {
      if (!ctrl) continue;
      let v = view.getUint32(at);
      const put = (shift, count, value) => { if (value === undefined) return; const mask = ((1 << count) - 1) << shift; v = (v & ~mask) | ((value << shift) & mask); };
      put(0, 1, ctrl.matSrc); put(1, 1, ctrl.enabled === undefined ? undefined : ctrl.enabled ? 1 : 0); put(6, 1, ctrl.ambSrc);
      put(7, 2, ctrl.diffuse); put(9, 2, ctrl.attn);
      if (ctrl.lights !== undefined) { put(2, 4, ctrl.lights & 15); put(11, 4, (ctrl.lights >> 4) & 15); }
      view.setUint32(at, v >>> 0);
    }
  }
  return out;
}

// The patch that gives material `dst` the drawing settings of `src` (both as parseBRRES reads them):
// faces, transparency, alpha and depth tests, colours, lighting and the samplers of the textures both
// have. Textures and TEV stages are left alone.
export function materialSettingsPatch(src, dst) {
  const g = src.gx, mine = dst.gx, byte = (v) => Math.round(v * 255);
  if (!g || !mine) throw new Error('The settings of these materials could not be read');
  return {
    cull: src.cull, translucent: src.xlu, earlyZ: src.earlyZ,
    blend: { enabled: g.blend.enabled, src: g.blend.src, dst: g.blend.dst },
    alpha: { ref: byte(g.alphaTest.ref0), comp: g.alphaTest.comp0, ref1: byte(g.alphaTest.ref1), comp1: g.alphaTest.comp1, op: g.alphaTest.op },
    depthTest: g.zmode.test, depthWrite: g.zmode.write, depthFunc: g.zmode.func,
    ...(g.dstAlpha && mine.dstAlpha ? { dstAlpha: g.dstAlpha } : {}),
    color: [1, 2, 3].map((index) => ({ index, rgba: g.regs[index].map(byte) })).concat([0, 1, 2, 3].map((index) => ({ index, rgba: g.konst[index].map(byte), konst: true }))),
    channel: mine.chans.slice(0, g.chans.length).map((_, index) => ({ index, rgba: g.chans[index].matColor.map(byte), ambient: g.chans[index].ambColor.map(byte), color: g.chans[index].color, alpha: g.chans[index].alpha })),
    layer: dst.layers.slice(0, src.layers.length).map((_, index) => { const l = src.layers[index]; return { index, wrapS: l.wrapS, wrapT: l.wrapT, minFilter: l.minFilter, magFilter: l.magFilter, lodBias: l.lodBias, anisotropy: l.anisotropy, biasClamp: l.biasClamp, edgeLod: l.edgeLod }; }),
  };
}

// ---- TEV stages ------------------------------------------------------------------------------
// An MDL0 shader is 0x200 bytes: a 0x20 header (stage count at 0x0C), the swap tables and the
// indirect order, then eight blocks of 0x30 bytes from 0x80, one per pair of stages, with a slot
// for every register write (unused slots are zero, which the GPU skips). So stages can be changed,
// added (up to 16) or removed in place. Checked on every material of the game's tracks.
const SLOT = { mask: 0x00, ksel: 0x05, order: 0x0A, colorEven: 0x0F, colorOdd: 0x14, alphaEven: 0x19, alphaOdd: 0x1E, indEven: 0x23, indOdd: 0x28 };
const put = (out, at, reg, value) => { out[at] = 0x61; out[at + 1] = reg; out[at + 2] = (value >> 16) & 255; out[at + 3] = (value >> 8) & 255; out[at + 4] = value & 255; };
const clear = (out, at) => out.fill(0, at, at + 5);
const field = (value, max) => { if (!Number.isInteger(value) || value < 0 || value > max) throw new Error('Invalid TEV stage value'); return value; };
export const encodeTevColor = (c) => (field(c.d, 15) | field(c.c, 15) << 4 | field(c.b, 15) << 8 | field(c.a, 15) << 12 | field(c.bias, 3) << 16 | field(c.sub, 1) << 18 | field(c.clamp, 1) << 19 | field(c.scale, 3) << 20 | field(c.dest, 3) << 22) >>> 0;
export const encodeTevAlpha = (a) => (field(a.rswap, 3) | field(a.tswap, 3) << 2 | field(a.d, 7) << 4 | field(a.c, 7) << 7 | field(a.b, 7) << 10 | field(a.a, 7) << 13 | field(a.bias, 3) << 16 | field(a.sub, 1) << 18 | field(a.clamp, 1) << 19 | field(a.scale, 3) << 20 | field(a.dest, 3) << 22) >>> 0;
const encodeOrder = (s) => field(s.texMap, 7) | field(s.texCoord, 7) << 3 | (s.texEnabled ? 1 : 0) << 6 | field(s.channel, 7) << 7;

// The materials that use a material's shader: they all change with it.
export function materialsSharingShader(data, modelName, materialName) {
  const model = parseBRRES(data).models.find((m) => m.name === modelName);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const shaderOf = (m) => m.offset + view.getInt32(m.offset + 0x28);
  const material = model?.materials.find((m) => m.name === materialName);
  if (!material) return [];
  return model.materials.filter((m) => shaderOf(m) === shaderOf(material)).map((m) => m.name);
}

// stages: what parseGXMaterial gives (texMap, texCoord, texEnabled, channel, color, alpha, kcsel,
// kasel, indirect), 1 to 16 of them.
export function setBRRESTevStages(data, modelName, materialName, stages) {
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > 16) throw new Error('A material needs 1 to 16 TEV stages');
  const out = data.slice(), view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const model = parseBRRES(data).models.find((m) => m.name === modelName);
  const material = model?.materials.find((m) => m.name === materialName);
  if (!material) throw new Error(`Material ${materialName} not found`);
  const o = material.offset, shader = o + view.getInt32(o + 0x28);
  if (shader === o || view.getUint32(shader) !== 0x200) throw new Error('This material has no standard shader block to edit');
  for (let pair = 0; pair < 8; pair++) {
    const base = shader + 0x80 + pair * 0x30, even = stages[pair * 2], odd = stages[pair * 2 + 1];
    if (!even) { out.fill(0, base, base + 0x30); continue; }
    // The konst selections share their register with the swap tables (the mask keeps those bits).
    const old = (out[base + SLOT.ksel] === 0x61) ? (out[base + SLOT.ksel + 2] << 16) | (out[base + SLOT.ksel + 3] << 8) | out[base + SLOT.ksel + 4] : 0;
    const ksel = (old & 0xF) | field(even.kcsel, 31) << 4 | field(even.kasel, 31) << 9 | (odd ? field(odd.kcsel, 31) << 14 | field(odd.kasel, 31) << 19 : 0);
    put(out, base + SLOT.mask, 0xFE, 0xFFFFF0);
    put(out, base + SLOT.ksel, 0xF6 + pair, ksel >>> 0);
    // A pair without its second stage has it as 'none' (texture map and coordinate 7, channel 7), as Nintendo's files do.
    put(out, base + SLOT.order, 0x28 + pair, (encodeOrder(even) | (odd ? encodeOrder(odd) : 0x3BF) << 12) >>> 0);
    put(out, base + SLOT.colorEven, 0xC0 + pair * 4, encodeTevColor(even.color));
    put(out, base + SLOT.alphaEven, 0xC1 + pair * 4, encodeTevAlpha(even.alpha));
    put(out, base + SLOT.indEven, 0x10 + pair * 2, (even.indirect ?? 0) >>> 0);
    if (odd) {
      put(out, base + SLOT.colorOdd, 0xC2 + pair * 4, encodeTevColor(odd.color));
      put(out, base + SLOT.alphaOdd, 0xC3 + pair * 4, encodeTevAlpha(odd.alpha));
      put(out, base + SLOT.indOdd, 0x11 + pair * 2, (odd.indirect ?? 0) >>> 0);
    } else for (const slot of [SLOT.colorOdd, SLOT.alphaOdd, SLOT.indOdd]) clear(out, base + slot);
  }
  out[shader + 0x0C] = stages.length;
  // Every material using this shader draws with its stage count.
  for (const m of model.materials) if (m.offset + view.getInt32(m.offset + 0x28) === shader) out[m.offset + 0x16] = stages.length;
  return out;
}
