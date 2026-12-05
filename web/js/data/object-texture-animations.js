// The objects that have texture-swap animations (PAT0) in the game's own files: their resource
// (BRRES name), the animations it holds and an archive that has it (a track's file name, or
// Common.szs). Read from every track of the game and Common.szs: 16 of the 225 object resources have
// one. An object whose code plays no PAT0 keeps its texture's first frame in a race, whatever
// animation its BRRES holds.
import { trackLabel } from './defs.js';

export const OBJECT_TEXTURE_ANIMATIONS = {
  heyho: { animations: ['body_color'], where: 'boardcross_course' },
  heyho2: { animations: ['body_color'], where: 'boardcross_course' },
  poihana: { animations: ['body_color'], where: 'old_peach_gc' },
  K_car_body: { animations: ['K_car_light', 'K_car_light_left'], where: 'ridgehighway_course' },
  K_truck: { animations: ['K_truck_light_left', 'K_truck_light_right'], where: 'ridgehighway_course' },
  MiiSighKino: { animations: ['MiiSighKino'], where: 'factory_course' },
  MiiSignWario: { animations: ['MiiSignWario'], where: 'truck_course' },
  MiiSignNoko: { animations: ['MiiSignNoko'], where: 'water_course' },
  RhMiiKanban: { animations: ['RhMiiKanban'], where: 'ridgehighway_course' },
  dossun: { animations: ['dossun'], where: 'koopa_course' },
  BGteresaSFC: { animations: ['BGteresaSFC', 'BGteresaSFC2', 'BGteresaSFC3'], where: 'old_obake_sfc' },
  b_teresa: { animations: ['b_teresa', 'b_teresa2', 'b_teresa3'], where: 'old_obake_sfc' },
  hanachan: { animations: ['hanachan', 'hanachan_angry', 'hanachan_body1', 'hanachan_body2', 'hanachan_body3', 'hanachan_body4'], where: 'treehouse_course' },
  bomb: { animations: ['bomb'], where: 'Common.szs' },
  itemBoxNiseRtpa: { animations: ['itemBoxNise', 'itemBoxNiseMip'], where: 'Common.szs' },
  jugemu_lap: { animations: ['jugemu_lap'], where: 'Common.szs' },
};

// Whether the game would play an animation named after these models on this object resource:
// 'plays' when the game's own file has one by a model's name (its code plays them, when and how it
// decides), 'other' when its animations have other names (used by its code for something else),
// 'none' when it never has one (its code plays none).
export function objectTextureAnimationPlayback(resource, modelNames) {
  const entry = Object.entries(OBJECT_TEXTURE_ANIMATIONS).find(([name]) => name.toLowerCase() === String(resource).toLowerCase())?.[1];
  if (!entry) return { status: 'none', animations: [], where: '' };
  const named = modelNames.some((model) => entry.animations.includes(model));
  return { status: named ? 'plays' : 'other', animations: entry.animations, where: entry.where === 'Common.szs' ? 'Common.szs' : trackLabel(entry.where) };
}
