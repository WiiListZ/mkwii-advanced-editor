// Sequenced sounds played from their score and bank, and a sound played in place of another
// (an ambient emitter carrying any race sound). On the game's own revo_kart.brsar (MKWII_GAME_DIR).
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listWaves, parseBRSAR, raceSoundProblem, redirectSound, soundEntryTarget, soundPlayedBy, trackSoundGroup } from "../web/js/formats/brsar.js";
import { renderSequence, sequenceLoops, sequenceNotes } from "../web/js/formats/rseq.js";
import { TRACK_NAMES } from "../web/js/data/defs.js";

const game = process.env.MKWII_GAME_DIR;
const path = game ? join(game, "sound", "revo_kart.brsar") : "";
const missing = !path || !existsSync(path);
const load = () => parseBRSAR(new Uint8Array(readFileSync(path)));
const named = (archive: any, name: string) => archive.sounds.findIndex((s: any) => s.name === name);

test.skipIf(missing)("every sequenced sound is read to its end, with no unknown command", () => {
  const archive = load();
  const sequences = archive.sounds.filter((s: any) => s.type === 1);
  expect(sequences.length).toBeGreaterThan(1000);
  for (const s of sequences) {
    const read = sequenceNotes(archive, s.index);
    expect(read.unknown, s.name).toBe(0);
  }
  // Nested prefixes (a swept, random volume) are read as one command.
  expect(sequenceNotes(archive, named(archive, "SE_CB_SKT_CHEER")).unknown).toBe(0);
});

test.skipIf(missing)("a sequenced sound is played from its notes and its bank's samples", () => {
  const archive = load(), waves = listWaves(archive);
  const box = named(archive, "SE_ITM_BOX_BRK");
  const notes = sequenceNotes(archive, box);
  expect(notes.notes.length).toBeGreaterThan(0);
  expect(sequenceLoops(archive, box)).toBe(false);
  const out = renderSequence(archive, box, { waves });
  expect(out.channels.length).toBe(2);
  let peak = 0;
  for (const v of out.channels[0]) peak = Math.max(peak, Math.abs(v));
  expect(peak).toBeGreaterThan(0.01);
  expect(out.channels[0].length / out.sampleRate).toBeLessThan(8);
  // An ambient sound holds one note of a looping sample: it goes on, cut at the length asked for.
  const river = named(archive, "SE_CC_ENV_RIVER");
  expect(sequenceNotes(archive, river).notes.map((n: any) => n.length)).toEqual([0]);
  expect(sequenceLoops(archive, river)).toBe(true);
  const flowing = renderSequence(archive, river, { waves, maxSeconds: 3 });
  expect(flowing.loops).toBe(true);
  expect(flowing.channels[0].length).toBe(3 * 32000);
});

test.skipIf(missing)("an emitter plays another sound, and gets its own back", () => {
  const data = new Uint8Array(readFileSync(path)), archive = parseBRSAR(data);
  const river = named(archive, "SE_CC_ENV_RIVER"), box = named(archive, "SE_ITM_BOX_BRK");
  expect(soundPlayedBy(archive, river)).toBe(null);
  const own = soundEntryTarget(archive, river);
  const changed = parseBRSAR(redirectSound(data, river, box));
  expect(changed.data.length).toBe(data.length);
  expect(soundPlayedBy(changed, river)?.name).toBe("SE_ITM_BOX_BRK");
  // Its name and player stay: the river object still finds it, and plays the item box's notes.
  expect(changed.sounds[river].name).toBe("SE_CC_ENV_RIVER");
  expect(changed.sounds[river].player).toBe(archive.sounds[river].player);
  expect(sequenceNotes(changed, river).notes.length).toBe(sequenceNotes(archive, box).notes.length);
  const back = redirectSound(changed.data, river, own);
  expect(Buffer.compare(Buffer.from(back), Buffer.from(data))).toBe(0);
});

test.skipIf(missing)("only the sounds loaded in a race can be carried", () => {
  const archive = load();
  expect(raceSoundProblem(archive, named(archive, "SE_ITM_BOX_BRK"))).toBe(null);
  expect(raceSoundProblem(archive, named(archive, "SE_UI_BTN_OK"))).toMatch(/sound file is loaded only with GRP_CH/);
  // A sound of a track's own group: only in that track's slot.
  const lake = named(archive, "SE_CC_ENV_LAKE");
  expect(raceSoundProblem(archive, lake)).toMatch(/instrument bank/);
  expect(raceSoundProblem(archive, lake, [trackSoundGroup(archive, "C:\\Games\\shopping_course.szs")])).toBe(null);
});

test.skipIf(missing)("each track of the game has its sound group", () => {
  const archive = load();
  const tracks = Object.keys(TRACK_NAMES).filter((t) => /_course$|^old_|_battle$/.test(t));
  for (const t of tracks) expect(trackSoundGroup(archive, `${t}.szs`), t).toBeTruthy();
  expect(trackSoundGroup(archive, "beginner_course_d.szs")).toBe("GRP_GP_N_BEGINNER");
  expect(trackSoundGroup(archive, "old_heyho_gba.szs")).toBe("GRP_GP_R_GBA_HEIHO");
  expect(trackSoundGroup(archive, "my_track.szs")).toBe(null);
});
