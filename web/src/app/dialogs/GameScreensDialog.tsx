// Beta: the screens of the game (race, pause, menus, messages) as they are on the television, to move, resize and
// recolour their pieces and to paint on, recolour or replace their pictures. Changes are kept as single values (screen-edits.js), and
// Save makes them in every archive of Scene/UI that has the same files, in every language.

import * as React from "react";
import { ChevronDown, ChevronRight, Download, EyeOff, FolderOpen, Languages, LoaderCircle, Paintbrush, Redo2, Replace, RotateCcw, Save, Search, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SelectBox } from "@/components/ui/select-box";
import { cn } from "@/lib/utils";
import { api, FILTERS } from "../../../js/api.js";
import { CONTROL_ARCHIVES, controlScreens, drawScreen, messagesOf, SCREEN_GROUPS } from "../../../js/editor/game-screens.js";
import { MenuAssets } from "../../../js/editor/menu-screens.js";
import { animatedColours, animatedFields, animationsOf, editAt, editedFiles, hasEdits, keyOfPane, materialValues, NO_EDITS, paneKeys, paneValues, picturesOf, withEdit, withoutEdits, withPicture } from "../../../js/editor/screen-edits.js";
import { boxOf, controlBox, controlsOf, cornersOf, movementIn, pieceAt, snapped } from "../../../js/editor/screen-pieces.js";
import { parseTPL, replaceTPL } from "../../../js/formats/brlyt.js";
import { decodeTexture } from "../../../js/formats/brres.js";
import { buildU8, listFiles, parseU8 } from "../../../js/formats/u8.js";
import { InfoTip } from "../common";
import { pictureAsTPL } from "../cups";
import { dialogs } from "../dialogs-store";
import { editor } from "../editor";
import { forgetGameTextAssets } from "../game-text-assets";
import { NumberField } from "../number-field";
import { TexturePainter } from "../panels/TexturePainter";

const LANGUAGES: Record<string, string> = { E: "English", I: "Italian", F: "French", G: "German", S: "Spanish", J: "Japanese", K: "Korean", U: "English (US)", M: "Spanish (Americas)", Q: "French (Canada)" };
const languageOf = (name: string) => name.match(/_([A-Z])\.szs$/)?.[1] || "";
const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, "")}\\${name}`;
const NONE: any[] = [];
const DOTS = 2; // canvas pixels for each unit of the screen
const toHex = (c: number[]) => "#" + c.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const PIECE: Record<string, string> = { pan: "group", pic: "picture", txt: "text", wnd: "window", bnd: "area" };
// Dragged places and sizes, without a tail of decimals.
const tidy = (v: number, digits = 2) => { const by = 10 ** digits; return Math.round(v * by) / by; };
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);

type Edits = typeof NO_EDITS & Record<string, any>;
// What is selected: a control on the screen, or one piece of it.
interface Selection { control: string; piece: string | null }
interface Target { name: string; tree: any; files: Map<string, Uint8Array>; paths: Map<string, any>; use: boolean }

function Row({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return <div className="flex items-center gap-2 text-xs"><span className="flex w-20 shrink-0 items-center gap-1 text-muted-foreground">{label}{help && <InfoTip title={label} text={help} />}</span>{children}</div>;
}

function Colour({ label, value, onValue }: { label: string; value: number[]; onValue: (value: number[]) => void }) {
  return <input type="color" aria-label={label} title={label} value={toHex(value)} onChange={(e) => onValue([...fromHex(e.target.value), ...value.slice(3)])} className="h-7 w-10 shrink-0 cursor-pointer rounded border bg-transparent p-0.5" />;
}

const decodePicture = (data: Uint8Array) => { const [{ image, palette }] = parseTPL(data); return { width: image.width, height: image.height, format: image.format, pixels: Uint8ClampedArray.from(decodeTexture(image as any, palette as any)) }; };
const nothing = () => {};

// One picture, with the buttons to paint on it, take it out and put another in its place.
function Picture({ name, picture, changed, open, onEdit, onReplace, onSave, onReset }: { name: string; picture: any; changed: boolean; open: boolean; onEdit: () => void; onReplace: () => void; onSave: () => void; onReset: () => void }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    if (!canvas.current || !picture) return;
    canvas.current.width = picture.width; canvas.current.height = picture.height;
    canvas.current.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(picture.rgba), picture.width, picture.height), 0, 0);
  }, [picture]);
  return <div className={cn("flex items-center gap-2 rounded-md border p-1.5", open && "border-primary")} data-screen-picture={name}>
    <button type="button" disabled={!picture} onClick={onEdit} data-edit-picture aria-label={`Edit ${name}`} title="Paint on it, change its colours, mirror it" className="flex size-14 shrink-0 items-center justify-center rounded bg-neutral-600"><canvas ref={canvas} className="max-h-full max-w-full" /></button>
    <div className="min-w-0 flex-1">
      <div className="truncate text-[11px]" title={name}>{name}</div>
      <div className="text-[11px] text-muted-foreground">{picture ? `${picture.width}×${picture.height}` : "Not found"}</div>
      <div className="flex gap-0.5">
        <Button size="icon-sm" variant="ghost" title="Edit: paint, colours, mirror, another picture on top" aria-label={`Open ${name}`} disabled={!picture} onClick={onEdit}><Paintbrush /></Button>
        <Button size="icon-sm" variant="ghost" title="Replace with a picture" aria-label={`Replace ${name}`} disabled={!picture} onClick={onReplace}><Replace /></Button>
        <Button size="icon-sm" variant="ghost" title="Save as PNG" aria-label={`Save ${name} as PNG`} disabled={!picture} onClick={onSave}><Download /></Button>
        {changed && <Button size="icon-sm" variant="ghost" title="Back to the original" aria-label={`Restore ${name}`} onClick={onReset}><RotateCcw /></Button>}
      </div>
    </div>
  </div>;
}

export function GameScreensDialog({ close }: { close: (value: any) => void }) {
  const [folder, setFolder] = React.useState(() => editor.workspacePath("Scene", "UI") || localStorage.getItem("mkwii-ui-folder") || "");
  const [names, setNames] = React.useState<string[]>([]);
  const [language, setLanguage] = React.useState("");
  const [screen, setScreen] = React.useState<any>(SCREEN_GROUPS[0].screens[0]);
  const [query, setQuery] = React.useState("");
  const [open, setOpen] = React.useState<Set<string>>(() => new Set([SCREEN_GROUPS[0].label]));
  const [single, setSingle] = React.useState<Record<string, any[]>>({});
  const [wide, setWide] = React.useState(true);
  const [both, setBoth] = React.useState(true);
  // The files read, and for which archives: a screen is not drawn with those of the one before.
  const [loaded, setLoaded] = React.useState<{ needs: string; assets: any } | null>(null);
  const needs = screen.archives.join(" "), assets = loaded?.needs === needs ? loaded.assets : null;
  // What the last drawing had on it: nothing yet, for a screen that is not drawn.
  const [shown, setShown] = React.useState<{ screen: any; assets: any; controls: any[] } | null>(null);
  const controls = assets && shown?.assets === assets && shown.screen === screen ? shown.controls : NONE;
  const [busy, setBusy] = React.useState("");
  const [error, setError] = React.useState("");
  const [selection, setSelection] = React.useState<Selection | null>(null);
  const [hover, setHover] = React.useState<number[][] | null>(null);
  const [guides, setGuides] = React.useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [targets, setTargets] = React.useState<Target[] | null>(null);
  const [saves, setSaves] = React.useState(0);
  const [pictureQuery, setPictureQuery] = React.useState("");
  const [painting, setPainting] = React.useState<{ path: string; name: string } | null>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null), overlay = React.useRef<SVGSVGElement>(null), stage = React.useRef<HTMLDivElement>(null);

  // ---- Changes, with Undo ----
  const [edits, setEditsState] = React.useState<Edits>(NO_EDITS);
  const current = React.useRef<Edits>(edits), past = React.useRef<Edits[]>([]), future = React.useRef<Edits[]>([]), group = React.useRef("");
  const show = (next: Edits) => { current.current = next; setEditsState(next); };
  // `name`: consecutive changes with the same one (typing a colour, holding an arrow) are one step.
  const change = (next: Edits, name = "") => {
    if (next === current.current) return;
    if (!name || name !== group.current) past.current = [...past.current.slice(-199), current.current];
    group.current = name; future.current = [];
    show(next);
  };
  const step = (from: React.MutableRefObject<Edits[]>, to: React.MutableRefObject<Edits[]>) => {
    const next = from.current.at(-1);
    if (!next) return;
    from.current = from.current.slice(0, -1); to.current = [...to.current, current.current]; group.current = "";
    show(next);
  };
  const undo = () => step(past, future), redo = () => step(future, past);
  const forget = () => { past.current = []; future.current = []; group.current = ""; show(NO_EDITS); setSelection(null); setPainting(null); };

  // ---- Files ----
  const archives = React.useRef(new Map<string, Promise<Uint8Array>>());
  const read = React.useCallback((name: string) => {
    if (!archives.current.has(name)) archives.current.set(name, api.readPath(join(folder, name)).then((file: any) => api.decodeArchiveBytes(file.data, file.path)));
    return archives.current.get(name)!;
  }, [folder]);
  React.useEffect(() => {
    archives.current.clear(); setSingle({}); setError("");
    if (!folder) { setNames([]); return; }
    api.listDir(folder, ["szs"]).then((list: string[]) => {
      setNames(list);
      const found = [...new Set(list.map(languageOf).filter(Boolean))];
      setLanguage((now) => found.includes(now) ? now : found.includes("E") ? "E" : found[0] || "");
      if (!list.some((name) => /^(Race|MenuSingle)\.szs$/i.test(name))) setError("This folder has no Race.szs or MenuSingle.szs. Choose the game's files\\Scene\\UI folder.");
    }).catch((e: any) => { setNames([]); setError(e.message); });
  }, [folder]);
  const languages = [...new Set(names.map(languageOf).filter(Boolean))];
  const load = React.useCallback(async (list: string[]) => {
    const made = new MenuAssets(read);
    for (const name of list) await made.load([name, ...(name !== "Font.szs" && language ? [name.replace(/\.szs$/, `_${language}.szs`)] : [])].filter((one) => names.includes(one)));
    return made;
  }, [read, language, names]);
  React.useEffect(() => {
    if (!names.length) return;
    let cancelled = false;
    setBusy("Reading the screen…"); setError("");
    load(needs.split(" ")).then((made) => { if (!cancelled) { setLoaded({ needs, assets: made }); setBusy(""); } }).catch((e: any) => { if (!cancelled) { setLoaded(null); setBusy(""); setError(e.message); } });
    return () => { cancelled = true; };
  }, [load, needs, saves]); // eslint-disable-line react-hooks/exhaustive-deps
  const lookup = React.useMemo(() => assets && messagesOf(assets), [assets]);
  // The files as they are in the game, of what is loaded: what the changes are made to.
  const originals = React.useMemo(() => {
    const files = new Map<string, Uint8Array>();
    if (assets) for (const path of assets.paths()) files.set(path, assets.original(path));
    return files;
  }, [assets]);

  // ---- The picture ----
  const width = (wide ? 832 : 608) * DOTS, height = 456 * DOTS;
  React.useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !assets) return;
    try {
      assets.setChanged(editedFiles(originals, edits));
      assets.wide = wide; assets.trace = [];
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(0, 0, width, height);
      drawScreen(assets, ctx, screen, lookup);
      setShown({ screen, assets, controls: controlsOf(assets.trace) });
      setError("");
    } catch (e: any) { console.error(e); setShown(null); setError(`This screen could not be drawn: ${e.message}`); }
  }, [assets, screen, edits, wide]); // eslint-disable-line react-hooks/exhaustive-deps

  const entry = selection && controls.find((one) => one.id === selection.control) || null;
  const layout = entry && assets?.layout(entry.control.layoutPath);
  const pieces: Map<string, any> = React.useMemo(() => layout ? paneKeys(layout) : new Map(), [layout]);
  const pane = selection?.piece ? pieces.get(selection.piece) || null : null;
  const variant = entry && entry.control.variant !== null ? assets?.ctrl(entry.control.path)?.variants.find((v: any) => v.name === entry.control.variant) || null : null;
  const itemOf = (of: any, key: string | null) => key && of ? of.items.find((item: any) => item.pane.offset === pieces.get(key)?.offset) || null : null;
  const item = itemOf(entry, selection?.piece ?? null);
  const anims = React.useMemo(() => entry && assets ? animationsOf(assets.paths(), entry.control.layoutPath).map((path) => assets.anim(path)).filter(Boolean) : [], [assets, entry?.control.layoutPath]); // eslint-disable-line react-hooks/exhaustive-deps
  const moving = React.useMemo(() => pane && selection?.piece ? animatedFields(anims, selection.piece) : new Set<string>(), [anims, pane, selection?.piece]);

  // ---- Making changes ----
  const setPane = (base: Edits, layoutPath: string, key: string, own: any, values: Record<string, any>) => {
    let next = base;
    for (const [field, value] of Object.entries(values)) next = withEdit(next, ["panes", layoutPath, key, field], own[field], value) as Edits;
    return next;
  };
  // A control has a place for 4:3 and one for 16:9: `values` are for the one shown, and the other follows.
  const setPlace = (base: Edits, control: any, own: any, values: Record<string, number>) => {
    let next = base;
    const shown = wide ? "wide" : "standard", other = wide ? "standard" : "wide";
    for (const [field, value] of Object.entries(values)) {
      const was = own[shown][field];
      next = withEdit(next, ["controls", control.path, control.variant, shown, field], was, value) as Edits;
      if (!both) continue;
      const there = own[other][field], follows = field === "x" || field === "y" ? there + value - was : was ? there * value / was : value;
      next = withEdit(next, ["controls", control.path, control.variant, other, field], there, follows) as Edits;
    }
    return next;
  };
  const setMaterial = (name: string, field: string, value: number[]) => {
    const material = layout.materials.find((m: any) => m.name === name);
    change(withEdit(current.current, ["materials", entry.control.layoutPath, name, field], (materialValues(material) as any)[field], value) as Edits, `${name}.${field}`);
  };
  const editPane = (values: Record<string, any>, name = "") => pane && change(setPane(current.current, entry.control.layoutPath, selection!.piece!, paneValues(pane), values), name && `${selection!.piece}.${name}`);
  const editPlace = (values: Record<string, number>) => variant && change(setPlace(current.current, entry.control, variant, values));

  // How a movement on the canvas becomes one of the selected thing, at the moment a drag or an arrow starts.
  const stretch = () => assets.stretch ? width / 608 : DOTS;
  const mover = (): ((dx: number, dy: number) => Edits) | null => {
    if (!entry) return null;
    const base = current.current;
    if (!selection!.piece) {
      if (!variant) return null;
      const place = variant[wide ? "wide" : "standard"], across = stretch() * entry.control.by, down = DOTS * entry.control.by;
      return (dx, dy) => setPlace(base, entry.control, variant, { x: tidy(place.x + dx / across), y: tidy(place.y - dy / down) });
    }
    const parent = pane?.parent && entry.items.find((one: any) => one.pane === pane.parent);
    if (!pane || !parent) return null;
    const own = paneValues(pane), key = selection!.piece, path = entry.control.layoutPath;
    return (dx, dy) => { const [x, y] = movementIn(parent.matrix, dx, dy); return setPane(base, path, key, own, { x: tidy(own.x + x), y: tidy(own.y + y) }); };
  };
  // Bigger or smaller by a factor: a picture, a text or a window by its size, the rest by its scale.
  const sizer = (): ((by: number) => Edits) | null => {
    if (!entry) return null;
    const base = current.current;
    if (!selection!.piece) {
      if (!variant) return null;
      const place = variant[wide ? "wide" : "standard"];
      return (by) => setPlace(base, entry.control, variant, { sx: tidy(place.sx * by, 4), sy: tidy(place.sy * by, 4) });
    }
    if (!pane) return null;
    const own: any = paneValues(pane), key = selection!.piece, path = entry.control.layoutPath;
    const fields = pane.children.length || pane.kind === "pan" ? ["sx", "sy"] : pane.kind === "txt" ? ["w", "h", "fontW", "fontH"] : ["w", "h"];
    return (by) => setPane(base, path, key, own, Object.fromEntries(fields.map((field) => [field, tidy(own[field] * by, 4)])));
  };

  const chosenBox = item ? boxOf([item]) : selection?.piece ? null : entry && controlBox(entry);
  const outline: number[][] | null = item ? cornersOf(item) : chosenBox ? [[chosenBox.l, chosenBox.t], [chosenBox.r, chosenBox.t], [chosenBox.r, chosenBox.b], [chosenBox.l, chosenBox.b]] : null;
  const at = (e: { clientX: number; clientY: number }) => { const r = overlay.current!.getBoundingClientRect(); return [(e.clientX - r.left) * width / r.width, (e.clientY - r.top) * height / r.height]; };
  const drag = React.useRef<any>(null);
  // What a click chooses: the control under the pointer, or a piece of it once its pieces are being edited.
  const choiceAt = (x: number, y: number): { choice: Selection; box: number[][] } | null => {
    if (selection?.piece) {
      const inside = pieceAt(controls, x, y, selection.control);
      if (inside) return { choice: { control: inside.entry.id, piece: keyOfPane(assets.layout(inside.entry.control.layoutPath), inside.item.pane) }, box: cornersOf(inside.item) };
    }
    const found = pieceAt(controls, x, y);
    if (!found) return null;
    const box = controlBox(found.entry)!;
    return { choice: { control: found.entry.id, piece: null }, box: [[box.l, box.t], [box.r, box.t], [box.r, box.b], [box.l, box.b]] };
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || busy || targets || !assets) return;
    stage.current?.focus({ preventScroll: true });
    const [x, y] = at(e), resize = (e.target as Element).hasAttribute("data-screen-handle");
    if (!resize) {
      const found = choiceAt(x, y);
      // A drag inside the selected thing moves it, whatever is on top; a click there without moving chooses what is on top.
      const inside = chosenBox && x >= chosenBox.l && x <= chosenBox.r && y >= chosenBox.t && y <= chosenBox.b;
      if (!found && !inside) { setSelection(null); return; }
      if (!inside || (found && found.choice.control !== selection!.control)) { setSelection(found!.choice); drag.current = { x, y, fresh: true, id: e.pointerId }; }
      else drag.current = { x, y, click: found?.choice, id: e.pointerId };
    } else {
      const origin = item ? [item.matrix.e, item.matrix.f] : (() => {
        const place = variant[wide ? "wide" : "standard"], root = entry.items[0];
        // The point the control grows from: its own place, which its first piece can be away from.
        return [root.matrix.e - root.pane.trans[0] * stretch() * place.sx * entry.control.by, root.matrix.f + root.pane.trans[1] * DOTS * place.sy * entry.control.by];
      })();
      drag.current = { x, y, origin, id: e.pointerId, size: sizer() };
    }
    overlay.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (targets || !assets) return;
    const [x, y] = at(e), d = drag.current;
    if (!d) { const found = choiceAt(x, y); setHover(found && !same(found.choice, selection) ? found.box : null); return; }
    let dx = x - d.x, dy = y - d.y;
    if (!d.started) {
      if (Math.hypot(dx, dy) < 5) return;
      d.started = true; d.before = current.current; d.move = d.origin ? null : mover(); d.box = chosenBox;
      d.others = (selection?.piece ? [] : controls.filter((one) => one.id !== selection?.control)).map(controlBox).filter((box: any) => box && box.r - box.l < width * .9);
      setHover(null);
    }
    if (d.origin) {
      if (!d.size) return;
      const from = Math.hypot(d.x - d.origin[0], d.y - d.origin[1]), to = Math.hypot(x - d.origin[0], y - d.origin[1]);
      show(d.size(Math.max(.05, Math.min(20, to / Math.max(4, from)))));
      return;
    }
    if (!d.move) return;
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    if (d.box && !e.altKey) {
      const b = d.box, near = snapped({ l: b.l + dx, r: b.r + dx, t: b.t + dy, b: b.b + dy }, d.others, width, height, 7);
      dx += near.dx; dy += near.dy; setGuides({ x: near.x, y: near.y });
    } else setGuides({ x: null, y: null });
    show(d.move(dx, dy));
  };
  const up = () => {
    const d = drag.current;
    drag.current = null; setGuides({ x: null, y: null });
    if (!d) return;
    if (!d.started) { if (d.click) setSelection(d.click); return; }
    if (current.current === d.before) { if (!d.origin && !d.move) explainFixed(); return; }
    past.current = [...past.current.slice(-199), d.before]; future.current = []; group.current = "";
    setEditsState(current.current);
  };
  const explainFixed = () => toast.info(selection?.piece ? "This piece cannot be moved" : "The game places this control itself", { description: selection?.piece ? "It holds all the others: move the control instead." : "Double-click it to move its pieces." });
  const enter = (e: React.MouseEvent) => {
    if (busy || targets || !assets) return;
    const [x, y] = at(e), found = pieceAt(controls, x, y, selection?.control ?? null) || pieceAt(controls, x, y);
    if (found) setSelection({ control: found.entry.id, piece: keyOfPane(assets.layout(found.entry.control.layoutPath), found.item.pane) });
  };
  const keys = (e: React.KeyboardEvent) => {
    const typing = (e.target as HTMLElement).closest("input:not([type=range], [type=color], [type=checkbox]), textarea, [role=combobox]");
    if ((e.ctrlKey || e.metaKey) && !typing) {
      const key = e.key.toLowerCase();
      if (key === "z") { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) redo(); else undo(); return; }
      if (key === "y") { e.preventDefault(); e.stopPropagation(); redo(); return; }
      if (key === "s") { e.preventDefault(); e.stopPropagation(); void prepare(); return; }
    }
    e.stopPropagation();
    if (typing || targets) return;
    if (e.key === "Escape" && painting) { e.preventDefault(); setPainting(null); return; }
    if (e.key === "Escape" && selection) { e.preventDefault(); setSelection(selection.piece ? { control: selection.control, piece: null } : null); return; }
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, number[]>)[e.key];
    if (!arrow || !stage.current?.contains(e.target as Node) || !selection) return;
    e.preventDefault();
    const by = (e.shiftKey ? 10 : 1), go = mover();
    if (go) change(go(arrow[0] * by * (selection.piece ? DOTS : stretch() * entry!.control.by), arrow[1] * by * DOTS * (selection.piece ? 1 : entry!.control.by)), `arrow ${selection.control} ${selection.piece}`);
    else explainFixed();
  };

  // ---- Pictures ----
  const replacePicture = async (path: string, name: string) => {
    const file = await api.openFile([{ name: "Picture", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }], `Picture for ${name}`);
    if (!file) return;
    const own = originals.get(path)!;
    try { change(withPicture(current.current, path, own, await pictureAsTPL(own, file.data)) as Edits); }
    catch (e: any) { toast.error("Could not replace the picture", { description: e.message }); }
  };
  const savePicture = async (name: string, picture: any) => {
    const c = document.createElement("canvas");
    c.width = picture.width; c.height = picture.height;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(picture.rgba), picture.width, picture.height), 0, 0);
    const blob: Blob = await new Promise((done) => c.toBlob((b) => done(b!), "image/png"));
    const path = await api.chooseSavePath(name.replace(/\.tpl$/i, ".png"), FILTERS.png, "Save the picture");
    if (!path) return;
    try { await api.writeFile(path, new Uint8Array(await blob.arrayBuffer())); toast.success("Picture saved"); }
    catch (e: any) { toast.error("Could not save the picture", { description: e.message }); }
  };

  const paint = (path: string, name: string) => {
    // The eraser of the painter brings back the game's picture, not the one it was opened with.
    editor.textureOriginals.set(`screen:${path}`, decodePicture(originals.get(path)!).pixels);
    setPainting({ path, name });
  };
  const painted = painting && (((edits.textures as any)[painting.path]?.to ?? originals.get(painting.path)) as Uint8Array | undefined);
  // Formats 0 to 3 (I4, I8, IA4, IA8) keep how light each point is, and nothing of its colour.
  const greys = painted && parseTPL(painted)[0].image.format < 4;
  const paintPicture = (pixels: Uint8ClampedArray) => {
    try { change(withPicture(current.current, painting!.path, originals.get(painting!.path)!, replaceTPL(painted!, pixels)) as Edits); return true; }
    catch (e: any) { toast.error("Could not change the picture", { description: e.message }); return false; }
  };

  // ---- Saving ----
  // The archives the changes reach, each with its new files: the same control is in many of them.
  const prepare = async () => {
    if (!hasEdits(current.current) || busy) return;
    const found: Target[] = [], unread: string[] = [];
    for (const [n, name] of names.entries()) {
      setBusy(`Looking in ${name} (${n + 1}/${names.length})…`);
      try {
        const tree = parseU8(await api.decodeArchiveBytes((await api.readPath(join(folder, name))).data, join(folder, name)));
        const own = new Map<string, Uint8Array>(), paths = new Map<string, any>();
        for (const file of listFiles(tree)) { const path = file.path.replace(/^\.\//, "").toLowerCase(); own.set(path, file.node.data); paths.set(path, file.node); }
        const files = editedFiles(own, current.current);
        if (files.size) found.push({ name, tree, files, paths, use: true });
      } catch (e: any) { console.warn("Could not read", name, e); unread.push(name); }
    }
    setBusy("");
    if (unread.length) toast.warning(`Could not read ${unread.length === 1 ? unread[0] : `${unread.length} archives`}`, { description: unread.length > 1 ? unread.join(", ") : "It will not be changed." });
    if (!found.length) { toast.error("No archive of this folder has these files"); return; }
    setTargets(found);
  };
  const save = async () => {
    const chosen = targets!.filter((target) => target.use);
    let written = 0;
    try {
      for (const target of chosen) {
        setBusy(`Saving ${target.name} (${written + 1}/${chosen.length})…`);
        for (const [path, data] of target.files) target.paths.get(path).data = data;
        await api.writeFile(join(folder, target.name), buildU8(target.tree), { backup: editor.settings.keepBackups, edited: true, compress: "yaz0" });
        written++;
      }
      toast.success(`Screens saved in ${written} archive${written === 1 ? "" : "s"}`, { description: editor.settings.keepBackups ? "The first save keeps a .bak copy of each original archive." : "Backups are off in Settings." });
      forget();
    } catch (e: any) {
      toast.error("Could not save the screens", { description: `${e.message}${written ? ` ${written} of ${chosen.length} archives were saved.` : ""}` });
    }
    // What was read before is the old version, also for the other windows that show the game's screens.
    archives.current.clear(); setSingle({}); forgetGameTextAssets(); setTargets(null); setBusy(""); setSaves((n) => n + 1);
  };

  const leave = async (what: string) => !hasEdits(current.current) || await dialogs.confirm({ title: "Unsaved screen changes", description: `${what} discards the changes not saved yet.`, confirmLabel: "Discard changes", destructive: true });
  const requestClose = async () => { if (await leave("Closing")) close(null); };
  const chooseFolder = async () => {
    const path = await api.chooseFolder("Choose the game's files\\Scene\\UI folder", folder);
    if (!path || !(await leave("Opening another folder"))) return;
    localStorage.setItem("mkwii-ui-folder", path); forget(); setLoaded(null); setFolder(path);
  };
  const editText = async () => {
    if (!(await leave("Opening Game text"))) return;
    close(null);
    void dialogs.open("gameText", { folder, language });
  };

  // ---- The lists ----
  const toggle = (name: string) => setOpen((now) => { const next = new Set(now); if (!next.delete(name)) next.add(name); return next; });
  const openArchive = async (name: string) => {
    toggle(name);
    if (single[name]) return;
    try { const made = await load([name]); setSingle((now) => ({ ...now, [name]: controlScreens(name, made.paths()) })); }
    catch (e: any) { toast.error(`Could not read ${name}`, { description: e.message }); }
  };
  const pick = (next: any) => { setScreen(next); setSelection(null); setHover(null); setPainting(null); };
  const q = query.trim().toLowerCase();
  const has = (one: any) => one.archives.every((name: string) => names.includes(name));
  const listed = SCREEN_GROUPS.map((g: any) => ({ label: g.label, screens: g.screens.filter((s: any) => has(s) && (!q || s.label.toLowerCase().includes(q))) })).filter((g: any) => g.screens.length);
  const screenRow = (one: any) => <button key={one.key} type="button" data-screen={one.key} onClick={() => pick(one)} className={cn("block w-full truncate rounded px-2 py-1 pl-6 text-left text-xs hover:bg-accent", one.key === screen.key && "bg-accent font-medium")} title={one.label}>{one.label}</button>;
  const heading = (name: string, onClick: () => void, shown: boolean) => <button type="button" aria-expanded={shown} onClick={onClick} className="flex w-full items-center gap-1 rounded px-1 py-1 text-left text-xs font-medium hover:bg-accent">{shown ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}{name}</button>;

  const pieceRows = (one: any, depth: number, seen = new Map<any, string>([...pieces].map(([key, p]) => [p, key]))): React.ReactNode => {
    const key = seen.get(one)!;
    return <React.Fragment key={key}>
      <button type="button" data-piece={key} onClick={() => setSelection({ control: entry!.id, piece: key })} style={{ paddingLeft: 24 + depth * 10 }}
        className={cn("flex w-full items-center gap-1.5 rounded py-0.5 pr-2 text-left text-[11px] hover:bg-accent", selection?.piece === key && "bg-accent font-medium", !one.visible && "text-muted-foreground")}>
        <span className="truncate">{key}</span><span className="ml-auto shrink-0 text-muted-foreground">{PIECE[one.kind]}</span>{!one.visible && <EyeOff className="size-3 shrink-0" aria-label="Hidden" />}
      </button>
      {one.children.map((child: any) => pieceRows(child, depth + 1, seen))}
    </React.Fragment>;
  };

  const place = variant?.[wide ? "wide" : "standard"], values: any = pane && paneValues(pane);
  const number = (label: string, value: number, onValue: (value: number) => void, extra: any = {}) => <NumberField key={label} aria-label={label} commit className="h-7 min-w-0 flex-1 text-xs" value={value} onValue={onValue} {...extra} />;
  const percent = (label: string, value: number, onValue: (value: number) => void) => number(label, value * 100, (v) => onValue(v / 100), { step: 5 });
  const materials: any[] = pane && layout ? [...new Set<number>(pane.kind === "wnd" ? [pane.content.material, ...pane.frames.map((f: any) => f.material)] : pane.material !== undefined ? [pane.material] : [])].map((i) => layout.materials[i]).filter(Boolean) : [];
  const usersOf = (material: any) => [...pieces.values()].filter((p) => (p.kind === "wnd" ? [p.content.material, ...p.frames.map((f: any) => f.material)] : [p.material]).some((i: number) => layout.materials[i] === material)).length;
  const touched = entry && (selection!.piece
    ? !!editAt(edits, ["panes", entry.control.layoutPath, selection!.piece]) || materials.some((m) => editAt(edits, ["materials", entry.control.layoutPath, m.name]))
    : !!editAt(edits, ["controls", entry.control.path, entry.control.variant ?? ""]));
  const reset = () => {
    let next: any = current.current;
    if (!selection!.piece) next = withoutEdits(next, ["controls", entry!.control.path, entry!.control.variant]);
    else { next = withoutEdits(next, ["panes", entry!.control.layoutPath, selection!.piece]); for (const m of materials) next = withoutEdits(next, ["materials", entry!.control.layoutPath, m.name]); }
    change(next);
  };
  const dirty = hasEdits(edits);
  // The pictures of these materials, each once: they are found in the folder of their own control.
  // First the ones drawn now, which can be others: the game puts the items and the faces in while it runs.
  const pictureRows = (list: { layout: any; materials: any[]; control: any; anims: any[]; items: any[] }[]) => {
    const found = new Map<string, { name: string; folder: string }>();
    for (const one of list) for (const shown of one.items) for (const name of shown.alpha > .02 ? shown.pictures : []) {
      const path = assets.texturePath(name, one.control.folder);
      if (!found.has(path) && originals.has(path)) found.set(path, { name, folder: one.control.folder });
    }
    for (const one of list) for (const material of one.materials) for (const name of picturesOf(one.layout, material, one.anims)) {
      const path = assets.texturePath(name, one.control.folder);
      if (!found.has(path) && originals.has(path)) found.set(path, { name, folder: one.control.folder });
    }
    return pictureList(found);
  };
  const pictureList = (found: Map<string, { name: string; folder: string }>) => [...found].map(([path, { name, folder: of }]) => {
      assets.folder = of;
      const picture = assets.texture(name);
      return <Picture key={path} name={name} picture={picture} changed={!!(edits.textures as any)[path]} open={painting?.path === path} onEdit={() => paint(path, name)} onReplace={() => void replacePicture(path, name)} onSave={() => void savePicture(name, picture)} onReset={() => change(withPicture(current.current, path, originals.get(path)!, null) as Edits)} />;
    });
  const animsOf = (layoutPath: string) => animationsOf(assets.paths(), layoutPath).map((path) => assets.anim(path)).filter(Boolean);
  const ofControls = (list: any[]) => [...new Map(list.map((one) => [one.control.layoutPath, one])).values()].map((one) => { const own = assets.layout(one.control.layoutPath); return { layout: own, materials: own.materials, control: one.control, anims: animsOf(one.control.layoutPath), items: one.items }; });
  const wanted = pictureQuery.trim().toLowerCase();
  const matching = wanted ? [...originals.keys()].filter((path) => path.endsWith(".tpl") && path.split("/").at(-1)!.includes(wanted)).sort() : [];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3" onKeyDown={keys} data-game-screens>
      <div className="flex shrink-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <DialogTitle className="text-sm">Game screens (beta)</DialogTitle>
          <DialogDescription className="m-0 truncate text-xs" title={folder}>Move, resize and recolour what the game shows, from {folder ? "…\\" + folder.split(/[\\/]/).filter(Boolean).slice(-3).join("\\") : "the game's Scene\\UI folder"}.</DialogDescription>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="sm" variant="ghost" onClick={chooseFolder}><FolderOpen /> Folder…</Button>
          <Button size="icon-sm" variant="ghost" title="Close" aria-label="Close the screen editor" onClick={requestClose}><X /></Button>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {languages.length > 0 && <SelectBox aria-label="Language" value={language} onChange={(e) => { setLanguage(e.target.value); setSingle({}); setSelection(null); setPainting(null); }} className="h-8 w-44 text-xs">
          {languages.map((one) => <option key={one} value={one}>{LANGUAGES[one] || one} (_{one})</option>)}
        </SelectBox>}
        <SelectBox aria-label="Television" value={wide ? "wide" : "standard"} onChange={(e) => { setWide(e.target.value === "wide"); setHover(null); }} className="h-8 w-36 text-xs">
          <option value="wide">16:9 television</option><option value="standard">4:3 television</option>
        </SelectBox>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs"><Checkbox checked={both} onCheckedChange={(v) => setBoth(!!v)} aria-label="Move in 4:3 and 16:9 together" /> Move in 4:3 and 16:9 together</label>
        <InfoTip title="4:3 and 16:9" text="The game keeps two places for each control, one for each shape of television. With this on, moving or resizing a control here does the same in the other." />
        <div className="ml-auto flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!past.current.length || !!targets} onClick={undo}><Undo2 /></Button>
          <Button size="icon-sm" variant="ghost" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!future.current.length || !!targets} onClick={redo}><Redo2 /></Button>
          <Button size="sm" disabled={!dirty || !!busy || !!targets} onClick={() => void prepare()}><Save /> Save…</Button>
        </div>
      </div>
      {!folder && <p className="m-0 text-xs text-muted-foreground">Choose the game's files\Scene\UI folder to see its screens.</p>}
      {error && <p className="m-0 text-xs text-destructive">{error}</p>}

      <div className="grid min-h-0 flex-1 grid-cols-[230px_minmax(0,1fr)_270px] gap-3">
        <div className="flex min-h-0 flex-col gap-2">
          <div className="relative shrink-0">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a screen" aria-label="Find a screen" className="h-8 pl-7 text-xs" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-md border p-1" aria-label="Screens">
            {listed.map((g: any) => <div key={g.label}>{heading(g.label, () => toggle(g.label), !!q || open.has(g.label))}{(q || open.has(g.label)) && g.screens.map(screenRow)}</div>)}
            {names.length > 0 && <div className="px-1 pb-0.5 pt-2 text-[11px] text-muted-foreground">Every control, one by one</div>}
            {CONTROL_ARCHIVES.filter((name: string) => names.includes(name)).map((name: string) => {
              const rows = (single[name] || []).filter((one) => !q || one.label.toLowerCase().includes(q));
              return <div key={name}>{heading(name, () => void openArchive(name), open.has(name))}{open.has(name) && (single[name] ? rows.map(screenRow) : <div className="px-6 py-1 text-xs text-muted-foreground">Reading…</div>)}</div>;
            })}
          </div>
          <div className="max-h-[45%] min-h-24 shrink-0 overflow-y-auto rounded-md border p-1" aria-label="Controls of this screen">
            {controls.map((one) => {
              const chosen = one.id === selection?.control;
              return <div key={one.id}>
                <button type="button" data-control={one.id} onClick={() => setSelection({ control: one.id, piece: null })} className={cn("flex w-full items-baseline gap-1.5 rounded px-2 py-1 text-left text-xs hover:bg-accent", chosen && !selection?.piece && "bg-accent font-medium")} title={`${one.control.path}${one.control.variant ? ` · ${one.control.variant}` : ""}`}>
                  <span className="truncate">{one.control.name}</span><span className="ml-auto truncate text-[11px] text-muted-foreground">{one.control.variant}</span>
                </button>
                {chosen && layout?.root && pieceRows(layout.root, 0)}
              </div>;
            })}
            {!controls.length && <div className="p-2 text-xs text-muted-foreground">No controls on this screen.</div>}
          </div>
        </div>

        <div className="flex min-h-0 min-w-0 flex-col gap-2">
          <div ref={stage} tabIndex={0} aria-label="Screen" className="relative flex min-h-[180px] flex-1 items-center justify-center overflow-hidden rounded-md border bg-neutral-950 outline-none [container-type:size]">
            <div className="relative" style={{ aspectRatio: `${width} / ${height}`, width: `min(100cqw, calc(100cqh * ${width / height}))` }}>
              <canvas ref={canvas} width={width} height={height} data-screen-shown={assets && !busy ? screen.key : ""} className="absolute inset-0 size-full" />
              <svg ref={overlay} viewBox={`0 0 ${width} ${height}`} className="absolute inset-0 size-full touch-none select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(null)} onDoubleClick={enter}>
                {guides.x !== null && <line x1={guides.x} x2={guides.x} y1={0} y2={height} stroke="#f472b6" strokeWidth={1.5} />}
                {guides.y !== null && <line y1={guides.y} y2={guides.y} x1={0} x2={width} stroke="#f472b6" strokeWidth={1.5} />}
                {hover && <polygon points={hover.map((p) => p.join(",")).join(" ")} fill="none" stroke="#fff" strokeOpacity={.7} strokeWidth={2} strokeDasharray="7 5" />}
                {outline && <polygon data-screen-outline points={outline.map((p) => p.join(",")).join(" ")} fill="transparent" stroke="#38bdf8" strokeWidth={2.5} className={(selection?.piece ? pane?.parent : variant) ? "cursor-move" : ""} />}
                {outline && (selection?.piece ? pane : variant) && <rect data-screen-handle x={outline[2][0] - 9} y={outline[2][1] - 9} width={18} height={18} fill="#fff" stroke="#0284c7" strokeWidth={2.5} className="cursor-nwse-resize" />}
              </svg>
            </div>
            {busy && <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/60 text-xs text-white"><LoaderCircle className="size-4 animate-spin" /> {busy}</div>}
          </div>
          {painting && painted && <div className="flex h-[60%] min-h-0 shrink-0 flex-col gap-2 overflow-y-auto rounded-md border p-2.5" data-screen-painter={painting.name}>
            <div className="flex shrink-0 items-center gap-2 text-xs"><span className="truncate font-medium">{painting.name}</span><InfoTip title="Pictures" text="The picture keeps its size, its format and its number of colours, so it takes as much of the game's memory as before. It changes everywhere the game has this same picture; a language that has its own keeps it." /><Button size="icon-sm" variant="ghost" className="ml-auto" title="Close the picture (Esc)" aria-label="Close the picture" onClick={() => setPainting(null)}><X /></Button></div>
            {greys && <p className="m-0 shrink-0 text-[11px] text-muted-foreground">This picture only holds greys. Its colours are the ones of the pieces that show it: select the piece, then Colours.</p>}
            <TexturePainter key={painting.path} name={painting.name} bytes={painted} originalKey={`screen:${painting.path}`} tall decode={decodePicture} onPreview={nothing} onCommit={paintPicture} steps={{ undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 }} />
          </div>}
          <p className="m-0 shrink-0 text-[11px] text-muted-foreground">Click a control to select it, double-click to reach its pieces, Esc to go back. Drag or use the arrows to move (Shift: 10 at a time); Alt while dragging does not line up. 3D models and videos are not shown.</p>
        </div>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto rounded-md border p-3 [&>*]:shrink-0" aria-label="Values">
          {targets ? <>
            <div className="text-xs">These archives have the same controls. The ones left out keep their own.</div>
            <div className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setTargets(targets.map((t) => ({ ...t, use: true })))}>All</Button><Button size="sm" variant="ghost" onClick={() => setTargets(targets.map((t) => ({ ...t, use: false })))}>None</Button></div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {targets.map((target, i) => <label key={target.name} className="flex cursor-pointer items-center gap-2 py-1 text-xs"><Checkbox checked={target.use} onCheckedChange={(v) => setTargets(targets.map((t, j) => j === i ? { ...t, use: !!v } : t))} aria-label={target.name} /><span className="truncate">{target.name}</span><span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{target.files.size} file{target.files.size === 1 ? "" : "s"}</span></label>)}
            </div>
            <div className="flex shrink-0 gap-2"><Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setTargets(null)}>Cancel</Button><Button size="sm" disabled={!!busy || !targets.some((t) => t.use)} onClick={() => void save()}><Save /> Save {targets.filter((t) => t.use).length}</Button></div>
          </> : !entry ? <>
            <p className="m-0 text-xs text-muted-foreground">Select a control on the screen or in the list to change it, or edit one of the pictures of this screen:</p>
            <Input value={pictureQuery} onChange={(e) => setPictureQuery(e.target.value)} placeholder="Find any picture (item, cup, map…)" aria-label="Find a picture" className="h-8 shrink-0 text-xs" />
            {assets && !busy && (wanted ? pictureList(new Map(matching.slice(0, 60).map((path) => [path, { name: path.split("/").at(-1)!, folder: path.replace(/\/timg\/[^/]*$/, "") }]))) : pictureRows(ofControls(controls)))}
            {wanted && <p className="m-0 text-[11px] text-muted-foreground">{!matching.length ? "No picture with this name in the files of this screen." : matching.length > 60 ? `${matching.length - 60} more: write more of the name.` : ""}</p>}
          </> : <>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><div className="truncate text-xs font-medium">{selection!.piece ?? entry.control.name}</div><div className="truncate text-[11px] text-muted-foreground">{pane ? `${PIECE[pane.kind]} of ${entry.control.name}` : entry.control.variant || "placed by the game"}</div></div>
              {touched && <Button size="sm" variant="ghost" onClick={reset}><RotateCcw /> Reset</Button>}
            </div>
            {!selection!.piece && (place ? <>
              <Row label="Position" help="From the middle of the screen: right and up are positive.">{number("X", place.x, (x) => editPlace({ x }))}{number("Y", place.y, (y) => editPlace({ y }))}</Row>
              <Row label="Size %">{percent("Width %", place.sx, (sx) => editPlace({ sx }))}{percent("Height %", place.sy, (sy) => editPlace({ sy }))}</Row>
              {wide !== undefined && both && <p className="m-0 text-[11px] text-muted-foreground">Values for {wide ? "16:9" : "4:3"}; {wide ? "4:3" : "16:9"} follows.</p>}
            </> : <p className="m-0 text-xs text-muted-foreground">The game decides where this control goes. Its pieces can be changed: double-click it, or choose one in the list.</p>)}
            {!selection!.piece && <Button size="sm" variant="secondary" onClick={() => { const first = entry.items.find((one: any) => one.pane.kind !== "pan" && one.alpha > .02) || entry.items[0]; setSelection({ control: entry.id, piece: keyOfPane(layout, first.pane) }); }}>Edit its pieces</Button>}
            {!selection!.piece && pictureRows(ofControls([entry]))}
            {pane && <>
              <Row label="Position" help="From the piece that holds it: right and up are positive.">{number("X", values.x, (x) => editPane({ x }))}{number("Y", values.y, (y) => editPane({ y }))}</Row>
              <Row label="Size">{number("Width", values.w, (w) => editPane({ w }), { min: 0 })}{number("Height", values.h, (h) => editPane({ h }), { min: 0 })}</Row>
              <Row label="Scale %">{percent("Scale X %", values.sx, (sx) => editPane({ sx }))}{percent("Scale Y %", values.sy, (sy) => editPane({ sy }))}</Row>
              <Row label="Rotation">{number("Rotation", values.rot, (rot) => editPane({ rot }), { step: 5 })}</Row>
              <Row label="Opacity" help="From 0 (cannot be seen) to 255.">{number("Opacity", values.alpha, (alpha) => editPane({ alpha }), { min: 0, max: 255, integer: true })}</Row>
              <label className="flex cursor-pointer items-center gap-2 text-xs"><Checkbox checked={values.visible} onCheckedChange={(v) => editPane({ visible: !!v })} aria-label="Visible" /> Visible{moving.has("visible") && <InfoTip title="Visible" text="The game also shows and hides this piece itself, so it can appear anyway. Opacity 0 hides it for good." />}</label>
              {pane.kind === "txt" && <>
                <Row label="Letters" help="Width and height of the letters. A text wider than its box is made narrower.">{number("Letter width", values.fontW, (fontW) => editPane({ fontW }), { min: 1 })}{number("Letter height", values.fontH, (fontH) => editPane({ fontH }), { min: 1 })}</Row>
                <Row label="Alignment"><SelectBox aria-label="Alignment" value={values.textOrigin} onChange={(e) => editPane({ textOrigin: Number(e.target.value) })} className="h-7 min-w-0 flex-1 text-xs">
                  {["Top", "Middle", "Bottom"].flatMap((v, i) => ["left", "centre", "right"].map((h, j) => <option key={i * 3 + j} value={i * 3 + j}>{v} {h}</option>))}
                </SelectBox></Row>
                <Row label="Shade" help="Colours the letters from top to bottom, over their own colours.">
                  <Colour label="Top of the letters" value={values.topColor} onValue={(topColor) => editPane({ topColor }, "topColor")} /><Colour label="Bottom of the letters" value={values.bottomColor} onValue={(bottomColor) => editPane({ bottomColor }, "bottomColor")} />
                </Row>
                <Button size="sm" variant="secondary" onClick={() => void editText()}><Languages /> Change the words…</Button>
              </>}
              {values.colors && <Row label="Tint" help="A colour for each corner, over the picture. White leaves it as it is.">
                <div className="grid grid-cols-2 gap-1">{["Top left", "Top right", "Bottom left", "Bottom right"].map((label, i) => <Colour key={label} label={label} value={values.colors[i]} onValue={(colour) => editPane({ colors: values.colors.map((c: number[], j: number) => j === i ? colour : c) }, `colour ${i}`)} />)}</div>
                {moving.has("colors") && <InfoTip title="Tint" text="The game's animations also set these colours, so the change can be hidden by them." />}
              </Row>}
              {materials.map((material) => {
                const animated = animatedColours(anims, material.name), users = usersOf(material);
                return <div key={material.name} className="space-y-2 border-t pt-2">
                  <Row label={pane.kind === "txt" ? "Letters" : "Colours"} help={pane.kind === "txt" ? "The outline and the inside of the letters." : "What the dark and the light parts of the picture become. Black and white leave it as it is."}>
                    <Colour label={`${pane.kind === "txt" ? "Outline" : "Dark parts"} (${material.name})`} value={material.black} onValue={(value) => setMaterial(material.name, "black", value)} />
                    <Colour label={`${pane.kind === "txt" ? "Inside" : "Light parts"} (${material.name})`} value={material.white} onValue={(value) => setMaterial(material.name, "white", value)} />
                    {animated && <InfoTip title="Colours" text="The game's animations also set these colours, so the change can be hidden by them." />}
                  </Row>
                  {users > 1 && <p className="m-0 text-[11px] text-muted-foreground">Colours shared by {users} pieces.</p>}
                  {pictureRows([{ layout, materials: [material], control: entry.control, anims, items: item && material === materials[0] ? [item] : [] }])}
                </div>;
              })}
            </>}
          </>}
        </div>
      </div>
    </div>
  );
}
