import { NumberField } from "../number-field";
import * as React from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, CircleAlert, CircleCheck, Crosshair, Expand, Flag, Info, FlipHorizontal2, Maximize, MousePointer2, MoveUpRight, Package, PenLine, Redo2, RotateCcw, RotateCw, Route, Shrink, Sparkles, Trash2, TriangleAlert, Undo2, ZoomIn, ZoomOut, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { smoothLayout, rotateLayout, mirrorLayout, subdivideLayout } from "../../../js/editor/layout-points.js";
import { PRESETS, TEMPLATES, CENTRE_LINES, DEFAULT_PARAMS, DEFAULT_SLOPE, MIN_SLOPE, MAX_POINT_SLOPE, MAX_BANK, RAMP_HEIGHTS, SURFACE_ZONES, WEATHER, generateTrack, generatedTrackIssues, jumpZone, trackSamples, layoutIssues, pointsFromStroke, reverseLayout, reversePlacements, roadFrames, scaleLayout } from "../../../js/editor/trackgen.js";
import { trackDraft, streetDraft } from "../track-draft";
import { layoutBounds, moveStartToFit, resizeLayout, nearestLayoutSegment, startInShortcut, startLayoutAt } from "../../../js/editor/layout-points.js";
import { curveCorner, cornerArc } from "../../../js/editor/curve-radius.js";
import { useTrackTextures, textureTriangle } from "../track-texture-preview";
import { TrackLayoutPreview } from "../track-layout-preview";
import { TrackTextures } from "./TrackTextures";
import { TrackGeneratorPreview3D } from "./TrackGeneratorPreview3D";
import { Hint, InfoTip } from "../common";
import { cn } from "@/lib/utils";
import { SelectBox } from "@/components/ui/select-box";

const W = 640, H = 430, PH = 84; // drawing and height profile (canvas pixels)
const KART = 150; // a kart is about 150 units wide (the game's Standard Kart M)
const MIN_HEIGHT = -3000, MAX_HEIGHT = 8000;
const MIN_VIEW_WIDTH = 2000, MAX_VIEW_WIDTH = 500000;
const clampHeight = (y: number) => Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, y));
type P = { x: number; y: number; z: number; w: number; radius?: number; slope?: number; bank?: number };
type Mode = "edit" | "draw" | "boost" | "height" | "items" | "shortcut" | "zone" | "jump";
type LayoutSnapshot = { points: P[]; roadWidth: number; autoBridges: boolean; boostPositions?: number[]; boostPads: number; boostLength: number; itemBoxPositions?: { t: number; offset: number }[]; itemRows: number; shortcuts?: any[]; zones?: any[]; open?: boolean };
// A road already on the track, opened again to change it (street creator).
export type StreetInitial = { points: P[]; params: any };
const ZONE_COLORS: Record<string, string> = { ice: "#7dd3fc", dirt: "#b7791f", sand: "#e3c587", mud: "#6b4f2e", ramp: "#f97316", trick: "#a3e635", gap: "#f0abfc", lava: "#ef4444", tunnel: "#a1a1aa" };
// Road surfaces drawn on the 2D map.
const MAP_ROLES = ["road", "offroad", "startline", "boost", "curb", "ramp", "rampside", "ice", "dirtroad", "sandroad", "mud", "lava"];
const STREET_DEFAULTS = { open: true, roadWidth: 2800, offroadWidth: 400, boostPads: 0, itemRows: 0, walls: true, wallHeight: 500, scenery: "none", shortcuts: [] };
// Ready-made roads for the street creator. A road is shaped on its own and placed on the track afterwards.
const STREET_PRESETS: Record<string, { help: string; open: boolean; shape: (s: number) => [number, number][] }> = {
  Straight: { help: "A straight road ahead.", open: true, shape: () => [[-7000, 0], [0, 0], [7000, 0]] },
  Curve: { help: "A quarter turn to the right.", open: true, shape: () => [[-6000, 0], [0, 0], [4200, 1800], [6000, 6000]] },
  "S-bend": { help: "Left, then right.", open: true, shape: () => [[-9000, 0], [-4000, -1500], [0, 0], [4000, 1500], [9000, 0]] },
  Ring: { help: "A closed loop with no ends, like a roundabout or a ring road.", open: false, shape: () => Array.from({ length: 8 }, (_, i) => [Math.sin(i / 8 * Math.PI * 2) * 9000, -Math.cos(i / 8 * Math.PI * 2) * 9000 + 9000] as [number, number]) },
};

const PRESET_HELP: Record<string, string> = {
  Oval: "Two straights and two wide turns. A good start.",
  "Figure eight": "The road crosses itself over a bridge.",
  Kidney: "An oval pushed in on one side: one tighter turn.",
  Hilly: "A wide loop going up and down three times.",
  Random: "A different wobbly loop every time, with its own widths, hills and banked turns.",
};

const TEMPLATE_SHORT: Record<string, string> = {
  "Grand Prix circuit": "Fast oval, asphalt, trees",
  "Mountain rally": "Dirt, up and down, woods",
  "Desert dunes": "Sand, one tight turn, palms",
  "Snow valley": "Snow, barriers, pines",
  "Castle crossing": "Stone, crosses itself on a bridge",
};
const TOOL_NAMES: Record<Mode, string> = { edit: "Edit points", height: "Height", draw: "Draw by hand", boost: "Boost panels", items: "Item boxes", shortcut: "Shortcut", zone: "Surface zone", jump: "Jumps" };
const TRACK_STEPS = [{ value: "layout", label: "Shape" }, { value: "road", label: "Road" }, { value: "textures", label: "Textures" }, { value: "effects", label: "Effects" }, { value: "race", label: "Race" }];
const STREET_STEPS = [{ value: "layout", label: "Shape" }, { value: "road", label: "Road" }, { value: "textures", label: "Textures" }, { value: "effects", label: "Effects" }, { value: "race", label: "Items" }];
// What was placed for one shape (panels, boxes and shortcuts) means nothing on another one.
const NEW_SHAPE = { boostPositions: undefined, itemBoxPositions: undefined, shortcuts: [] };

export function TrackGeneratorDialog({ hasSzs, close, street = false, initial }: { hasSzs: boolean; close: (v: any) => void; street?: boolean; initial?: StreetInitial }) {
  // A road being changed starts from itself, and does not replace the draft of a new one.
  const editing = !!initial;
  const realDraft = street ? streetDraft : trackDraft;
  const draft = editing ? { get: () => ({ points: initial!.points, params: initial!.params, tab: "layout" }), keep: (_: any) => {}, forget: () => {} } : realDraft;
  const STEPS = street ? STREET_STEPS : TRACK_STEPS;
  // A road's heights are its own: 0 is the ground where it is placed on the track.
  const lowHeight = street ? -20000 : MIN_HEIGHT, highHeight = street ? 30000 : MAX_HEIGHT;
  const clampHeight = (y: number) => Math.max(lowHeight, Math.min(highHeight, y));
  // Going +Z from A, as the road is placed on the track along the editor's view.
  const streetPoints = (name: string): P[] => STREET_PRESETS[name].shape(1).map(([along, across]) => ({ x: Math.round(across / 50) * 50, z: Math.round(along / 50) * 50, y: 0, w: 1 }));
  const [restored, setRestored] = React.useState(() => !editing && !!draft.get());
  const [layoutSmooth, setLayoutSmooth] = React.useState(5);
  const shortcutDraft = React.useRef<{ from: number; via: { x: number; z: number }[] } | null>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const profile = React.useRef<HTMLCanvasElement>(null);
  const layoutPreview = React.useRef<TrackLayoutPreview | null>(null);
  const pts = React.useRef<P[]>(draft.get()?.points.map((p: any) => ({ ...p })) || (street ? streetPoints("Straight") : PRESETS.Oval().map((p: any) => ({ ...p, w: 1 }))));
  const view = React.useRef({ cx: 0, cz: 0, scale: 0.008 });
  const drag = React.useRef<any>(null);
  const stroke = React.useRef<{ x: number; z: number }[] | null>(null);
  const history = React.useRef<{ undo: LayoutSnapshot[]; redo: LayoutSnapshot[] }>({ undo: [], redo: [] });
  const [params, setParams] = React.useState<any>(() => ({ ...DEFAULT_PARAMS, ...(street ? STREET_DEFAULTS : {}), ...draft.get()?.params, street, ...(street ? {} : { open: false }) }));
  const open = !!params.open, minPoints = open ? 2 : 3;
  const zoneDraft = React.useRef("ice");
  const [selected, setSelected] = React.useState(0);
  const [hover, setHover] = React.useState<{ point: number } | { segment: number; x: number; z: number } | null>(null);
  const [mode, setMode] = React.useState<Mode>("edit");
  const [jumpKind, setJumpKind] = React.useState<"gap" | "trick">("gap");
  const [preview3D, setPreview3D] = React.useState(false);
  const [keepProportions, setKeepProportions] = React.useState(true);
  const [drawError, setDrawError] = React.useState("");
  const [showAdjustments, setShowAdjustments] = React.useState(false);
  const fit3D = React.useRef<(() => void) | null>(null);
  // Each tool opens the step that holds its settings.
  const chooseTool = (next: Mode) => { shortcutDraft.current = null; setMode(next); setPreview3D(false); if (next === "shortcut" || next === "items") setTab("race"); else if (next === "boost") setTab("road"); else if (next === "jump") setTab("effects"); };
  const [keepSzs, setKeepSzs] = React.useState(false);
  const [tab, setTab] = React.useState(() => draft.get()?.tab || "layout");
  const [textureFocus, setTextureFocus] = React.useState<string | null>(null);
  // Kept when the window closes, for the next time it opens.
  const latest = React.useRef({ params, tab });
  latest.current = { params, tab };
  React.useEffect(() => () => draft.keep({ points: pts.current.map((p) => ({ ...p })), params: latest.current.params, tab: latest.current.tab }), []);
  const [textureBusy, setTextureBusy] = React.useState(false);
  const texturePreview = useTrackTextures(params);
  const [revision, redraw] = React.useReducer((x) => x + 1, 0);
  const [, repaint] = React.useReducer((x) => x + 1, 0);

  // Layout changes can be undone (Ctrl+Z / Ctrl+Y); the copy is taken before the change.
  const snapshot = (): LayoutSnapshot => ({ points: pts.current.map((p) => ({ ...p })), roadWidth: params.roadWidth, autoBridges: params.autoBridges, boostPositions: params.boostPositions?.slice(), boostPads: params.boostPads, boostLength: params.boostLength, itemBoxPositions: params.itemBoxPositions?.map((p: any) => ({ ...p })), itemRows: params.itemRows, shortcuts: params.shortcuts?.map((s: any) => ({ ...s, via: s.via?.map((p: any) => ({ ...p })) })), zones: params.zones?.map((z: any) => ({ ...z })), open: params.open });
  const remember = () => {
    history.current.undo.push(snapshot());
    if (history.current.undo.length > 100) history.current.undo.shift();
    history.current.redo = [];
  };
  const step = (from: "undo" | "redo") => {
    const h = history.current, to = from === "undo" ? "redo" : "undo";
    const prev = h[from].pop();
    if (!prev) return;
    shortcutDraft.current = null;
    h[to].push(snapshot());
    pts.current = prev.points;
    setParams((p: any) => ({ ...p, roadWidth: prev.roadWidth, autoBridges: prev.autoBridges, boostPositions: prev.boostPositions, boostPads: prev.boostPads, boostLength: prev.boostLength, itemBoxPositions: prev.itemBoxPositions, itemRows: prev.itemRows, shortcuts: prev.shortcuts, zones: prev.zones, open: street ? prev.open : false }));
    setSelected((s) => Math.min(s, prev.points.length - 1));
    redraw();
  };

  const toScreen = (x: number, z: number) => { const v = view.current; return [W / 2 + (x - v.cx) * v.scale, H / 2 + (z - v.cz) * v.scale]; };
  const toWorld = (sx: number, sy: number) => { const v = view.current; return [(sx - W / 2) / v.scale + v.cx, (sy - H / 2) / v.scale + v.cz]; };
  const fit = () => {
    const p = pts.current;
    const xs = p.map((q) => q.x), zs = p.map((q) => q.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    view.current = { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, scale: Math.min((W - 140) / Math.max(1, maxX - minX), (H - 140) / Math.max(1, maxZ - minZ)) };
  };
  const setDrawingArea = (axis: "x" | "z", value: number) => {
    const width = axis === "x" ? value : value * W / H;
    view.current.scale = W / Math.max(MIN_VIEW_WIDTH, Math.min(MAX_VIEW_WIDTH, width));
    repaint();
  };
  const zoom = (factor: number) => { setDrawingArea("x", W / (view.current.scale * factor)); };

  // The centreline as it is built (bridges and spread-out slopes included), for the drawing and the height profile.
  const preview = React.useMemo(() => {
    try {
      const built = params;
      const spline = pts.current.length >= minPoints ? trackSamples(pts.current, built) : null;
      const track = pts.current.length >= minPoints ? generateTrack(pts.current, built) : null;
      return { spline, track, frames: spline ? roadFrames(spline.samples, built) : [], issues: [...layoutIssues(pts.current, built), ...generatedTrackIssues(track)] };
    } catch (error) {
      // A failed preview must leave the layout, Undo and the dialog usable.
      return { spline: null, track: null, frames: [], issues: [{ level: "error", message: `Could not update the track preview: ${error instanceof Error ? error.message : String(error)}. Undo the last change or adjust the layout.`, at: [] }] };
    }
  }, [revision, params]); // eslint-disable-line react-hooks/exhaustive-deps
  const { spline, track: previewTrack, frames, issues } = preview;
  const previewModel = previewTrack?.model;

  const draw = React.useCallback(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const v = view.current, points = pts.current;
    ctx.fillStyle = "#14161b";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "#20242d";
    ctx.lineWidth = 1;
    const grid = 5000 * v.scale;
    const [ox, oy] = toScreen(0, 0);
    for (let x = ((ox % grid) + grid) % grid; x < W; x += grid) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = ((oy % grid) + grid) % grid; y < H; y += grid) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    if (spline && mode !== "draw") {
      const { samples } = spline;
      const n = samples.length;
      if (layoutPreview.current && previewModel) layoutPreview.current.draw(ctx, previewModel, texturePreview.textures, v);
      else {
      const patterns = new Map(Object.entries(texturePreview.textures).map(([role, texture]) => [role, ctx.createPattern(texture.bitmap, "repeat")!]));
      const triangles = (previewModel?.tris || []).filter((t: any) => MAP_ROLES.includes(t.mat)).sort((a: any, b: any) => (a.v[1] + a.v[4] + a.v[7]) - (b.v[1] + b.v[4] + b.v[7]));
      for (const tri of triangles) {
        const polygon = [0, 1, 2].map((k) => toScreen(tri.v[k * 3], tri.v[k * 3 + 2])), texture = texturePreview.textures[tri.mat];
        if (texture) textureTriangle(ctx, polygon, tri.uv, texture, patterns.get(tri.mat)!);
        else { ctx.fillStyle = "#555"; ctx.beginPath(); polygon.forEach((p, k) => k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.fill(); }
      }
      }
      ctx.strokeStyle = "#ffffff55";
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      samples.forEach((s: number[], i: number) => { const [x, y] = toScreen(s[0], s[2]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      if (!open) ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
      // The surface zones along the road, while they are being chosen.
      // Gaps and trick ramps show all the time: they change the shape of the road.
      for (const zone of params.zones || []) {
        if (!(tab === "effects" || mode === "zone" || mode === "jump" || zone.kind === "gap" || zone.kind === "trick")) continue;
        const from = Math.max(0, Math.min(1, zone.from)), to = Math.max(0, Math.min(1, zone.to)), last = open ? n - 1 : n;
        const a = Math.round(from * last), span = to >= from ? Math.round(to * last) - a : Math.round((1 - from + to) * last);
        ctx.strokeStyle = (ZONE_COLORS[zone.kind] || "#fff") + "aa"; ctx.lineWidth = Math.max(6, params.roadWidth * v.scale * .55); ctx.lineCap = "butt";
        ctx.beginPath();
        for (let k = 0; k <= span; k++) { const s = samples[(a + k) % n], [x, y] = toScreen(s[0], s[2]); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke();
      }
      for (let i = 0; i < (open ? n - 1 : n); i += Math.max(1, Math.floor(n / 14))) {
        const a = samples[i], b = samples[(i + 1) % n];
        const [x, y] = toScreen(a[0], a[2]);
        ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(b[2] - a[2], b[0] - a[0]));
        ctx.fillStyle = "#ffffffaa";
        ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-5, -5); ctx.lineTo(-5, 5); ctx.fill();
        ctx.restore();
      }
      const s0 = samples[0];
      const [sx, sy] = toScreen(s0[0], s0[2]);
      ctx.fillStyle = "#fff";
      ctx.font = "600 11px Inter, system-ui";
      if (street && open) {
        const end = samples[n - 1], [ex, ey] = toScreen(end[0], end[2]);
        ctx.fillText("A", sx + 8, sy - 8); ctx.fillText("B", ex + 8, ey - 8);
      } else if (!street) ctx.fillText("START", sx + 8, sy - 8);
      if (mode === "boost") for (const [index, panel] of (previewTrack?.boosts || []).entries()) {
        const [x, y] = toScreen(panel.pos[0], panel.pos[2]);
        ctx.strokeStyle = "#ffcf40"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = "#ffcf40"; ctx.fillText(`⚡ ${index + 1}`, x + 12, y - 10);
      }
      // Each shortcut's number, as in its list under Race.
      if (mode === "shortcut") (params.shortcuts || []).forEach((s: any, k: number) => {
        const at = shortcutLabel(s);
        if (!at) return;
        const [x, y] = toScreen(at[0], at[1]), label = `S${k + 1}`;
        ctx.font = "600 11px Inter, system-ui";
        ctx.fillStyle = "#14161be8"; ctx.fillRect(x - 4, y - 13, ctx.measureText(label).width + 8, 17);
        // Red when it was left out: its reason is under Race and in the check.
        const left = (previewTrack?.shortcutProblems || []).some((problem: string) => problem.startsWith(`${label} `));
        ctx.fillStyle = left ? "#ef4444" : "#38bdf8"; ctx.fillText(label, x, y);
      });
      if (mode === "shortcut" && shortcutDraft.current && spline) {
        const draft = shortcutDraft.current, start = spline.samples[Math.floor(draft.from * spline.samples.length) % spline.samples.length];
        ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2; ctx.setLineDash([6, 5]); ctx.beginPath();
        const [ax, ay] = toScreen(start[0], start[2]);
        ctx.moveTo(ax, ay);
        for (const p of draft.via) { const [x, y] = toScreen(p.x, p.z); ctx.lineTo(x, y); }
        ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = "#38bdf8";
        for (const point of [[ax, ay], ...draft.via.map((p: any) => toScreen(p.x, p.z))]) { ctx.beginPath(); ctx.arc(point[0], point[1], 5, 0, Math.PI * 2); ctx.fill(); }
      }
      // Problems found in the layout, where they are.
      for (const [index, box] of (previewTrack?.itemBoxes || []).entries()) {
        const [x, y] = toScreen(box.pos[0], box.pos[2]), size = mode === "items" ? 14 : 8;
        ctx.fillStyle = "#2563eb"; ctx.strokeStyle = "#bfdbfe"; ctx.lineWidth = 1;
        ctx.fillRect(x - size / 2, y - size / 2, size, size); ctx.strokeRect(x - size / 2, y - size / 2, size, size);
        if (mode === "items") { ctx.fillStyle = "white"; ctx.font = "bold 12px system-ui"; ctx.textAlign = "center"; ctx.fillText("?", x, y + 4); ctx.textAlign = "start"; ctx.font = "10px system-ui"; ctx.fillText(String(index + 1), x + 10, y + 3); }
      }
      for (const issue of issues) if (issue.level !== "info" || showAdjustments) for (const [x, z] of issue.at) {
        const [px, py] = toScreen(x, z);
        ctx.strokeStyle = issue.level === "error" ? "#ef4444" : issue.level === "warning" ? "#f59e0b" : "#60a5fa";
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(px, py, Math.max(12, params.roadWidth * v.scale * 0.8), 0, Math.PI * 2); ctx.stroke();
      }
    }
    if (mode === "edit" || mode === "height") {
      const corner = curveCorner(points, selected);
      if (corner) {
        const middle = cornerArc(corner, .5), [cx, cy] = toScreen(corner.center[0], corner.center[1]), [mx, my] = toScreen(middle[0], middle[1]);
        ctx.strokeStyle = "#facc1599"; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(mx, my); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(cx - 3, cy); ctx.lineTo(cx + 3, cy); ctx.moveTo(cx, cy - 3); ctx.lineTo(cx, cy + 3); ctx.stroke();
        ctx.font = "11px Inter, system-ui"; ctx.fillStyle = "#facc15"; ctx.fillText(`R ${Math.round(corner.radius)}`, (cx + mx) / 2 + 5, (cy + my) / 2 - 5);
      }
      // Where a click adds a point: on the segment under the cursor.
      if (mode === "edit" && hover && "segment" in hover) {
        const [x, y] = toScreen(hover.x, hover.z);
        ctx.strokeStyle = "#facc15"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.stroke();
      }
      points.forEach((p, i) => {
        const [x, y] = toScreen(p.x, p.z);
        const hot = hover && "point" in hover && hover.point === i;
        ctx.fillStyle = i === selected ? "#facc15" : i === 0 ? "#ff4d6d" : "#60a5fa";
        ctx.beginPath(); ctx.arc(x, y, i === selected || hot ? 8 : 6, 0, Math.PI * 2); ctx.fill();
        if (hot) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke(); }
        ctx.font = "11px Inter, system-ui";
        if (mode === "height") {
          const label = `${i} · ${Math.round(p.y)}`;
          ctx.fillStyle = "#14161be8"; ctx.fillRect(x + 9, y - 25, ctx.measureText(label).width + 10, 18);
          ctx.fillStyle = i === selected ? "#facc15" : "#e5e7eb"; ctx.fillText(label, x + 14, y - 12);
        } else {
          ctx.fillStyle = "#e5e7eb"; ctx.fillText(String(i), x + 9, y + 4);
        }
      });
    }
    // A line being drawn by hand.
    const s = stroke.current;
    if (s && s.length > 1) {
      ctx.strokeStyle = "#facc15"; ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath();
      s.forEach((p, i) => { const [x, y] = toScreen(p.x, p.z); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
      const [lx, ly] = toScreen(s[s.length - 1].x, s[s.length - 1].z);
      const [fx, fy] = toScreen(s[0].x, s[0].z);
      // A loop closes back to its start; an open road just ends where the stroke ends.
      if (!open) {
        ctx.save(); ctx.setLineDash([5, 5]); ctx.strokeStyle = "#9ca3af"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(fx, fy); ctx.stroke(); ctx.restore();
      }
      ctx.fillStyle = "#ff4d6d"; ctx.beginPath(); ctx.arc(fx, fy, 6, 0, Math.PI * 2); ctx.fill();
    } else if (mode === "draw") {
      ctx.fillStyle = "#9ca3af"; ctx.font = "13px Inter, system-ui"; ctx.textAlign = "center";
      ctx.fillText(`Hold the left button and draw the ${street ? "road" : "track"} in one stroke.`, W / 2, H / 2 - 8);
      ctx.fillText(street ? (open ? "Where you start is end A, where you let go is end B." : "The end joins the start by itself, as a ring.") : "Where you start is the finish line; the end joins the start by itself.", W / 2, H / 2 + 12);
      ctx.textAlign = "start";
    }
  }, [params, selected, hover, mode, spline, issues, previewTrack, texturePreview.textures, showAdjustments, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Height along the track: the road from the start line round to it again, with the control points.
  const drawProfile = React.useCallback(() => {
    const ctx = profile.current?.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#14161b"; ctx.fillRect(0, 0, W, PH);
    if (!spline) return;
    const { samples } = spline;
    const baseline = spline.heightOffset || 0;
    const ys = samples.map((s: number[]) => s[1] - baseline);
    const lo = Math.min(-500, ...ys), hi = Math.max(1500, ...ys);
    const yOf = (y: number) => PH - 12 - ((y - baseline - lo) / (hi - lo)) * (PH - 26);
    ctx.strokeStyle = "#20242d"; ctx.beginPath(); ctx.moveTo(0, yOf(baseline)); ctx.lineTo(W, yOf(baseline)); ctx.stroke();
    ctx.fillStyle = "#3b4252";
    ctx.beginPath(); ctx.moveTo(0, PH);
    samples.forEach((s: number[], i: number) => ctx.lineTo((i / samples.length) * W, yOf(s[1])));
    ctx.lineTo(W, yOf(samples[open ? samples.length - 1 : 0][1])); ctx.lineTo(W, PH); ctx.fill();
    ctx.fillStyle = "#9ca3af"; ctx.font = "10px Inter, system-ui";
    ctx.fillText(`height ${Math.round(Math.min(...ys))} – ${Math.round(Math.max(...ys))}`, 6, 12);
    // Control points along the profile: the nearest sample to each.
    pts.current.forEach((p, i) => {
      let best = 0, bd = Infinity;
      samples.forEach((s: number[], k: number) => { const d = (s[0] - p.x) ** 2 + (s[2] - p.z) ** 2; if (d < bd) { bd = d; best = k; } });
      const x = (best / samples.length) * W;
      ctx.fillStyle = i === selected ? "#facc15" : i === 0 ? "#ff4d6d" : "#60a5fa";
      ctx.beginPath(); ctx.arc(x, yOf(samples[best][1]), i === selected ? 5 : 3.5, 0, Math.PI * 2); ctx.fill();
    });
  }, [spline, selected, open]);

  React.useEffect(() => {
    try { layoutPreview.current = new TrackLayoutPreview(W, H); } catch { /* Canvas fallback when WebGL is unavailable. */ }
    fit(); redraw();
    return () => { layoutPreview.current?.dispose(); layoutPreview.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { draw(); drawProfile(); });
  // Drawn by hand, a bend can be as tight as the hand makes it, and a bend tighter than the road
  // allows is widened away from the line. A road of the street creator starts short, and its
  // drawing would open far too close: zoomed out to at least 25 road widths across, a bend the
  // road can take is a few centimetres on screen. (A new track opens wide enough already.)
  React.useEffect(() => {
    if (mode !== "draw" || !street) return;
    const least = Math.min(MAX_VIEW_WIDTH, params.roadWidth * 25);
    if (W / view.current.scale >= least) return;
    view.current.scale = W / least;
    repaint();
  }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
  // The wheel zooms the drawing and must not also scroll the column it sits in. React listens to
  // the wheel passively, where the scroll cannot be stopped.
  React.useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const keep = (e: WheelEvent) => e.preventDefault();
    el.addEventListener("wheel", keep, { passive: false });
    return () => el.removeEventListener("wheel", keep);
  }, [preview3D]);
  React.useEffect(() => {
    if (!Object.values(texturePreview.textures).some((t) => t.native) || mode === "draw") return;
    let frame = 0, last = 0;
    const tick = (now: number) => { if (now - last >= 1000 / 30) { draw(); last = now; } frame = requestAnimationFrame(tick); };
    frame = requestAnimationFrame(tick); return () => cancelAnimationFrame(frame);
  }, [draw, texturePreview.textures, mode]);

  // Keys inside the dialog: Delete removes the selected point, arrows nudge it, Ctrl+Z / Ctrl+Y undo.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys typed in a field, a list or a menu belong to it.
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, [contenteditable=true], [role=slider], [role=listbox], [role=option], [role=combobox], [role=menu]")) return;
      // Esc stops the shortcut being drawn, then goes back to Edit points; it does not close the window.
      if (e.key === "Escape" && (shortcutDraft.current || stroke.current || mode !== "edit")) {
        e.preventDefault(); e.stopPropagation();
        if (shortcutDraft.current) shortcutDraft.current = null;
        else { stroke.current = null; chooseTool("edit"); }
        repaint(); return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === "z") { e.preventDefault(); e.stopPropagation(); step(e.shiftKey ? "redo" : "undo"); return; }
      if (ctrl && e.key.toLowerCase() === "y") { e.preventDefault(); e.stopPropagation(); step("redo"); return; }
      // The arrows of the steps and of option groups move between them.
      if (target.closest("[role=tablist], [role=radiogroup]")) return;
      const p = pts.current[selected];
      if (p && (mode === "height" || preview3D) && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault(); e.stopPropagation();
        const y = clampHeight(p.y + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 1000 : 100));
        if (y !== p.y) { remember(); p.y = y; redraw(); }
        return;
      }
      if (!p || mode !== "edit" || preview3D) return;
      if ((e.key === "Delete" || e.key === "Backspace") && pts.current.length > minPoints) {
        e.preventDefault(); e.stopPropagation(); remember();
        pts.current.splice(selected, 1); setSelected((s) => Math.min(s, pts.current.length - 1)); redraw();
      }
      const d = e.shiftKey ? 1000 : 200;
      const move = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
      if (move) { e.preventDefault(); e.stopPropagation(); remember(); p.x += move[0]; p.z += move[1]; redraw(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selected, mode, params, preview3D, minPoints]); // eslint-disable-line react-hooks/exhaustive-deps

  const nearestPoint = (sx: number, sy: number) => {
    let best = -1, bd = 14 * 14;
    pts.current.forEach((p, i) => { const [x, y] = toScreen(p.x, p.z); const d = (x - sx) ** 2 + (y - sy) ** 2; if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const nearestSegment = (wx: number, wz: number) => {
    return nearestLayoutSegment(pts.current, wx, wz, open)!;
  };
  const local = (e: React.PointerEvent | React.WheelEvent) => { const r = canvas.current!.getBoundingClientRect(); return [(e.clientX - r.left) * (W / r.width), (e.clientY - r.top) * (H / r.height)]; };
  const boostAt = (sx: number, sy: number) => {
    if (!spline) return null;
    const [x, z] = toWorld(sx, sy); let best = 0, distance = Infinity;
    spline.samples.forEach((s: number[], i: number) => { const d = Math.hypot(s[0] - x, s[2] - z); if (d < distance) { best = i; distance = d; } });
    return distance * view.current.scale <= Math.max(20, (params.roadWidth / 2 + params.offroadWidth) * view.current.scale) ? Math.max(1, best) / spline.samples.length : null;
  };

  const itemAt = (sx: number, sy: number) => {
    if (!frames.length) return null;
    const [x, z] = toWorld(sx, sy); let best: { t: number; offset: number } | null = null, distance = Infinity;
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i], g = frames[(i + 1) % frames.length], dx = g.c[0] - f.c[0], dz = g.c[2] - f.c[2];
      const a = Math.max(0, Math.min(1, ((x - f.c[0]) * dx + (z - f.c[2]) * dz) / (dx * dx + dz * dz || 1)));
      const cx = f.c[0] + dx * a, cz = f.c[2] + dz * a, d = Math.hypot(x - cx, z - cz);
      if (d >= distance || d * view.current.scale > Math.max(20, (f.half + params.offroadWidth) * view.current.scale)) continue;
      distance = d;
      const lx = f.left[0] * (1 - a) + g.left[0] * a, lz = f.left[1] * (1 - a) + g.left[1] * a;
      const across = ((x - cx) * lx + (z - cz) * lz) / (Math.hypot(lx, lz) || 1);
      const width = across < 0 ? f.hr * (1 - a) + g.hr * a : f.hl * (1 - a) + g.hl * a;
      best = { t: (i + a) / frames.length, offset: Math.max(-.9, Math.min(.9, across / Math.max(1, width))) };
    }
    return best;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    const [sx, sy] = local(e);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && e.altKey)) { drag.current = { pan: true, sx, sy, cx: view.current.cx, cz: view.current.cz }; return; }
    if (mode === "zone") {
      const t = boostAt(sx, sy), zones = [...(params.zones || [])];
      if (t === null) return;
      if (e.button === 2) {
        let hit = -1;
        zones.forEach((z: any, k: number) => { if (z.from <= z.to ? t >= z.from && t <= z.to : t >= z.from || t <= z.to) hit = k; });
        if (hit >= 0) { remember(); zones.splice(hit, 1); setParam("zones", zones); }
        return;
      }
      if (e.button !== 0) return;
      remember();
      zones.push({ from: t, to: t, kind: zoneDraft.current });
      setParam("zones", zones);
      drag.current = { zone: zones.length - 1, from: t, zones }; return;
    }
    if (mode === "jump") {
      // A click puts a short gap or trick ramp there; right-click takes one away.
      const t = boostAt(sx, sy), zones = [...(params.zones || [])];
      if (t === null) return;
      const inside = (z: any) => z.from <= z.to ? t >= z.from && t <= z.to : t >= z.from || t <= z.to;
      if (e.button === 2) {
        const hit = zones.findIndex((z: any) => (z.kind === "gap" || z.kind === "trick") && inside(z));
        if (hit >= 0) { remember(); zones.splice(hit, 1); setParam("zones", zones); }
        return;
      }
      if (e.button !== 0) return;
      if (!spline?.samples?.length) return;
      remember();
      zones.push({ ...jumpZone(t, spline.samples.length, spline.length, !open), kind: jumpKind });
      setParam("zones", zones);
      return;
    }
    if (mode === "items") {
      const boxes = previewTrack?.itemBoxes || [], existing = boxes.findIndex((box: any) => { const [x, y] = toScreen(box.pos[0], box.pos[2]); return Math.hypot(x - sx, y - sy) < 12; });
      const positions = boxes.map((box: any) => ({ t: box.t, offset: box.offset }));
      if (e.button === 2) { if (existing >= 0) { remember(); positions.splice(existing, 1); setParams((p: any) => ({ ...p, itemBoxPositions: positions })); } return; }
      if (e.button !== 0) return;
      const position = itemAt(sx, sy); if (!position) return;
      remember(); const index = existing >= 0 ? existing : positions.length;
      positions[index] = position; setParams((p: any) => ({ ...p, itemBoxPositions: positions }));
      drag.current = { item: index, positions }; return;
    }
    if (mode === "shortcut") {
      if (e.button === 2) {
        if (shortcutDraft.current) { shortcutDraft.current = null; repaint(); return; }
        // Remove the shortcut whose ends are nearest, on the shortcuts drawn in the preview.
        const list = params.shortcuts || [];
        const t = boostAt(sx, sy);
        if (t === null || !list.length) return;
        let best = -1, distance = Infinity;
        list.forEach((s: any, i: number) => { const d = Math.min(Math.abs(s.from - t), Math.abs(s.to - t)); if (d < distance) { distance = d; best = i; } });
        remember();
        setParams((p: any) => ({ ...p, shortcuts: (p.shortcuts || []).filter((_: any, i: number) => i !== best) }));
        return;
      }
      if (e.button !== 0) return;
      const t = boostAt(sx, sy), draft = shortcutDraft.current;
      const [x, z] = toWorld(sx, sy);
      if (!draft) { if (t !== null) { shortcutDraft.current = { from: t, via: [] }; repaint(); } return; }
      // With Shift a click is a bend wherever it is, over the road too: a shortcut can cross it.
      if (t !== null && !e.shiftKey && Math.abs(t - draft.from) > .02) {
        remember();
        const next = { ...params, shortcuts: [...(params.shortcuts || []), { from: draft.from, to: t, via: draft.via }] };
        shortcutDraft.current = null;
        // A shortcut can be anywhere: the start line moves out of its way, in the same undo step.
        const moved = startInShortcut(pts.current, next) ? moveStartToFit(pts.current, next, { allowCramped: true }) : null;
        if (moved) {
          pts.current = moved.points; setParams(moved.params); setSelected(0); redraw();
          toast.info("Start line moved out of the shortcut", { description: moved.cramped ? `No straight stretch was free for the whole starting grid: ${moved.cramped} of the 12 karts start off the road. Make a stretch outside the shortcuts straighter, or press Ctrl+Z.` : "A lap only counts across the start line, so every driver must cross it. Ctrl+Z puts it back." });
        } else { setParams(next); repaint(); }
        return;
      }
      if (t === null || e.shiftKey) { draft.via.push({ x, z }); repaint(); }
      return;
    }
    if (mode === "boost") {
      const panels = previewTrack?.boosts || [];
      // A panel is grabbed on its marker; a right-click anywhere across the road on it removes it.
      const nearest = (reach: number) => {
        let best = -1, distance = reach;
        panels.forEach((panel: any, i: number) => { const [x, y] = toScreen(panel.pos[0], panel.pos[2]), d = Math.hypot(x - sx, y - sy); if (d < distance) { best = i; distance = d; } });
        return best;
      };
      const existing = nearest(e.button === 2 ? Math.max(14, params.roadWidth / 2 * view.current.scale) : 14);
      const positions = panels.map((panel: any) => panel.t);
      if (e.button === 2) { if (existing >= 0) { remember(); positions.splice(existing, 1); setParams((p: any) => ({ ...p, boostPositions: positions })); } return; }
      if (e.button !== 0) return;
      const t = boostAt(sx, sy); if (t === null) return;
      const index = existing >= 0 ? existing : positions.length;
      if (index >= 32) { toast.info("32 boost panels at most", { description: "Drag one of them to move it, or right-click one to remove it." }); return; }
      remember();
      positions[index] = t; setParams((p: any) => ({ ...p, boostPositions: positions }));
      drag.current = { boost: index, positions }; return;
    }
    if (mode === "draw") {
      if (e.button !== 0) return;
      const [wx, wz] = toWorld(sx, sy);
      setDrawError("");
      stroke.current = [{ x: wx, z: wz }];
      return;
    }
    const i = nearestPoint(sx, sy);
    const p = pts.current;
    if (mode === "height") {
      if (e.button === 0 && i >= 0) {
        setSelected(i);
        drag.current = { height: i, sy, y: p[i].y, unitsPerPixel: e.shiftKey ? 10 : 50, changed: false };
      }
      return;
    }
    if (e.button === 2) {
      if (i >= 0 && p.length > minPoints) { remember(); p.splice(i, 1); setSelected((s) => Math.min(s, p.length - 1)); setHover(null); redraw(); }
      return;
    }
    if (e.button !== 0) return;
    // Clicking a point only selects it: the undo copy is taken when it starts to move.
    const pointDrag = (i: number, saved = false) => ({ i, sx, sy, x: p[i].x, z: p[i].z, moved: false, saved });
    if (i >= 0) { setSelected(i); drag.current = pointDrag(i); }
    else {
      // A point is added only on the road, where the yellow + shows; a click elsewhere does nothing.
      const [wx, wz] = toWorld(sx, sy);
      const hit = nearestSegment(wx, wz), { segment } = hit;
      if (hit.distance * view.current.scale >= 40) return;
      remember();
      // A point added between two others keeps the slope and tilt the road already has there.
      const before = p[segment], after = p[(segment + 1) % p.length];
      const between = (key: "slope" | "bank") => Number.isFinite(before[key]) || Number.isFinite(after[key])
        ? { [key]: Math.round(((before[key] ?? (key === "slope" ? DEFAULT_SLOPE : 0)) + (after[key] ?? (key === "slope" ? DEFAULT_SLOPE : 0))) / 2) } : {};
      p.splice(segment + 1, 0, { x: Math.round(hit.at[0] / 50) * 50, z: Math.round(hit.at[1] / 50) * 50, y: clampHeight(Math.round(hit.height)), w: Math.max(.5, Math.min(2.5, hit.width)), ...between("slope"), ...between("bank") });
      setSelected(segment + 1);
      drag.current = pointDrag(segment + 1, true);
    }
    redraw();
  };
  // A double-click off the road adds a point there, joined to the selected point: after it, or before
  // the first end (A) of an open road when that is the one selected. Double-clicks one after another
  // carry the road on from point to point.
  const onDoubleClick = (e: React.MouseEvent) => {
    if (mode !== "edit" || preview3D || e.button !== 0) return;
    const r = canvas.current!.getBoundingClientRect(), sx = (e.clientX - r.left) * (W / r.width), sy = (e.clientY - r.top) * (H / r.height);
    const p = pts.current;
    if (nearestPoint(sx, sy) >= 0 || p.length >= 120) return;
    const [wx, wz] = toWorld(sx, sy);
    const hit = p.length >= minPoints ? nearestSegment(wx, wz) : null;
    if (hit && hit.distance * view.current.scale < 40) return; // on the road: a single click already added it
    const from = p[Math.min(selected, p.length - 1)] || { y: 0, w: 1 };
    const point: P = { x: Math.round(wx / 50) * 50, z: Math.round(wz / 50) * 50, y: from.y, w: from.w };
    remember();
    const at = open && selected === 0 && p.length > 1 ? 0 : Math.min(selected, p.length - 1) + 1;
    p.splice(at, 0, point);
    setSelected(at);
    redraw();
  };
  const collectStroke = (e: React.PointerEvent) => {
    if (!stroke.current) return;
    const r = canvas.current!.getBoundingClientRect();
    const events = [...(e.nativeEvent.getCoalescedEvents?.() || []), e.nativeEvent];
    for (const event of events) {
      const [wx, wz] = toWorld((event.clientX - r.left) * W / r.width, (event.clientY - r.top) * H / r.height);
      const last = stroke.current[stroke.current.length - 1];
      if (Math.hypot(wx - last.x, wz - last.z) * view.current.scale >= .5) stroke.current.push({ x: wx, z: wz });
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const [sx, sy] = local(e);
    const dg = drag.current;
    if (dg?.zone !== undefined) {
      const t = boostAt(sx, sy);
      if (t !== null) { const zones = [...dg.zones]; zones[dg.zone] = { ...zones[dg.zone], from: Math.min(dg.from, t), to: Math.max(dg.from, t) }; dg.zones = zones; setParam("zones", zones); }
      return;
    }
    if (dg?.item !== undefined) {
      const position = itemAt(sx, sy); if (position) { const positions = [...dg.positions]; positions[dg.item] = position; setParams((p: any) => ({ ...p, itemBoxPositions: positions })); }
      return;
    }
    if (dg?.height !== undefined) {
      const p = pts.current[dg.height], y = clampHeight(Math.round((dg.y + (dg.sy - sy) * dg.unitsPerPixel) / 10) * 10);
      if (p.y !== y) { if (!dg.changed) { remember(); dg.changed = true; } p.y = y; redraw(); }
      return;
    }
    if (dg?.boost !== undefined) {
      const t = boostAt(sx, sy); if (t !== null) { const positions = [...dg.positions]; positions[dg.boost] = t; setParams((p: any) => ({ ...p, boostPositions: positions })); }
      return;
    }
    if (stroke.current) {
      collectStroke(e); draw();
      return;
    }
    if (!dg) {
      if (mode !== "edit" && mode !== "height") return;
      const i = nearestPoint(sx, sy);
      if (i >= 0) { if (!(hover && "point" in hover && hover.point === i)) setHover({ point: i }); return; }
      if (mode === "height") { setHover(null); return; }
      const [wx, wz] = toWorld(sx, sy);
      const near = nearestSegment(wx, wz);
      setHover(near.distance * view.current.scale < 40 ? { segment: near.segment, x: near.at[0], z: near.at[1] } : null);
      return;
    }
    if (dg.pan) { view.current.cx = dg.cx - (sx - dg.sx) / view.current.scale; view.current.cz = dg.cz - (sy - dg.sy) / view.current.scale; }
    else {
      if (!dg.moved && Math.hypot(sx - dg.sx, sy - dg.sy) < 3) return;
      if (!dg.saved) { remember(); dg.saved = true; }
      dg.moved = true;
      pts.current[dg.i].x = Math.round((dg.x + (sx - dg.sx) / view.current.scale) / 50) * 50;
      pts.current[dg.i].z = Math.round((dg.z + (sy - dg.sy) / view.current.scale) / 50) * 50;
      redraw();
    }
    draw();
  };
  const onPointerUp = (e: React.PointerEvent) => {
    // WebView can coalesce the final pointermove while rebuilding the mesh.
    // Commit the release position so a dragged box/panel is saved where dropped.
    if (e.type !== "pointercancel" && (drag.current?.item !== undefined || drag.current?.boost !== undefined || drag.current?.moved)) onPointerMove(e);
    // A zone only clicked, not dragged along the road, is not kept.
    if (drag.current?.zone !== undefined) { const z = drag.current.zones[drag.current.zone]; if (Math.abs(z.to - z.from) < .01) setParam("zones", drag.current.zones.filter((_: any, k: number) => k !== drag.current.zone)); }
    drag.current = null;
    if (stroke.current) {
      if (e.type === "pointercancel") { stroke.current = null; setMode("edit"); repaint(); return; }
      collectStroke(e);
      let made;
      // A road added to a track keeps at most 120 points, as when they are added one by one.
      try { made = pointsFromStroke(stroke.current, { tolerance: 3 / view.current.scale, open, ...(street ? { maxPoints: 120 } : {}) }); }
      catch { made = null; }
      stroke.current = null;
      // A new road's zones were placed along the old one: they go with it.
      if (made) { remember(); pts.current = made; setParams((p: any) => ({ ...p, ...NEW_SHAPE, ...(street ? { zones: [] } : {}) })); setSelected(0); setMode("edit"); setDrawError(""); redraw(); }
      else { setDrawError(open ? "Draw a longer road with fewer tiny zigzags. The previous layout is kept." : `Draw a longer loop with fewer tiny zigzags. The previous layout is kept; lift the mouse near the red start point to close the ${street ? "ring" : "loop"}.`); repaint(); }
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    if (stroke.current) return;
    const [sx, sy] = local(e);
    const [wx, wz] = toWorld(sx, sy);
    const width = W / (view.current.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    view.current.scale = W / Math.max(MIN_VIEW_WIDTH, Math.min(MAX_VIEW_WIDTH, width));
    const [nx, nz] = toWorld(sx, sy);
    view.current.cx += wx - nx;
    view.current.cz += wz - nz;
    draw();
    repaint();
  };

  const sp = pts.current[selected];
  const selectedCorner = curveCorner(pts.current, selected);
  const bounds = layoutBounds(pts.current);
  const changeMapSize = (axis: "x" | "z", value: number) => {
    if (!(bounds.width > 0 && bounds.depth > 0)) return;
    let width = axis === "x" ? value : bounds.width, depth = axis === "z" ? value : bounds.depth;
    if (keepProportions) {
      const factor = Math.max(Math.max(1000 / bounds.width, 1000 / bounds.depth), Math.min(Math.min(200000 / bounds.width, 200000 / bounds.depth), value / (axis === "x" ? bounds.width : bounds.depth)));
      width = bounds.width * factor; depth = bounds.depth * factor;
    }
    const old = layoutBounds(pts.current);
    remember(); pts.current = resizeLayout(pts.current, width, depth);
    moveBends((x, z) => ({ x: old.cx + (x - old.cx) * width / old.width, z: old.cz + (z - old.cz) * depth / old.depth }));
    fit(); redraw();
  };
  // The bends of the shortcuts are places on the map: they move with the layout.
  const moveBends = (to: (x: number, z: number) => { x: number; z: number }) => {
    if (!params.shortcuts?.some((s: any) => s.via?.length)) return;
    setParams((p: any) => ({ ...p, shortcuts: (p.shortcuts || []).map((s: any) => s.via ? { ...s, via: s.via.map((q: any) => to(q.x, q.z)) } : s) }));
  };
  const scaleBy = (factor: number) => {
    const n = pts.current.length, cx = pts.current.reduce((sum, q) => sum + q.x, 0) / n, cz = pts.current.reduce((sum, q) => sum + q.z, 0) / n;
    remember(); pts.current = scaleLayout(pts.current, factor);
    moveBends((x, z) => ({ x: cx + (x - cx) * factor, z: cz + (z - cz) * factor }));
    redraw();
  };
  const rotateBy = (degrees: number) => {
    const { cx, cz } = layoutBounds(pts.current), a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    remember(); pts.current = rotateLayout(pts.current, degrees);
    moveBends((x, z) => ({ x: cx + (x - cx) * c - (z - cz) * s, z: cz + (x - cx) * s + (z - cz) * c }));
    redraw();
  };
  const mirror = () => {
    const { cx } = layoutBounds(pts.current);
    remember(); pts.current = mirrorLayout(pts.current);
    moveBends((x, z) => ({ x: 2 * cx - x, z }));
    setParams((p: any) => Array.isArray(p.itemBoxPositions) ? { ...p, itemBoxPositions: p.itemBoxPositions.map((b: any) => ({ ...b, offset: -b.offset })) } : p);
    redraw();
  };
  const changeHeight = (value: number) => {
    const y = clampHeight(value);
    if (sp && sp.y !== y) { remember(); sp.y = y; redraw(); }
  };
  const changeWidth = (value: number) => {
    if (sp && sp.w !== value) { remember(); sp.w = value; redraw(); }
  };
  const changeSlope = (value: number) => {
    const slope = Math.max(MIN_SLOPE, Math.min(MAX_POINT_SLOPE, Math.round(value)));
    if (sp && (sp.slope ?? DEFAULT_SLOPE) !== slope) { remember(); sp.slope = slope; redraw(); }
  };
  const changeBank = (value: number) => {
    const bank = Math.max(-MAX_BANK, Math.min(MAX_BANK, Math.round(value)));
    if (sp && (sp.bank || 0) !== bank) { remember(); sp.bank = bank; redraw(); }
  };
  // Which way the road turns at the selected point: 1 left, -1 right, 0 nearly straight.
  const turnAt = (i: number) => {
    const list = pts.current, n = list.length, a = list[(i - 1 + n) % n], b = list[i], c = list[(i + 1) % n];
    const tx = b.x - a.x, tz = b.z - a.z, ox = c.x - b.x, oz = c.z - b.z;
    const sine = (ox * tz - oz * tx) / ((Math.hypot(tx, tz) * Math.hypot(ox, oz)) || 1);
    return Math.abs(sine) < .05 ? 0 : sine > 0 ? 1 : -1;
  };
  const changeRadius = (value: number) => {
    if (sp && (sp.radius || 0) !== value) { remember(); sp.radius = value; redraw(); }
  };
  const changeRoadWidth = (value: number) => {
    const width = Math.max(800, Math.min(8000, value));
    if (width !== params.roadWidth) { remember(); setParams((p: any) => ({ ...p, roadWidth: width })); }
  };
  const setParam = (key: string, value: any) => setParams((p: any) => ({ ...p, [key]: value }));
  // A slider moved with the keys can be undone too.
  const rememberKey = (e: React.KeyboardEvent) => { if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(e.key)) remember(); };
  // The start line moved to the nearest place where the grid fits; the shape stays as drawn.
  const fixStart = () => {
    const moved = moveStartToFit(pts.current, params, { allowCramped: startInShortcut(pts.current, params) });
    if (!moved) { toast.error("No place found for the start line", { description: "It needs a straight stretch about 6000 units long, outside every shortcut. Make one stretch straighter, or move a shortcut, then try again." }); return; }
    remember(); pts.current = moved.points; setParams(moved.params); setSelected(0); redraw();
    if (moved.cramped) toast.warning("Start line moved, but the grid does not fit", { description: `No straight stretch outside the shortcuts is long enough: ${moved.cramped} of the 12 karts start off the road. Make a stretch outside the shortcuts straighter.` });
  };
  // Centres the 2D drawing on where a problem is.
  const showIssue = (issue: any) => {
    if (!issue.at?.length) return;
    setPreview3D(false);
    view.current.cx = issue.at[0][0]; view.current.cz = issue.at[0][1];
    repaint();
  };
  // A shortcut's own height, or the height of the road where it leaves while it has none.
  const shortcutHeight = (s: any) => {
    if (Number.isFinite(s.height)) return s.height;
    const samples = spline?.samples || [];
    return samples.length ? Math.round(samples[Math.floor(s.from * samples.length) % samples.length][1] - (spline?.heightOffset || 0)) : 0;
  };
  const changeShortcut = (index: number, change: any) => { remember(); setParams((p: any) => ({ ...p, shortcuts: (p.shortcuts || []).map((s: any, i: number) => i === index ? { ...s, ...change } : s) })); };
  const removeShortcut = (index: number) => { remember(); setParams((p: any) => ({ ...p, shortcuts: (p.shortcuts || []).filter((_: any, i: number) => i !== index) })); };
  // Where a shortcut's number is written on the drawing: its middle bend, or halfway between its ends.
  const shortcutLabel = (s: any) => {
    if (s.via?.length) { const p = s.via[Math.floor((s.via.length - 1) / 2)]; return [p.x, p.z]; }
    const samples = spline?.samples || [];
    if (!samples.length) return null;
    const a = samples[Math.floor(s.from * samples.length) % samples.length], b = samples[Math.floor(s.to * samples.length) % samples.length];
    return [(a[0] + b[0]) / 2, (a[2] + b[2]) / 2];
  };
  const num = (key: string, label: string, min: number, max: number, stepSize: number, help: string, unit?: (v: number) => string) => (
    <div key={key} className="grid grid-cols-[1fr_110px] items-center gap-x-3 gap-y-0.5">
      <Label className="flex items-center gap-1.5">{label}</Label>
      <NumberField aria-label={label} value={params[key]} min={min} max={max} step={stepSize} onValue={(n) => setParam(key, n)} />
      <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">{help}{unit ? ` ${unit(params[key])}` : ""}</p>
    </div>
  );
  const karts = (v: number) => `Now about ${(v / KART).toFixed(1)} karts.`;
  const errors = issues.filter((i: any) => i.level === "error");
  const stepIndex = Math.max(0, STEPS.findIndex((stepItem) => stepItem.value === tab));
  const length = spline?.length || 0;

  const modeHelp = mode === "jump" ? `Click the road to put ${jumpKind === "gap" ? "a gap there: the road rises in a ramp, then it is cut and karts jump over it" : "a ramp there: karts leave its high end into the air and can do a trick"} · right-click one to remove it · Check says when a jump may be too long · Ctrl+Z undoes`
    : mode === "zone" ? `Drag along the road to cover a stretch with ${SURFACE_ZONES[zoneDraft.current]?.label.toLowerCase() || "the zone"} · right-click a zone to remove it · Ctrl+Z undoes`
    : mode === "shortcut" ? "Click the road to start a shortcut · click off the road for bends (Shift+click for a bend over the road) · click the road to finish, then start another · the start line moves out of the way by itself · Esc cancels the shortcut being drawn · right-click an end to remove · Ctrl+Z undoes"
    : mode === "items" ? "Click the road to place a box · drag a blue box to move it along or across the road · right-click to remove it · Ctrl+Z / Ctrl+Y undo and redo."
    : mode === "height" ? "Drag a point up to raise the road or down to lower it. Hold Shift before dragging for finer control. ↑ / ↓ adjust the selected point; Ctrl+Z / Ctrl+Y undo and redo."
    : mode === "boost" ? "Click the road to add one · drag a yellow marker to move it · right-click its marker to remove it · Ctrl+Z undoes the placement."
    : mode === "draw"
    ? open ? "Draw the whole road in one stroke, from end A (the red point) to end B where you let go. The curve follows your line; it replaces the current layout (Ctrl+Z brings it back)."
      : "Draw the whole loop in one stroke. The curve follows your line; the dashed segment shows how it closes back to the red start point."
    : "Drag a point to move it · click the road (yellow +) to add a point there · double-click off the road to add a point joined to the selected one · right-click or Delete removes the selected point · arrows nudge it · wheel zooms · middle-drag or Alt+drag pans";

  const allTools: { mode: Mode; label: string; aria: string; icon: React.ReactNode; help: string }[] = [
    { mode: "edit", label: "Points", aria: "Edit points", icon: <MousePointer2 />, help: "Move, add and remove the control points of the layout." },
    { mode: "height", label: "Height", aria: "Edit road height", icon: <ArrowUpDown />, help: "Raise or lower the road by dragging its points up or down. The layout stays in place." },
    { mode: "draw", label: "Draw", aria: "Draw by hand", icon: <PenLine />, help: `Trace the whole ${street ? "road" : "track"} with the mouse in one stroke. It replaces the current layout (Undo brings it back).` },
    { mode: "boost", label: "Boosts", aria: "Place boost panels", icon: <Zap />, help: "Click the road to add a boost panel. Drag its marker to move it; right-click to remove it." },
    { mode: "jump", label: "Jumps", aria: "Place gaps and trick ramps", icon: <MoveUpRight />, help: "Click the road to cut a gap for karts to jump over, or to put a trick ramp. Right-click one to remove it." },
    { mode: "items", label: "Item boxes", aria: "Place item boxes", icon: <Package />, help: "Click the road to add an item box. Drag a box along or across the road; right-click removes it." },
    { mode: "shortcut", label: "Shortcut", aria: "Draw a shortcut", icon: <Route />, help: "Click the road where the shortcut leaves, click beside it for bends (Shift+click to put one over the road), then click the road where it rejoins. Anywhere on the lap: the start line moves out of the way." },
  ];
  // A road added to a track has no shortcuts. Drawn by hand, it is open or a ring as Closed loop says.
  const tools = street ? allTools.filter((t) => t.mode !== "shortcut") : allTools;
  const removePoint = () => {
    if (pts.current.length <= minPoints) return;
    remember(); pts.current.splice(selected, 1); setSelected((s) => Math.min(s, pts.current.length - 1)); redraw();
  };
  const zoomPercent = Math.round(view.current.scale * 50000 / W * 100);

  return (
    <>
      <DialogHeader>
        <DialogTitle data-track-generator data-street-creator={street || undefined}>{street ? (editing ? "Edit road" : "Add a road to the track") : "Create a new track"}</DialogTitle>
        <DialogDescription>{street ? "Shape the road, then go through the steps on the right. Its heights are its own: 0 is the ground where you place it. It becomes part of the track's model and collision, with no start line, checkpoints or routes of its own." : "Shape the track on the map, then go through the steps on the right. Generate track works from any step."}</DialogDescription>
        {restored && <p className="m-0 flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-draft-restored>
          Your last layout is back as you left it.
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => { remember(); pts.current = street ? streetPoints("Straight") : PRESETS.Oval().map((p: any) => ({ ...p, w: 1 })); setParams({ ...DEFAULT_PARAMS, ...(street ? STREET_DEFAULTS : {}), street }); setSelected(0); chooseTool("edit"); setTab("layout"); setRestored(false); fit(); redraw(); }}>Start over</Button>
        </p>}
      </DialogHeader>
      <div className="grid min-h-0 grid-cols-[minmax(0,1.35fr)_minmax(290px,1fr)] gap-5 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto pr-1">
          <div className="flex shrink-0 flex-wrap items-center gap-2" role="toolbar" aria-label="Drawing tools">
            <div role="group" aria-label="Tool" className="flex flex-wrap items-center rounded-md border bg-muted/30 p-0.5">
              {tools.map((t) => <Hint key={t.mode} title={t.aria} text={t.help}><Button size="sm" variant={mode === t.mode && !preview3D ? "secondary" : "ghost"} aria-pressed={mode === t.mode && !preview3D} aria-label={t.aria} className="h-7 px-2" onClick={() => { chooseTool(t.mode); setHover(null); }}>{t.icon} {t.label}</Button></Hint>)}
            </div>
          </div>
          <p className="m-0 min-h-8 shrink-0 text-[11px] leading-relaxed text-muted-foreground" data-tool-help>{preview3D ? "3D preview: drag to orbit, right-drag to pan, wheel to zoom. Click a blue point to select it and change it below. Go back to 2D to draw or place things."
            : <><span className="font-medium text-foreground">{TOOL_NAMES[mode]}</span> · {modeHelp}{mode !== "edit" && " · Esc goes back to Edit points."}</>}</p>
          {mode === "jump" && !preview3D && <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs" data-jump-kind>
            <div role="group" aria-label="Kind of jump" className="flex items-center rounded-md border bg-muted/30 p-0.5">
              {([["gap", "Gap"], ["trick", "Trick ramp"]] as const).map(([kind, label]) => <Button key={kind} size="sm" variant={jumpKind === kind ? "secondary" : "ghost"} aria-pressed={jumpKind === kind} className="h-6 px-2 text-xs" onClick={() => setJumpKind(kind)}>{label}</Button>)}
            </div>
            <span className="text-muted-foreground">{([["gap", "gap"], ["trick", "trick ramp"]] as const).map(([kind, label]) => { const count = (params.zones || []).filter((z: any) => z.kind === kind).length; return `${count} ${label}${count === 1 ? "" : "s"}`; }).join(" · ")}</span>
            <Button size="sm" variant="outline" className="ml-auto h-7 px-2.5 text-xs" title="Choose another look or your own picture for the ramps" onClick={() => { setTab("textures"); setTextureFocus("ramp"); }}>Ramp texture…</Button>
            <span className="flex items-center gap-2" title="How high the trick ramps and the ramps before gaps rise, over about 1200 units">Ramp height
              <NumberField aria-label="Ramp height" className="h-7 w-24 text-xs" min={RAMP_HEIGHTS[0]} max={RAMP_HEIGHTS[1]} step={50} value={params.rampHeight ?? DEFAULT_PARAMS.rampHeight} onValue={(v) => setParam("rampHeight", v)} />
            </span>
          </div>}
          {mode === "height" && !preview3D && <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs" data-height-fill>
            <span>Under raised road</span>
            <div role="group" aria-label="Under raised road" className="flex items-center rounded-md border bg-muted/30 p-0.5">
              <Button size="sm" variant={!params.fillSides ? "secondary" : "ghost"} aria-pressed={!params.fillSides} className="h-6 px-2 text-xs" onClick={() => setParam("fillSides", false)}>Pillars</Button>
              <Button size="sm" variant={params.fillSides ? "secondary" : "ghost"} aria-pressed={!!params.fillSides} className="h-6 px-2 text-xs" onClick={() => setParam("fillSides", true)}>Filled</Button>
            </div>
            <span className="text-muted-foreground">{params.fillSides ? "Solid sides down to the ground, with the texture of the track's sides." : "The road stands on pillars."}</span>
          </div>}
          {mode === "draw" && drawError && <p role="alert" className="m-0 text-xs text-destructive">{drawError}</p>}
          <div className="relative shrink-0">
            {preview3D ? <TrackGeneratorPreview3D model={previewModel} textures={texturePreview.textures} points={pts.current.map((p) => ({ ...p, y: p.y + (spline?.heightOffset || 0) }))} samples={spline?.samples || []} itemBoxes={previewTrack?.itemBoxes || []} selected={selected} onSelect={setSelected} fitRef={fit3D} />
              : <canvas ref={canvas} width={W} height={H} className={cn("block h-auto w-full touch-none rounded-lg border", mode === "draw" || mode === "zone" || mode === "jump" ? "cursor-crosshair" : mode === "height" && hover && "point" in hover ? "cursor-ns-resize" : hover && "point" in hover ? "cursor-grab" : hover ? "cursor-copy" : "cursor-default")} onContextMenu={(e) => e.preventDefault()}
                onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onPointerLeave={() => setHover(null)} onWheel={onWheel} data-testid="generator-canvas" data-point-count={pts.current.length} data-selected-index={selected} />}
            <div className="absolute right-2 top-2 flex items-center gap-0.5 rounded-md border bg-background/90 p-0.5" data-map-zoom>
              <div role="group" aria-label="Generator view" className="flex items-center">
                <Button size="sm" className="h-7 px-2" variant={!preview3D ? "secondary" : "ghost"} aria-label="Show 2D layout" aria-pressed={!preview3D} onClick={() => setPreview3D(false)}>2D</Button>
                <Button size="sm" className="h-7 px-2" variant={preview3D ? "secondary" : "ghost"} aria-label="Show 3D preview" aria-pressed={preview3D} onClick={() => { setPreview3D(true); if (mode === "draw") setMode("edit"); }}>3D</Button>
              </div>
              <span className="mx-0.5 h-5 w-px bg-border" />
              {!preview3D && <>
                <Hint title="Zoom out" text="Show more of the map. The wheel zooms too; it does not resize the track."><Button size="icon-sm" variant="ghost" className="size-7" aria-label="Zoom 2D map out" disabled={W / view.current.scale >= MAX_VIEW_WIDTH - 1} onClick={() => zoom(1 / 1.15)}><ZoomOut /></Button></Hint>
                <span className="w-10 text-center text-[11px] tabular-nums text-muted-foreground">{zoomPercent}%</span>
                <Hint title="Zoom in" text="Show the map closer."><Button size="icon-sm" variant="ghost" className="size-7" aria-label="Zoom 2D map in" disabled={W / view.current.scale <= MIN_VIEW_WIDTH + 1} onClick={() => zoom(1.15)}><ZoomIn /></Button></Hint>
              </>}
              <Hint title="Fit view" text="Show the whole layout."><Button size="icon-sm" variant="ghost" className="size-7" aria-label="Fit view" onClick={() => { if (preview3D) fit3D.current?.(); else { fit(); redraw(); } }}><Maximize /></Button></Hint>
            </div>
            {!preview3D && <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">1 grid square = 5000 units ≈ {Math.round(5000 / KART)} karts</span>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1" data-layout-actions>
            <Hint title="Undo" shortcut="Ctrl+Z" text="Undo the last change to the layout."><span className="inline-flex"><Button size="icon-sm" variant="ghost" aria-label="Undo" disabled={!history.current.undo.length} onClick={() => step("undo")}><Undo2 /></Button></span></Hint>
            <Hint title="Redo" shortcut="Ctrl+Y" text="Redo the change you undid."><span className="inline-flex"><Button size="icon-sm" variant="ghost" aria-label="Redo" disabled={!history.current.redo.length} onClick={() => step("redo")}><Redo2 /></Button></span></Hint>
            <span className="mx-1 h-5 w-px bg-border" />
            <span className="mr-1 text-[11px] text-muted-foreground">Whole layout</span>
            <Hint title="Smooth curves" text="Round off small kinks and bumps, keeping heights and widths. The slider beside it sets how much."><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Smooth curves" onClick={() => { remember(); pts.current = smoothLayout(pts.current, layoutSmooth, open); redraw(); }}>Smooth</Button></Hint>
            <input type="range" min={1} max={10} value={layoutSmooth} onChange={(e) => setLayoutSmooth(Number(e.target.value))} aria-label="How much to smooth the curves" title={`How much: ${layoutSmooth} of 10`} className="w-14" />
            <Hint title="Reverse direction" text="Drive the same layout the other way round. Boost panels, item boxes and shortcuts stay where they are on the road."><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Reverse direction" onClick={() => { remember(); pts.current = reverseLayout(pts.current, open); setParams((p: any) => ({ ...p, ...reversePlacements(p), ...(p.zones?.length ? { zones: p.zones.map((z: any) => ({ ...z, from: 1 - z.to, to: 1 - z.from })) } : {}) })); redraw(); }}><FlipHorizontal2 /> Reverse</Button></Hint>
            <Hint title="Make smaller" text="Shrink the whole layout by 10%. Road width and heights stay."><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Make the layout smaller" onClick={() => scaleBy(0.9)}><Shrink /> Smaller</Button></Hint>
            <Hint title="Make larger" text="Grow the whole layout by 10%. Road width and heights stay."><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Make the layout larger" onClick={() => scaleBy(1.1)}><Expand /> Larger</Button></Hint>
            <Hint title="Turn left" text="Turn the whole layout 15° anticlockwise on the map, around its middle."><Button size="icon-sm" variant="ghost" aria-label="Turn the layout left" onClick={() => rotateBy(-15)}><RotateCcw /></Button></Hint>
            <Hint title="Turn right" text="Turn the whole layout 15° clockwise on the map, around its middle."><Button size="icon-sm" variant="ghost" aria-label="Turn the layout right" onClick={() => rotateBy(15)}><RotateCw /></Button></Hint>
            <Hint title="Mirror" text="Swap left and right: every bend turns the other way, tilts and item boxes with it."><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Mirror the layout" onClick={mirror}><FlipHorizontal2 /> Mirror</Button></Hint>
            <Hint title="More points" text="Add a point halfway along every stretch, on the curve as it is: finer control, same shape."><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Add more points" disabled={pts.current.length > 60} onClick={() => { remember(); pts.current = subdivideLayout(pts.current, open); setSelected((s) => Math.min(s * 2, pts.current.length - 1)); redraw(); }}>More points</Button></Hint>
            <Hint title="Flatten" text="Put every point at the same height (the first one's) with no tilt across, for a flat road."><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Flatten the layout" onClick={() => { remember(); const y = pts.current[0]?.y ?? 0; pts.current = pts.current.map((p) => { const q = { ...p, y }; delete q.bank; delete q.slope; return q; }); redraw(); }}>Flatten</Button></Hint>
          </div>
          {mode === "draw" && <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-md border px-2.5 py-2" data-drawing-area>
            <span className="text-xs font-medium">Drawing area</span>
            <InfoTip text={`World units visible on the canvas. This sets the view zoom; it does not resize the ${street ? "road" : "track"}. X and Z follow the canvas proportions.`} />
            <div className="flex items-center gap-1.5"><Label htmlFor="generator-view-width" className="text-xs">X</Label><NumberField id="generator-view-width" aria-label="Drawing area width" className="h-7 w-24 text-xs" min={MIN_VIEW_WIDTH} max={MAX_VIEW_WIDTH} step={1000} integer commit value={Math.round(W / view.current.scale)} onValue={(v) => setDrawingArea("x", v)} /></div>
            <div className="flex items-center gap-1.5"><Label htmlFor="generator-view-depth" className="text-xs">Z</Label><NumberField id="generator-view-depth" aria-label="Drawing area depth" className="h-7 w-24 text-xs" min={Math.ceil(MIN_VIEW_WIDTH * H / W)} max={Math.floor(MAX_VIEW_WIDTH * H / W)} step={1000} integer commit value={Math.round(H / view.current.scale)} onValue={(v) => setDrawingArea("z", v)} /></div>
          </div>}
          {sp && mode !== "draw" && <div className="flex shrink-0 flex-col gap-2 rounded-md border px-2.5 py-2" data-selected-point data-height-controls>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium">Selected point</span>
              <Select value={String(selected)} onValueChange={(v) => setSelected(Number(v))}>
                <SelectTrigger aria-label="Road control point" className="h-7 w-32 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{pts.current.map((_, i) => <SelectItem key={i} value={String(i)}>Point {i}{street ? (open && i === 0 ? " (A)" : open && i === pts.current.length - 1 ? " (B)" : "") : i === 0 ? " (start)" : ""}</SelectItem>)}</SelectContent>
              </Select>
              <div className="ml-auto flex items-center gap-1">
                {!street && <Hint title="Set start here" text="Make this point the start and finish line. Choose a straight part with room behind it for all twelve karts."><span className="inline-flex"><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={selected === 0} aria-label="Set start here" onClick={() => { remember(); const next = startLayoutAt(pts.current, params, selected); pts.current = next.points; setParams(next.params); setSelected(0); redraw(); }}><Flag /> Set start here</Button></span></Hint>}
                <Hint title="Remove point" shortcut="Delete" text={`Remove this point; the road joins its neighbours. ${open ? "A road keeps at least 2 points." : "A track keeps at least 3 points."}`}><span className="inline-flex"><Button size="icon-sm" variant="ghost" aria-label="Remove selected point" disabled={pts.current.length <= minPoints} onClick={removePoint}><Trash2 /></Button></span></Hint>
              </div>
            </div>
            <div className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-start gap-x-4 gap-y-1">
              <div className="flex flex-col gap-1">
                <Label htmlFor="generator-point-height" className="text-[11px] text-muted-foreground">Height</Label>
                <div className="flex items-center gap-0.5">
                  <Button size="icon-sm" variant="ghost" className="size-7" aria-label="Lower selected road point" onClick={() => changeHeight(sp.y - 100)}><ArrowDown /></Button>
                  <NumberField key={selected} id="generator-point-height" aria-label="Selected road point height" className="h-7 w-20 text-xs" min={lowHeight} max={highHeight} step={100} integer commit value={sp.y} onValue={changeHeight} />
                  <Button size="icon-sm" variant="ghost" className="size-7" aria-label="Raise selected road point" onClick={() => changeHeight(sp.y + 100)}><ArrowUp /></Button>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="generator-point-width" className="text-[11px] text-muted-foreground">Road width here ×</Label>
                <NumberField key={`width-${selected}`} id="generator-point-width" aria-label="Selected road point width" className="h-7 w-20 text-xs" min={.5} max={2.5} step={.05} commit value={sp.w} onValue={changeWidth} />
              </div>
              <div className="flex min-w-0 flex-col gap-1" data-curve-radius>
                <Label htmlFor="generator-curve-radius" className="flex items-center gap-1 text-[11px] text-muted-foreground">Curve radius <InfoTip text="Radius of the bend at this point, in game units. Larger values make a wider circular turn. 0 keeps the automatic curve. Limited by the space to the neighbouring points." /></Label>
                <div className="flex items-center gap-2">
                  <NumberField key={`radius-${selected}`} id="generator-curve-radius" aria-label="Selected curve radius" className="h-7 w-20 shrink-0 text-xs" min={0} max={200000} step={100} integer commit value={sp.radius || 0} onValue={changeRadius} />
                  <span className="truncate text-[11px] text-muted-foreground" data-curve-radius-status title={selectedCorner && sp.radius && selectedCorner.radius < sp.radius - .5 ? "Limited by the neighbouring points: there is no room for a larger circle between them." : undefined}>{!sp.radius ? "0 = automatic" : selectedCorner ? `Applied: ${Math.round(selectedCorner.radius)}${selectedCorner.radius < sp.radius - .5 ? " (limited)" : ""}` : "Move this point to form a bend."}</span>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-1" data-slope-controls>
              <div className="flex flex-col gap-1">
                <Label htmlFor="generator-point-slope" className="flex items-center gap-1 text-[11px] text-muted-foreground">Steepest slope here % <InfoTip text="How steep the road may climb or drop around this point, blended towards the next points. Lower spreads a height change over a longer, gentler stretch; higher makes a short, steep ramp. 20% is the usual; above 30% karts slow down a lot going up." /></Label>
                <NumberField key={`slope-${selected}`} id="generator-point-slope" aria-label="Selected road point steepest slope" className="h-7 w-20 text-xs" min={MIN_SLOPE} max={MAX_POINT_SLOPE} step={1} integer commit value={sp.slope ?? DEFAULT_SLOPE} onValue={changeSlope} />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="generator-point-bank" className="flex items-center gap-1 text-[11px] text-muted-foreground">Tilt across ° <InfoTip text="Banks the road sideways at this point, blended towards the next points. Positive raises the left edge, negative the right edge (as seen driving). In a turn, raise the outside edge. The start grid always stays flat, and the tilt fades out where a shortcut leaves or joins." /></Label>
                <div className="flex flex-wrap items-center gap-2">
                  <NumberField key={`bank-${selected}`} id="generator-point-bank" aria-label="Selected road point tilt across" className="h-7 w-20 shrink-0 text-xs" min={-MAX_BANK} max={MAX_BANK} step={1} integer commit value={sp.bank || 0} onValue={changeBank} />
                  <span className="text-[11px] text-muted-foreground" data-bank-status>{!sp.bank ? "Flat" : sp.bank > 0 ? "Left edge higher" : "Right edge higher"}</span>
                  <Hint title="Bank into the turn" text={turnAt(selected) ? "Raise the outside edge of the turn at this point, like a banked curve (12°, or the tilt already set)." : "This point is on a straight: there is no outside edge to raise."}><span className="inline-flex"><Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Bank into the turn" disabled={!turnAt(selected)} onClick={() => changeBank(-turnAt(selected) * Math.max(12, Math.abs(sp.bank || 0)))}>Bank into the turn</Button></span></Hint>
                  {!!sp.bank && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Make the road flat across" onClick={() => changeBank(0)}>Flat</Button>}
                </div>
              </div>
            </div>
          </div>}
          <div className="shrink-0">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">{street ? <>Height along the road, from A <InfoTip text="Heights are the road's own: 0 is the height of the place you click on the track to put it there." /></> : <>Height along the track, from the start line <InfoTip text="Height is relative to the track's safe baseline. Moving points on the map keeps a flat track flat. Automatic bridges can be enabled in Road to add ramps at actual crossings." /></>}</div>
            <canvas ref={profile} width={W} height={PH} className="w-full rounded-md border" aria-label="Height profile" />
          </div>
        </div>
        <div className="flex min-h-0 flex-col overflow-hidden">
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
            <TabsList className="grid w-full shrink-0 grid-cols-5">
              {STEPS.map((stepItem, k) => <TabsTrigger key={stepItem.value} value={stepItem.value}>{k + 1} · {stepItem.label}</TabsTrigger>)}
            </TabsList>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1 pt-3">
              <TabsContent value="layout" className="mt-0 flex flex-col gap-4">
                {street && <section className="flex flex-col gap-1.5" data-street-shapes>
                  <div className="text-xs font-medium">Start from a shape</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(STREET_PRESETS).map(([name, preset]) => (
                      <Hint key={name} title={name} text={preset.help}><Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" data-street-preset={name}
                        onClick={() => { remember(); pts.current = streetPoints(name); setParams((p: any) => ({ ...p, ...NEW_SHAPE, zones: [], open: preset.open })); setSelected(0); chooseTool("edit"); fit(); redraw(); }}>{name}</Button></Hint>
                    ))}
                  </div>
                  <p className="m-0 text-[11px] leading-snug text-muted-foreground">The road is shaped here on its own. After Add, click the place on the track where it goes; it can be moved, turned and changed again there.</p>
                  <div className="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5">
                    <Label>Closed loop</Label>
                    <Switch aria-label="Closed loop" checked={!open} onCheckedChange={(v) => { remember(); setParam("open", !v); if (!v && pts.current.length < 2) redraw(); }} />
                    <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">Off: a road with two ends (A and B), closed at each end by the side of its deck. On: the last point joins the first, as a ring.</p>
                  </div>
</section>}
                {!street && <section className="flex flex-col gap-1.5" data-track-templates>
                  <div className="text-xs font-medium">Start from a complete track</div>
                  <p className="m-0 text-[11px] leading-snug text-muted-foreground">Shape, look, road and scenery together, with wider banked turns and slopes.</p>
                  <div className="flex flex-col overflow-hidden rounded-md border">
                    {Object.entries(TEMPLATES).map(([name, template]: [string, any]) => (
                      <Hint key={name} title={name} text={template.help} side="left"><button type="button" data-template={name} className="flex cursor-pointer items-baseline gap-3 border-b px-2.5 py-1.5 text-left last:border-b-0 hover:bg-accent"
                        onClick={() => { remember(); pts.current = template.points().map((p: any) => ({ ...p, w: p.w ?? 1 })); setParams((p: any) => ({ ...p, ...template.params, ...NEW_SHAPE })); setSelected(0); chooseTool("edit"); fit(); redraw(); }}>
                        <span className="w-32 shrink-0 text-xs font-medium">{name}</span>
                        <span className="truncate text-[11px] text-muted-foreground">{TEMPLATE_SHORT[name] || template.help}</span>
                      </button></Hint>
                    ))}
                  </div>
                </section>}
                {!street && <section className="flex flex-col gap-1.5">
                  <div className="text-xs font-medium">Or only a shape</div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.keys(PRESETS).map((name) => (
                      <Hint key={name} title={name} text={PRESET_HELP[name]}><Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" data-preset={name}
                        onClick={() => { remember(); pts.current = PRESETS[name]().map((p: any) => ({ ...p, w: p.w ?? 1 })); setParams((p: any) => ({ ...p, ...NEW_SHAPE })); setSelected(0); chooseTool("edit"); fit(); redraw(); }}>{name}</Button></Hint>
                    ))}
                  </div>
                  <p className="m-0 text-[11px] leading-snug text-muted-foreground">Keeps your look and settings; boost panels, item boxes and shortcuts placed by hand are reset. To trace your own, choose <span className="font-medium text-foreground">Draw</span> above the map.</p>
                </section>}
                <section className="flex flex-col gap-1.5" data-map-size>
                  <div className="text-xs font-medium">Size</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5"><Label htmlFor="generator-map-width" className="text-xs">X</Label><NumberField id="generator-map-width" aria-label="Track map width" className="h-7 w-24 text-xs" min={1000} max={200000} step={1000} integer commit value={Math.round(bounds.width)} onValue={(v) => changeMapSize("x", v)} /></div>
                    <div className="flex items-center gap-1.5"><Label htmlFor="generator-map-depth" className="text-xs">Z</Label><NumberField id="generator-map-depth" aria-label="Track map depth" className="h-7 w-24 text-xs" min={1000} max={200000} step={1000} integer commit value={Math.round(bounds.depth)} onValue={(v) => changeMapSize("z", v)} /></div>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs"><Checkbox aria-label="Keep map proportions" checked={keepProportions} onCheckedChange={(v) => setKeepProportions(v === true)} />Keep proportions</label>
                  </div>
                  <p className="m-0 text-[11px] leading-snug text-muted-foreground">Game units from one side of the layout to the other. Road width and heights stay as they are.</p>
                </section>
                <section className="flex flex-col gap-1">
                  <div className="text-xs font-medium">On the map</div>
                  <p className="m-0 text-[11px] leading-snug text-muted-foreground">{street ? "The red point is the road's first end (A) and the arrows show which way it goes." : "The red point is the start and finish line; the arrows show the driving direction. Keep the start on a straight part: the twelve karts line up behind it."}</p>
                </section>
                {street && !editing && <section className="flex flex-col gap-1" data-street-join>
                  <Label htmlFor="street-join" className="text-xs font-medium">Put on the track</Label>
                  <SelectBox id="street-join" aria-label="How the road is put on the track" value={open ? params.join || "none" : "none"} disabled={!open} onChange={(e) => setParam("join", e.target.value)} className="h-7 rounded-md border bg-background px-1.5 text-xs">
                    <option value="none">Its middle where you click</option>
                    <option value="a">End A joins the track</option>
                    <option value="ab">Both ends join the track</option>
                  </SelectBox>
                  <p className="m-0 text-[11px] leading-snug text-muted-foreground">{!open ? "A ring has no ends: after Add, click where its middle goes."
                    : params.join === "a" ? "After Add, click the track where A joins it. A takes the height of that place and the road leaves along the track (its enemy route), the way the camera looks. Click near the end of a road added before and the new one carries it on."
                    : params.join === "ab" ? "After Add, click where A joins, then where B joins (the end of a road added before works too). The road is turned and stretched or shortened to reach both, and its heights eased to meet them; its width stays."
                    : "After Add, click where the middle of the road goes. A points the way the camera looks."}</p>
                </section>}
              </TabsContent>
              <TabsContent value="road" className="mt-0 flex flex-col gap-3">
                {!open && <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5">
                  <Label>Automatic bridges</Label>
                  <Switch aria-label="Automatic bridges" checked={params.autoBridges} onCheckedChange={(v) => { remember(); setParam("autoBridges", v); }} />
                  <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">Add a bridge where the road actually crosses itself. Off by default: use Height to choose your own elevations.</p>
                </div>}
                <div className="grid grid-cols-[1fr_110px] items-center gap-x-3 gap-y-0.5">
                  <Label htmlFor="generator-road-width">Road width</Label>
                  <NumberField id="generator-road-width" aria-label="Overall road width" value={params.roadWidth} min={800} max={8000} step={100} integer commit onValue={changeRoadWidth} />
                  <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">Width of the drivable road. {karts(params.roadWidth)} The starting grid stays at least 3200 units wide for all twelve karts.</p>
                </div>
                {num("offroadWidth", "Off-road width", 0, 6000, 100, "Grass on both sides of the road: karts slow down on it. 0 = none.")}
                <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5">
                  <Label>Walls</Label>
                  <Switch checked={params.walls} onCheckedChange={(v) => setParam("walls", v)} aria-label="Walls" />
                  <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">Walls along both edges keep karts on the track. Without them, falling off the edge brings Lakitu.</p>
                </div>
                {params.walls && num("wallHeight", "Wall height", 100, 5000, 50, "How high the walls are. Bridges must be higher than this above the road below.")}
                <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5">
                  <Label>Fill under raised road</Label>
                  <Switch checked={!!params.fillSides} onCheckedChange={(v) => setParam("fillSides", v)} aria-label="Fill under raised road" />
                  <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">On: where the road is above the ground, its sides go down to the ground, covered with the texture of the track's sides (Textures, Track sides and underside), and are solid. Off: the road stands on pillars. Where another road passes under, it stays open either way.</p>
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5">
                  <Label>Kerbs</Label>
                  <Switch checked={params.kerbs !== false} onCheckedChange={(v) => setParam("kerbs", v)} aria-label="Kerbs" />
                  <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">Red and white stripes on the inside of the turns.</p>
                </div>
                <div className="grid grid-cols-[1fr_130px] items-center gap-x-3 gap-y-0.5">
                  <Label>Centre line</Label>
                  <SelectBox aria-label="Centre line" value={params.centreLine || "none"} onChange={(e) => setParam("centreLine", e.target.value)} className="h-7 rounded-md border bg-background px-1.5 text-xs">
                    {Object.entries(CENTRE_LINES).map(([key, label]: [string, any]) => <option key={key} value={key}>{label}</option>)}
                  </SelectBox>
                  <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">Painted down the middle of the road. Only the look: karts drive over it as on the road.</p>
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5">
                  <Label>Allow tricks on ramps</Label>
                  <Switch checked={params.trickable} onCheckedChange={(v) => setParam("trickable", v)} aria-label="Allow tricks on ramps" />
                  <p className="col-span-2 m-0 text-[11px] leading-snug text-muted-foreground">Puts the game's trickable collision flag on the road only where it throws the kart into the air: the end of a climb or a crest. Flat road and gentle slopes stay without it, as on the game's tracks, so tricks work only off those jumps.</p>
                </div>
                {Array.isArray(params.boostPositions) ? <div className="text-xs">{previewTrack?.boosts.length || 0} manually placed boost panels</div> : num("boostPads", "Boost panels", 0, 6, 1, "Automatically placed on the straightest parts. Use the drawing tool to choose their positions.")}
                <div className="flex flex-wrap gap-1.5"><Button size="sm" variant="outline" onClick={() => chooseTool("boost")}><Zap /> Place on drawing</Button><Button size="sm" variant="ghost" onClick={() => { remember(); setParam("boostPositions", undefined); }}>Auto place</Button><Button size="sm" variant="ghost" onClick={() => { remember(); setParam("boostPositions", []); }}>Remove all</Button></div>
                {num("boostLength", "Boost panel length", 400, 4000, 100, "Length along the road. Panels follow its curve, height and driving direction.")}
              </TabsContent>
              <TabsContent value="textures" className="mt-0 flex flex-col gap-3"><TrackTextures params={params} change={setParam} busy={setTextureBusy} textures={texturePreview.textures} focus={textureFocus} seen={() => setTextureFocus(null)} /></TabsContent>
              <TabsContent value="effects" className="mt-0 flex flex-col gap-4" data-effects-step>
                <section className="flex flex-col gap-1.5" data-surface-zones>
                  <div className="text-xs font-medium">Surface zones</div>
                  <p className="m-0 text-[11px] leading-snug text-muted-foreground">Stretches of road with another surface, which the game drives differently: ice slides, mud and sand slow karts down, a boost ramp throws them into the air with a trick, a trick ramp rises from the road for them to jump off with a trick, a gap cuts the road for karts to jump over (with a ramp just before it; a kart falling short is brought back by Lakitu), lava beside the road sends a kart that falls in back to the road, and a tunnel covers the road with a roof. Gaps and trick ramps are quicker to place with the Jumps tool above the map.</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <SelectBox aria-label="Kind of zone to draw" value={zoneDraft.current} onChange={(e) => { zoneDraft.current = e.target.value; repaint(); }} className="h-7 rounded-md border bg-background px-1.5 text-xs">
                      {Object.entries(SURFACE_ZONES).map(([kind, zone]: [string, any]) => <option key={kind} value={kind}>{zone.label}</option>)}
                    </SelectBox>
                    <Button size="sm" variant={mode === "zone" ? "secondary" : "outline"} className="h-7 px-2.5 text-xs" aria-pressed={mode === "zone"} onClick={() => { chooseTool("zone"); setTab("effects"); }}><PenLine /> Draw on the road</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" aria-label="Add a zone" onClick={() => {
                      // A gap or a trick ramp is short; other zones cover a fifth of the road.
                      const short = (zoneDraft.current === "gap" || zoneDraft.current === "trick") && !!spline?.samples?.length;
                      remember(); setParam("zones", [...(params.zones || []), { ...(short ? jumpZone(.5, spline.samples.length, spline.length, !open) : { from: .4, to: .6 }), kind: zoneDraft.current }]);
                    }}>Add</Button>
                    {!!params.zones?.length && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => { remember(); setParam("zones", []); }}>Remove all</Button>}
                  </div>
                  {(params.zones || []).map((zone: any, k: number) => (
                    <div key={k} className="flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs" data-zone={k}>
                      <span className="size-3 shrink-0 rounded-sm" style={{ background: ZONE_COLORS[zone.kind] }} />
                      <SelectBox aria-label={`Zone ${k + 1} kind`} value={zone.kind} onChange={(e) => { remember(); setParam("zones", params.zones.map((z: any, i: number) => i === k ? { ...z, kind: e.target.value } : z)); }} className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-xs">
                        {Object.entries(SURFACE_ZONES).map(([kind, entry]: [string, any]) => <option key={kind} value={kind}>{entry.label}</option>)}
                      </SelectBox>
                      <NumberField aria-label={`Zone ${k + 1} from`} title="Where it begins, in % of the road from its start" className="h-7 w-16 text-xs" min={0} max={100} step={1} integer commit value={Math.round(zone.from * 100)} onValue={(v) => { remember(); setParam("zones", params.zones.map((z: any, i: number) => i === k ? { ...z, from: v / 100 } : z)); }} />
                      <span className="text-muted-foreground">to</span>
                      <NumberField aria-label={`Zone ${k + 1} to`} title="Where it ends, in % of the road from its start" className="h-7 w-16 text-xs" min={0} max={100} step={1} integer commit value={Math.round(zone.to * 100)} onValue={(v) => { remember(); setParam("zones", params.zones.map((z: any, i: number) => i === k ? { ...z, to: v / 100 } : z)); }} />
                      <span className="text-muted-foreground">%</span>
                      <Button size="icon-sm" variant="ghost" aria-label={`Remove zone ${k + 1}`} title="Remove this zone" onClick={() => { remember(); setParam("zones", params.zones.filter((_: any, i: number) => i !== k)); }}><Trash2 /></Button>
                    </div>
                  ))}
                  {!params.zones?.length && <p className="m-0 text-[11px] text-muted-foreground">No zones: the whole road is {open ? "road" : "the track's road"}. Choose a kind and draw it along the road on the map.</p>}
                </section>
                <label className="flex items-center gap-2 text-xs"><span className="flex-1">Weather</span>
                  <SelectBox aria-label="Weather" value={params.weather || "none"} onChange={(e) => setParam("weather", e.target.value)} className="h-7 rounded-md border bg-background px-1.5 text-xs">
                    {Object.entries(WEATHER).map(([key, label]: [string, any]) => <option key={key} value={key}>{label}</option>)}
                  </SelectBox></label>
                <p className="-mt-3 m-0 text-[11px] leading-snug text-muted-foreground">The game's own effects: snow or embers falling over the whole track, or leaves blowing down along the road. Their files are copied from the game's tracks.</p>
                <label className="flex items-center gap-2 text-xs"><span className="flex-1">Street lamps</span>
                  <SelectBox aria-label="Street lamps" value={params.lamps || "none"} onChange={(e) => setParam("lamps", e.target.value)} className="h-7 rounded-md border bg-background px-1.5 text-xs">
                    <option value="none">None</option><option value="some">Some, one side then the other</option><option value="many">Many, on both sides</option>
                  </SelectBox></label>
                <p className="-mt-3 m-0 text-[11px] leading-snug text-muted-foreground">Poles along the edges with a bright lamp over the road ({previewTrack?.lamps || 0} now). Karts bump into the poles.</p>
              </TabsContent>
              <TabsContent value="race" className="mt-0 flex flex-col gap-3">
                {!street && <>
                {num("laps", "Laps", 1, 9, 1, "Laps of a race. The original game always races 3: when another number is saved, the editor makes the game read it from the track (StaticR.rel, or the pieces of a Riivolution mod). LE-CODE, CTGP and Pulsar read it already.")}
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5"><Button size="sm" variant="outline" onClick={() => chooseTool("shortcut")}><Route /> {params.shortcuts?.length ? "Add another shortcut (beta)" : "Draw a shortcut (beta)"}</Button><span className="text-xs text-muted-foreground" aria-live="polite">{params.shortcuts?.length || 0} drawn · {previewTrack?.shortcuts?.length || 0} on this track</span></div>
                  <p className="m-0 text-[11px] text-muted-foreground">Keep drawing to add more shortcuts, including overlapping ones or ones sharing an end. Each finished shortcut is added to the list below.</p>
                  {(params.shortcuts || []).map((s: any, k: number) => (
                    <div key={k} className="flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-xs" data-shortcut={k}>
                      <span className="w-8 shrink-0 font-medium text-sky-400">S{k + 1}</span>
                      <Label htmlFor={`generator-shortcut-height-${k}`} className="text-[11px] text-muted-foreground">Height</Label>
                      <NumberField key={`${k}-${Number.isFinite(s.height)}`} id={`generator-shortcut-height-${k}`} aria-label={`Shortcut ${k + 1} height`} className="h-7 w-20 text-xs" min={MIN_HEIGHT} max={MAX_HEIGHT} step={100} integer commit value={shortcutHeight(s)} onValue={(v) => changeShortcut(k, { height: v })} />
                      {Number.isFinite(s.height)
                        ? <Button size="sm" variant="ghost" className="h-7 px-1.5 text-[11px]" title="Follow the height of the road at its two ends" onClick={() => changeShortcut(k, { height: undefined })}>Follow road</Button>
                        : <span className="text-[11px] text-muted-foreground">follows the road</span>}
                      <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Remove shortcut ${k + 1}`} title="Remove this shortcut" onClick={() => removeShortcut(k)}><Trash2 /></Button>
                    </div>
                  ))}
                  {!!params.shortcuts?.length && <p className="m-0 text-[11px] text-muted-foreground">Height raises or lowers the middle of a shortcut, with ramps at both ends karts can climb: over the main road, or down into a dip.</p>}
                  {previewTrack?.shortcutProblems?.map((problem: string, i: number) => <p key={i} className="m-0 text-xs text-amber-400">{problem}</p>)}
                  {previewTrack?.shortcutNotes?.map((note: string, i: number) => <p key={i} data-shortcut-note className="m-0 text-xs text-muted-foreground">{note}</p>)}
                  {previewTrack?.shortcutCrossesStart && <div><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={fixStart}><Flag /> Move the start out of the shortcut</Button></div>}
                  <p className="m-0 text-[11px] text-muted-foreground">Checkpoints and routes split there by themselves. Try the result in the game: CPU drivers may take a shortcut differently from what you expect.</p>
                </div>
                <label className="flex items-center gap-2 text-xs"><span className="flex-1">Scenery beside the road</span>
                  <SelectBox aria-label="Scenery" value={params.scenery || "none"} onChange={(e) => setParams((p: any) => ({ ...p, scenery: e.target.value }))} className="h-7 rounded-md border bg-background px-1.5 text-xs">
                    <option value="none">None</option><option value="light">Some</option><option value="dense">Many</option>
                  </SelectBox></label>
                </>}
                {Array.isArray(params.itemBoxPositions) ? <p className="m-0 text-xs" aria-live="polite">{previewTrack?.itemBoxes.length || 0} manually placed item boxes</p> : num("itemRows", "Item box rows", 0, 8, 1, "Rows of four item boxes across the road, spread around the track.")}
                <div className="flex flex-wrap gap-1.5"><Button size="sm" variant="outline" onClick={() => chooseTool("items")}><Package /> Place on drawing</Button><Button size="sm" variant="ghost" aria-label="Auto place item boxes" onClick={() => { remember(); setParam("itemBoxPositions", undefined); }}>Auto place</Button><Button size="sm" variant="ghost" aria-label="Remove all item boxes" onClick={() => { remember(); setParam("itemBoxPositions", []); }}>Remove all</Button></div>
                {street ? <p className="m-0 text-[11px] leading-snug text-muted-foreground">The track's own checkpoints, routes and respawn points stay as they are. If the road opens a new way round the lap, add checkpoints and routes over it in the editor, or CPU drivers and Lakitu will not know about it.</p> : <>
                {num("keyCheckpoints", "Key checkpoints", 0, 10, 1, "Checkpoints that must be crossed in order: they stop drivers from cutting across to finish a lap.")}
                {num("checkpointSpacing", "Checkpoint spacing", 500, 6000, 100, "Distance between checkpoints. Closer checkpoints count positions more precisely.")}
                {num("respawnEvery", "Respawn every N checkpoints", 1, 10, 1, "Where Lakitu puts a driver who fell off: a respawn point every N checkpoints.")}
                </>}
              </TabsContent>
            </div>
          </Tabs>
          <div className="mt-3 shrink-0 rounded-md border p-2.5" aria-live="polite">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs font-medium"><span>Check</span><label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-normal text-muted-foreground"><Checkbox aria-label="Show adjustment markers" checked={showAdjustments} onCheckedChange={(v) => setShowAdjustments(v === true)} />Show adjustment markers</label></div>
            {issues.length ? (
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[11px] leading-snug">
                {issues.map((i: any) => <li key={i.message} className={cn("flex items-start gap-1.5", i.level === "error" ? "text-destructive" : i.level === "warning" ? "text-warning" : "text-muted-foreground")}>{i.level === "error" ? <CircleAlert className="mt-px size-3 shrink-0" /> : i.level === "warning" ? <TriangleAlert className="mt-px size-3 shrink-0" /> : <Info className="mt-px size-3 shrink-0 text-sky-400" />}
                  <span className="flex-1">{i.message}
                    {(i.fix === "start" || (i.at?.length && i.level !== "info")) && <span className="mt-1 flex flex-wrap gap-1.5">
                      {i.fix === "start" && <Button size="sm" variant="outline" className="h-6 px-2 text-[11px] text-foreground" onClick={fixStart}><Flag className="size-3" /> {i.level === "error" ? "Move start to a straight part" : "Move the start out of the shortcut"}</Button>}
                      {!!i.at?.length && i.level !== "info" && <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-foreground" onClick={() => showIssue(i)}><Crosshair className="size-3" /> Show</Button>}
                    </span>}
                  </span></li>)}
              </ul>
            ) : <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><CircleCheck className="size-3 text-success" /> No problems found in the layout.</div>}
          </div>
        </div>
      </div>
      <DialogFooter className="items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">{texturePreview.loading ? "Loading texture previews… · " : texturePreview.error ? "Texture preview unavailable · " : ""}Length ≈ {(length / 1000).toFixed(1)}k units · {pts.current.length} points</span>
          {hasSzs && !street && <label className="flex cursor-pointer items-center gap-2 text-xs">
            <Switch checked={keepSzs} onCheckedChange={setKeepSzs} aria-label="Keep the other files of the open SZS" />
            Keep the other files of the open SZS
            <InfoTip text="Reuse the open track's models, sky, textures and effects. Missing model, sky and minimap files are generated." />
          </label>}
        </div>
        <div className="flex items-center gap-2">
          {errors.length > 0 && <span className="flex items-center gap-1.5 text-xs text-destructive" data-generate-blocked>
            <CircleAlert className="size-3.5" /> {errors.length === 1 ? "1 problem to fix before generating" : `${errors.length} problems to fix before generating`}
            {errors.some((i: any) => i.fix === "start") && <Button size="sm" variant="outline" className="h-7 px-2 text-xs text-foreground" onClick={fixStart}><Flag /> Move start</Button>}
          </span>}
          <Hint title="Cancel" text={`Close without building ${street ? "the road" : "a track"}. The layout is kept for the next time you open this window.`}><Button variant="outline" onClick={() => close(null)}>Cancel</Button></Hint>
          {stepIndex > 0 && <Button variant="ghost" onClick={() => setTab(STEPS[stepIndex - 1].value)}>Back</Button>}
          {stepIndex < STEPS.length - 1 && <Button variant="secondary" onClick={() => setTab(STEPS[stepIndex + 1].value)}>Next: {STEPS[stepIndex + 1].label}</Button>}
          <Hint title={street ? (editing ? "Apply" : "Add road to track") : "Generate track"} text={errors.length ? "Fix the problems in red first." : street ? (editing ? "Rebuild the road where it is, with these settings, in one step Undo takes back." : "Then click the place on the track where the road goes. It joins the track's model and collision in one step Undo takes back.") : "Build the track with these settings. Everything can still be edited afterwards."}>
            <span className="inline-flex"><Button disabled={textureBusy || errors.length > 0 || pts.current.length < minPoints} onClick={() => close({ points: pts.current.map((p) => ({ ...p })), params: { ...params, street }, keepSzs: !street && keepSzs })}><Sparkles /> {street ? (editing ? "Apply" : "Add road to track") : "Generate track"}</Button></span>
          </Hint>
        </div>
      </DialogFooter>
    </>
  );
}
