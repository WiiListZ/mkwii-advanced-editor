import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isYaz0, yaz0Decompress } from "../web/js/formats/yaz0.js";
import { listFiles, parseU8 } from "../web/js/formats/u8.js";
import { entryList, importBREFFEmitter, parseBREFF, parseBREFT, rebuildBREFT } from "../web/js/formats/effects.js";

const game = process.env.MKWII_GAME_DIR;
const course = (name: string) => join(game || "", "Race", "Course", name);
const effects = (path: string) => {
  let d = new Uint8Array(readFileSync(path)); if (isYaz0(d)) d = yaz0Decompress(d);
  const files = listFiles(parseU8(d)), byKey = new Map<string, any>();
  for (const f of files) { const m = f.path.match(/^(.*)\.(breff|breft)$/i); if (!m) continue; const g = byKey.get(m[1]) || {}; g[m[2].toLowerCase()] = f.node.data; byKey.set(m[1], g); }
  return [...byKey.values()].filter((g) => g.breff && g.breft);
};

test.skipIf(!game || !existsSync(course("volcano_course.szs")))("an emitter of another track's effect comes with its textures", () => {
  const [target] = effects(course("beginner_course.szs")), source = effects(course("volcano_course.szs")).find((g) => parseBREFF(g.breff).emitters.some((e: any) => e.textures.length))!;
  const emitter = parseBREFF(source.breff).emitters.find((e: any) => e.textures.length)!;
  // The textures rebuild as they were, at 32 bytes.
  const same = parseBREFT(rebuildBREFT(target.breft, entryList(target.breft)));
  expect(same.textures.map((t: any) => t.name)).toEqual(parseBREFT(target.breft).textures.map((t: any) => t.name));
  // Added as a new emitter.
  const added = importBREFFEmitter({ breff: target.breff, breft: target.breft, sourceBreff: source.breff, sourceBreft: source.breft, emitter: emitter.name, as: "imported_fx" });
  const parsed = parseBREFF(added.breff), textures = parseBREFT(added.breft);
  expect(parsed.emitters.map((e: any) => e.name)).toContain("imported_fx");
  const copy = parsed.emitters.find((e: any) => e.name === "imported_fx");
  for (const name of copy.textures) expect(textures.textures.some((t: any) => t.name === name)).toBe(true);
  for (const t of textures.textures) expect(t.offset % 32).toBe(0);
  expect(copy.values).toEqual(emitter.values);
  // In place of an emitter: its name stays, the look is the other one.
  const first = parseBREFF(target.breff).emitters[0];
  const replaced = parseBREFF(importBREFFEmitter({ breff: target.breff, breft: target.breft, sourceBreff: source.breff, sourceBreft: source.breft, emitter: emitter.name, replace: first.name }).breff);
  expect(replaced.emitters.map((e: any) => e.name)).toEqual(parseBREFF(target.breff).emitters.map((e: any) => e.name));
  expect(replaced.emitters[0].values).toEqual(emitter.values);
  // A name already used is refused.
  expect(() => importBREFFEmitter({ breff: target.breff, breft: target.breft, sourceBreff: source.breff, sourceBreft: source.breft, emitter: emitter.name, as: first.name })).toThrow();
});

test.skipIf(!game || !existsSync(course("beginner_course.szs")))("a texture of the same name with other pixels arrives under a name of the same length", () => {
  const [target] = effects(course("beginner_course.szs"));
  const emitter = parseBREFF(target.breff).emitters.find((e: any) => e.textures.length)!;
  // The same effect with that texture's pixels changed stands for another track's.
  const tex = parseBREFT(target.breft).textures.find((t: any) => t.name === emitter.textures[0])!;
  const other = target.breft.slice(); other[tex.dataOffset] ^= 0xff;
  const r = importBREFFEmitter({ breff: target.breff, breft: target.breft, sourceBreff: target.breff, sourceBreft: other, emitter: emitter.name, as: "imported_fx" });
  const renamed = r.renamed[tex.name];
  expect(renamed).toBeDefined();
  expect(renamed.length).toBe(tex.name.length);
  expect(parseBREFF(r.breff).emitters.find((e: any) => e.name === "imported_fx").textures).toContain(renamed);
  expect(parseBREFT(r.breft).textures.some((t: any) => t.name === renamed)).toBe(true);
});
