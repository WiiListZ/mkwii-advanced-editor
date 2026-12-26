import * as React from "react";
import { NumberStepper } from "@/components/ui/number-stepper";
import {
  ArrowDownToLine, ArrowRight, BrickWall, ChevronRight, ClipboardPaste, Compass, Copy, Crosshair, ImagePlus, Lightbulb, MoveHorizontal, Paintbrush, Plus, Settings2, StretchHorizontal, Trash2, X,
  Volume2, Sparkles, Shapes, Flag, Rocket, Unlink, Rows3, ListChecks, Target, Mountain, Route,
} from "lucide-react";
import { isStreet, primitiveName } from "../../../js/editor/primitive-store.js";
import { lapCode as lapCodeLines } from "../../../js/editor/game-codes.js";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Separator } from "@/components/ui/separator";
import { AREA_TYPES, AREA_SHAPES, CAMERA_TYPES, CHECKPOINT_TYPE_LABEL } from "../../../js/data/defs.js";
import { AREA_TYPE_HELP, KIND_HELP, fieldHelp } from "../../../js/data/help.js";
import { settingDisplayValue, settingGuidance, settingStoredValue } from "../../../js/data/object-documentation.js";
import { DocumentationStatus } from "./ObjectDocumentationView";
import { routeForObject, routeRequired } from "../../../js/data/route-objects.js";
import { ambientSoundOf } from "../../../js/data/ambient-sounds.js";
import { objectEffectFiles } from "../../../js/data/effect-objects.js";
import { findFile } from "../../../js/formats/u8.js";
import { SLOTS, slotPlace } from "../../../js/data/cups.js";
import { THP_LAYOUTS } from "../../../js/formats/thp.js";
import { lookSummary, LOOKS } from "../../../js/editor/track-looks.js";
import { useEditor } from "../hooks";
import { editor, hex, KIND_LABEL, SECTION_LABEL } from "../editor";
import { Hint, InfoTip, KIND_COLOR, KIND_ICON } from "../common";
import { TexturePainter } from "./TexturePainter";
import { CameraTools } from "./CamerasPanel";
import { ObjectAppearance } from "./ObjectAppearance";
import { decodeTexture } from "../../../js/formats/brres.js";
import { dialogs } from "../dialogs-store";
import { toast } from "sonner";
import { api } from "../../../js/api.js";
import { replaceBRRESTexture } from "../../../js/formats/brres.js";
import { checkpointProgress } from "../../../js/editor/checkpoint-progress.js";
import { cn } from "@/lib/utils";
import { NumberField } from "../number-field";
import { kartsText, sizeText } from "../model-size";

type Field = { key: string; label: string; type: string; step?: number; min?: number; max?: number; options?: string[]; values?: number[]; list?: string; none?: number | null; noneLabel?: string; hint?: string };

const pos: Field = { key: "pos", label: "Position", type: "vec3" };
const rot: Field = { key: "rot", label: "Rotation (°)", type: "vec3", step: 1 };
const scale: Field = { key: "scale", label: "Scale", type: "vec3", step: 0.1 };
const int = (key: string, label: string, min?: number, max?: number): Field => ({ key, label, type: "int", min, max });
const ref = (key: string, label: string, list: string, none: number | null, noneLabel = "None"): Field => ({ key, label, type: "ref", list, none, noneLabel });

const SCHEMA: Record<string, Field[]> = {
  KTPT: [pos, rot, int("playerIndex", "Player index", -1, 11)],
  ENPT: [pos, { key: "width", label: "Width", type: "float" }, int("setting1", "Setting 1", 0, 65535), int("setting2", "Setting 2", 0, 255), int("setting3", "Setting 3", 0, 255)],
  ITPT: [pos, { key: "width", label: "Width", type: "float" }, int("setting1", "Setting 1", 0, 65535), int("setting2", "Setting 2", 0, 65535)],
  CKPT: [{ key: "left", label: "Left (X, Z)", type: "vec2" }, { key: "right", label: "Right (X, Z)", type: "vec2" }, { key: "type", label: "Type", type: "cktype" }, ref("respawn", "Respawn", "JGPT", null)],
  GOBJ: [{ key: "objectId", label: "Object", type: "object" }, pos, rot, scale, ref("route", "Route", "POTI", 0xffff), { key: "settings", label: "Settings 1-8", type: "array8" }, { key: "presence", label: "Present in", type: "presence" }],
  POTI: [pos, int("setting1", "Speed / setting 1", 0, 65535), int("setting2", "Setting 2", 0, 65535)],
  AREA: [{ key: "shape", label: "Shape", type: "select", options: AREA_SHAPES }, { key: "type", label: "Type", type: "select", options: AREA_TYPES }, pos, rot, scale,
    ref("camera", "Camera", "CAME", 0xff), int("priority", "Priority", 0, 255), int("setting1", "Setting 1", 0, 65535), int("setting2", "Setting 2", 0, 65535),
    ref("route", "Route", "POTI", 0xff), int("enemyPoint", "Enemy point", 0, 255)],
  CAME: [{ key: "type", label: "Type", type: "select", options: CAMERA_TYPES }, ref("next", "Next camera", "CAME", 0xff), ref("route", "Route", "POTI", 0xff), pos, rot,
    { key: "viewStart", label: "Look-at start", type: "vec3" }, { key: "viewEnd", label: "Look-at end", type: "vec3" },
    { key: "zoomStart", label: "Zoom start (FOV)", type: "float" }, { key: "zoomEnd", label: "Zoom end (FOV)", type: "float" },
    { key: "time", label: "Duration (frames)", type: "float" }, int("shake", "Shake", 0, 255), int("pointSpeed", "Route speed", 0, 65535),
    int("zoomSpeed", "Zoom speed", 0, 65535), int("viewSpeed", "Look-at speed", 0, 65535), int("start", "Start flag", 0, 255), int("movie", "Movie flag", 0, 255)],
  JGPT: [pos, rot, int("id", "ID", 0, 65535), int("range", "Range", -32768, 32767)],
  CNPT: [pos, rot, int("id", "ID", 0, 65535), { key: "effect", label: "Shot type", type: "select", options: ["Straight", "Curved", "Curved (slow)"] }],
  MSPT: [pos, rot, int("id", "ID", 0, 65535), int("unknown", "Unknown", 0, 65535)],
  STGI: [int("laps", "Laps", 1, 9), { key: "pole", label: "Pole position", type: "select", options: ["Left", "Right"] },
    { key: "distance", label: "Start grid", type: "select", options: ["Normal", "Close together"] },
    { key: "flareFlash", label: "Lens flare flash", type: "bool" }, { key: "flareColor", label: "Lens flare color", type: "color" },
    { key: "speedMod", label: "Speed multiplier", type: "speed" }],
};

// What the two settings of an area mean for its type (the names Lorenzi's KMP Editor gives them).
const AREA_SETTINGS: Record<number, [string, string?]> = {
  1: ["Effect (0 leaves, 1 leaves upward)"],
  2: ["BFG entry"],
  3: ["Acceleration", "Route speed"],
  6: ["BBLM entry", "Fade time (frames)"],
  8: ["Group ID"],
  9: ["Group ID"],
};

function fieldsFor(info: any): Field[] {
  const fields = SCHEMA[info.kind] || [];
  if (info.kind !== "AREA") return fields;
  const { type, route } = info.item;
  let names: (string | undefined)[] = AREA_SETTINGS[type] || [];
  let hint: string | undefined;
  if (type === 10) {
    // Conditional out of bounds: LE-CODE turns the fall boundary on only in part of the lap.
    names = route === 1 ? ["Setting (LE-CODE)", "KCP number (LE-CODE)"] : ["Start checkpoint (LE-CODE)", "End checkpoint (LE-CODE)"];
    hint = "Conditional out of bounds: only LE-CODE reads this. The normal game ignores it and the area is always a fall boundary.";
  }
  return fields.map((f) => {
    if (type === 10 && f.key === "route") return { key: "route", label: "Condition (LE-CODE)", type: "select", options: ["Checkpoint range", "KCP region"], values: [0xff, 1], hint };
    if (f.key === "setting1" && names[0]) return { ...f, label: names[0], hint };
    if (f.key === "setting2" && names[1]) return { ...f, label: names[1], hint };
    return f;
  });
}

const f32FromHigh16 =(v: number) => { if (!v) return 1; const b = new DataView(new ArrayBuffer(4)); b.setUint16(0, v); return b.getFloat32(0); };
const high16FromF32 = (f: number) => { if (f === 1) return 0; const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, f); return b.getUint16(0); };
const fmt = (n: number, int: boolean) => (int ? String(n) : String(Number(n.toFixed(3))));

// ---- Building blocks -------------------------------------------------------------------------

// Number input that commits on Enter/blur and stays in sync with live edits.
function NumberInput({ value, onCommit, int, min, max, className }: { value: number; onCommit: (v: number) => void; int?: boolean; min?: number; max?: number; className?: string }) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    let v = Number(draft.replace(",", "."));
    setDraft(null);
    if (!Number.isFinite(v) || !draft.trim()) return; // an emptied box keeps its value
    if (int) v = Math.round(v);
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== value) onCommit(v);
  };
  return (
    <input
      className={cn("h-7 w-full min-w-0 bg-transparent px-1.5 text-[12.5px] tabular-nums outline-none", className)}
      value={draft ?? fmt(value ?? 0, !!int)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setDraft(null); (e.target as HTMLInputElement).blur(); } }}
    />
  );
}

// A number box with a draggable label on the left (drag left/right to change the value).
function ScrubNumber({ label, color, value, onLive, onCommit, step = 1, int, min, max }: {
  label: React.ReactNode; color?: string; value: number; onLive: (v: number) => void; onCommit: (v: number) => void; step?: number; int?: boolean; min?: number; max?: number;
}) {
  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const start = value ?? 0, x0 = e.clientX;
    editor.doc.beginEdit();
    const move = (ev: PointerEvent) => {
      const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
      const base = Math.abs(step) >= 1 && Math.abs(start) > 1000 ? 10 : 1;
      let v = start + (ev.clientX - x0) * step * mult * base;
      v = int ? Math.round(v) : Math.round(v * 1000) / 1000;
      if (min !== undefined) v = Math.max(min, v);
      if (max !== undefined) v = Math.min(max, v);
      onLive(v);
      editor.doc.live();
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      editor.doc.endEdit("Edit value");
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  // The arrows and the wheel (on the focused box) step the value; one press or one turn of the
  // wheel is one edit, undone in one go.
  const nudging = React.useRef<number | null>(null);
  const nudge = (direction: number, big: boolean, count = 1) => {
    if (nudging.current === null || !editor.doc.pending) { editor.doc.beginEdit(); nudging.current = value ?? 0; }
    let v = nudging.current + direction * step * count * (big ? 10 : 1);
    v = int ? Math.round(v) : Math.round(v * 1000) / 1000;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    nudging.current = v;
    onLive(v);
    editor.doc.live();
  };
  const stopNudge = () => { if (nudging.current !== null) { nudging.current = null; editor.doc.endEdit("Edit value"); } };
  const box = React.useRef<HTMLDivElement>(null);
  // Every step draws the panel again: the edit goes on until the arrows or the wheel are let go.
  const latest = React.useRef({ nudge, stopNudge }); latest.current = { nudge, stopNudge };
  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    let idle: number | undefined;
    const wheel = (e: WheelEvent) => {
      if (!el.contains(document.activeElement) || !e.deltaY) return;
      e.preventDefault();
      latest.current.nudge(e.deltaY < 0 ? 1 : -1, e.shiftKey);
      window.clearTimeout(idle);
      idle = window.setTimeout(() => latest.current.stopNudge(), 350);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { el.removeEventListener("wheel", wheel); window.clearTimeout(idle); latest.current.stopNudge(); };
  }, []);
  const at = value ?? 0;
  return (
    <div ref={box} className="flex h-7 min-w-0 flex-1 items-center overflow-hidden rounded-md border border-input bg-black/20 focus-within:ring-2 focus-within:ring-ring">
      <Hint title="Drag to change" text="Drag left or right to change the value. Hold Shift for big steps, Alt for small steps.">
        <span onPointerDown={onPointerDown} className={cn("flex h-full cursor-ew-resize select-none items-center border-r bg-muted px-1.5 text-[10px] font-bold hover:bg-accent", color)}>
          {label}
        </span>
      </Hint>
      <NumberInput value={value} onCommit={onCommit} int={int} min={min} max={max} />
      <NumberStepper className="static h-full shrink-0 rounded-none border-y-0 border-r-0" canUp={max === undefined || at < max} canDown={min === undefined || at > min} onStep={nudge} onDone={stopNudge} />
    </div>
  );
}

// One object setting (1–8): a value box with the documented limits, or the documented choices in a
// list ("Other value…" types any number inside the limits when the documentation allows it).
function SettingValue({ index, raw, setting, onLive, onCommit }: {
  index: number; raw: number; setting: any; onLive: (v: number) => void; onCommit: (v: number) => void;
}) {
  const g = settingGuidance(setting);
  const value = settingDisplayValue(raw, setting);
  const listed = g.options.some(([v]: any) => v === value);
  const [other, setOther] = React.useState(false);
  const live = (v: number) => onLive(settingStoredValue(v));
  const commit = (v: number) => onCommit(settingStoredValue(v));
  const box = <ScrubNumber label={index} value={value} int min={g.min} max={g.max} onLive={live} onCommit={commit} />;
  if (!g.options.length) return <div className="w-28 shrink-0">{box}</div>;
  const typing = other || !listed;
  return (
    <div className="flex w-full flex-col gap-1">
      <Select value={typing ? "other" : String(value)} onValueChange={(v) => {
        if (v === "other") { setOther(true); return; }
        setOther(false);
        commit(Number(v));
      }}>
        <SelectTrigger className="h-7 text-xs" aria-label={`Setting ${index}`}><SelectValue /></SelectTrigger>
        <SelectContent>
          {g.options.map(([v, label]: any) => <SelectItem key={v} value={String(v)}>{label} <span className="text-muted-foreground">({v})</span></SelectItem>)}
          {(g.otherValues || !listed) && <SelectItem value="other">{listed || other ? "Other value…" : `${value} (not in the list)`}</SelectItem>}
        </SelectContent>
      </Select>
      {typing && (g.otherValues || !listed) && box}
    </div>
  );
}

function FieldRow({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  const ed = useEditor("settings");
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
        {help && <InfoTip title={label} text={help} />}
      </div>
      {children}
      {help && ed.settings.showDescriptions && <p className="text-[11px] leading-relaxed text-muted-foreground/80">{help}</p>}
    </div>
  );
}

const AXIS_COLOR = ["text-red-400", "text-green-400", "text-blue-400"];

// ---- Inspector ------------------------------------------------------------------------------

export function Inspector() {
  const ed = useEditor("selection", "doc", "live", "settings", "ui");
  const d = ed.doc;
  const infos = d.selectedInfos();

  if (ed.geometrySelection?.type === "model") {
    const parts = ed.geometrySelection.pieces || [ed.geometrySelection];
    // A whole road of the street creator is shown as one thing, with Edit this road….
    const road = !infos.length && parts.length > 1 ? ed.primitiveOfPart(ed.geometrySelection.partIndex) : null;
    const wholeRoad = road && isStreet(road) && parts.every((p: any) => ed.primitiveOfPart(p.partIndex)?.id === road.id);
    if (!wholeRoad && parts.length + infos.length > 1) return <div className="flex flex-col gap-3 p-4">
      <div className="text-sm font-semibold">{parts.length} track model part{parts.length === 1 ? "" : "s"}{infos.length ? ` and ${infos.length} track item${infos.length === 1 ? "" : "s"}` : ""} selected</div>
      <p className="text-xs text-muted-foreground">Move, rotate or scale the selection together. Shift adds parts and Ctrl toggles them. Drag a box in the 3D view to select several items.</p>
      {!infos.length && <ModelSize />}
      <Button size="sm" variant="secondary" onClick={() => ed.generateCollisionForSelection()}><BrickWall /> Generate collision…</Button>
      <RemoveSelectionCollision />
      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => ed.cmd("delete")}><Trash2 /> Delete selected parts</Button>
    </div>;
    return <ModelInspector key={`${ed.geometrySelection.partIndex}:${ed.geometrySelection.pieceIndex}`} />;
  }
  const animation = ed.selectedAnimation && !infos.length ? ed.courseAnimations().find((a: any) => a.name === ed.selectedAnimation) : null;
  if (animation) return <AnimationInspector animation={animation} />;
  if (ed.selectedLook && !infos.length && ed.doc.szs) return <LookInspector id={ed.selectedLook} />;

  if (!infos.length) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <div>
          <div className="text-sm font-semibold">Nothing selected</div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Select something in the 2D map, 3D view or Track list to edit it here.</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
          <dt className="text-foreground">Click</dt><dd>select</dd>
          <dt className="text-foreground">Shift / Ctrl</dt><dd>add / toggle</dd>
          {ed.map2D ? <>
            <dt className="text-foreground">Drag a point</dt><dd>move it in the map</dd>
            <dt className="text-foreground">Drag empty space</dt><dd>pan the map</dd>
            <dt className="text-foreground">Wheel</dt><dd>zoom the map</dd>
            <dt className="text-foreground">White handle</dt><dd>drag to rotate (Q / E: 15°)</dd>
            <dt className="text-foreground">Ctrl+C / Ctrl+V</dt><dd>copy, paste at the mouse</dd>
            <dt className="text-foreground">Ctrl+D</dt><dd>duplicate</dd>
          </> : <>
            <dt className="text-foreground">Drag on empty space</dt><dd>box select</dd>
            <dt className="text-foreground">Double-click</dt><dd>focus</dd>
          </>}
        </dl>
        <Button size="sm" variant="secondary" className="self-start" onClick={() => ed.cmd("stageSettings")}>
          <Settings2 /> Track settings (laps, start…)
        </Button>
      </div>
    );
  }

  const primary = d.primary || infos[0];
  const sameKind = infos.every((i: any) => i.kind === primary.kind && i.section === primary.section);
  const kh = (KIND_HELP as any)[primary.kind];
  const Icon = KIND_ICON[primary.kind === "GROUP" ? primary.section : primary.kind] || Settings2;
  const color = KIND_COLOR[primary.kind === "GROUP" ? primary.section : primary.kind];

  const title = infos.length > 1 ? `${infos.length} selected` : titleFor(primary);
  const hasPos = infos.some((i: any) => i.item.pos || i.kind === "GROUP" || i.kind === "ROUTE" || i.kind === "CKPT");
  const hasRot = infos.some((i: any) => i.item.rot);

  return (
    <div className="flex flex-col gap-4 p-4" key={primary.key}>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline gap-2">
          <Icon className="size-3.5 shrink-0 translate-y-0.5" style={{ color }} />
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</div>
          <span className="shrink-0 text-[11px] text-muted-foreground">{kh?.title || primary.kind}</span>
        </div>
        {infos.length > 1 && (
          <p className="border-l-2 pl-2 text-[11px] leading-relaxed text-muted-foreground">
            {sameKind ? "Edits apply to all of them. Position applies to the last one." : "Mixed selection: showing the last one."}
          </p>
        )}
        {kh && ed.settings.showDescriptions && <p className="text-xs leading-relaxed text-muted-foreground">{kh.what}</p>}
        {primary.kind === "AREA" && <AreaTypeInfo type={primary.item.type} />}
        {primary.kind === "CAME" && infos.length === 1 && <CameraTools index={primary.index} />}
        {kh?.tips?.length > 0 && (
          <Collapsible className="rounded-md border bg-muted/40">
            <CollapsibleTrigger className="group flex w-full cursor-pointer items-center gap-2 px-2.5 py-1.5 text-xs font-medium">
              <Lightbulb className="size-3.5 text-warning" /> Tips
              <ChevronRight className="ml-auto size-3.5 transition-transform group-data-[state=open]:rotate-90" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ul className="list-disc space-y-1 px-2.5 pb-2.5 pl-6 text-xs leading-relaxed text-muted-foreground">
                {kh.tips.map((t: string, i: number) => <li key={i}>{t}</li>)}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {hasPos && <Hint title="Snap to ground" text="Place the selection on the surface below it." shortcut="G"><Button size="sm" variant="secondary" onClick={() => ed.cmd("snapGround")}><ArrowDownToLine /> Ground</Button></Hint>}
        {hasRot && <Hint title="Align to route" text="Turn to face along the nearest enemy route."><Button size="sm" variant="secondary" onClick={() => ed.cmd("alignRoute")}><Compass /> Align</Button></Hint>}
        {infos.length >= 3 && <Hint title="Distribute" text="Space the selected points evenly between the first and the last."><Button size="sm" variant="secondary" onClick={() => ed.cmd("distribute")}><StretchHorizontal /> Distribute</Button></Hint>}
        {infos.length === 1 && ["ENPT", "ITPT", "CKPT", "KTPT"].includes(primary.kind) && !(primary.index === 0 && (primary.groupIndex ?? 0) === 0) && <Hint title="Make first" text={primary.kind === "KTPT" ? "Make this the first start: the one the game uses." : "Make this the first point of the whole section: CPU drivers start from the first enemy point. A loop of one group is turned round; otherwise the group is split here."}><Button size="sm" variant="secondary" onClick={() => ed.cmd("makeFirst")}><Flag /> Make first</Button></Hint>}
        {infos.length === 1 && primary.kind === "ITPT" && primary.index === 0 && d.kmp.ITPT.some((g: any) => g.next.length > 1 && g.next.includes(primary.groupIndex) && g.next[0] !== primary.groupIndex) && <Hint title="Bullet Bill route" text="At the fork before this route, Bullet Bill follows the first way out. Make it this one."><Button size="sm" variant="secondary" onClick={() => ed.cmd("billRoute")}><Rocket /> Bullet Bill way</Button></Hint>}
        {infos.some((info: any) => ["ENPT", "ITPT", "CKPT"].includes(info.kind === "GROUP" ? info.section : info.kind)) && <Hint title="Unlink" text="Remove the links between the groups of the selected points, or every link of the group when they are all in one."><Button size="sm" variant="secondary" onClick={() => ed.cmd("unlink")}><Unlink /> Unlink</Button></Hint>}
        {infos.length === 2 && infos[0].kind === infos[1].kind && infos[0].item.pos && infos[0].kind !== "CAME" && <Hint title="Fill in between" text="Add evenly spaced copies on the line between the two selected elements."><Button size="sm" variant="secondary" onClick={() => ed.cmd("fillBetween")}><Rows3 /> Fill in between…</Button></Hint>}
        {infos.length === 1 && primary.kind === "CNPT" && <Hint title="Show its trigger" text="Highlight the collision that fires this cannon: Cannon activator triangles whose variant is this cannon's number."><Button size="sm" variant="secondary" disabled={!d.kcl} onClick={() => ed.showCannonTrigger(primary.index)}><Target /> Show its trigger</Button></Hint>}
        {infos.length === 1 && (primary.kind === "AREA" || primary.kind === "CAME") && <Hint title="Select the same type" text={`Select every ${primary.kind === "AREA" ? "area" : "camera"} of this type.`}><Button size="sm" variant="secondary" onClick={() => ed.cmd("selectSameType")}><ListChecks /> Same type</Button></Hint>}
        <Hint title="Duplicate" text="Copy the selection next to the original." shortcut="Ctrl+D"><Button size="sm" variant="secondary" onClick={() => ed.cmd("duplicate")}><Copy /> Duplicate</Button></Hint>
        <Hint title="Focus" text="Move the camera to the selection." shortcut="F"><Button size="sm" variant="secondary" onClick={() => ed.viewport.focusSelection()}><Crosshair /> Focus</Button></Hint>
        {infos.some((info: any) => info.kind === "GOBJ") && <Hint title="Generate collision" text={infos.length > 1 ? "Add static collision for the models of the selected objects to the course KCL. It will not move with them." : "Add a static copy of this object's model to the course KCL. It will not move with the object."}><Button size="sm" variant="secondary" disabled={!d.szs} onClick={() => ed.generateCollisionForSelection()}><BrickWall /> Generate collision…</Button></Hint>}
        {infos.some((info: any) => info.kind === "GOBJ") && <RemoveSelectionCollision />}
        {infos.length === 1 && infos[0].kind === "GOBJ" && <Hint title="Add a sound here" text="Place one of the game's ambient sounds (river, waterfall, sea, audience…) where this object is."><Button size="sm" variant="secondary" onClick={() => void ed.addAmbientSound([...infos[0].item.pos])}><Volume2 /> Add a sound here…</Button></Hint>}
        {infos.length === 1 && infos[0].kind === "GOBJ" && <Hint title="Add an effect here" text="Place one of the game's particle effects (embers, snow, leaves, a torch flame, waterfalls, fireworks…) where this object is. Its files come from the track of the game folder that has them."><Button size="sm" variant="secondary" disabled={!d.szs} onClick={() => void ed.addEffect([...infos[0].item.pos])}><Sparkles /> Add an effect here…</Button></Hint>}
        {infos.length === 1 && infos[0].kind === "GOBJ" && objectEffectFiles(infos[0].item.objectId).length > 0 && <Hint title="Edit this effect" text="Opens the effects editor on this object's effect: its emitters, particles, colours and textures. Every object of this type in the track uses it."><Button size="sm" variant="secondary" onClick={() => ed.editObjectEffect(infos[0].item.objectId)}><Sparkles /> Edit this effect…</Button></Hint>}
        {infos.length === 1 && infos[0].kind === "GOBJ" && ambientSoundOf(infos[0].item.objectId) && <Hint title="Replace its sound" text="Opens Sounds and music on the samples this emitter plays. They are shared by every track."><Button size="sm" variant="secondary" onClick={() => void ed.replaceAmbientSound(infos[0].item.objectId)}><Volume2 /> Replace its sound…</Button></Hint>}
        <Hint title="Delete" text="Remove the selection. Indices that pointed to it are updated." shortcut="Ctrl+X"><Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => ed.cmd("delete")}><Trash2 /> Delete</Button></Hint>
      </div>
      <Separator />

      {primary.kind === "GROUP" ? <GroupEditor info={primary} />
        : primary.kind === "ROUTE" ? <RouteEditor info={primary} />
        : (
          <div className="flex flex-col gap-4">
            {fieldsFor(primary)
              .filter((f) => !(primary.kind === "CKPT" && primary.side) || f.key === (primary.side === "L" ? "left" : "right"))
              .map((f) => <FieldEditor key={f.key} info={primary} f={f} bulk={sameKind} />)}
            {primary.kind === "GOBJ" && infos.length === 1 && <ObjectAppearance objectId={primary.item.objectId} />}
            {primary.kind === "CKPT" && (() => {
              const progress = checkpointProgress(d.kmp.CKPT, primary.groupIndex, primary.index);
              return <p className="m-0 text-[11px] leading-relaxed text-muted-foreground" data-lap-progress>
                {progress ? <>Lap progress: <span className="font-medium tabular-nums text-foreground">{progress.percent.toFixed(1)}%</span> · group layer {progress.layer} of {progress.layers}</>
                  : "This group cannot be reached from the lap checkpoint along the links: drivers never count it."}
              </p>;
            })()}
            {/* A route's own settings, also reachable from one of its points (clicking in the 3D view selects a point). */}
            {primary.kind === "POTI" && primary.route && <>
              <Separator />
              <div className="flex items-center justify-between gap-2">
                <div className="text-[13px] font-semibold">Route {primary.routeIndex}</div>
                <Button size="sm" variant="secondary" onClick={() => d.select([String(primary.route.uid)])}>Select whole route</Button>
              </div>
              <RouteSettings route={primary.route} />
            </>}
          </div>
        )}
    </div>
  );
}

// Laps other than 3: the original game races 3 whatever the track says. Ready without a word when the
// workspace already races them (a Pulsar or LE-CODE mod, StaticR.rel patched, or the patch's pieces
// for Riivolution written); otherwise made ready here (Editor.ensureLapSupport): the game folder's
// StaticR.rel patched, or the pieces written and the person told they go through Riivolution. Only a
// StaticR.rel the editor does not know (another region or mod) is left as it is, and said so.
function LapCodeNote({ laps }: { laps: number }) {
  const ed = useEditor("settings");
  const [result, setResult] = React.useState<string>("");
  React.useEffect(() => {
    let cancelled = false;
    void ed.ensureLapSupport(laps).then((r) => { if (!cancelled) setResult(r); }).catch(() => { if (!cancelled) setResult("unknown"); });
    return () => { cancelled = true; };
  }, [laps, ed.settings.workspace, ed.settings.riivolutionXml]);
  const copy = async () => {
    const lines = lapCodeLines("RMCP01");
    if (!lines) return;
    await navigator.clipboard.writeText(["$MKWii Advanced Editor: laps from the track", ...lines].join("\n"));
    toast.success("Code copied", { description: "A Gecko code for Mario Kart Wii PAL: paste it where your loader reads codes, or in Dolphin's Cheats." });
  };
  if (!result || result === "engine" || result === "patched" || result === "pieces-ready") return <span hidden data-lap-patch={result || "checking"} />;
  return <div className="flex flex-col gap-1.5 text-[11px]" data-stage-mod-note data-lap-patch={result}>
    {result === "pieces" && <p className="m-0 text-muted-foreground">This game folder has no StaticR.rel to change: the {laps} laps come with the editor's patch for Riivolution (pieces of code written into the game's StaticR.rel while it is read), which Generate from this workspace in the Riivolution creator puts in the mod. Without the game's StaticR.rel at hand, the pieces are those of Mario Kart Wii PAL.</p>}
    {result === "unknown" && <>
      <p className="m-0 font-medium">The original Mario Kart Wii ignores these {laps} laps: it always races 3. This game folder's StaticR.rel is not one the editor knows (a file changed by another mod, or another version of the game), so the editor leaves it as it is. A mod that reads the laps from the track (LE-CODE, Pulsar) uses them.</p>
      <div><Button size="sm" variant="ghost" onClick={() => void copy()} title="The Gecko code, for Mario Kart Wii PAL">Copy the laps code</Button></div>
    </>}
    {result === "skip" && <p className="m-0 font-medium">The original Mario Kart Wii ignores these {laps} laps: it always races 3. Choose the game folder (Settings › Game files) so that the editor can make the game race them.</p>}
  </div>;
}

// Track settings (STGI) fields on their own, for the Track settings dialog.
export function TrackSettingsEditor() {
  const ed = useEditor("doc", "live", "settings");
  const stage = ed.doc.kmp.STGI[0];
  const info = stage && ed.doc.resolve(String(stage.uid));
  if (!info) return <p className="text-xs text-muted-foreground">This track has no track settings (STGI).</p>;
  return (
    <div className="flex flex-col gap-4">
      {SCHEMA.STGI.map((f) => <FieldEditor key={f.key} info={info} f={f} bulk={false} />)}
      {stage.laps !== 3 && <LapCodeNote laps={stage.laps} />}
      {!!stage.speedMod && <p className="m-0 text-[11px] font-medium" data-stage-mod-note>
        The original Mario Kart Wii ignores this speed: it always races at normal speed. It takes effect only in a game with a mod that reads it from the track, such as LE-CODE, CTGP or Pulsar.
      </p>}
      <div className="flex items-center justify-between gap-2 border-t pt-3 text-[11px] text-muted-foreground">
        The track's name in menus is game text (Scene/UI, Common.bmg).
        <Button size="sm" variant="secondary" className="shrink-0" onClick={() => ed.cmd("trackNameText")}>Track name…</Button>
      </div>
      <TrackMedia fileName={ed.doc.fileName || ""} />
    </div>
  );
}

// The music and preview video of the open track: they belong to its place in the game's cups (the
// file's name, beginner_course.szs or beginner_course_d.szs), not to the archive.
function TrackMedia({ fileName }: { fileName: string }) {
  const base = fileName.toLowerCase().replace(/.(szs|wbz|wlz|wu8)$/, "").replace(/_d$/, "");
  const slot = SLOTS.find((s: any) => s.file.toLowerCase() === base);
  if (!slot) return (
    <div className="flex items-center justify-between gap-2 border-t pt-3 text-[11px] text-muted-foreground">
      <span>Music and preview video belong to a place in the cups: this file is not one of the game's tracks. Choose them where the track is put, in Cups and tracks.</span>
      <Button size="sm" variant="secondary" className="shrink-0" onClick={() => ed().cmd("cups")}>Cups and tracks…</Button>
    </div>
  );
  const place = slotPlace(slot.id);
  const entry = place && Object.entries(THP_LAYOUTS).find(([, l]: any) => l.cup === place.cup);
  const thp = entry && editor.workspacePath("thp", ...entry[0].split("/"));
  const shared = SLOTS.filter((s: any) => s.music === slot.music && s.id !== slot.id).map((s: any) => s.label);
  return (
    <div className="flex flex-col gap-2 border-t pt-3 text-[11px] text-muted-foreground">
      <span>Music and preview video of {slot.label}'s place in the cups (they are files of the game, not of this archive).</span>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0">Music: <span className="text-foreground">{slot.music}</span> (sound/strm, normal and final lap){shared.length ? `, shared with ${shared.join(", ")}` : ""}.</span>
        <Button size="sm" variant="secondary" className="shrink-0" onClick={() => void dialogs.open("audio", { musicSearch: slot.music })}>Music…</Button>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0">Preview video: {entry ? <><span className="text-foreground">thp/{entry[0]}</span>, {slot.label}'s part.</> : "none."}</span>
        <Button size="sm" variant="secondary" className="shrink-0" disabled={!thp} onClick={() => void dialogs.open("thp", { initialPath: thp, initialPart: String(place!.position) })}>Preview video…</Button>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span>Another track's music, an audio file, no music or no preview video: in Cups and tracks.</span>
        <Button size="sm" variant="ghost" className="shrink-0" onClick={() => ed().cmd("cups")}>Cups and tracks…</Button>
      </div>
    </div>
  );
}
const ed = () => editor;

// CHR0 animation of the track model: playback, frame, loop and delete.
// Lighting, fog or effects selected in the track list: what the track holds of it.
function LookInspector({ id }: { id: string }) {
  const ed = useEditor("ui", "doc");
  const look = (LOOKS as any)[id], { rows, note } = lookSummary(ed.doc, id);
  return (
    <div className="flex flex-col gap-3 p-4" data-look-inspector={id}>
      <div className="flex items-baseline gap-2">
        <div className="min-w-0 flex-1 truncate text-sm font-semibold">{look.title}</div>
        <span className="shrink-0 text-[11px] text-muted-foreground">{look.kind}</span>
      </div>
      {ed.settings.showDescriptions && <p className="m-0 text-xs leading-relaxed text-muted-foreground">{look.what}</p>}
      <Button size="sm" variant="secondary" className="self-start" onClick={() => ed.cmd(id)}>Edit {look.title.toLowerCase()}…</Button>
      {rows.length > 0 && <div className="flex flex-col border-t">
        {rows.map((row: any) => (
          <div key={row.label} className="flex items-baseline gap-2 border-b py-1.5 text-xs" data-look-row={row.label}>
            <span className="w-1/3 min-w-0 shrink-0 truncate font-medium" title={row.label}>{row.label}</span>
            {row.colour && <span className="size-3 shrink-0 translate-y-0.5 rounded-sm border" style={{ backgroundColor: row.colour }} title={row.colour} />}
            <span className="min-w-0 flex-1 text-muted-foreground">{row.value}</span>
          </div>
        ))}
      </div>}
      {note && <p className="m-0 text-[11px] leading-relaxed text-muted-foreground">{note}</p>}
    </div>
  );
}

function AnimationInspector({ animation }: { animation: any }) {
  const ed = useEditor("doc", "ui", "settings");
  const [frame, setFrame] = React.useState(0);
  const playing = ed.settings.animations;
  React.useEffect(() => {
    if (!playing) return;
    let id = 0;
    const tick = () => { const t = ed.viewport?.animTime ?? 0; setFrame(Math.floor((t * 60) % Math.max(1, animation.frames))); id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, animation.frames]);
  const bones = [...animation.bones.keys()];
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <div className="flex items-baseline gap-2">
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">{animation.name}</div>
          <span className="shrink-0 text-[11px] text-muted-foreground">Animation</span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Bone animation (CHR0) inside course_model.brres. Mario Kart Wii plays every animation of the track model on its own, looping from about 7 seconds before the start.</p>
      </div>
      <div className="flex items-center gap-2">
        <Button size="sm" variant={playing ? "secondary" : "default"} onClick={() => ed.setSetting("animations", !playing)}>{playing ? "Pause" : "Play"}</Button>
        <span className="text-xs tabular-nums text-muted-foreground">Frame {frame} / {animation.frames} · {(animation.frames / 60).toFixed(2)} s</span>
      </div>
      <input aria-label="Animation frame" type="range" min={0} max={animation.frames} value={frame} className="w-full accent-primary"
        onChange={(e) => { const f = Number(e.target.value); setFrame(f); ed.showAnimationFrame(f); }} />
      <FieldRow label="Loop" help="Looping animations start again when they end; otherwise the animation plays once and stops on its last frame.">
        <Switch checked={animation.loop} onCheckedChange={(v) => ed.setAnimationLoop(animation.name, v)} />
      </FieldRow>
      <FieldRow label={`Bones (${bones.length})`}>
        <div className="max-h-40 overflow-y-auto rounded-md border bg-muted/20 p-2 font-mono text-[11px] leading-relaxed text-muted-foreground">{bones.map((b) => <div key={b} className="truncate">{b}</div>)}</div>
      </FieldRow>
      <Button size="sm" variant="secondary" className="self-start" onClick={() => void ed.editTrackAnimations({ kind: "chr", name: animation.name })}>Edit keyframes…</Button>
      <Button size="sm" variant="ghost" className="self-start text-destructive hover:text-destructive" onClick={() => ed.deleteAnimation(animation.name)}><Trash2 /> Delete animation</Button>
    </div>
  );
}

function AreaTypeInfo({ type }: { type: number }) {
  const help = AREA_TYPE_HELP[type];
  return (
    <div data-area-type-info className="space-y-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 p-2.5 text-xs leading-relaxed">
      <div className="font-semibold text-sky-300">Type {type}: {AREA_TYPES[type] || "Unknown area"}</div>
      {help ? <>
        <p><span className="font-semibold text-foreground">What it does: </span><span className="text-muted-foreground">{help.what}</span></p>
        <p><span className="font-semibold text-foreground">When to use it: </span><span className="text-muted-foreground">{help.use}</span></p>
        {help.settings && <p><span className="font-semibold text-foreground">Relevant fields: </span><span className="text-muted-foreground">{help.settings}</span></p>}
      </> : <p className="text-muted-foreground">This AREA type has no documented behaviour.</p>}
    </div>
  );
}

// Small preview of a TEX0 image.
function TextureThumbnail({ texture }: { texture: any }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      el.width = texture.width; el.height = texture.height;
      el.getContext("2d")!.putImageData(new ImageData(Uint8ClampedArray.from(decodeTexture(texture)), texture.width, texture.height), 0, 0);
    } catch { /* unsupported format: no preview */ }
  }, [texture]);
  return (
    <div className="flex max-h-40 justify-center overflow-hidden rounded border" style={{ background: "repeating-conic-gradient(#505057 0% 25%, #414148 0% 50%) 0 0 / 16px 16px" }}>
      <canvas ref={ref} className="max-h-40 max-w-full object-contain" style={{ imageRendering: "pixelated" }} />
    </div>
  );
}

// Texture painter in a large dialog (the Inspector only shows a preview).
export function TextureEditorDialog({ name, close }: { name: string; close: (v: any) => void }) {
  const ed = useEditor("doc");
  const bytes = ed.doc.szs && findFile(ed.doc.szs, "course_model.brres")?.data;
  const [dirty, setDirty] = React.useState(false);
  const staged = React.useMemo(() => ({
    encode: (data: Uint8Array, pixels: Uint8ClampedArray) => replaceBRRESTexture(data, name, pixels),
    save: (data: Uint8Array) => editor.saveCourseModelBytes(name, data),
  }), [name]);
  const requestClose = async () => {
    if (dirty && !(await dialogs.confirm({ title: "Unsaved texture", description: "The painted strokes have not been saved. Close and discard them?", confirmLabel: "Discard strokes", destructive: true }))) return;
    close(true);
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Texture · {name}</div>
          <p className="m-0 text-xs text-muted-foreground">Every model part using this texture changes too. Save texture applies the strokes to the track.</p>
        </div>
        <Button size="icon-sm" variant="ghost" className="shrink-0 self-start" title="Close" aria-label="Close" onClick={requestClose}><X /></Button>
      </div>
      {bytes ? <TexturePainter key={name} name={name} bytes={bytes} tall staged={staged} onDirtyChange={setDirty} animate={{ kind: "course" }} saveAtBottom /> : <p className="text-xs text-muted-foreground">The track model is not available.</p>}
    </div>
  );
}

function RemoveSelectionCollision() {
  const ed = useEditor("doc");
  return <Hint title="Remove all collision" text="Remove the course collision matching the selected model parts or objects, keeping their models. A confirmation shows how many triangles will be removed. Ctrl+Z restores them.">
    <Button size="sm" variant="secondary" disabled={!ed.doc.szs || !ed.doc.kcl?.count} onClick={() => void ed.removeCollisionForSelection()}><Trash2 /> Remove all collision…</Button>
  </Hint>;
}

// The size of the selected pieces of the track model, which model is theirs, and Scale by a number.
function ModelSize() {
  const ed = useEditor("ui", "doc");
  const selected = ed.geometrySelection, vp = ed.viewport;
  const pieces = vp?.modelSelections(selected) || [];
  const [factor, setFactor] = React.useState(2);
  const [collision, setCollision] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  if (!pieces.length) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const piece of pieces) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], piece.min?.[a] ?? Infinity); max[a] = Math.max(max[a], piece.max?.[a] ?? -Infinity); }
  const size = max.map((v, a) => Math.max(0, v - min[a])), longest = Math.max(...size);
  const imported = ed.importedModelOf(selected.modelName, selected.partIndex);
  const whole = imported && imported.parts.every((part: number) => pieces.some((p: any) => p.partIndex === part));
  const apply = async () => {
    setBusy(true);
    try {
      const moved = await ed.scaleModelPieces(pieces, factor, { collision, label: `Scale ${pieces.length === 1 ? selected.name : `${pieces.length} track model pieces`} ×${+factor.toPrecision(4)}` });
      if (moved === null) return;
      toast.success(`Scaled ×${+factor.toPrecision(4)}`, { description: moved ? `${moved.toLocaleString()} collision triangles under it were scaled too. Ctrl+Z undoes both.` : collision ? "No collision was found under it: add it with Generate collision…" : "Its collision was left as it was." });
    } catch (e: any) { toast.error("Could not scale it", { description: e.message }); }
    finally { setBusy(false); }
  };
  return <div className="space-y-2" data-model-size>
    <div className="text-xs font-semibold">Size</div>
    <p className="m-0 text-xs tabular-nums" data-model-size-value={size.map((v) => Math.round(v)).join(",")}>{sizeText(size)} units <span className="text-muted-foreground">(width × height × depth), {kartsText(longest)} long</span></p>
    {imported && <p className="m-0 text-[11px] text-muted-foreground">
      {whole ? `All of ${imported.entry.name}` : `A piece of ${imported.entry.name}`}: a click selects the whole imported model, Alt + click one piece.
      {!whole && <> <button type="button" className="cursor-pointer underline" onClick={() => vp.selectModelParts(imported.parts)}>Select all of it</button></>}
    </p>}
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground">Scale ×</span>
      <NumberField aria-label="Scale selected model by" className="h-7 w-20 text-xs" min={0.001} max={10000} step={0.1} commit value={factor} onValue={(v) => v > 0 && setFactor(v)} />
      {[.5, 2, 10, 100].map((v) => <Button key={v} size="sm" variant={factor === v ? "secondary" : "ghost"} className="h-7 px-1.5 text-[11px]" onClick={() => setFactor(v)}>×{v}</Button>)}
      <Button size="sm" className="h-7 px-2 text-xs" disabled={busy || factor === 1} onClick={() => void apply()}>Scale</Button>
    </div>
    <p className="m-0 text-[11px] text-muted-foreground">Becomes {sizeText(size.map((v) => v * factor))} units. It grows from the middle of its base. A kart is about 150 units wide; most tracks are 20,000 to 50,000 units long.</p>
    <label className="flex cursor-pointer items-center gap-2 text-xs"><Checkbox checked={collision} onCheckedChange={(v) => setCollision(!!v)} aria-label="Scale its collision too" /> Scale the collision under it too</label>
  </div>;
}

function ModelInspector() {
  const ed = useEditor("ui", "doc", "settings");
  const selected = ed.geometrySelection;
  const textures = ed.selectedModelTextures();
  const [texture, setTexture] = React.useState(textures[0]?.name || "");
  const chosen = textures.find((t: any) => t.name === texture);
  const supported = chosen && [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 14].includes(chosen.format);
  const modelBytes = ed.doc.szs && findFile(ed.doc.szs, "course_model.brres")?.data;
  const primitive = ed.primitiveOfPart(selected.partIndex);
  return (
    <div className="flex flex-col gap-4 p-4">
      <div>
        <div className="flex items-baseline gap-2">
          <div className="min-w-0 flex-1 truncate text-sm font-semibold">{primitive ? primitiveName(primitive) : selected.name}</div>
          <span className="shrink-0 text-[11px] text-muted-foreground">{primitive ? (isStreet(primitive) ? "Road (street creator)" : "Editable primitive") : "Track model"}</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Use Move, Rotate or Scale in the toolbar, or Scale below. Save the SZS to keep the change.</p>
      </div>
      <ModelSize />
      {primitive && isStreet(primitive) && <div className="flex flex-wrap gap-1.5">
        <Hint title="Edit this road" text="Opens the road in the street creator again: Apply builds it again where it stands now, with its collision and objects. Ctrl+Z brings back the road it was.">
          <Button size="sm" onClick={() => void ed.editStreet(primitive.id)} data-edit-street><Route /> Edit this road…</Button>
        </Hint>
        <Hint title="Remove this road" text="Takes the road out of the track: its model, its collision and the objects it added. Ctrl+Z brings it back.">
          <Button size="sm" variant="outline" onClick={() => ed.removeStreet(primitive.id)} data-remove-street><Trash2 /> Remove road</Button>
        </Hint>
      </div>}
      {primitive && !isStreet(primitive) && <Hint title="Edit this primitive" text="Opens the shape's settings again: Apply builds it again where it stands now, with its collision. Ctrl+Z brings back the shape it had.">
        <Button size="sm" className="self-start" onClick={() => dialogs.open("primitive", { edit: primitive })} data-edit-primitive><Shapes /> Edit this primitive…</Button>
      </Hint>}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="secondary" onClick={() => ed.cmd("copy")}><Copy /> Copy</Button>
        <Button size="sm" variant="secondary" onClick={() => ed.cmd("paste")} disabled={!ed.modelClipboard}><ClipboardPaste /> Paste</Button>
        <Button size="sm" variant="secondary" onClick={() => ed.cmd("duplicate")}><Plus /> Duplicate</Button>
        <Button size="sm" variant="secondary" disabled={!ed.doc.szs} onClick={() => ed.generateCollisionForSelection()} title="Generate course KCL from this selected model part"><BrickWall /> Generate collision…</Button>
        <RemoveSelectionCollision />
        <Button size="sm" variant="secondary" disabled={!ed.doc.szs} title="Raise, lower, flatten or smooth the track model with a brush" onClick={() => ed.cmd("sculpt")}><Mountain /> Sculpt (beta)…</Button>
        <Button size="sm" variant="secondary" title="Positions and texture coordinates of this part, value by value" onClick={() => void ed.editTrackVertices(selected.modelName, selected.partIndex)}>Vertices and UVs…</Button>
        <Button size="sm" variant="secondary" title="Place one of the game's ambient sounds (river, waterfall, sea, audience…) at this part" disabled={!selected.min || !selected.max}
          onClick={() => void ed.addAmbientSound([0, 1, 2].map((c) => (selected.min[c] + selected.max[c]) / 2))}><Volume2 /> Add a sound here…</Button>
        <Button size="sm" variant="secondary" title="Place one of the game's particle effects (embers, snow, leaves, a torch flame, waterfalls, fireworks…) at this part" disabled={!selected.min || !selected.max}
          onClick={() => void ed.addEffect([0, 1, 2].map((c) => (selected.min[c] + selected.max[c]) / 2))}><Sparkles /> Add an effect here…</Button>
        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => ed.cmd("delete")}><Trash2 /> Delete</Button>
      </div>
      <Separator />
      <div className="space-y-2">
        <div className="text-xs font-semibold">Texture</div>
        {textures.length ? <>
          <p className="text-[11px] text-muted-foreground">Choose a texture used by this model part, then paint directly on it.</p>
          <Select value={texture} onValueChange={setTexture}>
            <SelectTrigger className="w-full text-xs" aria-label="Texture to edit"><SelectValue placeholder="Choose texture" /></SelectTrigger>
            <SelectContent>{textures.map((t: any) => <SelectItem key={t.name} value={t.name}>{t.name} · {t.width}×{t.height}</SelectItem>)}</SelectContent>
          </Select>
          {!supported && <p className="text-[11px] text-amber-400">This texture format cannot be replaced with PNG yet.</p>}
          {chosen && [8, 9, 10].includes(chosen.format) && <p className="text-[11px] text-muted-foreground">Indexed texture: a PNG is reduced to the colours its palette can hold, or to the palette's own colours if other textures share it.</p>}
          {chosen && <TextureThumbnail texture={chosen} />}
          <Button size="sm" disabled={!supported || !modelBytes} onClick={() => dialogs.open("textureEditor", { name: texture })}><Paintbrush /> Edit texture…</Button>
          <Button size="sm" variant="secondary" disabled={!supported} onClick={() => ed.replaceSelectedTexture(texture)}><ImagePlus /> Replace entire texture with PNG or GIF…</Button>
          <p className="text-[11px] leading-relaxed text-muted-foreground">A picture larger than the texture makes it grow, up to 1024 × 1024. All model parts sharing it will change.</p>
        </> : <p className="text-xs text-muted-foreground">This model part has no texture layer.</p>}
      </div>
    </div>
  );
}

function titleFor(info: any) {
  const ed = editor;
  if (info.kind === "GROUP") return `${SECTION_LABEL[info.section]} › group ${info.index}`;
  if (info.kind === "ROUTE") return `Route ${info.index}`;
  if (info.kind === "STGI") return "Track settings";
  if (info.kind === "GOBJ") return `${ed.objectLabel(info.item.objectId)} #${info.index}`;
  if (info.group) return `${KIND_LABEL[info.kind]} ${info.groupIndex}.${info.index}${info.side ? (info.side === "L" ? " (left)" : " (right)") : ""}`;
  if (info.route) return `Route ${info.routeIndex} › point ${info.index}`;
  return `${KIND_LABEL[info.kind]} #${info.index}`;
}

function commit(info: any, key: string, value: any, bulk: boolean, label?: string) {
  const d = editor.doc;
  d.change(label || `Edit ${key}`, () => {
    const targets = bulk && !Array.isArray(value) ? d.selectedInfos().filter((i: any) => i.kind === info.kind) : [info];
    for (const t of targets) t.item[key] = Array.isArray(value) ? [...value] : value;
  }, { structural: ["type", "objectId", "shape"].includes(key) });
}

function FieldEditor({ info, f, bulk }: { info: any; f: Field; bulk: boolean }) {
  const ed = editor, d = ed.doc, it = info.item, k = d.kmp;
  const help = f.hint || fieldHelp(info.kind, f.key);
  const setIndex = (idx: number) => (v: number) => { const arr = [...it[f.key]]; arr[idx] = v; commit(info, f.key, arr, false); };
  const liveIndex = (idx: number) => (v: number) => { it[f.key] = [...it[f.key]]; it[f.key][idx] = v; };

  let control: React.ReactNode = null;
  switch (f.type) {
    case "vec3":
    case "vec2": {
      const names = f.type === "vec3" ? ["X", "Y", "Z"] : ["X", "Z"];
      control = (
        <div className="flex gap-1">
          {names.map((n, i) => (
            <ScrubNumber key={n} label={n} color={AXIS_COLOR[f.type === "vec3" ? i : i * 2]} value={it[f.key][i]} step={f.step ?? 10} onLive={liveIndex(i)} onCommit={setIndex(i)} />
          ))}
        </div>
      );
      break;
    }
    case "int":
    case "float":
      control = <ScrubNumber label={<MoveHorizontal className="size-3" />} value={it[f.key]} int={f.type === "int"} min={f.min} max={f.max} step={f.type === "int" ? 1 : 0.1}
        onLive={(v) => (it[f.key] = v)} onCommit={(v) => commit(info, f.key, v, bulk)} />;
      break;
    case "bool":
      control = <Switch checked={!!it[f.key]} onCheckedChange={(v) => commit(info, f.key, v ? 1 : 0, bulk)} />;
      break;
    case "select":
      control = (
        <Select value={String(it[f.key])} onValueChange={(v) => commit(info, f.key, Number(v), bulk)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {f.options!.map((o, i) => <SelectItem key={i} value={String(f.values?.[i] ?? i)}>{o}</SelectItem>)}
            {!(f.values ?? f.options!.map((_, i) => i)).includes(it[f.key]) && <SelectItem value={String(it[f.key])}>{`${it[f.key]} (unknown)`}</SelectItem>}
          </SelectContent>
        </Select>
      );
      break;
    case "ref": {
      const list = k[f.list!];
      const val = it[f.key];
      const name = f.list === "POTI" ? "Route" : KIND_LABEL[f.list!];
      control = (
        <div className="flex gap-1">
          <Select value={String(val)} onValueChange={(v) => commit(info, f.key, Number(v), bulk)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {f.none !== null && <SelectItem value={String(f.none)}>{f.noneLabel}</SelectItem>}
              {list.map((_: any, i: number) => <SelectItem key={i} value={String(i)}>{`${name} ${i}`}</SelectItem>)}
              {val !== f.none && val >= list.length && <SelectItem value={String(val)}>{`${val} (missing!)`}</SelectItem>}
            </SelectContent>
          </Select>
          <Hint title="Go to" text={`Select the linked ${name.toLowerCase()}.`}>
            <Button variant="outline" size="icon" disabled={!list[val]} onClick={() => list[val] && d.select(list[val].uid)}><ArrowRight /></Button>
          </Hint>
        </div>
      );
      // Objects that follow a route crash the game without one (object documentation "route").
      if (info.kind === "GOBJ" && f.key === "route" && routeRequired(it.objectId, ed.ops.objectDocumentation)) {
        const description = ed.getObjectDocumentation(it.objectId).route?.description;
        control = <div className="flex flex-col gap-1">
          {control}
          <p className={cn("m-0 text-[11px] leading-relaxed", val === f.none ? "text-destructive" : "text-muted-foreground")}>
            {val === f.none ? "Required: this object has no route and the game crashes." : "Required: this object follows its route."}{description ? ` ${description}` : ""}
          </p>
          {val === f.none && <Button size="sm" variant="secondary" className="self-start" onClick={() => d.change("Create object route", () => {
            k.POTI.push(routeForObject(it)); it.route = k.POTI.length - 1; d.invalidate();
          })}>Create a route here</Button>}
        </div>;
      }
      break;
    }
    case "cktype":
      control = (
        <Select value={String(it.type)} onValueChange={(v) => commit(info, "type", Number(v), bulk)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="255">Normal</SelectItem>
            <SelectItem value="0">Lap checkpoint (finish line)</SelectItem>
            {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => <SelectItem key={n} value={String(n)}>{`Key checkpoint ${n}`}</SelectItem>)}
            {it.type > 20 && it.type !== 255 && <SelectItem value={String(it.type)}>{CHECKPOINT_TYPE_LABEL(it.type)}</SelectItem>}
          </SelectContent>
        </Select>
      );
      break;
    case "object":
      const objectDoc = ed.getObjectDocumentation(it.objectId);
      control = (
        <div className="space-y-2 rounded-md border bg-muted/30 p-2" data-object-documentation>
          <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-primary">{ed.objectLabel(it.objectId)}</div>
            <div className="font-mono text-[11px] text-muted-foreground">{hex(it.objectId)} · {ed.objectNames[it.objectId] || "unknown"}</div>
          </div>
          <Button size="sm" variant="secondary" onClick={async () => { const id = await ed.pickObject(it.objectId); if (id != null) commit(info, "objectId", id, bulk, "Change object"); }}>Change…</Button>
          </div>
          <DocumentationStatus documentation={objectDoc} />
          {objectDoc.description && <p className="text-xs leading-relaxed text-muted-foreground">{objectDoc.description}</p>}
          {objectDoc.notes && <p className="border-l-2 border-amber-400/70 pl-2 text-[11px] leading-relaxed text-muted-foreground">{objectDoc.notes}</p>}
        </div>
      );
      break;
    case "array8": {
      const settingsDoc = ed.getObjectDocumentation(it.objectId).settings || {};
      control = (
        <div className="flex flex-col gap-1.5" data-object-settings>
          {Array.from({ length: 8 }, (_, i) => {
            const documented = settingsDoc[i + 1];
            const guidance = settingGuidance(documented);
            const value = <SettingValue index={i + 1} raw={it.settings[i]} setting={documented} onLive={liveIndex(i)} onCommit={setIndex(i)} />;
            return <div key={i} className="rounded-md border bg-muted/20 px-2 py-1.5">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-xs font-medium">{i + 1}. {documented?.label || `Setting ${i + 1}`}{documented?.required && <span className={cn("font-normal", it.settings[i] ? "text-muted-foreground" : "text-destructive")}> · required{it.settings[i] ? "" : ", 0 does not work"}</span>}</span>
                {!guidance.options.length && value}
              </div>
              {guidance.options.length > 0 && <div className="mt-1">{value}</div>}
              {documented?.description && <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{documented.description}</p>}
              {guidance.values && <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground"><span className="text-foreground">Values:</span> {guidance.values}</p>}
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground"><span className="text-foreground">Limits:</span> {guidance.limits}</p>
            </div>;
          })}
        </div>
      );
      break;
    }
    case "presence":
      control = (
        <div className="flex flex-wrap gap-4">
          {[[1, "1 player"], [2, "2 players"], [4, "3-4 players"]].map(([b, l]) => (
            <label key={b} className="flex cursor-pointer items-center gap-2 text-[13px]">
              <Checkbox checked={!!(it.presence & (b as number))} onCheckedChange={(v) => commit(info, "presence", v ? it.presence | (b as number) : it.presence & ~(b as number), bulk)} /> {l}
            </label>
          ))}
        </div>
      );
      break;
    case "color": {
      const rgb = it.flareColor & 0xffffff, alpha = (it.flareColor >>> 24) & 0xff;
      control = (
        <div className="flex items-center gap-2">
          <input type="color" className="h-8 w-12 cursor-pointer rounded border bg-transparent" value={"#" + rgb.toString(16).padStart(6, "0")}
            onChange={(e) => commit(info, "flareColor", ((alpha << 24) | parseInt(e.target.value.slice(1), 16)) >>> 0, false)} />
          <ScrubNumber label="A" value={alpha} int min={0} max={255} onLive={(v) => (it.flareColor = (((v & 0xff) << 24) | rgb) >>> 0)} onCommit={(v) => commit(info, "flareColor", (((v & 0xff) << 24) | rgb) >>> 0, false)} />
        </div>
      );
      break;
    }
    case "speed":
      control = <ScrubNumber label="×" value={f32FromHigh16(it.speedMod)} step={0.01} min={0.1} max={5}
        onLive={(v) => (it.speedMod = high16FromF32(v))} onCommit={(v) => commit(info, "speedMod", high16FromF32(v), false)} />;
      break;
  }
  return <FieldRow label={f.label} help={help}>{control}</FieldRow>;
}

function GroupEditor({ info }: { info: any }) {
  const d = editor.doc, g = info.item, groups = d.kmp[info.section];
  const links = (key: "prev" | "next", label: string) => (
    <FieldRow label={label} help={fieldHelp("GROUP", key)}>
      <div className="flex flex-wrap items-center gap-1.5">
        {g[key].map((v: number, idx: number) => (
          <Badge key={idx} variant="secondary" className="gap-1 pr-0.5">
            Group {v}
            <button className="cursor-pointer rounded p-0.5 hover:bg-white/10" onClick={() => d.change("Edit links", () => { g[key].splice(idx, 1); })}><X /></button>
          </Badge>
        ))}
        {g[key].length < 6 && (
          <Select value="" onValueChange={(v) => d.change("Edit links", () => { const n = Number(v); if (!g[key].includes(n)) g[key].push(n); })}>
            <SelectTrigger className="h-6 w-auto gap-1 px-2 text-xs"><Plus className="size-3" /><SelectValue placeholder="Add link" /></SelectTrigger>
            <SelectContent>{groups.map((_: any, i: number) => <SelectItem key={i} value={String(i)}>{`Group ${i}`}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>
    </FieldRow>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="text-[13px]"><span className="text-muted-foreground">Points:</span> {g.points.length}</div>
      {links("prev", "Previous groups")}
      {links("next", "Next groups")}
      <FieldEditor info={info} f={int("setting1", "Setting 1", 0, 255)} bulk={false} />
      <FieldEditor info={info} f={int("setting2", "Setting 2", 0, 255)} bulk={false} />
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="secondary" onClick={() => editor.startPlacing(info.section)}><Plus /> Add points</Button>
        <Button size="sm" variant="secondary" onClick={() => editor.selectChildren(info)}>Select all points</Button>
      </div>
    </div>
  );
}

function RouteSettings({ route: r }: { route: any }) {
  const d = editor.doc;
  return <>
    <FieldRow label="Smooth curves" help="Interpolate smoothly between points; otherwise objects move in straight lines.">
      <Switch checked={!!r.smooth} onCheckedChange={(v) => d.change("Edit route", () => { r.smooth = v ? 1 : 0; })} />
    </FieldRow>
    <FieldRow label="Motion" help="Cyclic loops back to the first point; back and forth goes to the end and returns.">
      <Select value={String(r.loop)} onValueChange={(v) => d.change("Edit route", () => { r.loop = Number(v); })}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="0">Cyclic (loop)</SelectItem>
          <SelectItem value="1">Back and forth</SelectItem>
          {r.loop > 1 && <SelectItem value={String(r.loop)}>{String(r.loop)}</SelectItem>}
        </SelectContent>
      </Select>
    </FieldRow>
  </>;
}

function RouteEditor({ info }: { info: any }) {
  const ed = editor, d = ed.doc, r = info.item;
  const users = [
    ...d.kmp.GOBJ.filter((o: any) => o.route === info.index).map((o: any) => ed.objectLabel(o.objectId)),
    ...d.kmp.CAME.filter((c: any) => c.route === info.index).map((_: any, i: number) => `Camera ${i}`),
    ...d.kmp.AREA.filter((a: any) => a.route === info.index).map((_: any, i: number) => `Area ${i}`),
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="text-[13px]"><span className="text-muted-foreground">Points:</span> {r.points.length}</div>
      <RouteSettings route={r} />
      <FieldRow label="Used by">
        <div className="text-[13px] text-muted-foreground">{users.length ? users.join(", ") : "Nothing uses this route yet."}</div>
      </FieldRow>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="secondary" onClick={() => ed.startPlacing("POTI")}><Plus /> Add points</Button>
        <Button size="sm" variant="secondary" onClick={() => ed.selectChildren(info)}>Select all points</Button>
      </div>
    </div>
  );
}
