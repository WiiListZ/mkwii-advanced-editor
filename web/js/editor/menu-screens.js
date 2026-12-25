// Menu screens of the game generated from its own files (Scene/UI/*.szs): layouts, textures and
// fonts drawn by LayoutRenderer, with the text being edited placed in the game's text box.
// The screens list which controls the game shows and where (as the game code does); 3D models and
// course movies are not drawn.

import { isYaz0, yaz0Decompress } from '../formats/yaz0.js';
import { parseU8, listFiles } from '../formats/u8.js';
import { decodeTexture } from '../formats/brres.js';
import { parseBRFNT } from '../formats/brfnt.js';
import { parseBRLYT, parseBRLAN, parseBRCTR, parseTPL } from '../formats/brlyt.js';
import { LayoutRenderer, posed } from './layout-render.js';

export class MenuAssets {
  // read(name) -> Promise<Uint8Array | null>, name relative to the Scene/UI folder ("MenuSingle.szs")
  constructor(read) {
    this.read = read;
    this.archives = new Map();
    this.textures = new Map();
    this.fonts = new Map();
    this.parsed = new Map();
    // Files changed in the screen editor, by path: they take the place of the archives' own.
    this.changed = new Map();
    // Whether the controls are placed as on a 16:9 television; every pane drawn is noted in `trace`, when there is one.
    this.wide = false;
    this.stretch = false; // see LayoutRenderer.draw
    this.trace = null;
    this.textureId = 0;
    this.renderer = new LayoutRenderer({
      textures: (n) => this.texture(n), fonts: (n) => this.font(n),
      fallbackFonts: () => ['kart_kanji_font.brfnt', 'tt_kart_extension_font.brfnt'].map((n) => this.font(n)),
    });
  }

  // Loads archives (in order: later ones override files of earlier ones, like the language archive).
  async load(names) {
    for (const name of names) {
      if (this.archives.has(name)) continue;
      let data = await this.read(name).catch(() => null);
      if (!data) { this.archives.set(name, null); continue; }
      if (isYaz0(data)) data = yaz0Decompress(data);
      const files = new Map();
      for (const f of listFiles(parseU8(data))) files.set(f.path.replace(/^\.\//, '').toLowerCase(), f.node.data);
      this.archives.set(name, files);
    }
  }

  // The file with this path, or (by name alone) the first one called so in any folder: its archive and its path.
  locate(path) {
    const lower = path.toLowerCase();
    let found = null;
    for (const [archive, files] of this.archives) {
      if (!files) continue;
      if (files.has(lower)) found = { archive, path: lower };
      else if (!found) for (const p of files.keys()) if (p.endsWith('/' + lower)) { found = { archive, path: p }; break; }
    }
    return found;
  }
  original(path) { const at = this.locate(path); return at ? this.archives.get(at.archive).get(at.path) : null; }
  file(path) { const at = this.locate(path); return at ? this.changed.get(at.path) ?? this.archives.get(at.archive).get(at.path) : null; }

  // The paths of every file of the archives loaded.
  paths() { return [...new Set([...this.archives.values()].filter(Boolean).flatMap((files) => [...files.keys()]))]; }

  // Puts changed files (path → bytes) in place of the archives' own; what was read from the ones that differ is read again.
  setChanged(files) {
    for (const path of new Set([...this.changed.keys(), ...files.keys()])) {
      if (this.changed.get(path) === files.get(path)) continue;
      this.parsed.delete(path);
      this.textures.delete(path);
    }
    this.changed = files;
  }

  get(path, parse) {
    const key = path.toLowerCase();
    if (!this.parsed.has(key)) {
      const data = this.file(path);
      let value = null;
      try { value = data ? parse(data) : null; } catch (e) { console.warn(`Could not read ${path}:`, e); }
      this.parsed.set(key, value);
    }
    return this.parsed.get(key);
  }

  layout(path) { return this.get(path, parseBRLYT); }
  anim(path) { return this.get(path, parseBRLAN); }
  ctrl(path) { return this.get(path, parseBRCTR); }

  // Where a texture of a layout is: in the folder of its own control first, since others can have one with the same name.
  texturePath(name, folder = this.folder) {
    return (folder && this.locate(`${folder}/timg/${name}`)?.path) || this.locate(name)?.path || name.toLowerCase();
  }

  texture(name) {
    const path = this.texturePath(name);
    if (this.textures.has(path)) return this.textures.get(path);
    let tex = null;
    const data = this.file(path);
    if (data) {
      try {
        const [{ image, palette }] = parseTPL(data);
        tex = { id: ++this.textureId, width: image.width, height: image.height, rgba: decodeTexture(image, palette) };
      } catch (e) { console.warn(`Could not decode ${name}:`, e); }
    }
    this.textures.set(path, tex);
    return tex;
  }

  font(name) {
    if (this.fonts.has(name)) return this.fonts.get(name);
    const data = this.file(name);
    let font = null;
    try { font = data ? parseBRFNT(data) : null; } catch { font = null; }
    this.fonts.set(name, font);
    return font;
  }

  // Draws one control (BRCTR) at a placement, posed by animations at their first frame.
  // Placement of a control variant, e.g. an anchor of a "NULL" control the game puts others under.
  place(folder, ctrlName, variant) {
    const ctrl = this.ctrl(`${folder}/ctrl/${ctrlName}.brctr`);
    // No variant: the layout at the origin (the caller places it).
    const v = variant === null ? null : ctrl?.variants.find((x) => x.name === variant) || ctrl?.variants[0];
    const at = v && (this.wide ? v.wide : v.standard);
    return at ? { x: at.x, y: at.y, scale: at.sx, scaleY: at.sy } : { x: 0, y: 0, scale: 1, scaleY: 1 };
  }

  // A control attached by the game to a named pane in another layout (e.g. the controller
  // illustration inside RecognizePadWindow). Include ancestor transforms and modded positions.
  panePlacement(folder, ctrlName, variant, paneName) {
    const ctrl = this.ctrl(`${folder}/ctrl/${ctrlName}.brctr`);
    const layout = ctrl && this.layout(`${folder}/blyt/${ctrl.layout}.brlyt`);
    if (!layout) return null;
    const base = this.place(folder, ctrlName, variant);
    const visit = (pane, m) => {
      const r = pane.rot[2] * Math.PI / 180, co = Math.cos(r), si = Math.sin(r);
      const [sx, sy] = pane.scale, [x, y] = pane.trans;
      const n = { a: (m.a * co + m.c * si) * sx, b: (m.b * co + m.d * si) * sx,
        c: (-m.a * si + m.c * co) * sy, d: (-m.b * si + m.d * co) * sy,
        x: m.x + m.a * x + m.c * y, y: m.y + m.b * x + m.d * y };
      if (pane.name === paneName) return { x: n.x, y: n.y, scale: Math.hypot(n.a, n.b) };
      for (const child of pane.children) { const found = visit(child, n); if (found) return found; }
      return null;
    };
    return visit(layout.root, { a: base.scale, b: 0, c: 0, d: base.scale, x: base.x, y: base.y });
  }

  // Draws one control (BRCTR) at its placement (moved by `at`), posed by animations at a frame.
  drawControl(ctx, folder, ctrlName, variant, { at = null, anims = [], text = {}, texture = {}, hide = [], show = [], frame = 0, unlimitedText = false } = {}) {
    const ctrl = this.ctrl(`${folder}/ctrl/${ctrlName}.brctr`);
    if (!ctrl) return false;
    const layout = this.layout(`${folder}/blyt/${ctrl.layout}.brlyt`);
    if (!layout) return false;
    const place = this.place(folder, ctrlName, variant);
    const prefix = `${folder}/anim/${ctrl.layout}_`;
    // The variant that places it: the one asked for, or the first when there is no such one; none when the caller places it.
    const placed = variant === null ? null : ctrl.variants.find((v) => v.name === variant) || ctrl.variants[0] || null;
    this.folder = folder;
    this.drawLayout(ctx, layout, {
      control: { folder, name: ctrlName, layout: ctrl.layout, variant: placed?.name ?? null, path: `${folder}/ctrl/${ctrlName}.brctr`.toLowerCase(), layoutPath: `${folder}/blyt/${ctrl.layout}.brlyt`.toLowerCase(), by: at?.scale ?? 1 },
      x: place.x * (at?.scale ?? 1) + (at?.x ?? 0), y: place.y * (at?.scale ?? 1) + (at?.y ?? 0), scale: place.scale * (at?.scale ?? 1), scaleY: place.scaleY * (at?.scaleY ?? at?.scale ?? 1),
      anims: anims.map((a) => (a.includes('/') ? a : `${prefix}${a.replace(/@.*$/, '')}.brlan${a.match(/@.*$/)?.[0] ?? ''}`)), text, texture, hide, show, frame, unlimitedText,
    });
    return true;
  }

  drawLayout(ctx, layout, { x = 0, y = 0, scale = 1, scaleY = scale, control = null, folder = '', anims = [], text = {}, texture = {}, hide = [], show = [], frame = 0, unlimitedText = false } = {}) {
    // "name@end" poses an animation at its last frame (a settled state), "name@12" at frame 12.
    const poses = anims.map((spec) => {
      const [path, at] = spec.split('@');
      const anim = this.anim(path.includes('/') ? path : `${folder}/anim/${path}`);
      return { anim, frame: at === 'end' ? anim?.frames ?? 0 : at ? Number(at) : frame };
    }).filter((a) => a.anim);
    this.renderer.draw(ctx, layout, { x, y, scale, scaleY, control, trace: this.trace, stretch: this.stretch, pose: posed(layout, poses), overrides: { text, texture, hide: new Set(hide), show: new Set(show), unlimitedText } });
  }
}
