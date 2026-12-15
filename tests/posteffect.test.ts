import { expect, test } from "bun:test";
import { buildPostEffect, parsePostEffect, posteffectKind } from "../web/js/formats/posteffect.js";

const file = (magic: string, size: number) => {
  const data = new Uint8Array(size), view = new DataView(data.buffer);
  data.set([...magic].map((c) => c.charCodeAt(0)));
  view.setUint32(4, size);
  for (let i = 0x10; i < size; i++) data[i] = (i * 37) & 0x3F; // stand-in for fields nobody has named
  return data;
};

test("bloom fields are read and written at their places, the rest kept", () => {
  const data = file("PBLM", 0xA4), view = new DataView(data.buffer);
  view.setFloat32(0x10, 0.25); data.set([255, 128, 0, 200], 0x18); view.setFloat32(0x40, 3); data[0x81] = 2; view.setFloat32(0xA0, 0.5);
  const { kind, values } = parsePostEffect(data);
  expect(kind).toBe("PBLM");
  expect([values.thresholdAmount, values.compositeColor, values.blur1Radius, values.blur1NumPasses, values.bokehColorScale1]).toEqual([0.25, [255, 128, 0, 200], 3, 2, 0.5]);
  expect(buildPostEffect(data, values)).toEqual(data);
  const out = buildPostEffect(data, { blur0Radius: 4, compositeColor: [1, 2, 3, 4] });
  expect(parsePostEffect(out).values).toMatchObject({ blur0Radius: 4, compositeColor: [1, 2, 3, 4], thresholdAmount: 0.25 });
  expect(out.slice(0x28, 0x40)).toEqual(data.slice(0x28, 0x40));
});

test("depth of field fields round-trip and bad values are refused", () => {
  const data = file("PDOF", 0x50), view = new DataView(data.buffer);
  view.setFloat32(0x18, 8000); view.setFloat32(0x1C, 25000); data[0x14] = 1;
  const { values } = parsePostEffect(data);
  expect([values.focusCenter, values.focusRange, values.drawMode]).toEqual([8000, 25000, 1]);
  expect(buildPostEffect(data, values)).toEqual(data);
  expect(() => buildPostEffect(data, { blurAlpha0: 300 })).toThrow();
  expect(() => buildPostEffect(data, { focusCenter: NaN })).toThrow();
  expect(posteffectKind(file("PDOF", 0x40))).toBeNull();
  expect(posteffectKind(file("XXXX", 0x50))).toBeNull();
});
