// Gecko codes the editor can install in Dolphin for the original game, built from PowerPC
// instructions it encodes itself. Every address and structure offset below was read from the game's
// own code (StaticR.rel of Mario Kart Wii PAL, RMCP01), with the names of MKW-SP's symbol map.

// ---- A few PowerPC instructions -------------------------------------------------------------------
const D = (op, rt, ra, imm) => ((op << 26) | (rt << 21) | (ra << 16) | (imm & 0xffff)) >>> 0;
export const ppc = {
  lis: (rt, imm) => D(15, rt, 0, imm),
  li: (rt, imm) => D(14, rt, 0, imm),
  addi: (rt, ra, imm) => D(14, rt, ra, imm),
  lwz: (rt, offset, ra) => D(32, rt, ra, offset),
  lhz: (rt, offset, ra) => D(40, rt, ra, offset),
  lbz: (rt, offset, ra) => D(34, rt, ra, offset),
  cmpwi: (ra, imm) => D(11, 0, ra, imm),
  cmplwi: (ra, imm) => D(10, 0, ra, imm),
  // rlwinm. ra, rs, sh, mb, me (with the record bit).
  rlwinmDot: (ra, rs, sh, mb, me) => ((21 << 26) | (rs << 21) | (ra << 16) | (sh << 11) | (mb << 6) | (me << 1) | 1) >>> 0,
  clrlwi: (ra, rs, n) => ((21 << 26) | (rs << 21) | (ra << 16) | (0 << 11) | (n << 6) | (31 << 1)) >>> 0,
  // Conditional branch on cr0 EQ (beq) to a byte offset, and unconditional (b).
  beq: (offset) => ((16 << 26) | (12 << 21) | (2 << 16) | (offset & 0xfffc)) >>> 0,
  b: (offset) => ((18 << 26) | (offset & 0x3fffffc)) >>> 0,
  blelr: () => 0x4c810020,
  blr: () => 0x4e800020,
};

// The high and low halves for lis / a load at an address (the low half is signed).
export const ha = (address) => ((address + 0x8000) >>> 16) & 0xffff;
export const lo = (address) => address & 0xffff;

// Assembles a list of instructions and labels ({ label: 'x' }, or { beq: 'x' } / { b: 'x' }).
export function assemble(items) {
  const at = new Map();
  let n = 0;
  for (const item of items) if (typeof item === 'object' && 'label' in item) at.set(item.label, n * 4); else n++;
  const out = [];
  for (const item of items) {
    if (typeof item === 'number') out.push(item >>> 0);
    else if ('beq' in item) out.push(ppc.beq(at.get(item.beq) - out.length * 4));
    else if ('b' in item) out.push(ppc.b(at.get(item.b) - out.length * 4));
  }
  return out;
}

// A Gecko "insert assembly" code (C2) at an address: the code runs instead of the instruction there.
// Its last word is the branch back, which the code handler writes; the words come in pairs.
export function insertAsm(address, words) {
  const body = [...words];
  if (body.length % 2 === 0) body.push(0x60000000); // nop, so that the branch back ends a pair
  body.push(0x00000000);
  const hex = (n) => n.toString(16).toUpperCase().padStart(8, '0');
  const lines = [`C2${hex(address & 0x1ffffff).slice(2)} ${hex(body.length / 2)}`];
  for (let i = 0; i < body.length; i += 2) lines.push(`${hex(body[i])} ${hex(body[i + 1])}`);
  return lines;
}

// ---- Laps from the track ----------------------------------------------------------------------------
// System::RaceManager::GetLapCount returns 3, or RaceConfig's lap count (byte 0xB8D) when the race
// sets it (bit 0x4 of the word at 0xB90), kept to 1-9. This code keeps that, and otherwise returns
// the lap count of the track's KMP (its STGI entry's first byte), also kept to 1-9, or 3: through
// System::CourseMap::s_instance, its stage accessor (+0x3C: entries at +0, count at +4), the first
// entry (MapdataStage) and its data.
export const LAP_CODE = {
  name: 'MKWii Advanced Editor: laps from the track',
  // PAL read from the game; NTSC-U, NTSC-J and NTSC-K from MKW-SP's address tables (port.py).
  regions: {
    RMCP: { getLapCount: 0x805336a4, raceConfig: 0x809bd728, courseMap: 0x809bd6e8 },
    RMCE: { getLapCount: 0x8052eb5c, raceConfig: 0x809b8f68, courseMap: 0x809b8f28 },
    RMCJ: { getLapCount: 0x80533024, raceConfig: 0x809bc788, courseMap: 0x809bc748 },
    RMCK: { getLapCount: 0x805216fc, raceConfig: 0x809abd68, courseMap: 0x809abd28 },
  },
};

export function lapCodeWords({ raceConfig, courseMap }) {
  const { lis, lwz, lhz, lbz, li, addi, cmpwi, cmplwi, rlwinmDot, clrlwi, blelr, blr } = ppc;
  return assemble([
    lis(4, ha(raceConfig)), lwz(4, lo(raceConfig), 4),
    lwz(0, 0xb90, 4), rlwinmDot(0, 0, 0, 29, 29), { beq: 'track' },
    lbz(3, 0xb8d, 4), { b: 'check' },
    { label: 'track' },
    lis(4, ha(courseMap)), lwz(4, lo(courseMap), 4), cmpwi(4, 0), { beq: 'three' },
    lwz(4, 0x3c, 4), cmpwi(4, 0), { beq: 'three' },
    lhz(0, 4, 4), cmpwi(0, 0), { beq: 'three' },
    lwz(4, 0, 4), lwz(4, 0, 4), lwz(4, 0, 4), lbz(3, 0, 4),
    { label: 'check' },
    addi(0, 3, -1), clrlwi(0, 0, 24), cmplwi(0, 8), blelr(),
    { label: 'three' },
    li(3, 3), blr(),
  ]);
}

// The Gecko code lines for a game ID (RMCP01…), or null for a region not supported yet.
export function lapCode(gameId) {
  const region = LAP_CODE.regions[String(gameId || '').slice(0, 4).toUpperCase()];
  return region ? insertAsm(region.getLapCount, lapCodeWords(region)) : null;
}
