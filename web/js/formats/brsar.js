// BRSAR sound archive (files/sound/revo_kart.brsar): every sound effect and voice of the game.
// Reads the sound list (names, types, files and groups), the wave sound files (RWSD) and the
// wave archives (RWAR of RWAV waves, DSP-ADPCM) they play, and writes waves back: the FILE area is
// laid out again so a new wave may be longer than the one it replaces.

import { decodeDSP, dspCoefficients, encodeDSP } from './brstm.js';

class Reader {
  constructor(d) { this.d = d; this.v = new DataView(d.buffer, d.byteOffset, d.byteLength); }
  u8(o) { return this.d[o]; }
  u16(o) { return this.v.getUint16(o); }
  s16(o) { return this.v.getInt16(o); }
  u32(o) { return this.v.getUint32(o); }
  str(o) { let s = ''; for (let i = o; i < this.d.length && this.d[i]; i++) s += String.fromCharCode(this.d[i]); return s; }
  magic(o) { return String.fromCharCode(...this.d.subarray(o, o + 4)); }
}

const align = (n, a = 0x20) => Math.ceil(n / a) * a;
export const SOUND_TYPES = { 1: 'Sequence', 2: 'Stream', 3: 'Wave' };

export function parseBRSAR(data) {
  const r = new Reader(data);
  if (r.magic(0) !== 'RSAR') throw new Error('Not a BRSAR sound archive');
  const symb = r.u32(0x10), info = r.u32(0x18);
  const sb = symb + 8, strings = sb + r.u32(sb);
  const nameCount = r.u32(strings);
  const name = (i) => (i >= 0 && i < nameCount ? r.str(sb + r.u32(strings + 4 + i * 4)) : '');
  // INFO references are relative to INFO + 8.
  const ib = info + 8;
  const ref = (o) => ib + r.u32(o + 4);
  const table = (o) => { const t = ref(o), n = r.u32(t); return Array.from({ length: n }, (_, i) => ref(t + 4 + i * 8)); };
  const sounds = table(ib).map((e, index) => {
    const type = r.u8(e + 0x16);
    // A stream: how many channels the game sets aside for it, and which of its tracks it plays (bits).
    const stream = type === 2 ? { at: ref(e + 0x18), channels: r.u16(ref(e + 0x18) + 4), tracks: r.u16(ref(e + 0x18) + 6) } : null;
    return { index, entry: e, name: name(r.u32(e)), fileId: r.u32(e + 4), player: r.u32(e + 8), volume: r.u8(e + 0x14), priority: r.u8(e + 0x15), remoteFilter: r.u8(e + 0x17), panMode: r.u8(e + 0x28), panCurve: r.u8(e + 0x29), type, waveEntry: type === 3 ? r.u32(ref(e + 0x18)) : -1, stream };
  });
  const banks = table(ib + 8).map((e) => ({ name: name(r.u32(e)), fileId: r.u32(e + 4) }));
  const files = table(ib + 0x18).map((e, index) => ({
    index, entry: e, size: r.u32(e), waveSize: r.u32(e + 4),
    // A file kept outside the archive (a stream's .brstm), by its path under sound/.
    external: r.u32(e + 0x10) ? r.str(ib + r.u32(e + 0x10)) : '',
    positions: table(e + 0x14).map((p) => ({ group: r.u32(p), item: r.u32(p + 4) })),
  }));
  const groups = table(ib + 0x20).map((e, index) => ({
    index, entry: e, name: name(r.u32(e)), offset: r.u32(e + 0x10), size: r.u32(e + 0x14), waveOffset: r.u32(e + 0x18), waveSize: r.u32(e + 0x1c),
    items: table(e + 0x20).map((it) => ({ entry: it, fileId: r.u32(it), offset: r.u32(it + 4), size: r.u32(it + 8), waveOffset: r.u32(it + 12), waveSize: r.u32(it + 16) })),
  }));
  const players = table(ib + 0x10).map((e) => ({ name: name(r.u32(e)), playableSounds: r.u8(e + 4) }));
  const archive = { data, r, sounds, banks, files, groups, players };
  return archive;
}

// The stream sound that plays a .brstm, by its file name (as in sound/strm), or null.
export function streamSound(archive, fileName) {
  const want = String(fileName).split(/[\\/]/).pop().toLowerCase();
  return archive.sounds.find((s) => s.stream && archive.files[s.fileId]?.external.split('/').pop().toLowerCase() === want) || null;
}

// The tracks a stream's bits let the game play.
export const streamTrackCount = (stream) => { let n = 0; for (let bits = stream.tracks; bits; bits >>= 1) n += bits & 1; return n; };

// The archive with a stream's room changed: how many channels the game sets aside for it, and how
// many of its tracks it plays (the first ones). Only these two numbers change.
export function setStreamRoom(archive, sound, channels, tracks) {
  const data = archive.data.slice();
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  v.setUint16(sound.stream.at + 4, channels);
  v.setUint16(sound.stream.at + 6, (1 << tracks) - 1);
  return parseBRSAR(data);
}

// Where a file's data and its wave archive are (first copy).
function fileData(archive, fileId) {
  const file = archive.files[fileId];
  const pos = file?.positions[0];
  if (!pos) return null;
  const group = archive.groups[pos.group], item = group.items[pos.item];
  return { at: group.offset + item.offset, size: item.size, waveAt: group.waveOffset + item.waveOffset, waveSize: item.waveSize, group };
}

// RWAR: the RWAV waves it holds (absolute offset and size of each).
function waveArchive(archive, at) {
  const r = archive.r;
  if (r.magic(at) !== 'RWAR') return [];
  const tabl = at + r.u32(at + 0x10), dataSection = at + r.u32(at + 0x18);
  const count = r.u32(tabl + 8);
  return Array.from({ length: count }, (_, i) => ({ at: dataSection + r.u32(tabl + 0x0c + i * 12 + 4), size: r.u32(tabl + 0x0c + i * 12 + 8) }));
}

// Wave index played by entry `entry` of an RWSD file (its first note).
function rwsdWaveIndex(archive, at, entry) {
  const r = archive.r;
  if (r.magic(at) !== 'RWSD') return -1;
  const data = at + r.u32(at + 0x10), base = data + 8;
  const count = r.u32(base);
  if (entry >= count) return -1;
  const wsd = base + r.u32(base + 4 + entry * 8 + 4);
  const notes = base + r.u32(wsd + 0x14);
  if (!r.u32(notes)) return -1;
  const note = base + r.u32(notes + 4 + 4);
  return r.u32(note);
}

// Everything that can be listened to: wave sounds by name, and the samples of instrument banks
// (used by the sequenced sounds and music).
export function listWaves(archive) {
  const out = [];
  for (const s of archive.sounds) {
    if (s.type !== 3) continue;
    const f = fileData(archive, s.fileId);
    if (!f) continue;
    const wave = rwsdWaveIndex(archive, f.at, s.waveEntry);
    if (wave < 0) continue;
    out.push({ key: `s${s.index}`, name: s.name, group: f.group.name, kind: 'Sound', fileId: s.fileId, wave });
  }
  for (const b of archive.banks) {
    const f = fileData(archive, b.fileId);
    if (!f || archive.r.magic(f.at) !== 'RBNK') continue;
    waveArchive(archive, f.waveAt).forEach((_, wave) => out.push({ key: `b${b.fileId}:${wave}`, name: `${b.name} · sample ${wave + 1}`, group: f.group.name, kind: 'Bank sample', fileId: b.fileId, wave }));
  }
  return out;
}

// RWAV: format, rate, loop and channels (with DSP-ADPCM coefficients) of a wave.
function rwavInfo(r, at) {
  const info = at + r.u32(at + 0x10), wi = info + 8;
  const format = r.u8(wi), loop = !!r.u8(wi + 1), channels = r.u8(wi + 2), sampleRate = (r.u8(wi + 3) << 16) | r.u16(wi + 4);
  const loopStart = r.u32(wi + 8), loopEnd = r.u32(wi + 12);
  let dataBase = wi + r.u32(wi + 0x14);
  if (r.magic(dataBase) === 'DATA') dataBase += 8;
  const table = wi + r.u32(wi + 0x10);
  const chans = Array.from({ length: channels }, (_, c) => {
    const ci = wi + r.u32(table + c * 4);
    const adpcm = wi + r.u32(ci + 4);
    const coefs = new Int16Array(16);
    for (let i = 0; i < 16; i++) coefs[i] = r.s16(adpcm + i * 2);
    return { info: ci, adpcm, dataAt: dataBase + r.u32(ci), coefs };
  });
  return { info, wi, format, loop, sampleRate, loopStart, loopEnd, dataBase, channels: chans };
}

// ADPCM positions are nibble addresses (2 header nibbles per 16): convert to and from samples.
const nibblesToSamples = (n) => Math.floor(n / 16) * 14 + Math.max(0, (n % 16) - 2);
const samplesToNibbles = (s) => Math.floor(s / 14) * 16 + (s % 14) + 2;

function locate(archive, wave) {
  const f = fileData(archive, wave.fileId);
  const waves = f ? waveArchive(archive, f.waveAt) : [];
  const w = waves[wave.wave];
  if (!w) throw new Error('Wave not found');
  return { file: f, waves, rwav: w };
}

// A wave's rate and loop, without decoding it.
export function waveInfo(archive, wave) {
  const { rwav } = locate(archive, wave), w = rwavInfo(archive.r, rwav.at);
  return { sampleRate: w.sampleRate, loop: w.loop };
}

// PCM of a wave: { sampleRate, loop, loopStart (samples), channels: Int16Array[] }.
export function readWave(archive, wave) {
  const { rwav } = locate(archive, wave);
  const r = archive.r, w = rwavInfo(r, rwav.at);
  const adpcm = w.format === 2;
  const samples = adpcm ? nibblesToSamples(w.loopEnd + 1) : w.loopEnd + 1;
  const channels = w.channels.map((c) => {
    if (adpcm) return decodeDSP(archive.data, c.dataAt, samples, c.coefs);
    const out = new Int16Array(samples);
    for (let i = 0; i < samples; i++) out[i] = w.format === 1 ? r.s16(c.dataAt + i * 2) : ((archive.data[c.dataAt + i] << 24) >> 24) * 256;
    return out;
  });
  return { sampleRate: w.sampleRate, loop: w.loop, loopStart: adpcm ? nibblesToSamples(w.loopStart) : w.loopStart, channels };
}

// New RWAV from the original (same channel count): DSP-ADPCM data, loop and sizes rewritten.
function buildRWAV(r, original, pcm, { loop, loopStart }) {
  const w = rwavInfo(r, original.at);
  const count = w.channels.length;
  const samples = pcm[0].length;
  const encoded = pcm.slice(0, count).map((ch) => { const coefs = dspCoefficients(ch); return { coefs, frames: encodeDSP(ch, coefs) }; });
  const perChannel = align(encoded[0].frames.length);
  const headerSize = w.dataBase - original.at; // RWAV header + INFO + DATA section header
  const out = new Uint8Array(headerSize + perChannel * count);
  out.set(r.d.subarray(original.at, original.at + headerSize));
  const v = new DataView(out.buffer), at = (o) => o - original.at;
  v.setUint32(0x08, out.length);
  const dataSection = r.u32(original.at + 0x18);
  v.setUint32(0x1c, out.length - dataSection);
  v.setUint32(dataSection + 4, out.length - dataSection);
  out[at(w.wi)] = 2; out[at(w.wi) + 1] = loop ? 1 : 0;
  v.setUint32(at(w.wi) + 8, samplesToNibbles(loop ? loopStart : 0));
  v.setUint32(at(w.wi) + 12, samplesToNibbles(samples) - 1);
  encoded.forEach(({ coefs, frames }, c) => {
    const ch = w.channels[c];
    v.setUint32(at(ch.info), c * perChannel);
    coefs.forEach((k, i) => v.setInt16(at(ch.adpcm) + i * 2, k));
    v.setUint16(at(ch.adpcm) + 0x22, frames[0]);
    v.setInt16(at(ch.adpcm) + 0x24, 0); v.setInt16(at(ch.adpcm) + 0x26, 0);
    // Loop context: the frame header and the two decoded samples before the loop start.
    const decoded = decodeDSP(frames, 0, samples, coefs);
    const ls = loop ? loopStart : 0;
    v.setUint16(at(ch.adpcm) + 0x28, frames[Math.floor(ls / 14) * 8] ?? 0);
    v.setInt16(at(ch.adpcm) + 0x2a, ls > 0 ? decoded[ls - 1] : 0);
    v.setInt16(at(ch.adpcm) + 0x2c, ls > 1 ? decoded[ls - 2] : 0);
    out.set(frames, headerSize + c * perChannel);
  });
  return out;
}

// New RWAR with wave `index` replaced.
function buildRWAR(r, rwarAt, waves, index, rwav) {
  const tabl = rwarAt + r.u32(rwarAt + 0x10), dataSection = rwarAt + r.u32(rwarAt + 0x18);
  const head = dataSection - rwarAt + 8; // header, TABL and the DATA section header
  const parts = waves.map((w, i) => (i === index ? rwav : r.d.subarray(w.at, w.at + w.size)));
  let size = head;
  const offsets = parts.map((p) => { size = align(size); const o = size; size += p.length; return o; });
  size = align(size);
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  out.set(r.d.subarray(rwarAt, rwarAt + head));
  parts.forEach((p, i) => {
    out.set(p, offsets[i]);
    v.setUint32(tabl - rwarAt + 0x0c + i * 12 + 4, offsets[i] - (dataSection - rwarAt));
    v.setUint32(tabl - rwarAt + 0x0c + i * 12 + 8, p.length);
  });
  v.setUint32(0x08, size);
  v.setUint32(0x1c, size - (dataSection - rwarAt));
  v.setUint32(dataSection - rwarAt + 4, size - (dataSection - rwarAt));
  return out;
}

// Replaces a wave with new PCM (one Int16Array per channel, at the wave's sample rate) and
// returns the whole new BRSAR. Every copy of the wave archive (in every group) is updated.
export function replaceWave(archive, wave, pcm, { loop = null, loopStart = 0 } = {}) {
  const { file, waves, rwav } = locate(archive, wave);
  const r = archive.r;
  const info = rwavInfo(r, rwav.at);
  const channels = Array.from({ length: info.channels.length }, (_, c) => pcm[Math.min(c, pcm.length - 1)]);
  const newRwav = buildRWAV(r, rwav, channels, { loop: loop ?? info.loop, loopStart });
  const newRwar = buildRWAR(r, file.waveAt, waves, wave.wave, newRwav);
  return rebuild(archive, new Map([[wave.fileId, newRwar]]));
}

// Turns a wave's loop on or off and moves its start (in samples), keeping its audio as it is (no new
// encoding): the RWAV's loop flag and start change, and for DSP-ADPCM each channel's loop context
// (the frame header and the two decoded samples before the start) is set again from its own data.
// Returns the whole new BRSAR; every copy of the wave archive is updated.
export function setWaveLoop(archive, wave, loop, loopStart = 0) {
  const { file, waves, rwav } = locate(archive, wave);
  const r = archive.r, w = rwavInfo(r, rwav.at), adpcm = w.format === 2;
  const samples = adpcm ? nibblesToSamples(w.loopEnd + 1) : w.loopEnd + 1;
  const start = loop ? Math.round(loopStart) : 0;
  if (!Number.isFinite(start) || start < 0 || start >= samples) throw new Error('The loop start must be inside the sound');
  const out = r.d.slice(rwav.at, rwav.at + rwav.size), v = new DataView(out.buffer), at = (o) => o - rwav.at;
  out[at(w.wi) + 1] = loop ? 1 : 0;
  v.setUint32(at(w.wi) + 8, adpcm ? samplesToNibbles(start) : start);
  if (adpcm) for (const ch of w.channels) {
    const decoded = start > 0 ? decodeDSP(archive.data, ch.dataAt, start, ch.coefs) : null;
    v.setUint16(at(ch.adpcm) + 0x28, archive.data[ch.dataAt + Math.floor(start / 14) * 8] ?? 0);
    v.setInt16(at(ch.adpcm) + 0x2a, start > 0 ? decoded[start - 1] : 0);
    v.setInt16(at(ch.adpcm) + 0x2c, start > 1 ? decoded[start - 2] : 0);
  }
  return rebuild(archive, new Map([[wave.fileId, buildRWAR(r, file.waveAt, waves, wave.wave, out)]]));
}

// Lays the FILE area out again (groups in their original order: files, then wave archives),
// with some wave archives replaced, and patches the offsets and sizes in INFO and the header.
function rebuild(archive, newWaves) {
  const { data, r, groups } = archive;
  const fileSection = r.u32(0x20);
  const start = fileSection + 0x20;
  const chunks = [];
  let pos = start;
  const place = (bytes) => { pos = align(pos); const at = pos; chunks.push([at, bytes]); pos += bytes.length; return at; };
  const patches = [];
  const placed = new Map();
  const blocks = [];
  for (const g of groups) blocks.push(g);
  blocks.sort((a, b) => a.offset - b.offset);
  for (const g of blocks) {
    // Files of the group, as they are.
    const key = `${g.offset}:${g.size}`;
    let filesAt = placed.get(key);
    if (filesAt === undefined) { filesAt = place(data.subarray(g.offset, g.offset + g.size)); placed.set(key, filesAt); }
    // Wave archives of its items.
    pos = align(pos);
    const wavesAt = pos;
    for (const it of g.items) {
      const bytes = newWaves.get(it.fileId) || data.subarray(g.waveOffset + it.waveOffset, g.waveOffset + it.waveOffset + it.waveSize);
      const at = it.waveSize || newWaves.has(it.fileId) ? place(bytes) : wavesAt;
      patches.push([it.entry + 12, at - wavesAt], [it.entry + 16, bytes.length]);
      if (newWaves.has(it.fileId)) patches.push([archive.files[it.fileId].entry + 4, bytes.length]);
    }
    patches.push([g.entry + 0x10, filesAt], [g.entry + 0x18, wavesAt], [g.entry + 0x1c, align(pos) - wavesAt]);
  }
  const total = align(pos);
  const out = new Uint8Array(total);
  out.set(data.subarray(0, start));
  for (const [at, bytes] of chunks) out.set(bytes, at);
  const v = new DataView(out.buffer);
  for (const [at, value] of patches) v.setUint32(at, value);
  v.setUint32(0x08, total);
  v.setUint32(0x24, total - fileSection);
  v.setUint32(fileSection + 4, total - fileSection);
  return out;
}

// A sound's properties in its INFO entry, changed in place: volume (0-255, the game's own use 0-127),
// player priority (0-127), the player that plays it, remote speaker filter, pan mode and curve.
export const SOUND_PROPERTIES = { volume: [0x14, 255], priority: [0x15, 127], remoteFilter: [0x17, 127], panMode: [0x28, 1], panCurve: [0x29, 255] };
export function setBRSARSoundProperties(data, index, patch) {
  const archive = parseBRSAR(data), sound = archive.sounds[index];
  if (!sound) throw new Error(`Sound ${index} not found`);
  const out = data.slice(), view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (const [key, value] of Object.entries(patch)) {
    if (key === "player") {
      if (!Number.isInteger(value) || value < 0 || value >= archive.players.length) throw new Error(`Player must be 0 to ${archive.players.length - 1}`);
      view.setUint32(sound.entry + 8, value); continue;
    }
    const field = SOUND_PROPERTIES[key];
    if (!field) throw new Error(`Unknown sound property ${key}`);
    if (!Number.isInteger(value) || value < 0 || value > field[1]) throw new Error(`${key} must be 0 to ${field[1]}`);
    out[sound.entry + field[0]] = value;
  }
  return out;
}

// The instrument bank a sequenced sound (type 1) plays its notes with, or null.
export function soundBank(archive, index) {
  const sound = archive.sounds[index];
  if (!sound || sound.type !== 1) return null;
  const r = archive.r, base = r.u32(0x18) + 8, info = base + r.u32(sound.entry + 0x18 + 4);
  return archive.banks[r.u32(info + 4)] ?? null;
}

// ---- A sound played in place of another ----------------------------------------------------------
// The groups of files the game loads in every race, whatever the track: a sound whose files are all
// in them can be played by a track's object. (Each track loads its own group too, and the emitters'
// GRP_RAIL_* when they are there, but those are not loaded everywhere.)
export const RACE_GROUPS = ['GRP_RACE'];

// The files a sound needs: its sequence and its bank's, or its wave sound file.
export function soundFiles(archive, index) {
  const sound = archive.sounds[index];
  if (!sound) return [];
  const bank = sound.type === 1 ? soundBank(archive, index) : null;
  return [sound.fileId, ...(bank ? [bank.fileId] : [])];
}

// The group a track's slot loads (e.g. GRP_GP_N_BEGINNER for beginner_course.szs), by the track's
// file name, or null for a name that is not one of the game's tracks.
export function trackSoundGroup(archive, fileName) {
  const base = String(fileName || '').split(/[\\/]/).pop().toLowerCase().replace(/\.szs$/, '').replace(/_d$/, '');
  if (!base) return null;
  const nameOf = (g) => {
    let m = /^GRP_GP_N_(\w+)$/.exec(g);
    if (m) return `${m[1]}_course`;
    m = /^GRP_BTL_N_(\w+)$/.exec(g);
    if (m) return `${m[1]}_battle`;
    m = /^GRP_(?:GP|BTL)_R_(GC|DS|SFC|64|GBA)_(\w+)$/.exec(g);
    if (m) return `old_${m[2] === 'HEIHO' ? 'heyho' : m[2]}_${m[1]}`;
    return '';
  };
  return archive.groups.find((g) => nameOf(g.name).toLowerCase() === base)?.name || null;
}

// Why a sound cannot be played in a race (a sentence), or null when it can: its files must all be in
// a group loaded in every race, or in one of `loaded` (the track slot's own group).
export function raceSoundProblem(archive, index, loaded = []) {
  const sound = archive.sounds[index];
  if (!sound || (sound.type !== 1 && sound.type !== 3)) return 'Only sound effects (sequences and waves) can be played by an object';
  if (sound.type === 1 && !soundBank(archive, index)) return 'Its instrument bank was not found';
  for (const fileId of soundFiles(archive, index)) {
    const groups = (archive.files[fileId]?.positions || []).map((p) => archive.groups[p.group]?.name);
    if (groups.some((g) => RACE_GROUPS.includes(g) || loaded.includes(g))) continue;
    return `Its ${fileId === sound.fileId ? 'sound file is' : 'instrument bank is'} loaded only with ${groups.length ? groups.slice(0, 3).join(', ') + (groups.length > 3 ? '…' : '') : 'no group'}, not in a race of this track`;
  }
  return null;
}

// What a sound entry plays: its file, type and detail reference (INFO entry +4, +0x16, +0x18..+0x1F).
const soundTarget = (archive, sound) => {
  const r = archive.r;
  return `${r.u32(sound.entry + 4)}:${r.u8(sound.entry + 0x16)}:${r.u32(sound.entry + 0x18)}:${r.u32(sound.entry + 0x1c)}`;
};

// The other sound a sound now plays (after redirectSound), or null when it plays its own.
export function soundPlayedBy(archive, index) {
  const sound = archive.sounds[index];
  if (!sound) return null;
  const target = soundTarget(archive, sound);
  return archive.sounds.find((s) => s !== sound && s.name && soundTarget(archive, s) === target) || null;
}

// The BRSAR with sound `index` playing what sound `source` plays: its file, type, detail (sequence and
// bank, or wave) and volume are copied into the entry; its name, player, 3D settings and the rest stay,
// so whatever plays it by name or ID (an object of a track) plays the other sound. In place: nothing
// moves. `source` may also be { fileId, type, ref: [u32, u32], volume } from another copy of the archive.
export function redirectSound(data, index, source) {
  const archive = parseBRSAR(data), sound = archive.sounds[index];
  if (!sound) throw new Error(`Sound ${index} not found`);
  if (typeof source === 'number' && !archive.sounds[source]) throw new Error(`Sound ${source} not found`);
  const from = typeof source === 'number' ? soundEntryTarget(archive, source) : source;
  const out = data.slice(), view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(sound.entry + 4, from.fileId);
  out[sound.entry + 0x14] = from.volume;
  out[sound.entry + 0x16] = from.type;
  view.setUint32(sound.entry + 0x18, from.ref[0]);
  view.setUint32(sound.entry + 0x1c, from.ref[1]);
  return out;
}

// What a sound entry plays, to be put back with redirectSound (e.g. read from the original archive).
export function soundEntryTarget(archive, index) {
  const r = archive.r, e = archive.sounds[index].entry;
  return { fileId: r.u32(e + 4), type: r.u8(e + 0x16), ref: [r.u32(e + 0x18), r.u32(e + 0x1c)], volume: r.u8(e + 0x14) };
}
