import { expect, test } from "bun:test";
import { buildKMP, emptyKMP, make } from "../web/js/formats/kmp.js";
import { buildKCL, parseKCL } from "../web/js/formats/kcl.js";
import { kclFromJSON, kclToJSON, kmpFromJSON, kmpToJSON } from "../web/js/formats/track-json.js";

test("KMP goes to JSON and back to the same bytes, negative zero included", () => {
  const kmp: any = emptyKMP();
  kmp.KTPT.push(make.KTPT([0, -0, 100], [0, 180, 0]));
  kmp.ENPT.push({ ...make.group([make.ENPT([1, 2, 3]), make.ENPT([4, 5, 6])]), prev: [0], next: [0] });
  kmp.GOBJ.push(make.GOBJ(0x65, [-0, 0, 0]));
  const text = kmpToJSON(kmp);
  expect(text).not.toContain('"uid"');
  expect(text).toContain('"$number": "-0"');
  expect(buildKMP(kmpFromJSON(text))).toEqual(buildKMP(kmp));
  expect(() => kmpFromJSON('{"format":"other"}')).toThrow("not a KMP");
});

test("collision goes to JSON and back", () => {
  const verts = Float32Array.from([0, 0, 0, 0, 0, 100, 100, 0, 0, 0, 0, 100, 100, 0, 100, 100, 0, 0]);
  const kcl = parseKCL(buildKCL(verts, Uint16Array.from([0x0000, 0x2C0C])));
  const back = kclFromJSON(kclToJSON(kcl));
  expect(Array.from(back.flags)).toEqual([0x0000, 0x2C0C]);
  for (let i = 0; i < verts.length; i++) expect(back.verts[i]).toBeCloseTo(kcl.verts[i], 2);
  expect(() => kclFromJSON('{"format":"mkwii-kcl","triangles":[{"flag":1,"a":[0,0],"b":[0,0,0],"c":[0,0,0]}]}')).toThrow("three corners");
});
