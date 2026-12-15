import { expect, test } from "bun:test";
import { generatedCourseModel } from "./generated-model.ts";
import { parseBRRES } from "../web/js/formats/brres.js";
import { setBRRESMaterial } from "../web/js/formats/material-edit.js";

// Samplers, texture SRT, alpha and depth comparison and light channels, as RiiStudio edits them.
test.skipIf(process.platform !== "win32")("material settings are written in place and read back", async () => {
  const base = await generatedCourseModel();
  const model = parseBRRES(base).models[0], material = model.materials.find((m: any) => m.layers.length && m.srt[0].enabled) || model.materials[0];
  const edit = (patch: any) => {
    const out = setBRRESMaterial(base, model.name, material.name, patch);
    expect(out.length).toBe(base.length);
    return parseBRRES(out).models[0].materials.find((m: any) => m.name === material.name);
  };
  expect(setBRRESMaterial(base, model.name, material.name, {})).toEqual(base);

  const alpha = edit({ alpha: { ref: 100, comp: 6, ref1: 200, comp1: 1, op: 1 }, depthFunc: 1, earlyZ: false }).gx;
  expect([Math.round(alpha.alphaTest.ref0 * 255), alpha.alphaTest.comp0, Math.round(alpha.alphaTest.ref1 * 255), alpha.alphaTest.comp1, alpha.alphaTest.op]).toEqual([100, 6, 200, 1, 1]);
  expect(alpha.zmode.func).toBe(1);

  if (material.layers.length) {
    const layer = edit({ layer: [{ index: 0, wrapS: 2, wrapT: 0, minFilter: 1, magFilter: 0, lodBias: -1.5, anisotropy: 2, biasClamp: true, edgeLod: true }] }).layers[0];
    expect([layer.wrapS, layer.wrapT, layer.minFilter, layer.magFilter, layer.lodBias, layer.anisotropy, layer.biasClamp, layer.edgeLod]).toEqual([2, 0, 1, 0, -1.5, 2, true, true]);
    expect(() => setBRRESMaterial(base, model.name, material.name, { layer: [{ index: 0, wrapS: 9 }] })).toThrow();
  }
  if (material.srt[0].enabled) {
    const moved = edit({ srt: [{ index: 0, scale: [2, 0.5], rot: 45, trans: [0.25, 0] }] });
    expect(moved.srt[0]).toMatchObject({ scale: [2, 0.5], rot: 45, trans: [0.25, 0], enabled: true });
    // Back to identity: the same bytes as before (flags included).
    const again = setBRRESMaterial(setBRRESMaterial(base, model.name, material.name, { srt: [{ index: 0, scale: [2, 0.5], rot: 45, trans: [0.25, 0] }] }), model.name, material.name, { srt: [{ index: 0, ...material.srt[0] }] });
    expect(again).toEqual(base);
  }
  if (material.gx.chans.length) {
    const lit = edit({ channel: [{ index: 0, ambient: [10, 20, 30, 255], color: { enabled: true, matSrc: 1, diffuse: 2, attn: 1, lights: 0x81 } }] }).gx.chans[0];
    expect(lit.ambColor.map((v: number) => Math.round(v * 255))).toEqual([10, 20, 30, 255]);
    expect(lit.color).toMatchObject({ enabled: true, matSrc: 1, diffuse: 2, attn: 1, lights: 0x81 });
  }
  if (material.gx.dstAlpha) expect(edit({ dstAlpha: { enabled: true, value: 77 } }).gx.dstAlpha).toEqual({ enabled: true, value: 77 });
});

test.skipIf(process.platform !== "win32")("copying a material's settings onto itself changes nothing, onto another copies them", async () => {
  const { materialSettingsPatch } = await import("../web/js/formats/material-edit.js");
  const base = await generatedCourseModel();
  const model = parseBRRES(base).models[0], [a, b] = model.materials;
  expect(setBRRESMaterial(base, model.name, a.name, materialSettingsPatch(a, a))).toEqual(base);
  if (!b) return;
  const changed = setBRRESMaterial(base, model.name, a.name, { cull: 3, depthFunc: 2 });
  const src = parseBRRES(changed).models[0].materials[0];
  const out = parseBRRES(setBRRESMaterial(changed, model.name, b.name, materialSettingsPatch(src, b))).models[0].materials[1];
  expect([out.cull, out.gx.zmode.func]).toEqual([3, 2]);
});
