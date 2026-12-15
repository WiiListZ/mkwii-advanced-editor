// The track's course data (KMP) and collision (KCL) as readable JSON, as RiiStudio exports them, so
// they can be compared, changed by scripts or kept in version control, and read back.

import { buildKMP, parseKMP } from './kmp.js';

const KMP_FORMAT = 'mkwii-kmp', KCL_FORMAT = 'mkwii-kcl';

// Bytes (sections the editor does not know) are written as hex strings; numbers JSON cannot hold
// (-0, which Nintendo's files use, NaN and infinities) as { $number: "-0" }.
const SPECIAL = { '-0': -0, NaN: NaN, Infinity: Infinity, '-Infinity': -Infinity };
const replacer = (key, value) => {
  if (key === 'uid') return undefined;
  if (typeof value === 'number' && (Object.is(value, -0) || !Number.isFinite(value))) return { $number: Object.is(value, -0) ? '-0' : String(value) };
  if (value instanceof Uint8Array) return { $bytes: Array.from(value, (b) => b.toString(16).padStart(2, '0')).join('') };
  return value;
};
const reviver = (_key, value) => {
  if (value && typeof value === 'object' && typeof value.$bytes === 'string') {
    if (!/^([0-9a-f]{2})*$/i.test(value.$bytes)) throw new Error('Invalid byte string');
    return Uint8Array.from(value.$bytes.match(/../g) || [], (h) => parseInt(h, 16));
  }
  if (value && typeof value === 'object' && typeof value.$number === 'string') {
    if (!(value.$number in SPECIAL)) throw new Error('Invalid number');
    return SPECIAL[value.$number];
  }
  return value;
};

export function kmpToJSON(kmp) {
  return JSON.stringify({ format: KMP_FORMAT, version: 1, kmp }, replacer, 2);
}

// Read back through the binary form: the result is checked the same way as a .kmp file and every
// element gets a new identity in the editor.
export function kmpFromJSON(text) {
  const json = JSON.parse(text, reviver);
  if (json?.format !== KMP_FORMAT || !json.kmp || typeof json.kmp !== 'object') throw new Error('This is not a KMP exported as JSON');
  let bytes;
  try { bytes = buildKMP(json.kmp); } catch (e) { throw new Error(`The KMP in this file is not complete: ${e.message}`); }
  return parseKMP(bytes);
}

// One entry per triangle: its three corners and its flag (type, variant and the rest, as in the file).
export function kclToJSON(kcl) {
  const triangles = [];
  for (let t = 0; t < kcl.count; t++) {
    if (kcl.valid && !kcl.valid[t]) continue;
    const v = Array.from(kcl.verts.subarray(t * 9, t * 9 + 9), (n) => Math.round(n * 1000) / 1000);
    triangles.push({ flag: kcl.flags[t], type: kcl.flags[t] & 0x1F, a: v.slice(0, 3), b: v.slice(3, 6), c: v.slice(6, 9) });
  }
  return JSON.stringify({ format: KCL_FORMAT, version: 1, triangles }, null, 1);
}

// { verts, flags } ready for buildKCL.
export function kclFromJSON(text) {
  const json = JSON.parse(text);
  if (json?.format !== KCL_FORMAT || !Array.isArray(json.triangles)) throw new Error('This is not collision exported as JSON');
  const n = json.triangles.length, verts = new Float32Array(n * 9), flags = new Uint16Array(n);
  json.triangles.forEach((t, i) => {
    const corners = [t?.a, t?.b, t?.c];
    if (!corners.every((p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite))) throw new Error(`Triangle ${i} needs three corners of three numbers`);
    if (!Number.isInteger(t.flag) || t.flag < 0 || t.flag > 0xFFFF) throw new Error(`Triangle ${i} has an invalid flag`);
    verts.set(corners.flat(), i * 9);
    flags[i] = t.flag;
  });
  return { verts, flags };
}
