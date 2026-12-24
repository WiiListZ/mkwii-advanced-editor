import { describe, expect, test } from "bun:test";
import { grownSize } from "../web/js/editor/texture-size.js";
import { buildPrimitive, primitiveOBJ, primitiveUVs } from "../web/js/editor/primitives.js";

describe("a picture replacing a small texture", () => {
  test("the texture grows to a power of two close to the picture", () => {
    expect(grownSize(8, 8, 512, 512)).toEqual({ width: 512, height: 512 });
    expect(grownSize(8, 8, 300, 700)).toEqual({ width: 256, height: 512 });
    expect(grownSize(8, 8, 5000, 3000)).toEqual({ width: 1024, height: 1024 });
    // Never smaller than it was, and left alone when the picture fits.
    expect(grownSize(256, 64, 300, 100)).toEqual({ width: 256, height: 128 });
    expect(grownSize(256, 256, 200, 256)).toBe(null);
    expect(grownSize(256, 256, 270, 260)).toBe(null);
  });

  test("a shape has texture coordinates covering each side of a block once", () => {
    const tris = buildPrimitive({ shape: "box", width: 2000, height: 1000, depth: 3000 });
    const uvs = primitiveUVs(tris);
    expect(uvs.length).toBe(tris.length * 3);
    expect(uvs.every(([u, v]) => u >= -1e-9 && u <= 1 + 1e-9 && v >= -1e-9 && v <= 1 + 1e-9)).toBe(true);
    // Each triangle spans part of the picture (not one point), and the picture is used whole.
    for (let t = 0; t < tris.length; t++) {
      const [a, b, c] = uvs.slice(t * 3, t * 3 + 3);
      expect(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]))).toBeGreaterThan(1e-4);
    }
    expect(Math.min(...uvs.map((p) => p[0]))).toBeCloseTo(0, 6);
    expect(Math.max(...uvs.map((p) => p[1]))).toBeCloseTo(1, 6);
    const obj = primitiveOBJ(tris, "#ff0000");
    expect(obj.split("\n").filter((l) => l.startsWith("vt ")).length).toBe(tris.length * 3);
    expect(obj).toContain("f 1/1 2/2 3/3");
  });
});
