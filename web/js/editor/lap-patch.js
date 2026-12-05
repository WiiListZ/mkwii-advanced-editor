// The original game races the laps written in each track: a patch of the game's own file
// rel/StaticR.rel (so it works from an extracted game in Dolphin, or through Riivolution, which
// replaces that file), without cheat codes or main.dol.
//
// System::RaceManager::GetLapCount (PAL 0x805336A4, 13 instructions) returns 3, or the lap count a
// race sets in RaceConfig. Its first and third instructions load RaceConfig::s_instance through two
// relocations the game applies when it loads the file; the patch keeps them in place and points them
// at CourseMap::s_instance instead (8 bytes into .bss rather than 0x48), so the game itself fills in
// that address. The 13 new instructions then read the track's laps: CourseMap → its stage accessor
// (+0x3C) → the KMP's STGI section header it keeps (+8) → the first STGI byte, 8 bytes after that
// header (the laps). 1 to 9 is used; anything else, or no course loaded (a menu), gives 3. Every
// address, offset and instruction was read from the game (StaticR.rel of Mario Kart Wii PAL), with
// the names of MKW-SP's symbol map. The game's own tracks and arenas all have STGI and 3 laps.
//
// The other regions: MKW-SP's address tables (port.py) put GetLapCount, RaceConfig and CourseMap at
// the same distances in each (13 instructions; CourseMap 0x40 before RaceConfig, both in .bss at 0x08
// and 0x48), so the same instructions and addends fit every version; only where the function sits in
// the code section differs. A region is told by the size of that section; the function's 13 words and
// its two relocations are then checked as for PAL, and a file that differs is left alone. Only the PAL
// file was at hand to check against.
import { ppc } from './game-codes.js';

const PAL = {
  // .bss offsets of RaceConfig::s_instance (as the game has it) and CourseMap::s_instance.
  raceConfig: 0x48, courseMap: 0x08,
};
// Per region: the size of StaticR.rel's code section and GetLapCount's offset in it.
export const LAP_REGIONS = {
  P: { textSize: 0x37f04c, getLapCount: 0x232f0 },
  E: { textSize: 0x37ef9c, getLapCount: 0x22b28 },
  J: { textSize: 0x37ed38, getLapCount: 0x232f0 },
  K: { textSize: 0x37f3ec, getLapCount: 0x23328 },
};

// GetLapCount as the game has it (the relocated halves are 0 in the file).
const ORIGINAL = [0x3c800000, 0x38600003, 0x80840000, 0x80040b90, 0x5400077b, 0x4d820020, 0x88640b8d, 0x380300ff, 0x5400063e, 0x28000008, 0x4c810020, 0x38600003, 0x4e800020];

export const PATCHED = [
  ppc.lis(5, 0), ppc.li(3, 3), ppc.lwz(5, 0, 5), // CourseMap::s_instance (the game fills in the halves)
  ppc.cmpwi(5, 0), 0x4d820020, // no course loaded: beqlr (3)
  ppc.lwz(5, 0x3c, 5), ppc.lwz(5, 8, 5), ppc.lbz(4, 8, 5), // stage accessor, STGI header, laps
  ppc.addi(0, 4, -1), ppc.cmplwi(0, 8), 0x4d810020, // not 1-9: bgtlr (3)
  0x7c832378, ppc.blr(), // mr r3, r4; blr
];

function where(rel) {
  const v = new DataView(rel.buffer, rel.byteOffset, rel.byteLength);
  if (rel.length < 0x50 || v.getUint32(0) !== 1) throw new Error('This is not the game\'s StaticR.rel');
  const text = v.getUint32(v.getUint32(0x10) + 8) & ~1, textSize = v.getUint32(v.getUint32(0x10) + 12);
  const region = Object.keys(LAP_REGIONS).find((r) => LAP_REGIONS[r].textSize === textSize);
  if (!region) throw new Error('Unknown StaticR.rel');
  const fn = LAP_REGIONS[region].getLapCount, code = text + fn;
  // The two relocations of GetLapCount: R_PPC_ADDR16_HA at +2 and R_PPC_ADDR16_LO at +0xA, to .bss.
  const relocations = [];
  const imports = v.getUint32(0x28), importSize = v.getUint32(0x2c);
  for (let i = 0; i < importSize / 8; i++) {
    if (v.getUint32(imports + i * 8) !== 1) continue;
    let p = v.getUint32(imports + i * 8 + 4), section = 0, offset = 0;
    for (;;) {
      const o = v.getUint16(p), type = rel[p + 2], target = rel[p + 3], entry = p;
      p += 8;
      if (type === 203) break;
      if (type === 202) { section = target; offset = 0; continue; }
      offset += o;
      if (type === 201 || section !== 1) continue;
      const at = offset - fn;
      if (at === 2 || at === 0xa) relocations.push({ at, type, target, entry });
    }
  }
  return { v, code, relocations, region };
}

// The region of a StaticR.rel (P, E, J, K), or '' for a file the editor does not know.
export function lapPatchRegion(rel) {
  try { return where(rel).region; } catch { return ''; }
}

const words = (v, code) => Array.from({ length: 13 }, (_, i) => v.getUint32(code + i * 4));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// 'original', 'patched', or 'unknown' (another version of the game, or a file changed otherwise).
export function lapPatchState(rel) {
  try {
    const { v, code, relocations } = where(rel);
    const current = words(v, code);
    const ha = relocations.find((r) => r.at === 2 && r.type === 6 && r.target === 6), lo = relocations.find((r) => r.at === 0xa && r.type === 4 && r.target === 6);
    if (!ha || !lo) return 'unknown';
    const addends = [v.getUint32(ha.entry + 4), v.getUint32(lo.entry + 4)];
    if (same(current, ORIGINAL) && addends.every((a) => a === PAL.raceConfig)) return 'original';
    if (same(current, PATCHED) && addends.every((a) => a === PAL.courseMap)) return 'patched';
    return 'unknown';
  } catch { return 'unknown'; }
}

// The file with the patch (on), or as the game has it (off). Same size: words and two addends change.
export function setLapPatch(rel, on) {
  const state = lapPatchState(rel);
  if (state === 'unknown') throw new Error('This StaticR.rel is not one of Mario Kart Wii as the editor knows it (a file already changed by another mod, or another version)');
  if (state === (on ? 'patched' : 'original')) return rel;
  const out = rel.slice();
  const { v, code, relocations } = where(out);
  (on ? PATCHED : ORIGINAL).forEach((word, i) => v.setUint32(code + i * 4, word));
  for (const r of relocations) v.setUint32(r.entry + 4, on ? PAL.courseMap : PAL.raceConfig);
  return out;
}

// The same change as pieces of StaticR.rel, for a Riivolution mod that writes them into the game's
// own file while it is read (<file disc="/rel/StaticR.rel" external="…" offset="…">): the 13 new
// instructions and the two relocation addends. Only these bytes, none of the game's: a mod can carry
// them where it cannot carry StaticR.rel. Offsets in the PAL file (checked against it in the tests).
const word = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
export const LAP_PATCH_PARTS = [
  { name: 'getlapcount.bin', offset: 0x233c4, bytes: Uint8Array.from(PATCHED.flatMap(word)) },
  { name: 'coursemap.bin', offset: 0x3d0338, bytes: Uint8Array.from(word(PAL.courseMap)) },
  { name: 'coursemap.bin', offset: 0x3d0340, bytes: Uint8Array.from(word(PAL.courseMap)) },
];
// The Riivolution items of the pieces: each file at its place in /rel/StaticR.rel. `files`: the
// pieces with the path of their file on this computer (the source the mod is exported from).
export function lapPatchItems(files) {
  return files.map((p) => ({ tag: 'file', attrs: { disc: '/rel/StaticR.rel', external: `laps/${p.name}`, offset: `0x${p.offset.toString(16).toUpperCase()}` }, source: p.path }));
}
// The files to write (each once).
export const lapPatchFiles = () => [...new Map(LAP_PATCH_PARTS.map((p) => [p.name, p.bytes])).entries()].map(([name, bytes]) => ({ name, bytes }));
// The pieces for this StaticR.rel (original or patched, any region): { region, parts }, or null.
export function lapPatchParts(rel) {
  if (lapPatchState(rel) === 'unknown') return null;
  const { code, relocations, region } = where(rel);
  const [first, second] = relocations.sort((a, b) => a.at - b.at).map((r) => r.entry + 4);
  return { region, parts: [{ ...LAP_PATCH_PARTS[0], offset: code }, { ...LAP_PATCH_PARTS[1], offset: first }, { ...LAP_PATCH_PARTS[2], offset: second }] };
}
// Where the parts go in the file, as the patch itself computes it (for the tests).
export function lapPatchOffsets(rel) {
  const { code, relocations } = where(rel);
  return [code, ...relocations.sort((a, b) => a.at - b.at).map((r) => r.entry + 4)];
}
