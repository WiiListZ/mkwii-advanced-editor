import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { LAP_CODE, assemble, insertAsm, lapCode, lapCodeWords, ppc } from "../web/js/editor/game-codes.js";
import { lapPatchState, setLapPatch } from "../web/js/editor/lap-patch.js";

test("instructions encode as in the game's own code", () => {
  // Words read from StaticR.rel (PAL): GetLapCount and the stage-info reading of CourseMap.
  expect(ppc.li(3, 3)).toBe(0x38600003);
  expect(ppc.lwz(0, 0xb90, 4)).toBe(0x80040b90);
  expect(ppc.rlwinmDot(0, 0, 0, 29, 29)).toBe(0x5400077b);
  expect(ppc.lbz(3, 0xb8d, 4)).toBe(0x88640b8d);
  expect(ppc.clrlwi(0, 0, 24)).toBe(0x5400063e);
  expect(ppc.cmplwi(0, 8)).toBe(0x28000008);
  expect(ppc.lwz(4, 0x3c, 5)).toBe(0x8085003c);
  expect(ppc.cmpwi(4, 0)).toBe(0x2c040000);
  expect(ppc.lhz(0, 4, 4)).toBe(0xa0040004);
  expect(ppc.lwz(3, 0, 4)).toBe(0x80640000);
  expect(ppc.beq(0x28)).toBe(0x41820028);
  expect(ppc.b(0x10)).toBe(0x48000010);
  expect(ppc.addi(0, 3, -1)).toBe(0x3803ffff);
  // Branches to labels, forwards.
  expect(assemble([{ beq: "x" }, ppc.li(3, 1), { label: "x" }, ppc.blr()])).toEqual([0x41820008, 0x38600001, 0x4e800020]);
});

test("the laps code is a C2 code at GetLapCount, for PAL only", () => {
  const lines = lapCode("RMCP01")!;
  expect(lines[0]).toMatch(/^C25336A4 [0-9A-F]{8}$/);
  expect(lines.length - 1).toBe(parseInt(lines[0].split(" ")[1], 16));
  expect(lines.at(-1)!.endsWith("00000000")).toBe(true);
  const words = lapCodeWords(LAP_CODE.regions.RMCP);
  // RaceConfig and CourseMap, as the game reaches them (lis 0x809C, then the low half).
  expect(words.slice(0, 2)).toEqual([0x3c80809c, 0x8084d728]);
  expect(words).toContain(0x8084d6e8);
  // It ends returning: the laps kept to 1-9, or 3.
  expect(words.slice(-2)).toEqual([0x38600003, 0x4e800020]);
  expect(lapCode("RMCE01")![0]).toBe("C252EB5C 0000000E");
  expect(lapCode("SB4E01")).toBeNull();
  expect(insertAsm(0x80001234, [1, 2])).toEqual(["C2001234 00000002", "00000001 00000002", "60000000 00000000"]);
});

const rel = process.env.MKWII_GAME_DIR && join(process.env.MKWII_GAME_DIR, "rel", "StaticR.rel");
test.skipIf(!rel || !existsSync(rel) || !existsSync(join(process.env.MKWII_GAME_DIR!, "..", "sys", "boot.bin"))
  || new TextDecoder().decode(readFileSync(join(process.env.MKWII_GAME_DIR!, "..", "sys", "boot.bin")).subarray(0, 4)) !== "RMCP")("the hooked instruction is GetLapCount's, in the PAL game", () => {
  // The game folder's file may carry the editor's laps patch: the test reads the original.
  const read = new Uint8Array(readFileSync(rel!)), d = lapPatchState(read) === "patched" ? setLapPatch(read, false) : read, v = new DataView(d.buffer);
  const text = v.getUint32(v.getUint32(0x10) + 8) & ~1;
  const at = text + (LAP_CODE.regions.RMCP.getLapCount - 0x805103b4);
  // li r3,3 then the RaceConfig flags, as described.
  expect(v.getUint32(at + 4)).toBe(0x38600003);
  expect(v.getUint32(at + 12)).toBe(0x80040b90);
  expect(v.getUint32(at + 0x30)).toBe(0x4e800020);
});
