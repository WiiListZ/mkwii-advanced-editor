// The screens the screen editor shows: the menus and messages of text-displays.js, the race screen for one to
// four players, whole pause and results pages, and every other control of an archive on its own.
import { DISPLAYS, MESSAGE_PLACEMENTS, PAUSE, archivesFor, drawDisplay } from './text-displays.js';
import { parseBMG } from '../formats/bmg.js';

const MENU = ['mainMenu', 'pressStart', 'modeSelect', 'classSelect', 'characterSelect', 'vehicleSelect', 'driftSelect', 'courseSelect', 'battleType', 'battleStageSelect', 'menuTitle', 'instruction', 'menuButton', 'recordRow'];
const WINDOWS = ['messageWindow', 'halfWindow', 'quarterWindow', 'yesNoPopup', 'raceMessage', 'controllerMessage', 'unlockDriver', 'unlockVehicle', 'unlockCourse', 'unlockMii'];
const RACE = ['raceIntro', 'raceCountdown', 'raceStatus', 'controllerHelp', 'ghostMessage', 'liveMessage'];
const ONLINE = ['onlineComment', 'onlineMatching', 'channelMenu', 'channelInstall', 'competitionWindow'];
const ENDING = ['awardMessage', 'staffRoll'];

const button = (t) => ({ text: t, text_shadow: t, text_light_01: t, text_light_02: t });
const ITEMS = ['tt_item_kinoko_3.tpl', 'tt_item_star.tpl', 'tt_item_banana.tpl', 'tt_item_kame_red.tpl'];

function raceBackdrop(ctx) {
  const { width, height } = ctx.canvas, g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, '#2b3a4a'); g.addColorStop(1, '#10161d');
  ctx.fillStyle = g; ctx.fillRect(0, 0, width, height);
}
// The race screen of `players` on one television. battle: with the points instead of the laps.
function drawRace(assets, ctx, players, battle = false) {
  raceBackdrop(ctx);
  if (players > 1) assets.drawControl(ctx, 'game_image', 'partition_line', 'partition_line');
  for (let i = 0; i < players; i++) {
    const at = `${players}_${i}`, item = ITEMS[i];
    assets.drawControl(ctx, 'game_image', 'item_window_new', `CtrlRaceItemWindow_${at}`, { texture: { 'tt_block_4x4.tpl': item }, hide: ['item_curr_null'] });
    if (battle) assets.drawControl(ctx, 'game_image', 'point', `CtrlRacePoint_${at}`);
    else {
      assets.drawControl(ctx, 'game_image', 'lap_number', `CtrlRaceLap_${at}`, { anims: ['texture_pattern_0_9@3'] });
      assets.drawControl(ctx, 'game_image', 'position', `CtrlRaceRankNum_${at}`, { anims: [`texture_pattern@${i}`, 'defolt_color'] });
    }
  }
  if (battle) assets.drawControl(ctx, 'game_image', 'battle_total_point', `total_point_${players === 1 ? 1 : players}`);
  if (players === 1) assets.drawControl(ctx, 'game_image', 'time_number', 'CtrlRaceTime');
  // The game draws the minimap in this square: here it is only shown where it goes.
  ctx.globalAlpha = .18;
  assets.drawControl(ctx, 'game_image', 'map', `map_${players === 3 ? 4 : players}`, { texture: { 'tt_pattern_chek_bokashi_32x32.tpl': 'tt_block_16x16.tpl' } });
  ctx.globalAlpha = 1;
}

// Every control of an archive, one at a time: { key, label, archives }.
export function controlScreens(archive, paths) {
  return paths.map((path) => path.match(/^([^/]+)\/ctrl\/([^/]+)\.brctr$/)).filter(Boolean)
    .map(([, folder, name]) => ({ key: `control:${archive}:${folder}/${name}`, label: name, folder, archives: ['Font.szs', archive], control: { folder, name } }))
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.label.localeCompare(b.label));
}

const display = (key) => ({ key, label: DISPLAYS[key], archives: archivesFor(key), draw(assets, ctx, lookup) {
  const sample = [...MESSAGE_PLACEMENTS.values()].find((p) => p.display === key) || { file: 'Menu', id: 0x7d0 };
  drawDisplay(assets, ctx, key, { file: sample.file, id: sample.id, text: lookup(sample.file, sample.id) ?? 'Text', lookup, previewText: false });
} });
const race = (key, label, players, battle) => ({ key, label, archives: ['Font.szs', 'Race.szs'], draw: (assets, ctx) => drawRace(assets, ctx, players, battle) });
const page = (key) => ({ key, label: PAUSE[key][0], archives: ['Font.szs', 'Race.szs'], draw(assets, ctx, lookup) {
  raceBackdrop(ctx);
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  Object.entries(PAUSE[key][2]).forEach(([variant, id], i) => assets.drawControl(ctx, 'button', PAUSE[key][1], variant, { anims: [i ? 'free' : 'select@end'], text: button(lookup('Race', id) ?? variant.replace('Button', '')) }));
} });
const results = { key: 'resultsGP', label: 'Results: points of a race', archives: ['Font.szs', 'Race.szs'], draw(assets, ctx) {
  raceBackdrop(ctx);
  for (let i = 1; i <= 12; i++) assets.drawControl(ctx, 'result', 'ResultGP', `rank${i}`, { text: { position: String(i), player_name: `Player ${i}`, total_point: "pts." } });
} };

export const SCREEN_GROUPS = [
  { label: 'Race', screens: [race('race1', 'Race: 1 player', 1), race('race2', 'Race: 2 players', 2), race('race4', 'Race: 4 players', 4), race('battle1', 'Battle: 1 player', 1, true), ...Object.keys(PAUSE).map(page), results, ...RACE.map(display)] },
  { label: 'Menus', screens: MENU.map(display) },
  { label: 'Message windows', screens: WINDOWS.map(display) },
  { label: 'Online and channel', screens: ONLINE.map(display) },
  { label: 'Ending', screens: ENDING.map(display) },
];
// The archives whose controls can be opened one by one.
export const CONTROL_ARCHIVES = ['Race.szs', 'MenuSingle.szs', 'MenuMulti.szs', 'MenuOther.szs', 'Title.szs', 'Award.szs', 'Globe.szs', 'Channel.szs', 'Present.szs', 'Event.szs'];

// On a 16:9 television the race and what comes right after it are wider; the menus are the same width, stretched.
export const stretched = (screen) => !screen.archives.some((name) => name === 'Race.szs' || name === 'Award.szs') && screen.key !== 'staffRoll';

// Draws a screen; `control` ones show each of the places the game puts the control in.
export function drawScreen(assets, ctx, screen, lookup) {
  assets.stretch = assets.wide && stretched(screen);
  if (screen.draw) return screen.draw(assets, ctx, lookup);
  raceBackdrop(ctx);
  const { folder, name } = screen.control, control = assets.ctrl(`${folder}/ctrl/${name}.brctr`), places = new Set();
  // As it looks once it has come in, or it could be all see-through.
  const paths = assets.paths(), start = control ? `${folder}/anim/${control.layout}_`.toLowerCase() : '';
  const settled = ['fade_in', 'in', 'open', 'on', 'free'].find((anim) => paths.includes(`${start}${anim}.brlan`));
  for (const variant of control?.variants || []) {
    const at = variant[assets.wide ? 'wide' : 'standard'], place = `${Math.round(at.x)},${Math.round(at.y)}`;
    if (places.has(place)) continue;
    places.add(place);
    assets.drawControl(ctx, folder, name, variant.name, { anims: settled ? [`${settled}@end`] : [] });
  }
}

// The messages of the loaded archives, for the words on the screens: lookup(file, id).
export function messagesOf(assets) {
  const files = new Map();
  return (file, id) => {
    if (!files.has(file)) {
      let texts = new Map();
      try { const data = assets.file(`message/${file}.bmg`); if (data) texts = new Map(parseBMG(data).messages.map((m) => [m.id, m.text])); } catch { /* not a text file: no words */ }
      files.set(file, texts);
    }
    return files.get(file).get(id) ?? null;
  };
}
