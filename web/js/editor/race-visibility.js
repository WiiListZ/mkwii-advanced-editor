// What a player would see in a race, for the drive preview. The editor also draws what the game never
// shows (sound emitters, invisible poles, triggers), as plain shapes to click on.

import { OBJECT_FILES } from '../data/object-files.js';
import { modelKeyForObject } from './models.js';

// hasModel: the game's own model of the object is at hand. Without it (no game folder), an object that
// has one in the game keeps its stand-in when that looks like something, never a plain box.
export function objectShownInRace(object, name, hasModel) {
  if (!(object.presence & 1)) return false; // not in one-player races
  if (hasModel) return true;
  const inGame = (OBJECT_FILES[object.objectId] || []).some((file) => /\.brres$/i.test(file));
  if (!inGame || /^(sun|sunds|lensfx)$/i.test(name || '')) return false;
  return modelKeyForObject(name, object.objectId) !== 'crate';
}

// Parts of the track model the game leaves out: every piece of them hangs on a bone marked hidden.
export function hiddenParts(model) {
  const hidden = new Set(), shown = new Set();
  for (const draw of model?.draws || []) {
    const bone = model.bones[draw.bone];
    (bone && !(bone.flags & 0x100) ? hidden : shown).add(draw.object);
  }
  for (const part of shown) hidden.delete(part);
  return hidden;
}
