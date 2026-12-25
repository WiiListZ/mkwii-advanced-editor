// The changes of the screen editor, on made-up layouts, controls and animations.
import { describe, expect, test } from "bun:test";
import { applyAnimation, applyControl, applyLayout, animatedFields, animationsOf, editedFiles, hasEdits, keyOfPane, NO_EDITS, paneKeys, paneValues, withEdit, withoutEdits, withPicture } from "../web/js/editor/screen-edits.js";
import { contains, controlsOf, movementIn, snapped } from "../web/js/editor/screen-pieces.js";
import { parseBRCTR, parseBRLAN, parseBRLYT, parseTPL, replaceTPL } from "../web/js/formats/brlyt.js";
import { decodeTexture } from "../web/js/formats/brres.js";
import { adjustColours, NO_ADJUSTMENT, turned } from "../web/js/editor/picture-adjust.js";

const text = (out: Uint8Array, at: number, value: string) => out.set(new TextEncoder().encode(value), at);
const u16 = (v: number) => [v >> 8, v & 255];

// A layout with a root and two pictures of the same name.
function layoutFile(x = 10) {
  const pane = (magic: string, name: string, px: number, extra = 0) => {
    const out = new Uint8Array(0x4c + extra), view = new DataView(out.buffer);
    text(out, 0, magic); view.setUint32(4, out.length);
    out[8] = 1; out[9] = 4; out[10] = 200; text(out, 12, name);
    view.setFloat32(0x24, px); view.setFloat32(0x3c, 1); view.setFloat32(0x40, 1); view.setFloat32(0x44, 40); view.setFloat32(0x48, 20);
    return out;
  };
  const mark = (magic: string) => { const out = new Uint8Array(8); text(out, 0, magic); out[7] = 8; return out; };
  const parts = [pane("pan1", "RootPane", 0), mark("pas1"), pane("pic1", "icon", x, 20), pane("pic1", "icon", x + 5, 20), mark("pae1")];
  const out = new Uint8Array(16 + parts.reduce((n, p) => n + p.length, 0));
  text(out, 0, "RLYT"); out.set([0, 16, ...u16(parts.length)], 12);
  let at = 16; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
// An animation of one value of one piece: two keys, with a slope.
function animationFile(name: string, type: string, target: number, values: number[]) {
  const out = new Uint8Array(16 + 24 + 28 + 12 + 12 + values.length * 12), view = new DataView(out.buffer);
  text(out, 0, "RLAN"); out.set([0, 16, 0, 1], 12);
  const o = 16, e = o + 24, g = e + 28, a = g + 12;
  text(out, o, "pai1"); view.setUint32(o + 4, out.length - 16); view.setUint16(o + 8, 10); view.setUint16(o + 14, 1); view.setUint32(o + 16, 20); view.setUint32(o + 20, 24);
  text(out, e, name); out[e + 20] = 1; view.setUint32(e + 24, 28);
  text(out, g, type); out[g + 4] = 1; view.setUint32(g + 8, 12);
  out[a + 1] = target; out[a + 2] = 2; view.setUint16(a + 4, values.length); view.setUint32(a + 8, 12);
  values.forEach((v, i) => { const q = a + 12 + i * 12; view.setFloat32(q, i * 10); view.setFloat32(q + 4, v); view.setFloat32(q + 8, 2); });
  return out;
}
function controlFile(standard = 100, wide = 150) {
  const out = new Uint8Array(0x14 + 4 + 0x3c + 16), view = new DataView(out.buffer), strings = 0x14 + 4 + 0x3c;
  text(out, 0, "bctr"); view.setUint16(0x0e, 0x14); view.setUint16(0x10, strings);
  view.setUint16(0x14, 4); view.setUint16(0x16, 1);
  const v = 0x18; view.setUint16(v, 5);
  [standard, 0, 0, 1, 1].forEach((n, i) => view.setFloat32(v + 12 + i * 4, n)); [wide, 0, 0, 2, 2].forEach((n, i) => view.setFloat32(v + 32 + i * 4, n));
  text(out, strings + 1, "lay"); text(out, strings + 5, "Place");
  return out;
}

describe("changes of the screen editor", () => {
  test("a value put back leaves no change", () => {
    const where = ["panes", "a/blyt/lay.brlyt", "icon", "x"];
    const once = withEdit(NO_EDITS, where, 10, 25), again = withEdit(once, where, 25, 30);
    expect(again.panes["a/blyt/lay.brlyt"].icon.x).toEqual([10, 30]);
    expect(hasEdits(withEdit(again, where, 30, 10))).toBe(false);
    expect(hasEdits(withoutEdits(again, ["panes", "a/blyt/lay.brlyt", "icon"]))).toBe(false);
    expect(withoutEdits(NO_EDITS, ["panes", "none", "icon"])).toEqual(NO_EDITS);
    expect(hasEdits(NO_EDITS)).toBe(false);
  });

  test("pieces of the same name are told apart, and only the one asked for changes", () => {
    const data = layoutFile(), layout = parseBRLYT(data), keys = paneKeys(layout);
    expect([...keys.keys()]).toEqual(["RootPane", "icon", "icon#2"]);
    expect(keyOfPane(layout, keys.get("icon#2"))).toBe("icon#2");
    const out = parseBRLYT(applyLayout(data, { "icon#2": { x: [15, 50], alpha: [200, 90], visible: [true, false] } })), after = paneKeys(out);
    expect(paneValues(after.get("icon")).x).toBe(10);
    expect(paneValues(after.get("icon#2"))).toMatchObject({ x: 50, alpha: 90, visible: false, w: 40 });
  });

  test("a copy with other measures is moved by as much and resized in proportion", () => {
    const other = layoutFile(200);
    const pane = paneKeys(parseBRLYT(applyLayout(other, { icon: { x: [10, 30], w: [20, 30] } }))).get("icon");
    expect(paneValues(pane)).toMatchObject({ x: 220, w: 60 });
  });

  test("animations go along with the piece", () => {
    const moved = parseBRLAN(applyAnimation(animationFile("icon", "RLPA", 0, [10, -40]), { icon: { x: [10, 30] } }));
    expect(moved.panes[0].tags[0].keys.map((k: any) => [k.value, k.slope])).toEqual([[30, 2], [-20, 2]]);
    const grown = parseBRLAN(applyAnimation(animationFile("icon", "RLPA", 6, [1, .5]), { icon: { sx: [1, 2] } }));
    expect(grown.panes[0].tags[0].keys.map((k: any) => [k.value, k.slope])).toEqual([[2, 4], [1, 4]]);
    const other = animationFile("else", "RLPA", 0, [1, 2]);
    expect(applyAnimation(other, { icon: { x: [10, 30] } })).toBe(other);
    expect([...animatedFields([parseBRLAN(animationFile("icon", "RLVC", 16, [0, 255]))], "icon")]).toEqual(["alpha"]);
  });

  test("the animations of a layout are not those of one whose name begins the same way", () => {
    const paths = ["a/blyt/menu.brlyt", "a/blyt/menu_top.brlyt", "a/anim/menu_in.brlan", "a/anim/menu_top_in.brlan", "b/anim/menu_in.brlan"];
    expect(animationsOf(paths, "a/blyt/menu.brlyt")).toEqual(["a/anim/menu_in.brlan"]);
    expect(animationsOf(paths, "a/blyt/menu_top.brlyt")).toEqual(["a/anim/menu_top_in.brlan"]);
  });

  test("a control keeps the place for the other television", () => {
    const [variant] = parseBRCTR(applyControl(controlFile(), { Place: { standard: { x: [100, 80] } } })).variants;
    expect([variant.name, variant.standard.x, variant.wide.x, variant.wide.sx]).toEqual(["Place", 80, 150, 2]);
  });

  test("only the files that change are given, with every copy of a picture", () => {
    const picture = new Uint8Array([1, 2, 3]), next = new Uint8Array([4, 5, 6]);
    const files = new Map([["a/ctrl/c.brctr", controlFile()], ["a/blyt/lay.brlyt", layoutFile()], ["a/anim/lay_in.brlan", animationFile("icon", "RLPA", 0, [10, 10])], ["a/timg/p.tpl", picture], ["b/timg/p.tpl", picture.slice()], ["b/timg/q.tpl", new Uint8Array([1, 2, 9])]]);
    let edits: any = withEdit(NO_EDITS, ["panes", "a/blyt/lay.brlyt", "icon", "x"], 10, 30);
    expect([...editedFiles(files, edits).keys()].sort()).toEqual(["a/anim/lay_in.brlan", "a/blyt/lay.brlyt"]);
    edits = withPicture(edits, "a/timg/p.tpl", picture, next);
    const out = editedFiles(files, edits);
    expect([out.get("a/timg/p.tpl"), out.get("b/timg/p.tpl"), out.has("b/timg/q.tpl")]).toEqual([next, next, false]);
    expect(hasEdits(withPicture(withPicture(NO_EDITS, "p", picture, next), "p", picture, null))).toBe(false);
    expect(editedFiles(new Map([["z", picture]]), edits).size).toBe(0);
  });
});

describe("pictures", () => {
  // An 8×8 picture of a format, with 16 colours (all black) when it has a palette.
  const tpl = (format: number, bytes: number, palette = false) => {
    const out = new Uint8Array(0x80 + bytes), view = new DataView(out.buffer);
    view.setUint32(0, 0x0020af30); view.setUint32(4, 1); view.setUint32(8, 12); view.setUint32(12, 20); if (palette) view.setUint32(16, 0x38);
    view.setUint16(20, 8); view.setUint16(22, 8); view.setUint32(24, format); view.setUint32(28, 0x80);
    if (palette) { view.setUint16(0x38, 16); view.setUint32(0x3c, 2); view.setUint32(0x40, 0x50); }
    return out;
  };
  const half = new Uint8Array(8 * 8 * 4); for (let i = 0; i < 64; i++) half.set(i % 8 < 4 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
  const pixelsOf = (data: Uint8Array) => { const [{ image, palette }] = parseTPL(data); return [...decodeTexture(image as any, palette as any)]; };
  test("a picture is written in its own format, with or without a palette", () => {
    for (const [format, bytes, palette] of [[5, 128, false], [6, 256, false], [8, 32, true], [9, 64, true]] as const) {
      const base = tpl(format, bytes, palette), out = replaceTPL(base, half);
      expect(out.length).toBe(base.length);
      expect(pixelsOf(out)).toEqual([...half]);
    }
    expect(() => replaceTPL(tpl(5, 128), new Uint8Array(4))).toThrow("8×8");
  });
  test("colours are changed, and mirroring twice gives the picture back", () => {
    expect([...adjustColours(half, NO_ADJUSTMENT)]).toEqual([...half]);
    const green = adjustColours(half, { ...NO_ADJUSTMENT, hue: 120 });
    expect(green[1]).toBeGreaterThan(green[0]);
    const grey = adjustColours(half, { ...NO_ADJUSTMENT, saturation: -100, opacity: -50 });
    expect([grey[0] === grey[1] && grey[1] === grey[2], grey[3]]).toEqual([true, 128]);
    expect([...turned(half, 8, 8, "mirror").slice(0, 4)]).toEqual([0, 0, 255, 255]);
    for (const how of ["mirror", "flip", "turn"]) expect([...turned(turned(half, 8, 8, how), 8, 8, how)]).toEqual([...half]);
  });
});

describe("pieces on the screen", () => {
  const matrix = { a: 2, b: 0, c: 0, d: -2, e: 100, f: 100 };
  test("a point is in a pane through its place and size", () => {
    const item = { pane: { origin: 4 }, size: [20, 10], matrix };
    expect([contains(item, 100, 100), contains(item, 119, 109), contains(item, 121, 100), contains(item, 100, 111)]).toEqual([true, true, false, false]);
  });
  test("a movement on the canvas is turned into the parent's units", () => {
    expect(movementIn(matrix, 10, 10)).toEqual([5, -5]);
    const turned = movementIn({ a: 0, b: -2, c: -2, d: 0 }, 0, 10);
    expect(turned[0]).toBeCloseTo(-5); expect(turned[1]).toBeCloseTo(0);
  });
  test("a control drawn twice is two on the screen", () => {
    const pane = {}, one = { path: "a", variant: "V" }, two = { path: "a", variant: "V" };
    expect(controlsOf([{ pane, control: one }, { pane, control: one }, { pane, control: two }, { pane, control: null }]).map((c: any) => [c.id, c.items.length])).toEqual([["a|V", 2], ["a|V|2", 1]]);
  });
  test("lines up with the middle and with the others, only when close", () => {
    const box = (l: number, r: number) => ({ l, r, t: 10, b: 20 });
    expect(snapped(box(96, 110), [], 200, 400, 7)).toMatchObject({ dx: -3, x: 100, dy: 0, y: null });
    expect(snapped(box(31, 41), [box(30, 60)], 400, 400, 7)).toMatchObject({ dx: -1, x: 30 });
  });
});
