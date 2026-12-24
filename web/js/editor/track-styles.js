// Appearance is independent of the drawing and collision: changing a style
// keeps the layout, driving surface types and race settings intact.
export const SURFACES = {
  asphalt: { label: 'Asphalt', color: [.36, .37, .4] },
  grass: { label: 'Grass', color: [.3, .6, .22] },
  dirt: { label: 'Dirt', color: [.49, .32, .18] },
  sand: { label: 'Sand', color: [.78, .64, .39] },
  snow: { label: 'Snow', color: [.89, .93, .97] },
  stone: { label: 'Stone blocks', color: [.5, .45, .37] },
  barrier: { label: 'Concrete', color: [.7, .7, .68] },
  curb: { label: 'Red and white kerb', color: [.9, .9, .85] },
  checker: { label: 'Start line', color: [.95, .95, .95] },
  boost: { label: 'Boost arrows', color: [1, .6, 0] },
  ramp: { label: 'Painted ramp', color: [.14, .33, .68] },
  rampside: { label: 'Painted ramp side', color: [.12, .27, .56] },
  woodramp: { label: 'Wooden ramp', color: [.6, .42, .25] },
  planks: { label: 'Wooden planks', color: [.5, .35, .2] },
  ice: { label: 'Ice', color: [.66, .82, .93] },
  mud: { label: 'Mud', color: [.34, .24, .15] },
  lava: { label: 'Lava', color: [.92, .35, .07] },
  light: { label: 'Lamp light', color: [1, .95, .75] },
  paint: { label: 'White paint', color: [.95, .95, .92] },
  yellow: { label: 'Yellow paint', color: [.95, .78, .15] },
};
export const MATERIAL_ROLES = {
  road: { label: 'Road', surface: 'asphalt' },
  offroad: { label: 'Off-road', surface: 'grass' },
  wall: { label: 'Walls', surface: 'barrier' },
  curb: { label: 'Kerbs', surface: 'curb' },
  foundation: { label: 'Track sides and underside', surface: 'stone' },
  support: { label: 'Pillars', surface: 'barrier' },
  terrain: { label: 'Ground below the track', surface: 'grass' },
  startline: { label: 'Start line', surface: 'checker' },
  boost: { label: 'Boost panels', surface: 'boost' },
  // Only on tracks with trick ramps or gaps: one picture covers a whole ramp, its top at the high end.
  ramp: { label: 'Ramps', surface: 'ramp', optional: true },
  rampside: { label: 'Ramp sides', surface: 'rampside', optional: true },
  // Only on tracks that use them: surface zones, tunnels and street lamps (Effects).
  ice: { label: 'Ice', surface: 'ice', optional: true },
  dirtroad: { label: 'Dirt road', surface: 'dirt', optional: true },
  sandroad: { label: 'Sand', surface: 'sand', optional: true },
  mud: { label: 'Mud', surface: 'mud', optional: true },
  lava: { label: 'Lava', surface: 'lava', optional: true },
  lamp: { label: 'Street lamps', surface: 'light', optional: true },
  marking: { label: 'Centre line', surface: 'paint', optional: true },
};
export const TRACK_STYLES = {
  circuit: { label: 'Asphalt circuit', description: 'Asphalt, grass verges, red and white kerbs and concrete walls.', surfaces: {}, colors: ['#45464a', '#477329', '#b8b9b2'] },
  rally: { label: 'Dirt rally', description: 'A dirt road through grass, with stone walls.', surfaces: { road: 'dirt', wall: 'stone', curb: 'dirt', ramp: 'woodramp', rampside: 'planks' }, colors: ['#80542e', '#477329', '#86745d'] },
  desert: { label: 'Desert', description: 'Sand on the road, verges and surrounding ground.', surfaces: { road: 'sand', offroad: 'sand', terrain: 'sand', curb: 'stone', wall: 'stone', ramp: 'woodramp', rampside: 'planks' }, colors: ['#c8aa6d', '#ddc28c', '#86745d'] },
  snow: { label: 'Snow', description: 'A snowy road and landscape with concrete barriers.', surfaces: { road: 'snow', offroad: 'snow', terrain: 'snow', curb: 'snow' }, colors: ['#dce5ec', '#f1f5fa', '#b8b9b2'] },
  castle: { label: 'Stone castle', description: 'Stone paving and masonry, surrounded by grass.', surfaces: { road: 'stone', wall: 'stone', curb: 'stone', support: 'stone', ramp: 'woodramp', rampside: 'planks' }, colors: ['#86745d', '#477329', '#766854'] },
};
// Surfaces drawn for a whole ramp, as a picture of the person's own is; the others tile over it.
export const RAMP_SURFACES = ['ramp', 'woodramp'];
export function trackMaterials(params = {}) {
  const style = TRACK_STYLES[params.style] || TRACK_STYLES.circuit;
  return Object.fromEntries(Object.entries(MATERIAL_ROLES).map(([role, defaults]) => {
    const override = params.textures?.[role], surface = override?.surface || style.surfaces[role] || defaults.surface;
    return [role, { color: SURFACES[surface]?.color || SURFACES[defaults.surface].color, surface,
      gameTexture: !override?.image && (surface === 'boost' || (params.textureSource !== 'builtin' && !override?.surface)),
      ...(override?.image ? { image: override.image } : {}), repeat: override?.repeat ?? 1 }];
  }));
}
