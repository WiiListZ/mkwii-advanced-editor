// The drive preview shows what the game shows: no sound emitters, invisible poles or stand-in boxes.
import { expect, test } from "bun:test";
import { hiddenParts, objectShownInRace } from "../web/js/editor/race-visibility.js";

const object = (objectId: number, presence = 0x3F) => ({ objectId, presence });

test("objects the game does not draw stay out of the drive preview", () => {
  expect(objectShownInRace(object(0x05), "sound_river", false)).toBe(false);
  expect(objectShownInRace(object(0x66), "DummyPole", false)).toBe(false);
  expect(objectShownInRace(object(0x12), "entry", false)).toBe(false); // only an effect
  expect(objectShownInRace(object(0x7FFF), undefined as any, false)).toBe(false);
  expect(objectShownInRace(object(0x6F), "sun", false)).toBe(false);
});

test("objects with a model are shown, unless they are not in one-player races", () => {
  expect(objectShownInRace(object(0xCC), "CarA1", true)).toBe(true);
  expect(objectShownInRace(object(0xCC, 6), "CarA1", true)).toBe(false);
  expect(objectShownInRace(object(0x65), "itembox", false)).toBe(true); // no game folder: the plain item box
  expect(objectShownInRace(object(0xD2), "skyship", false)).toBe(true);
});

test("parts of the track model on hidden bones", () => {
  const model = { bones: [{ flags: 0x100 }, { flags: 0 }], draws: [{ object: 0, bone: 0 }, { object: 1, bone: 1 }, { object: 2, bone: 1 }, { object: 2, bone: 0 }] };
  expect([...hiddenParts(model)]).toEqual([1]);
});
