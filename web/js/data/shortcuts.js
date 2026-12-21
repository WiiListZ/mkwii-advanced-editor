// Every mouse and keyboard shortcut of the editor, by where it works, for Help › Shortcuts.
// keys: the keys or mouse actions; " / " separates alternatives, each shown as its own key.
// Keep in step with the handlers: Editor.handleKey (editor.ts), the viewport (viewport.js), the
// track creator (TrackGeneratorDialog.tsx), the previews and the windows with their own history.

export const SHORTCUT_GROUPS = [
  {
    title: 'Files and windows',
    items: [
      { keys: 'Ctrl+O', action: 'Open a track' },
      { keys: 'Ctrl+S', action: 'Save' },
      { keys: 'Ctrl+Shift+S', action: 'Save as' },
      { keys: 'Ctrl+N', action: 'Create a new track (track creator)' },
      { keys: 'Ctrl+PageUp / Ctrl+PageDown', action: 'Previous / next track of the tracks folder' },
      { keys: 'Ctrl+,', action: 'Settings' },
      { keys: 'F1', action: 'Help center' },
      { keys: 'Ctrl+/', action: 'This list of shortcuts' },
    ],
  },
  {
    title: 'Editing and selection',
    items: [
      { keys: 'Ctrl+Z', action: 'Undo' },
      { keys: 'Ctrl+Y / Ctrl+Shift+Z', action: 'Redo' },
      { keys: 'Ctrl+C', action: 'Copy the selection (points, objects, areas… or a track model piece)' },
      { keys: 'Ctrl+V', action: 'Paste (in the 2D map: under the mouse)' },
      { keys: 'Ctrl+D', action: 'Duplicate the selection' },
      { keys: 'Ctrl+X / Delete / Backspace', action: 'Delete the selection' },
      { keys: 'Ctrl+A', action: 'Select all of the same kind' },
      { keys: 'Esc', action: 'Cancel the tool, then the drag, then clear the selection' },
      { keys: 'Click', action: 'Select' },
      { keys: 'Shift+click', action: 'Add to the selection' },
      { keys: 'Ctrl+click', action: 'Add to or take out of the selection' },
      { keys: 'Drag on empty space', action: 'Box selection' },
      { keys: 'Alt+click', action: 'Select one piece of an imported model or a road (a plain click takes all of it)' },
      { keys: 'Right click', action: 'Context menu (without dragging)' },
      { keys: 'A', action: 'Add a point after the selected route point, checkpoint or group' },
      { keys: 'Shift+click', action: 'While adding: place several, one per click' },
    ],
  },
  {
    title: 'Moving things',
    items: [
      { keys: 'W / E / R', action: 'Move / Rotate / Scale (when the 3D view does not have the focus)' },
      { keys: 'G', action: 'Snap the selection to the ground' },
      { keys: 'Drag X / Y / Z', action: 'In the Inspector, drag a coordinate label to change it quickly' },
    ],
  },
  {
    title: '3D view',
    items: [
      { keys: 'Right drag', action: 'Look around' },
      { keys: 'Middle drag', action: 'Pan' },
      { keys: 'Wheel', action: 'Zoom towards the cursor' },
      { keys: 'Alt+left drag', action: 'Orbit (laptops)' },
      { keys: 'Right drag + W A S D / Q E', action: 'Fly, and go down / up (Shift: faster)' },
      { keys: 'Wheel while holding the right button', action: 'Change the camera speed' },
      { keys: 'Click the 3D view, then W A S D / Q E', action: 'Fly without holding a mouse button' },
      { keys: 'F / Double-click', action: 'Focus the selection' },
      { keys: 'Home', action: 'Frame the whole track' },
      { keys: 'T', action: 'Top view' },
    ],
  },
  {
    title: '2D map',
    items: [
      { keys: 'Q / E', action: 'Turn the selection by 15° (Shift: 90°)' },
      { keys: 'Ctrl+V', action: 'Paste under the mouse' },
    ],
  },
  {
    title: 'Drawing collision',
    items: [
      { keys: 'Enter', action: 'Finish the shape' },
      { keys: 'Backspace', action: 'Take back the last point' },
    ],
  },
  {
    title: 'Cameras tab (intro)',
    items: [
      { keys: 'K', action: 'Add or update the keyframe at the playhead, from the view' },
      { keys: 'Space', action: 'Play / stop the intro' },
      { keys: ', / .', action: 'Previous / next keyframe' },
      { keys: '← / →', action: 'Move the playhead one frame (Shift: one second)' },
      { keys: 'Delete', action: 'Remove the keyframe at the playhead' },
      { keys: 'Esc', action: 'While watching the intro: back to editing' },
    ],
  },
  {
    title: 'Drive preview and ghosts',
    items: [
      { keys: 'Space', action: 'Play / pause' },
      { keys: 'Esc', action: 'Leave the drive preview, back to editing' },
      { keys: '← / →', action: 'On the timeline: two seconds back / on (Shift: ten)' },
      { keys: 'Home / End', action: 'On the timeline: the start / the end' },
      { keys: 'Click the timeline', action: 'Jump to that moment' },
      { keys: '← / →', action: 'Ghost window: one frame back / on (Shift: ten)' },
    ],
  },
  {
    title: 'Track creator and street creator',
    items: [
      { keys: 'Ctrl+Z', action: 'Undo a change to the layout' },
      { keys: 'Ctrl+Y / Ctrl+Shift+Z', action: 'Redo' },
      { keys: 'Click the road', action: 'Add a point there (where the yellow + shows)' },
      { keys: 'Double-click', action: 'Off the road: add a point there, joined to the selected one' },
      { keys: 'Drag a point', action: 'Move it' },
      { keys: 'Right click / Delete', action: 'Remove the point' },
      { keys: '← → ↑ ↓', action: 'Nudge the selected point (Shift: further)' },
      { keys: '↑ / ↓', action: 'Height tool or 3D preview: raise / lower the selected point (Shift: more)' },
      { keys: 'Shift+drag', action: 'Height tool: finer control' },
      { keys: 'Wheel', action: 'Zoom the map' },
      { keys: 'Middle drag / Alt+drag', action: 'Pan the map' },
      { keys: 'Shift+click', action: 'Shortcut tool: a bend over the road' },
      { keys: 'Esc', action: 'Stop the shortcut being drawn, then go back to Edit points' },
    ],
  },
  {
    title: 'Number boxes',
    items: [
      { keys: '↑ / ↓', action: 'One step up / down (Shift: a bigger step)' },
      { keys: 'Wheel', action: 'Step the box that has the focus' },
      { keys: 'Drag the arrows', action: 'Drag the small arrows on the right up or down' },
      { keys: 'Enter', action: 'Confirm the value' },
    ],
  },
  {
    title: 'Windows with their own Undo',
    note: 'Sculpt, Minimap, Effects, Lighting, Game data, Skeleton and the texture painter.',
    items: [
      { keys: 'Ctrl+Z', action: 'Undo in the window' },
      { keys: 'Ctrl+Y / Ctrl+Shift+Z', action: 'Redo in the window' },
      { keys: 'Ctrl+S', action: 'Apply or save the window’s changes' },
    ],
  },
];

// The groups (and their shortcuts) that match a search, by keys, action or group title.
export function filterShortcuts(query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return SHORTCUT_GROUPS;
  return SHORTCUT_GROUPS.map((group) => {
    const title = group.title.toLowerCase();
    const items = group.items.filter((item) => {
      const text = `${title} ${item.keys} ${item.action}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    return { ...group, items };
  }).filter((group) => group.items.length);
}
