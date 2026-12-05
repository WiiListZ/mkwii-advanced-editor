import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listWaves, parseBRSAR, readWave, setWaveLoop } from "../web/js/formats/brsar.js";

const game = process.env.MKWII_GAME_DIR;
const path = game ? join(game, "sound", "revo_kart.brsar") : "";

test.skipIf(!path || !existsSync(path))("a bank sample's loop changes without touching its audio", () => {
  const archive = parseBRSAR(new Uint8Array(readFileSync(path)));
  const waves = listWaves(archive);
  const sample = waves.find((w: any) => w.kind === "Bank sample" && w.name.startsWith("BNK_ITEM_SE"))!;
  const before = readWave(archive, sample);
  const start = Math.floor(before.channels[0].length / 3);
  const looped = parseBRSAR(setWaveLoop(archive, sample, true, start));
  const after = readWave(looped, listWaves(looped).find((w: any) => w.key === sample.key));
  expect(after.loop).toBe(true);
  expect(after.loopStart).toBe(start);
  expect(after.channels.map((c: Int16Array) => [...c])).toEqual(before.channels.map((c: Int16Array) => [...c]));
  // Off again: it plays once.
  const once = parseBRSAR(setWaveLoop(looped, listWaves(looped).find((w: any) => w.key === sample.key), false));
  expect(readWave(once, listWaves(once).find((w: any) => w.key === sample.key)).loop).toBe(false);
  // The other waves are untouched.
  const other = waves.find((w: any) => w.kind === "Sound")!;
  expect([...readWave(looped, listWaves(looped).find((w: any) => w.key === other.key)).channels[0]]).toEqual([...readWave(archive, other).channels[0]]);
  expect(() => setWaveLoop(archive, sample, true, before.channels[0].length + 10)).toThrow();
});
