// How far into a lap each checkpoint is, the way Lorenzi's KMP Editor shows it ("Lap Completion"):
// groups are layered from the group of the lap checkpoint (type 0) along their links, and a
// checkpoint is at (its place in its group / group length + its group's layer) / (layers). Groups
// side by side, the two ways of a fork, share a layer.

export function checkpointLayers(groups) {
  if (!groups?.length) return { layers: [], count: 0, start: -1 };
  let start = groups.findIndex((g) => g.points.some((p) => p.type === 0));
  if (start < 0) start = 0;
  const layers = groups.map(() => -1);
  layers[start] = 0;
  const queue = [start];
  while (queue.length) {
    const gi = queue.shift();
    for (const n of groups[gi].next || []) {
      if (n === start || n < 0 || n >= groups.length || layers[n] >= 0) continue;
      layers[n] = layers[gi] + 1;
      queue.push(n);
    }
  }
  return { layers, count: Math.max(0, ...layers) + 1, start };
}

// { layer, percent } of checkpoint `index` of group `groupIndex`, or null for a group the links do
// not reach from the lap checkpoint.
export function checkpointProgress(groups, groupIndex, index) {
  const { layers, count, start } = checkpointLayers(groups);
  const layer = layers[groupIndex];
  if (layer === undefined || layer < 0) return null;
  const points = groups[groupIndex].points;
  // In the lap checkpoint's group the lap begins at that checkpoint, not at the group's first one.
  const offset = groupIndex === start ? Math.max(0, points.findIndex((p) => p.type === 0)) : 0;
  const place = ((index - offset) % points.length + points.length) % points.length;
  return { layer, layers: count, percent: ((place / points.length + layer) / count) * 100 };
}
