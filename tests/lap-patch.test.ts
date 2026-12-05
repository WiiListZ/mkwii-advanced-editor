import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PATCHED, lapPatchState, setLapPatch } from "../web/js/editor/lap-patch.js";

test("the patched GetLapCount keeps the function's size and its relocated instructions", () => {
  expect(PATCHED.length).toBe(13);
  // lis r5 / lwz r5,(r5): the instructions whose low halves the game fills in.
  expect(PATCHED[0]).toBe(0x3ca00000);
  expect(PATCHED[2]).toBe(0x80a50000);
  expect(PATCHED.slice(5, 8)).toEqual([0x80a5003c, 0x80a50008, 0x88850008]);
  expect(PATCHED.at(-1)).toBe(0x4e800020);
});

const rel = process.env.MKWII_GAME_DIR && join(process.env.MKWII_GAME_DIR, "rel", "StaticR.rel");
// The game folder's file may carry the patch already: the tests start from the original.
const asOriginal = (data: Uint8Array) => lapPatchState(data) === "patched" ? setLapPatch(data, false) : data;
test.skipIf(!rel || !existsSync(rel))("the game's StaticR.rel is patched and put back exactly", () => {
  const original = asOriginal(new Uint8Array(readFileSync(rel!)));
  if (lapPatchState(original) === "unknown") return; // another region
  expect(lapPatchState(original)).toBe("original");
  const patched = setLapPatch(original, true);
  expect(patched.length).toBe(original.length);
  expect(lapPatchState(patched)).toBe("patched");
  // Only the 13 words and the two relocation addends differ.
  let changed = 0; for (let i = 0; i < original.length; i++) if (original[i] !== patched[i]) changed++;
  expect(changed).toBeLessThanOrEqual(13 * 4 + 2 * 4);
  expect(setLapPatch(patched, true)).toBe(patched);
  const back = setLapPatch(patched, false);
  expect(Buffer.from(back).equals(Buffer.from(original))).toBe(true);
  // Another file is refused.
  const other = original.slice(); other[0x100] ^= 1;
  expect(lapPatchState(new Uint8Array(16))).toBe("unknown");
});

test.skipIf(!rel || !existsSync(rel))("the Riivolution pieces are the patch's bytes at the patch's places", async () => {
  const { LAP_PATCH_PARTS, lapPatchOffsets } = await import("../web/js/editor/lap-patch.js");
  const original = asOriginal(new Uint8Array(readFileSync(rel!)));
  if (lapPatchState(original) === "unknown") return;
  expect(LAP_PATCH_PARTS.map((p: any) => p.offset)).toEqual(lapPatchOffsets(original));
  // Writing the pieces into the original gives the patched file.
  const pieced = original.slice();
  for (const p of LAP_PATCH_PARTS) pieced.set(p.bytes, p.offset);
  expect(Buffer.from(pieced).equals(Buffer.from(setLapPatch(original, true)))).toBe(true);
});

test("a mod with the laps pieces must be for one region alone", async () => {
  const { checkRiivolution, newRiivolutionMod } = await import("../web/js/formats/riivolution.js");
  const { LAP_PATCH_PARTS, lapPatchItems } = await import("../web/js/editor/lap-patch.js");
  const mod = newRiivolutionMod("Laps");
  mod.patches[0].items.push(...lapPatchItems(LAP_PATCH_PARTS.map((p: any) => ({ ...p, path: "x" }))));
  const laps = () => checkRiivolution(mod).filter((p: string) => /laps patch/.test(p)).length;
  expect(laps()).toBe(1);
  mod.regions = ["P"];
  expect(laps()).toBe(0);
  mod.regions = ["P", "E"];
  expect(laps()).toBe(1);
});

test.skipIf(!rel || !existsSync(rel))("the region is told from the file, and its pieces computed from it", async () => {
  const { lapPatchRegion, lapPatchParts, LAP_PATCH_PARTS } = await import("../web/js/editor/lap-patch.js");
  const original = asOriginal(new Uint8Array(readFileSync(rel!)));
  expect(lapPatchRegion(original)).toBe("P");
  const got = lapPatchParts(original)!;
  expect(got.region).toBe("P");
  expect(got.parts.map((p: any) => p.offset)).toEqual(LAP_PATCH_PARTS.map((p: any) => p.offset));
  expect(lapPatchRegion(new Uint8Array(64))).toBe("");
});
