// Sequenced sounds of a BRSAR (most of Mario Kart Wii's sound effects), played back: the sequence
// (RSEQ, a score of note, wait, program, volume… commands over parallel tracks) is run on its own
// clock, each note looks up its instrument in the sound's bank (RBNK: a sample, its original key,
// volume, pan and tune, chosen by program and key) and plays that sample at the note's pitch. A
// preview: the game's envelopes, LFOs, effects and sweeps are left out or simplified.
//
// Layouts read from the game's own revo_kart.brsar: the sound's detail info (data offset into the
// sequence, bank index), RSEQ's DATA block, and RBNK's instrument references (dataType 1: InstParam,
// 2: a range table of keys, 3: an index table of keys, 0: none).
import { listWaves, readWave, waveInfo } from './brsar.js';

const fileData = (archive, fileId) => {
  const file = archive.files[fileId], pos = file?.positions[0];
  if (!pos) return null;
  const group = archive.groups[pos.group], item = group.items[pos.item];
  return { at: group.offset + item.offset, size: item.size, group };
};

// The groups a file is in (a file may be loaded with several).
export function fileGroups(archive, fileId) {
  return (archive.files[fileId]?.positions || []).map((p) => archive.groups[p.group]?.name).filter(Boolean);
}

// The sequence of a sound: where its commands start and its bank's file, or null.
export function sequenceOf(archive, index) {
  const sound = archive.sounds[index];
  if (!sound || sound.type !== 1) return null;
  const r = archive.r, base = r.u32(0x18) + 8, info = base + r.u32(sound.entry + 0x18 + 4);
  const file = fileData(archive, sound.fileId);
  if (!file || r.magic(file.at) !== 'RSEQ') return null;
  const data = file.at + r.u32(file.at + 0x10);
  const start = data + r.u32(data + 8);
  const bank = archive.banks[r.u32(info + 4)];
  return { data: start, offset: r.u32(info), bank, end: data + r.u32(data + 4) };
}

// A bank's instruments: program → key → { wave, originalKey, volume, pan, tune, attack, release }.
export function bankInstruments(archive, bank) {
  const file = bank && fileData(archive, bank.fileId), r = archive.r;
  if (!file || r.magic(file.at) !== 'RBNK') return null;
  const base = file.at + r.u32(file.at + 0x10) + 8, count = r.u32(base);
  const read = (ref, key) => {
    const type = r.u8(ref + 1), at = base + r.u32(ref + 4);
    if (type === 1) return {
      wave: r.u32(at), attack: r.u8(at + 4), decay: r.u8(at + 5), sustain: r.u8(at + 6), release: r.u8(at + 7),
      originalKey: r.u8(at + 0x0c), volume: r.u8(at + 0x0d), pan: r.u8(at + 0x0e), tune: r.v.getFloat32(at + 0x10),
    };
    if (type === 2) {
      const n = r.u8(at), refs = at + ((1 + n + 3) & ~3);
      for (let i = 0; i < n; i++) if (key <= r.u8(at + 1 + i)) return read(refs + i * 8, key);
      return null;
    }
    if (type === 3) {
      const min = r.u8(at), max = r.u8(at + 1);
      return key < min || key > max ? null : read(at + 4 + (key - min) * 8, key);
    }
    return null;
  };
  return { fileId: bank.fileId, instrument: (program, key) => (program >= 0 && program < count ? read(base + 4 + program * 8, key) : null) };
}

// ---- The sequence, run ----------------------------------------------------------------------------
const TIMEBASE = 48, TEMPO = 120;

// Notes of a sequenced sound: [{ time (s), length (s, 0: as long as its sample), key, velocity,
// program, volume, pan, transpose }], up to `maxSeconds`; `loops` when it goes on past that.
export function sequenceNotes(archive, index, { maxSeconds = 8 } = {}) {
  const seq = sequenceOf(archive, index);
  if (!seq) throw new Error('Not a sequenced sound');
  const r = archive.r, notes = [], vars = new Int16Array(64);
  let tempo = TEMPO, timebase = TIMEBASE, unknown = 0, loops = false;
  let random = 0x1234; // the same random choices at every listen
  const nextRandom = () => (random = (random * 1103515245 + 12345) >>> 0) >>> 16;
  const tracks = [{ pc: seq.data + seq.offset, wait: 0, done: false, stack: [], loopStack: [], program: 0, volume: 127, volume2: 127, pan: 64, transpose: 0, bend: 0, bendRange: 2, noteWait: true, flag: true }];
  const varlen = (t) => { let v = 0, b; do { b = r.u8(t.pc++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
  const u24 = (t) => { const v = (r.u8(t.pc) << 16) | (r.u8(t.pc + 1) << 8) | r.u8(t.pc + 2); t.pc += 3; return v; };
  const s16 = (t) => { const v = (r.u8(t.pc) << 8) | r.u8(t.pc + 1); t.pc += 2; return v >= 0x8000 ? v - 0x10000 : v; };
  const s8 = (v) => (v >= 128 ? v - 256 : v);
  const secondsPerTick = () => 60 / (tempo * timebase);
  let now = 0; // seconds
  const maxTicks = 200000;
  // One command of a track, after its prefixes: A2 runs it only if the last comparison held, A0
  // (random) and A1 (variable) give its last argument, A3–A5 a sweep time read after its arguments
  // (a value, a random range, a variable). They nest: A3 A0 C1 … is a random volume swept in time.
  const step = (t, time) => {
    let op = r.u8(t.pc++), prefix = 0, timed = 0, execute = true;
    for (;;) {
      if (op === 0xa2) execute = execute && t.flag;
      else if (op >= 0xa3 && op <= 0xa5) timed = op;
      else if (op === 0xa0 || op === 0xa1) prefix = op;
      else break;
      op = r.u8(t.pc++);
    }
    // The arguments as the command has them, the last one taken from the prefix.
    const last = (read) => {
      if (prefix === 0xa0) { const min = s16(t), max = s16(t); return min + (nextRandom() % (max - min + 1 || 1)); }
      if (prefix === 0xa1) return vars[r.u8(t.pc++) & 63];
      return read();
    };
    const timePrefix = () => { if (timed === 0xa3) s16(t); else if (timed === 0xa4) { s16(t); s16(t); } else if (timed === 0xa5) t.pc++; };
    if (op < 0x80) {
      const velocity = r.u8(t.pc++), length = last(() => varlen(t));
      timePrefix();
      if (execute) {
        notes.push({ time, ticks: length, length: length * secondsPerTick(), key: Math.max(0, Math.min(127, op + t.transpose)), velocity, program: t.program, volume: (t.volume / 127) * (t.volume2 / 127), pan: t.pan, bend: t.bend * t.bendRange / 127 });
        if (t.noteWait) t.wait = length;
      }
      return;
    }
    switch (op) {
      case 0x80: { const v = last(() => varlen(t)); if (execute) t.wait = v; return; }
      case 0x81: { const v = last(() => varlen(t)); if (execute) t.program = v; return; }
      case 0x88: { const n = r.u8(t.pc++), at = u24(t); if (execute && tracks.length < 16) tracks.push({ ...t, pc: seq.data + at, wait: 0, done: false, stack: [], loopStack: [], index: n }); return; }
      case 0x89: { const at = u24(t); if (execute) { if (seq.data + at <= t.pc - 4) loops = true; t.pc = seq.data + at; } return; }
      case 0x8a: { const at = u24(t); if (execute) { t.stack.push(t.pc); t.pc = seq.data + at; } return; }
      case 0xe0: case 0xe3: { last(() => s16(t)); return; }
      case 0xe1: { const v = last(() => s16(t)); if (execute && v > 0) tempo = v; return; }
      case 0xfe: { t.pc += 2; return; }
      case 0xfb: return;
      case 0xfc: { // loop end
        if (!execute) return;
        const loop = t.loopStack[t.loopStack.length - 1];
        if (!loop) return;
        if (loop.count === 0) { loops = true; t.pc = loop.pc; return; }
        if (--loop.count > 0) t.pc = loop.pc; else t.loopStack.pop();
        return;
      }
      case 0xfd: { if (execute) { if (t.stack.length) t.pc = t.stack.pop(); else t.done = true; } return; }
      case 0xff: { if (execute) t.done = true; return; }
      case 0xf0: { // extended: variables and comparisons
        const sub = r.u8(t.pc++);
        if ((sub >= 0x80 && sub <= 0x8b) || (sub >= 0x90 && sub <= 0x95)) {
          const v = r.u8(t.pc++) & 63, value = last(() => s16(t));
          if (!execute) return;
          if (sub === 0x80) vars[v] = value; else if (sub === 0x81) vars[v] += value; else if (sub === 0x82) vars[v] -= value;
          else if (sub === 0x83) vars[v] *= value; else if (sub === 0x84 && value) vars[v] = Math.trunc(vars[v] / value);
          else if (sub === 0x85) vars[v] = value >= 0 ? vars[v] << value : vars[v] >> -value;
          else if (sub === 0x86) vars[v] = value > 0 ? nextRandom() % (value + 1) : 0;
          else if (sub === 0x87) vars[v] &= value; else if (sub === 0x88) vars[v] |= value; else if (sub === 0x89) vars[v] ^= value;
          else if (sub === 0x8a) vars[v] = ~value; else if (sub === 0x8b && value) vars[v] %= value;
          else if (sub === 0x90) t.flag = vars[v] === value; else if (sub === 0x91) t.flag = vars[v] >= value; else if (sub === 0x92) t.flag = vars[v] > value;
          else if (sub === 0x93) t.flag = vars[v] <= value; else if (sub === 0x94) t.flag = vars[v] < value; else if (sub === 0x95) t.flag = vars[v] !== value;
          return;
        }
        if (sub === 0xe0) { t.pc += 2; return; }
        unknown++; t.done = true; return;
      }
    }
    if (op >= 0xb0 && op <= 0xdf) {
      const v = last(() => r.u8(t.pc++));
      timePrefix();
      if (!execute) return;
      if (op === 0xb0) timebase = v || TIMEBASE;
      else if (op === 0xc0) t.pan = v; else if (op === 0xc1) t.volume = v; else if (op === 0xd5) t.volume2 = v;
      else if (op === 0xc3) t.transpose = s8(v); else if (op === 0xc4) t.bend = s8(v); else if (op === 0xc5) t.bendRange = v;
      else if (op === 0xc7) t.noteWait = !!v;
      else if (op === 0xd4) t.loopStack.push({ pc: t.pc, count: v });
      return;
    }
    unknown++; t.done = true;
  };
  for (let tick = 0; tick < maxTicks && now <= maxSeconds; tick++) {
    let any = false;
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      if (t.done) continue;
      any = true;
      let guard = 0;
      while (!t.done && t.wait === 0 && guard++ < 4096) {
        if (t.pc < seq.data || t.pc >= seq.end) { t.done = true; break; }
        step(t, now);
      }
      if (guard >= 4096) t.done = true; // a loop without waits
      if (t.wait > 0) t.wait--;
    }
    if (!any) break;
    now += secondsPerTick();
  }
  if (tracks.some((t) => !t.done)) loops = true;
  return { notes: notes.filter((n) => n.time <= maxSeconds), loops, unknown, bank: seq.bank };
}

// Whether a sequenced sound goes on until the game stops it: its score loops, or it holds a note
// (length 0) of a looping sample, as the ambient sounds do.
export function sequenceLoops(archive, index, { read = null } = {}) {
  const { notes, loops, bank } = read || sequenceNotes(archive, index);
  if (loops) return true;
  const held = notes.filter((n) => n.length === 0);
  if (!held.length) return false;
  const instruments = bankInstruments(archive, bank);
  if (!instruments) return false;
  for (const note of held) {
    const inst = instruments.instrument(note.program, note.key);
    if (!inst) continue;
    try { if (waveInfo(archive, { fileId: instruments.fileId, wave: inst.wave }).loop) return true; } catch { /* a missing sample */ }
  }
  return false;
}

// ---- Played back ----------------------------------------------------------------------------------
// The sound as audio: { sampleRate, channels: [left, right] (Float32), loops, notes }.
export function renderSequence(archive, index, { sampleRate = 32000, maxSeconds = 8, waves = listWaves(archive) } = {}) {
  const read = sequenceNotes(archive, index, { maxSeconds }), { notes, bank } = read;
  const instruments = bankInstruments(archive, bank);
  if (!instruments) throw new Error('The sound\'s instrument bank was not found');
  const cache = new Map();
  const sample = (wave) => {
    if (cache.has(wave)) return cache.get(wave);
    const entry = waves.find((w) => w.kind === 'Bank sample' && w.fileId === instruments.fileId && w.wave === wave);
    let clip = null;
    try { clip = entry ? readWave(archive, entry) : null; } catch { clip = null; }
    cache.set(wave, clip);
    return clip;
  };
  const voices = [];
  for (const note of notes) {
    const inst = instruments.instrument(note.program, note.key);
    const clip = inst && sample(inst.wave);
    if (!clip) continue;
    const ratio = Math.pow(2, (note.key - inst.originalKey + note.bend) / 12) * (inst.tune || 1) * clip.sampleRate / sampleRate;
    const gain = Math.pow(note.velocity / 127, 2) * Math.pow(note.volume, 2) * Math.pow(inst.volume / 127, 2);
    const pan = Math.max(0, Math.min(1, ((note.pan - 64) + (inst.pan - 64)) / 127 + .5));
    // A note of length 0 lasts as long as its sample (forever for a looping one: up to the end).
    const lengthSec = note.length > 0 ? note.length : clip.loop ? maxSeconds - note.time : (clip.channels[0].length / clip.sampleRate) / (ratio * sampleRate / clip.sampleRate);
    voices.push({ clip, start: Math.round(note.time * sampleRate), length: Math.round(lengthSec * sampleRate), ratio, gain, pan });
  }
  const release = Math.round(.05 * sampleRate);
  const total = Math.min(Math.round(maxSeconds * sampleRate), voices.reduce((end, v) => Math.max(end, v.start + v.length + release), 0));
  const left = new Float32Array(Math.max(1, total)), right = new Float32Array(Math.max(1, total));
  for (const v of voices) {
    const data = v.clip.channels, frames = data[0].length, loopStart = v.clip.loopStart || 0;
    const gl = v.gain * Math.cos(v.pan * Math.PI / 2) * Math.SQRT2, gr = v.gain * Math.sin(v.pan * Math.PI / 2) * Math.SQRT2;
    let pos = 0;
    for (let i = 0; i < v.length + release && v.start + i < total; i++) {
      if (pos >= frames - 1) { if (v.clip.loop && frames - 1 > loopStart) pos = loopStart + (pos - (frames - 1)) % (frames - 1 - loopStart); else break; }
      const p = Math.floor(pos), f = pos - p;
      const env = i < v.length ? Math.min(1, i / 32) : 1 - (i - v.length) / release;
      const a = data[0][p] + (data[0][p + 1] - data[0][p]) * f;
      const b = data.length > 1 ? data[1][p] + (data[1][p + 1] - data[1][p]) * f : a;
      left[v.start + i] += a / 32768 * gl * env;
      right[v.start + i] += b / 32768 * gr * env;
      pos += v.ratio;
    }
  }
  return { sampleRate, channels: [left, right], loops: sequenceLoops(archive, index, { read }), notes: notes.length };
}
