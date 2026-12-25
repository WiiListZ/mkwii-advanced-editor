// A BRRES with one triangle, laid out as BrawlCrate writes version 9: no fur, no user data.
export function oldBRRES() {
  const out = new Uint8Array(0x1000), v = new DataView(out.buffer), M = 0x80, strings = 0xD00;
  const put = (at: number, text: string) => out.set(new TextEncoder().encode(text), at), names = new Map<string, number>();
  let free = strings;
  const str = (text: string) => { if (!names.has(text)) { v.setUint32(free, text.length); put(free + 4, text); names.set(text, free + 4); free = (free + 4 + text.length + 4) & ~3; } return names.get(text)!; };
  const group = (at: number, name: string, target: number) => { v.setUint32(at, 40); v.setUint32(at + 4, 1); v.setInt32(at + 32, str(name) - at); v.setInt32(at + 36, target - at); };
  put(0, "bres"); v.setUint16(4, 0xFEFF); v.setUint32(8, out.length); v.setUint16(12, 0x10); v.setUint16(14, 2);
  put(0x10, "root"); v.setUint32(0x14, 0x70); group(0x18, "3DModels(NW4R)", 0x40); group(0x40, "course", M);
  put(M, "MDL0"); v.setUint32(M + 4, 0xC00); v.setUint32(M + 8, 9); v.setInt32(M + 12, -M);
  // Sections: definitions, bones, positions, -, -, -, materials, shaders, polygons, texture links, -.
  const at = { defs: 0x80, bones: 0xA8, pos: 0xD0, mats: 0xF8, tev: 0x120, objs: 0x148, links: 0x170 };
  const items = { defs: 0x1A0, bones: 0x1C0, pos: 0x2A0, mats: 0x300, tev: 0x900, objs: 0xB00, links: 0x198 };
  [["defs", 0], ["bones", 1], ["pos", 2], ["mats", 6], ["tev", 7], ["objs", 8], ["links", 9]].forEach(([k, i]: any) => v.setInt32(M + 0x10 + i * 4, (at as any)[k]));
  for (const [k, name] of Object.entries({ defs: "DrawOpa", bones: "TopN", pos: "points", mats: "paint", tev: "paint", objs: "polygon", links: "picture" })) group(M + (at as any)[k], name, M + (items as any)[k]);
  v.setInt32(M + 0x3C, str("course") - M);
  const info = M + 0x40; v.setUint32(info, 0x40); v.setInt32(info + 4, -0x40); v.setUint32(info + 16, 3); v.setUint32(info + 20, 1); v.setUint32(info + 0x1C, 1); v.setInt32(info + 0x24, 0x1B0 - 0x40);
  v.setUint32(M + 0x1B0, 1); // one matrix, of bone 0
  [0, 0, 0, 100, 0, 100].forEach((n, i) => v.setFloat32(info + 0x28 + i * 4, n));
  out.set([4, 0, 0, 0, 0, 0, 0, 0, 1], M + items.defs);
  const bone = M + items.bones; v.setUint32(bone, 0xD0); v.setInt32(bone + 4, -items.bones); v.setInt32(bone + 8, str("TopN") - bone); v.setUint32(bone + 0x14, 0x11F);
  for (const k of [0x20, 0x24, 0x28, 0x70, 0x84, 0x98, 0xA0, 0xB4, 0xC8]) v.setFloat32(bone + k, 1);
  const pos = M + items.pos; v.setUint32(pos, 0x60); v.setInt32(pos + 4, -items.pos); v.setUint32(pos + 8, 0x20); v.setInt32(pos + 12, str("points") - pos); v.setUint32(pos + 0x14, 1); v.setUint32(pos + 0x18, 4); out[pos + 0x1D] = 12; v.setUint16(pos + 0x1E, 3);
  [0, 0, 0, 100, 0, 0, 0, 0, 100].forEach((n, i) => v.setFloat32(pos + 0x20 + i * 4, n));
  const mat = M + items.mats; v.setUint32(mat, 0x5E0); v.setInt32(mat + 4, -items.mats); v.setInt32(mat + 8, str("paint") - mat); out[mat + 0x15] = 1; out[mat + 0x16] = 1; v.setUint32(mat + 0x18, 2);
  v.setInt32(mat + 0x28, items.tev - items.mats); v.setUint32(mat + 0x2C, 1); v.setInt32(mat + 0x30, 0x414); v.setInt32(mat + 0x38, 0x460);
  v.setUint32(mat + 0x1A4, 0xF); for (let i = 0; i < 8; i++) { v.setFloat32(mat + 0x1AC + i * 20, 2); v.setFloat32(mat + 0x1B0 + i * 20, 3); }
  v.setInt32(mat + 0x414, str("picture") - (mat + 0x414)); v.setUint32(mat + 0x414 + 0x18, 1); out.set([0x61, 0x41, 0, 0x34, 0xA0], mat + 0x460);
  const tev = M + items.tev; v.setUint32(tev, 0x200); v.setInt32(tev + 4, -items.tev); out[tev + 12] = 1;
  const obj = M + items.objs; v.setUint32(obj, 0x100); v.setInt32(obj + 4, -items.objs); v.setUint32(obj + 12, 2 << 9); v.setUint32(obj + 0x18, 0x20); v.setUint32(obj + 0x1C, 0x20); v.setInt32(obj + 0x20, 0x68);
  v.setUint32(obj + 0x24, 0x20); v.setUint32(obj + 0x28, 0x20); v.setInt32(obj + 0x2C, 0x9C); v.setInt32(obj + 0x38, str("polygon") - obj); v.setUint32(obj + 0x40, 3); v.setUint32(obj + 0x44, 1);
  for (let i = 0; i < 12; i++) v.setInt16(obj + 0x48 + i * 2, i ? -1 : 0);
  v.setInt32(obj + 0x60, 0x64); out.set([0x90, 0, 3, 0, 1, 2], obj + 0xC0);
  const link = M + items.links; v.setUint32(link, 0); // (no links: the texture is not in this file)
  return out;
}
