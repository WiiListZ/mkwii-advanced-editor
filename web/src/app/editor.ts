// Editor controller: owns the document, the 3D viewport, file handling, commands and settings.
// It has no UI of its own: React components subscribe to it and call its methods.

import { ambientSoundOf, ambientSoundSamples } from "../../js/data/ambient-sounds.js";
import { effectObjectFiles, effectObjectOf, objectEffectFiles } from "../../js/data/effect-objects.js";
import { parseBRSAR, raceSoundProblem, redirectSound, soundEntryTarget, trackSoundGroup } from "../../js/formats/brsar.js";
import * as THREE from "three";
import { toast } from "sonner";
import { api, FILTERS, hasBackend, startupFile, startupCreate, startupDocument, startupGhost, startupView } from "../../js/api.js";
import { grownSize } from "../../js/editor/texture-size.js";
import { TrackDocument, KIND_LABEL, SECTION_LABEL } from "../../js/editor/document.js";
import { Viewport, LAYERS } from "../../js/editor/viewport.js";
import { Ops, copiesCenter } from "../../js/editor/ops.js";
import { GameAssets } from "../../js/editor/assets.js";
import { addObjectFiles, generateTrackArchive, type GeneratorHelp } from "./generated-track";
import { HeightMap } from "../../js/editor/heightmap.js";
import { OBJECT_FILES } from "../../js/data/object-files.js";
import { trackDraft, streetDraft } from "./track-draft";
import { oldVersionFiles, validate } from "../../js/editor/validate.js";
import { isYaz0, yaz0Decompress } from "../../js/formats/yaz0.js";
import { isU8, parseU8, buildU8, findFile, setFile, setFilePath, deleteFilePath, newSzsTree, listFiles } from "../../js/formats/u8.js";
import { parseKMP, buildKMP, make } from "../../js/formats/kmp.js";
import { introChain, introIndex, introPose, introTimeline, selectionIndex, setCameraHeader, setIntroChain, simulateCamera } from "../../js/editor/cameras.js";
import { appendShot, fixIntroShots, introKeyframes, introShotIssues, moveKey, removeKey, setKeyPose, shotSpeedLimits, splitShot } from "../../js/editor/intro-keys.js";
import { COLLISION_SHAPES, KCL_MAX_TRIANGLES, appendCollisionTriangles, buildCollisionShape, collisionBoxFromTriangles, collisionCoverage, collisionOfModel, deleteCollisionTriangles, duplicateCollisionTriangles, flipCollisionTriangles, isFloorTriangle, modelCollisionTriangles, pieceTriangles, reversedTwins, simplifyCollisionTriangles, transformCollisionTriangles, withOtherSides } from "../../js/editor/collision.js";
import { flatWalls, KCL_SOLID_TYPES, solidBothSides, solidTowards, wallsFacingAway } from "../../js/editor/collision-sides.js";
import { snapshotCollision, appendCopiedCollision } from "../../js/editor/copy-collision.js";
import { buildRKG, COUNTDOWN_FRAMES, COURSE_NAMES, parseRKG } from "../../js/formats/rkg.js";
import { attachRecordedPath, buildGhostDrive, ghostCamera, ghostPoseAt, ghostTrackCheck, previewGhost } from "../../js/editor/ghost-drive.js";
import { simpleKart } from "../../js/editor/simple-kart.js";
import { compareTrack, differencePlaces } from "../../js/editor/track-diff.js";
import { DIFFERENCE_COLOURS } from "./dialogs/TrackCompareDialog";
import { kartArchiveName } from "../../js/editor/kart-archives.js";
import { applyCHRFrame, bindCHR, cloneModel } from "../../js/editor/brresmodel.js";
import { primitiveOBJ, primitiveSpec } from "../../js/editor/primitives.js";
import { frameStarts, frameTextureNames, patternWithFrames, textureLayers } from "../../js/editor/animated-texture.js";
import { LAP_PATCH_PARTS, lapPatchFiles, lapPatchParts, lapPatchState, setLapPatch } from "../../js/editor/lap-patch.js";
import { writePAT0 } from "../../js/formats/pat0.js";
import { joinedMotion } from "../../js/formats/anim-merge.js";
import { upgradeBRRES } from "../../js/formats/brres-version.js";
import { parsePostEffect } from "../../js/formats/posteffect.js";
import { objectTextureAnimationPlayback } from "../../js/data/object-texture-animations.js";
import { IMPORT_STORE_PATH, addImport, importOfPart, importPartIndices, readImportStore, writeImportStore } from "../../js/editor/import-store.js";
import { PRIMITIVE_REVISION, PRIMITIVE_STORE_PATH, STREET_FIXED_OBJECTS, applyMatrix, buildStreet, composeMove, editTriangles, entryCollision, isStreet, moveMatrix, streetMatrix, turnedYaw, matchTrianglePairs, matchTriangles, moveTriangles, nextPrimitiveId, partsBox, placedTriangles, placementMatrix, primitiveName, primitiveOfPart, readPrimitiveStore, standPoint, writePrimitiveStore } from "../../js/editor/primitive-store.js";
import { parseKCL, buildKCL, patchKCLFlags } from "../../js/formats/kcl.js";
import { followModelChange, modelMovement, modelTriangles } from "../../js/editor/collision-follow.js";
import { moveModelParts, partsBounds, wholeParts } from "../../js/editor/model-move.js";
import { liftTrackPoints, readSculptModel } from "../../js/editor/model-sculpt.js";
import { hiddenParts, objectShownInRace } from "../../js/editor/race-visibility.js";
import { kclFromJSON, kclToJSON, kmpFromJSON, kmpToJSON } from "../../js/formats/track-json.js";
import { GATE_TYPES, gateAcross, gatePair, routeDirection } from "../../js/editor/trigger-gate.js";
import { drivableTriangles, fitBetween, joinEndA, nearestEnd, streetEnds, wallsOnRoad } from "../../js/editor/street-join.js";
import { parseOBJ, kclToOBJ, modelToOBJ } from "../../js/formats/obj.js";
import { DIRECT_FORMATS, clearBRRESPolygon, isBRRES, maxTextureLevels, parseBRRES, polygonPieces, resetPieceMemory, replaceBRRESTexture, restBRRESPartsOnPoint, setCHR0Loop, textureLevelsSize, writeTEX0 } from "../../js/formats/brres.js";
import { BrresModelBuilder, mainModel } from "../../js/editor/brresmodel.js";
import { BUILTIN_OBJECTS, KCL_TYPES, OBJECT_DISPLAY, OBJECT_INFO, TRACK_NAMES, makeFlag, objectDisplayY, parseObjFlow, trackKind, trackLabel } from "../../js/data/defs.js";
import { collisionDocumentation, defaultCollisionDocumentation, parseCollisionDocumentation, useDefaultCollisionDocumentation } from "../../js/data/collision-documentation.js";
import { BUILTIN_OBJECT_DOCUMENTATION, OBJECT_INFO_URL, defaultDocumentation, mergeDocumentationUpdate, objectDocumentation, parseObjectDocumentation, useDefaultDocumentation } from "../../js/data/object-documentation.js";
import { externalPath, parseRiivolution } from "../../js/formats/riivolution.js";
import { findRiivolutionWorkspace, findWorkspaceRoot, resolveRiivolutionPath } from "../../js/editor/workspace.js";
import { dialogs } from "./dialogs-store";
import { isItemSlot, isStatsFile } from "../../js/formats/params.js";

export const PATH_KINDS = ["ENPT", "ITPT", "CKPT", "POTI"];
export const LAYER_LABEL: Record<string, string> = { VISUAL: "Track model", SKY: "Sky", KCL: "Collision", MODEL: "Reference model", GRID: "Grid", ...SECTION_LABEL };
const PERSISTED = ["workspace", "riivolutionXml", "cameraPreview", "hideGrid", "confirmModelDrop", "askModelScale", "partsFolder", "favoriteObjects", "favoriteModelSources", "favoriteModelParts", "iconSize", "checkpointWidth", "autoCheckpointWidth", "pathWidth", "modelMode", "displayMode", "modelEditing", "smartAlignment", "animations", "showLabels", "selectionBox", "showAreaVolumes", "areaOutlinesThroughWalls", "showEffects", "showBloom", "showDescriptions", "quality", "flySpeed", "lookSensitivity", "hideCursorWhileLooking", "textureBrushSize", "uiFont", "offerCopyUpdates", "keepBackups", "keepVersions", "versionsKept", "map2DAddSeveral", "map2DAlign", "introFollow", "introTimelineHeight", "dragToMove", "hideMoveArrows", "trackVideoPreviews", "discordActivity", "collisionCopyChoices", "saveCheckWarnings", "solidSides"] as const;
const VIEW_SETTINGS = new Set<keyof Settings>(["hideGrid", "iconSize", "modelMode", "displayMode", "modelEditing", "smartAlignment", "animations", "showLabels", "selectionBox", "showAreaVolumes", "areaOutlinesThroughWalls", "showEffects", "showBloom", "quality", "flySpeed", "lookSensitivity", "hideCursorWhileLooking", "dragToMove", "hideMoveArrows", "solidSides"]);
const textEncoder = new TextEncoder();
const sameBytes = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

export type Channel = "doc" | "selection" | "live" | "hover" | "ui" | "settings" | "kcl" | "intro";

export interface Settings {
  iconSize: number; checkpointWidth: number; autoCheckpointWidth: boolean; pathWidth: number; recent: string[];
  modelMode: "real" | "simple" | "markers"; displayMode: "visual" | "collision" | "both";
  modelEditing: boolean; smartAlignment: boolean;
  animations: boolean; showLabels: boolean; selectionBox: boolean; showAreaVolumes: boolean; areaOutlinesThroughWalls: boolean; showEffects: boolean; showBloom: boolean; showDescriptions: boolean; quality: "high" | "medium" | "low";
  flySpeed: number; lookSensitivity: number; hideCursorWhileLooking: boolean; textureBrushSize: number;
  dragToMove: boolean; hideMoveArrows: boolean;
  trackVideoPreviews: boolean; discordActivity: boolean;
  solidSides: boolean; // The collision's open side, which karts go through, is hatched in the 3D view
  saveCheckWarnings: boolean; // Saving also stops for track check warnings, not only for errors
  collisionCopyChoices: Record<string, boolean>;
  dolphinPath: string; dolphinGame: string; workspace: string; riivolutionXml: string; partsFolder: string; favoriteObjects: number[]; favoriteModelSources: string[]; favoriteModelParts: string[];
  confirmModelDrop: boolean; askModelScale: boolean; hideGrid: boolean; cameraPreview: boolean; offerCopyUpdates: boolean; keepBackups: boolean; keepVersions: boolean; versionsKept: number; map2DAddSeveral: boolean; map2DAlign: boolean;
  introFollow: boolean; // Cameras tab: the 3D view jumps to the intro camera at the playhead
  introTimelineHeight: number; // Cameras tab: height of the keyframe timeline under the 3D view (px)
  uiFont: "default" | "game";
  viewCenter: () => number[];
}

// Preferences that "Reset to defaults" restores. Recent files, favourites and folders are kept.
export const DEFAULT_SETTINGS = {
  collisionCopyChoices: {},
  iconSize: 150, checkpointWidth: 3000, autoCheckpointWidth: true, pathWidth: 20, trackVideoPreviews: true, discordActivity: true, saveCheckWarnings: true, solidSides: true,
  modelMode: "real", displayMode: "visual", modelEditing: true, smartAlignment: false, animations: true, showLabels: true, selectionBox: false, showAreaVolumes: true, areaOutlinesThroughWalls: false, showEffects: true, showBloom: true, showDescriptions: true, quality: "high",
  flySpeed: 1, lookSensitivity: 1, hideCursorWhileLooking: true, dragToMove: false, hideMoveArrows: false, textureBrushSize: 8, confirmModelDrop: true, askModelScale: true, hideGrid: true, cameraPreview: true, uiFont: "default", offerCopyUpdates: true, keepBackups: true, keepVersions: true, versionsKept: 20, map2DAddSeveral: false, map2DAlign: false, introFollow: true, introTimelineHeight: 118,
} satisfies Partial<Settings>;

export type CollisionShapeKind = keyof typeof COLLISION_SHAPES;
// bothSides: walls drawn as a flat shape stop karts from either side, not only from the one drawn from.
export interface CollisionShapeState { kind: CollisionShapeKind; height: number; segments: number; bothSides: boolean }

// gate: Sound and Effect Triggers (GATE_TYPES) go in as a new upright gate across the road where it is
// clicked, instead of painting the road's own triangles (see trigger-gate.js). gateBack: with it, a
// second gate for karts going back, with backVariant (what was there before the gate).
export interface PaintState { type: number; variant: number; shadow: number; brush: "single" | "radius" | "fill" | "plane"; radius: number; showAll: boolean; gate: boolean; gateBack: boolean; backVariant: number }
type ModelCopySource = { modelName: string; partName: string; pieceIndex: number; center: number[]; size: number[]; triangles: number[]; choiceKey: string; data?: Uint8Array; collision?: ReturnType<typeof snapshotCollision> };

const MODEL_FILE = /\.(obj|fbx|gltf|glb|dae|stl|ply|blend)$/i;

// Game files that open on their own (not as a track) in the editor that changes them.
export type LooseKind = "model" | "text" | "effect" | "params" | "lighting" | "music" | "sounds" | "riivolution";
export type LooseFile = { path: string | null; name: string; data: Uint8Array };
export function looseKind(name: string, data: Uint8Array): LooseKind | null {
  const magic = String.fromCharCode(...data.subarray(0, 8));
  if (isBRRES(data)) return "model";
  if (magic === "MESGbmg1") return "text";
  if (magic.startsWith("REFF") || magic.startsWith("REFT")) return "effect";
  if (magic.startsWith("RSTM")) return "music";
  if (magic.startsWith("RSAR")) return "sounds";
  if (/\.xml$/i.test(name) && /<wiidisc[\s>]/i.test(new TextDecoder().decode(data.subarray(0, 4096)))) return "riivolution";
  if (isStatsFile(name, data) || isItemSlot(name, data) || /\.(bin|bcp|bsp|kmg|krt|krm)$/i.test(name)) return "params";
  if (/\.(blight|blmap)$/i.test(name) && /^(LGHT|LMAP)$/.test(magic.slice(0, 4))) return "lighting";
  return null;
}

// Windows path from a folder and names below it.
export const winPath = (root: string, ...parts: string[]) => [root.replace(/[\\/]+$/, ""), ...parts].join("\\");

// Interface font. "game" is M PLUS 1, a free (OFL) font close to the Rodin lettering of the game's
// menus, bundled with the editor. Remembered in localStorage too so index.html applies it before
// the first paint instead of switching fonts once settings arrive.
export function applyUiFont(font: Settings["uiFont"]) {
  if (font === "game") document.documentElement.dataset.font = "game";
  else delete document.documentElement.dataset.font;
  try { localStorage.setItem("uiFont", font); } catch {}
}

export const hex = (v: number, pad = 4) => "0x" + (v >>> 0).toString(16).toUpperCase().padStart(pad, "0");

// Where a texture is, for its animation: the course model, the sky, an object, or another model.
export type TextureTarget = "course" | "sky" | "object" | "model";

export class Editor {
  private diskVersion: { path: string; data: Uint8Array } | null = null;
  cupTrackLink: { draft: string; label: string; pending: boolean; target: string } | null = null;
  private cupTrackTimer: any = null;
  private cupTrackRefresh: Promise<void> | null = null;
  private clearCupTrackLink() { clearInterval(this.cupTrackTimer); this.cupTrackTimer = null; this.cupTrackLink = null; }
  refreshCupTrackTarget(): Promise<void> {
    if (this.cupTrackRefresh) return this.cupTrackRefresh;
    const link = this.cupTrackLink;
    if (!link?.pending) return Promise.resolve();
    this.cupTrackRefresh = (async () => {
      const next = await api.cupTrackInfo(link.draft);
      if (!next || this.cupTrackLink !== link || this.doc.filePath !== link.draft) return;
      if (!next.pending) {
        this.doc.filePath = next.path;
        this.doc.fileName = next.path.split(/[\\/]/).pop();
        // The archive copied by Apply is the last saved working copy; keep its bytes as the
        // conflict baseline so a later change to the destination still triggers the Save warning.
        this.diskVersion = { path: next.path, data: this.diskVersion?.data || (await api.readPath(next.path)).data };
        this.cupTrackLink = { ...link, pending: false, target: next.path };
        clearInterval(this.cupTrackTimer); this.cupTrackTimer = null;
        this.addRecent(next.path);
        this.bump("doc", "ui");
      }
    })().finally(() => { this.cupTrackRefresh = null; });
    return this.cupTrackRefresh;
  }
  doc = new TrackDocument();
  viewport: any = null;
  ops: any;
  assets: any = null;
  settings: Settings = {
    ...DEFAULT_SETTINGS, recent: [],
    dolphinPath: "", dolphinGame: "", workspace: "", riivolutionXml: "", partsFolder: "", favoriteObjects: [], favoriteModelSources: [], favoriteModelParts: [], collisionCopyChoices: {},
    viewCenter: () => this.viewport?.viewCenterPoint() ?? [0, 0, 0],
  };
  objectNames: Record<number, string> = { ...BUILTIN_OBJECTS };
  customObjectDocumentation: Record<string, any> = {};
  customObjectDocumentationName = "";
  // The "collisions" part of the person's documentation JSON (as written, and checked), or null.
  customCollisionJson: Record<string, any> | null = null;
  customCollisionDocumentation: Record<string, any> | null = null;
  commonPath: string | null = null;
  library: { folder: string; tracks: number; models: number; loading: boolean; error?: string } | null = null;
  // Every archive of the tracks folder with the files it holds (from the library's index): where an
  // effect's files can be copied from.
  trackArchives: { archive: string; name: string; label: string; files: Set<string> }[] = [];
  trackFiles: { folder: string; files: string[] } | null = null; // .szs of the tracks folder, for the track switcher
  private trackRefreshBusy = false;
  private trackRefreshTimer: ReturnType<typeof setInterval> | null = null;
  selectedAnimation: string | null = null; // CHR0 of course_model.brres shown in the Inspector
  selectedLook: string | null = null; // lighting, fog or effects, shown in the Inspector
  private pointPick: ((point: number[] | null) => void) | null = null;

  // Lets the user click a point on the track (like placing an object). Esc gives null.
  pickPoint(message: string): Promise<number[] | null> {
    if (!this.viewport) return Promise.resolve(null);
    this.pointPick?.(null);
    return new Promise((resolve) => {
      this.pointPick = resolve;
      this.viewport.setTool({ type: "place", kind: "PICK" });
      this.setHint(message);
    });
  }

  // Moves a model part up or down so its lowest point rests on `point` (it was centred there).
  restPartOnPoint(data: Uint8Array, modelName: string, partIndex: number | number[], point: number[]) {
    return restBRRESPartsOnPoint(data, modelName, Array.isArray(partIndex) ? partIndex : [partIndex], point);
  }
  tab = "outline";
  homeVisible = true;
  tracksMovedNoticeSeen: boolean | null = null; // Hidden until its saved dismissal has been read.
  map2D = false;
  map2DDrag: (() => void) | null = null; // calls off the drag going on in the 2D map
  busy: string | null = null;
  hint = "";
  hover: any = null;
  tool: any = null;
  mode = "translate";
  issues: any[] = [];
  // "Don't show this again" in the save check window: saving stops no more until the editor is closed.
  skipSaveCheck = false;
  paint: PaintState = { type: 0, variant: 0, shadow: 0, brush: "single", radius: 600, showAll: false, gate: true, gateBack: true, backVariant: 0 };
  // A paint stroke that places a trigger gate (once, where it starts) instead of painting.
  private gateStroke: { placed: boolean } | null = null;
  collisionDraft: number[][] = [];
  collisionShape: CollisionShapeState = { kind: "triangle", height: 1000, segments: 16, bothSides: true };
  geometrySelection: any = null;
  modelClipboard: ModelCopySource | null = null;
  private collisionChoiceTrack: string | null = null;
  kmpClipboard: any[] | null = null; // copied KMP elements (Ctrl+C on points, objects, areas…)
  lastClipboard: "model" | "kmp" | null = null; // what Ctrl+V pastes
  // The 2D map's view and the world X/Z under the mouse, so paste and duplicate can use them.
  map2DView = { cx: 0, cz: 0, scale: 0.01 };
  map2DPointer: [number, number] | null = null;
  textureOriginals = new Map<string, Uint8ClampedArray>();
  tourActive = false;
  maximized = false;
  private versions: Record<Channel, number> = { doc: 0, selection: 0, live: 0, hover: 0, ui: 0, settings: 0, kcl: 0, intro: 0 };
  private listeners = new Set<() => void>();
  private painted: Set<number> | null = null;
  private adjacency: { verts: any; list: number[][] } | null = null;
  private validateTimer: any = null;
  private flySpeedSave: any = null;
  private settingsSave: Promise<unknown> = Promise.resolve();

  constructor() {
    this.ops = new Ops(this.doc, this.settings);
    this.ops.objectDocumentation = (id: number) => this.getObjectDocumentation(id);
    // Whether saving provides an object's files although the SZS lacks them: the same rule as
    // copyLibraryObjects (Common.szs has the model, or the tracks folder has the object).
    this.ops.objectFilesAvailable = (id: number) => {
      const assets = this.assets, names: string[] = assets?.resourceNames(id) || [];
      if (assets?.common && names.some((n) => findFile(assets.common, `${n}.brres`))) return true;
      return !!this.doc.szs && !names.some((n) => findFile(this.doc.szs, `${n}.brres`)) && names.some((n) => assets?.library?.find(n));
    };
    const d = this.doc;
    d.on("change", () => { this.introCache.clear(); this.bump("doc"); this.scheduleValidate(); this.refreshCameraViews(); this.refreshBloom(); });
    d.on("load", () => { this.refreshBloom(); this.collisionChoiceTrack = null; resetPieceMemory(); this.textureOriginals.clear(); this.bump("doc"); this.bump("selection"); this.scheduleValidate(); });
    d.on("selection", () => { if (d.selection.size) { this.selectedAnimation = null; this.selectedLook = null; } this.cameraFrame = 0; this.bump("selection"); this.refreshCameraViews(); });
    d.on("live", () => { this.introCache.clear(); this.bump("live"); this.refreshCameraViews(); });
    d.on("kcl", () => { this.bump("kcl"); this.scheduleValidate(); });
    d.on("model", () => { void this.assets?.setTrack(d.szs).then(() => this.bump("doc")).catch((error: any) => console.error("Could not refresh track model:", error)); });
  }

  // ---- Subscriptions --------------------------------------------------------------------
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  version(channels: Channel[]) { return channels.map((c) => this.versions[c]).join("."); }
  bump(...channels: Channel[]) {
    for (const c of channels) this.versions[c]++;
    for (const fn of this.listeners) fn();
  }

  // The glow of the open track in the 3D view, as its bloom file says now.
  refreshBloom() {
    const file = this.doc.szs && findFile(this.doc.szs, "posteffect.bblm");
    let values: any = null;
    try { values = file ? parsePostEffect(file.data).values : null; } catch { /* shown as a track without one */ }
    this.viewport?.setBloom(values);
  }

  // ---- Viewport -------------------------------------------------------------------------
  attachViewport(container: HTMLElement) {
    if (this.viewport) { container.append(this.viewport.renderer.domElement); this.viewport.resize(); return; }
    const vp = new Viewport(container, this.doc);
    this.viewport = vp;
    this.refreshBloom();
    this.assets = new GameAssets(vp);
    vp.objectModelProvider = (id: number) => this.assets.objectModel(id);
    vp.startModelProvider = () => this.assets.kart || null;
    vp.respawnModelProvider = () => this.assets.lakitu();
    this.assets.onLibraryLoaded = () => { this.bump("doc"); this.scheduleValidate(); };
    vp.objectNameProvider = (id: number) => this.objectNames[id];
    // A click on an imported 3D model selects all of it (Alt + click one piece).
    vp.modelGroupOf = (modelName: string, partIndex: number) => this.importedModelOf(modelName, partIndex)?.parts || this.streetPartsOf(modelName, partIndex);
    // The Cameras tab edits shots with the view, zoom included; a ghost preview looks through its camera.
    vp.keepCameraFov = () => this.tab === "cameras" || !!this.ghostView;
    vp.effectNamesProvider = (id: number) => this.assets?.resourceNames(id) || [];
    vp.on("hover", (g: any) => {
      this.hover = g;
      if (this.tool?.type === "collision-create" && this.collisionDraft.length) this.showCollisionPreview(g?.point);
      this.bump("hover");
    });
    vp.on("fly-speed", (speed: number) => {
      this.settings.flySpeed = speed;
      clearTimeout(this.flySpeedSave);
      this.flySpeedSave = setTimeout(() => this.saveSettings({ flySpeed: speed }), 400);
      toast(`Camera speed ×${speed.toFixed(2)}`, { id: "fly-speed", duration: 1200 });
      this.bump("settings");
    });
    vp.on("mode", (m: string) => { this.mode = m; this.bump("ui"); });
    vp.on("tool", (t: any) => {
      this.tool = t;
      if (t?.type !== "collision-create") this.collisionDraft = [];
      if (!t) this.setHint("");
      if (t?.kind !== "PICK" && this.pointPick) { const done = this.pointPick; this.pointPick = null; done(null); }
      this.bump("ui");
    });
    vp.on("place", ({ point, shift }: any) => this.placeAt(point, shift));
    vp.on("drop-object", ({ objectId, point }: any) => this.ops.add("GOBJ", point, { objectId }));
    vp.on("collision-point", (point: number[]) => this.addCollisionPoint(point));
    vp.on("paint-start", () => {
      if (this.paintsGate) { this.gateStroke = { placed: false }; return; }
      this.doc.beginEdit(); this.painted = new Set();
    });
    vp.on("paint", (g: any) => {
      if (this.gateStroke) { if (!this.gateStroke.placed) { this.gateStroke.placed = true; this.addTriggerGate(g.point); } return; }
      this.paintAt(g);
    });
    vp.on("paint-end", () => {
      if (this.gateStroke) { this.gateStroke = null; return; }
      if (this.painted?.size) {
        this.doc.kclFlagsChanged = true;
        this.doc.endEdit("Paint collision");
        this.doc.emit("kcl");
      } else this.doc.pending = null;
      this.painted = null;
    });
    vp.on("geometry-selection", (selection: any) => { this.geometrySelection = selection; this.bump("ui"); });
    vp.on("move-model-parts", async ({ targets, mode, center, translation, rotation, scale, restore }: any) => {
      const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
      // The collision under what moved, found where it was before (that of editable primitives
      // follows them by itself): offered to move the same way afterwards.
      let below: number[] = [];
      try { below = this.collisionBeforeMove(); } catch (e) { console.warn("Could not find the collision of the moved parts", e); }
      const kclBefore = this.doc.kcl;
      try {
        if (!node) throw new Error("This track has no course_model.brres");
        const byPart = new Map<string, any>();
        for (const target of targets) {
          const key = `${target.modelName}:${target.partIndex}`;
          const part = byPart.get(key) || { ...target, positionIndices: new Set() };
          for (const index of target.positionIndices) part.positionIndices.add(index);
          byPart.set(key, part);
        }
        // Usually at once; an animated model imported by an older version first gets a bone to move it by.
        const moved = this.transformedModelPieces(node.data, [...byPart.values()], mode === "translate" ? { center, translation } : { center, translation, rotation, scale });
        node.data = moved instanceof Uint8Array ? moved : await this.withBusy("Preparing the animated model…", () => moved);
        const whole = [...byPart.values()].filter((target: any) => {
          const part = target.mesh?.userData?.modelPart;
          return part && new Set(part.positionIndices || []).size <= target.positionIndices.size;
        }).map((target: any) => ({ modelName: target.modelName, partName: target.mesh.userData.modelPart.name }));
        if (whole.length) this.movePrimitiveCollision(whole, { center, translation, rotation: mode === "translate" ? [0, 0, 0, 1] : rotation, scale: mode === "translate" ? [1, 1, 1] : scale });
        const verb = { translate: "Move", rotate: "Rotate", scale: "Scale" }[mode as string] || "Transform";
        this.doc.endEdit(`${verb} ${targets.length} track model part${targets.length === 1 ? "" : "s"}`);
        this.doc.emit("model");
        if (below.length && this.doc.kcl === kclBefore) {
          const move = { center, translation, rotation: mode === "translate" ? [0, 0, 0, 1] : rotation, scale: mode === "translate" ? [1, 1, 1] : scale };
          const kcl = this.doc.kcl;
          toast.info(`Its collision did not ${verb.toLowerCase()} with it`, {
            description: `${below.length.toLocaleString()} collision triangles are under the part${targets.length === 1 ? "" : "s"} you changed. The model and its collision are separate: karts drive on the collision, which is still in the old place.`,
            duration: 12000,
            action: { label: `${verb} it too`, onClick: () => {
              if (this.doc.kcl !== kcl) { toast.info("The collision changed since then: select the model and use Generate collision… instead."); return; }
              this.doc.change(`${verb} the collision with the track model`, () => this.doc.setKCL(this.movedCollision(below, move), true));
            } },
          });
        }
      } catch (e: any) {
        console.error("Could not move selected model parts:", e?.message || e);
        if (this.doc.pending) this.doc.cancelEdit();
        restore();
        toast.error("Could not move this model part", { description: e.message });
      }
    });
    vp.on("context", (e: any) => {
      this.contextMenuAt = { x: e.x, y: e.y };
      this.bump("ui");
    });
    this.applyViewSettings();
    void this.loadSettings().finally(() => {
      // Let React lay out the loaded editor before releasing the opener's loading screen.
      setTimeout(() => void api.editorWindowReady((startupFile || startupDocument) && this.homeVisible
        ? "The track could not be loaded in the 3D editor. Check the error in its window." : undefined).catch(console.warn), 30);
      void this.refreshTrackFiles();
      if (!this.trackRefreshTimer) this.trackRefreshTimer = setInterval(() => void this.refreshTrackFiles(), 2000);
    });
    this.watchWindowState();
  }
  contextMenuAt: { x: number; y: number } | null = null;

  // ---- Settings -------------------------------------------------------------------------
  async loadSettings() {
    try {
      const s = await api.getSettings();
      let legacyTracksMoved = false;
      try { legacyTracksMoved = localStorage.getItem("mkwii-tracks-moved-seen") === "1"; } catch {}
      this.tracksMovedNoticeSeen = this.tracksMovedNoticeSeen === true || s.tracksMovedNoticeSeen === true || legacyTracksMoved;
      if (this.tracksMovedNoticeSeen && s.tracksMovedNoticeSeen !== true) this.saveSettings({ tracksMovedNoticeSeen: true });
      for (const key of PERSISTED) if (s[key] !== undefined) (this.settings as any)[key] = s[key];
      if (s.trackVideoPreviews === undefined) {
        try { if (localStorage.getItem("mkwii-library-previews") === "0") { this.settings.trackVideoPreviews = false; this.saveSettings({ trackVideoPreviews: false }); } } catch {}
      }
      // Hidden Move arrows need dragging to move (see setSetting).
      if (this.settings.hideMoveArrows) this.settings.dragToMove = true;
      // "Auto" was removed: the model view, with the collision over it in the Collision tab (see setTab).
      if (!["visual", "collision", "both"].includes(this.settings.displayMode)) this.settings.displayMode = "visual";
      // The Settings dialog used to save the Collision tab's temporary Both: back to Model once, then the person's choice is kept.
      if (s.displayModeBothReset !== true) {
        if (this.settings.displayMode === "both") this.settings.displayMode = "visual";
        this.saveSettings({ displayMode: this.settings.displayMode, displayModeBothReset: true });
      }
      // A generated track starts with its textured model, independently of the saved collision view.
      // This override belongs to this window and must not be saved over the person's preference.
      if (startupView === "visual") this.settings.displayMode = "visual";
      // "Hide cursor while looking" became on by default: switched on once for everyone,
      // also those who had it off, then their own choice is kept.
      if (!s.hideCursorDefaultOn) {
        this.settings.hideCursorWhileLooking = true;
        this.saveSettings({ hideCursorWhileLooking: true, hideCursorDefaultOn: true });
      }
      // "Hide grid" is on by default: switched on once for everyone, also those who had it off
      // (or already went through the earlier hideGridDefaultOn pass), then their own choice is kept.
      if (s.hideGridDefaultOn2 !== true) {
        this.settings.hideGrid = true;
        this.saveSettings({ hideGrid: true, hideGridDefaultOn: true, hideGridDefaultOn2: true });
      }
      this.settings.favoriteObjects = Array.isArray(s.favoriteObjects) ? s.favoriteObjects.filter((id: unknown) => Number.isInteger(id) && (id as number) >= 0) : [];
      this.settings.favoriteModelSources = Array.isArray(s.favoriteModelSources) ? s.favoriteModelSources.filter((key: unknown) => typeof key === "string") : [];
      this.settings.favoriteModelParts = Array.isArray(s.favoriteModelParts) ? s.favoriteModelParts.filter((key: unknown) => typeof key === "string") : [];
      this.settings.recent = s.recent || [];
      if (s.cupMusicByFolder && typeof s.cupMusicByFolder === "object" && !Array.isArray(s.cupMusicByFolder)) this.cupMusicByFolder = s.cupMusicByFolder;
      if (s.riivolutionXml) {
        try { this.riivolutionWorkspace = await this.readRiivolutionWorkspace(s.riivolutionXml); }
        catch (error) { console.warn("Riivolution workspace unavailable", error); }
        if (!this.riivolutionWorkspace) { this.settings.workspace = ""; this.settings.riivolutionXml = ""; }
      }
      applyUiFont(this.settings.uiFont);
      if (s.objectNames) this.objectNames = { ...BUILTIN_OBJECTS, ...Object.fromEntries(Object.entries(s.objectNames).map(([k, v]) => [Number(k), v as string])) };
      if (s.customObjectDocumentation?.objects) {
        try {
          this.customObjectDocumentation = parseObjectDocumentation({ version: 1, objects: s.customObjectDocumentation.objects });
          this.customObjectDocumentationName = s.customObjectDocumentation.name || "";
          // The default it started from (the shipped one, for documentation saved before the base was kept).
          this.customObjectDocumentationBase = s.customObjectDocumentation.base
            ? parseObjectDocumentation({ version: 1, objects: s.customObjectDocumentation.base }) : BUILTIN_OBJECT_DOCUMENTATION;
        } catch (error) { console.warn("Object documentation could not be loaded:", error); }
      } else if (s.objectDocumentation && Object.keys(s.objectDocumentation).length) {
        // Entries imported before 1.0.5 (added to the old built-in documentation) give way to the new
        // default documentation; a JSON of the person's can be chosen again with Replace with JSON….
        this.saveSettings({ objectDocumentation: {} });
      }
      if (s.customCollisionDocumentation?.collisions) {
        try {
          this.customCollisionDocumentation = parseCollisionDocumentation(s.customCollisionDocumentation.collisions);
          this.customCollisionJson = s.customCollisionDocumentation.collisions;
        } catch (error) { console.warn("Collision documentation could not be loaded:", error); }
      }
      void this.updateDefaultObjectDocumentation(s.objectDocumentationOnline);
      if (s.objectResources) this.assets.setObjectInfo(Object.fromEntries(Object.entries(s.objectResources).map(([k, v]) => [Number(k), { name: this.objectNames[Number(k)], resources: v }])));
      this.applyViewSettings();
      this.bump("settings", "doc");
      if (this.riivolutionWorkspace) {
        const common = this.workspacePath("Race", "Common.szs");
        const manual = s.commonPath && s.commonPath.toLowerCase() !== common?.toLowerCase();
        const loaded = manual && await this.loadCommonFrom(s.commonPath, true);
        if (!loaded && common && await api.exists(common)) await this.loadCommonFrom(common, true);
      } else if (s.workspace && !s.commonPath && this.workspacePath("Race", "Common.szs")) await this.loadCommonFrom(this.workspacePath("Race", "Common.szs"), true);
      else if (s.commonPath) { this.commonPath = s.commonPath; await this.loadCommonFrom(s.commonPath, true); }
      this.loadLibrary();
      this.refreshWorkspaceInfo();
      // A new user: the welcome window first (what the editor is, a trailer, Discord), then the tour.
      if (!s.tourDone) setTimeout(async () => {
        if (!s.welcomeDone && !startupFile) { await dialogs.open("welcome", {}); this.saveSettings({ welcomeDone: true }); }
        this.tourActive = true; this.bump("ui");
      }, 700);
      if (startupFile) {
        await this.openPath(startupFile);
        if (startupGhost) {
          const ghost = await api.readPath(startupGhost);
          api.removeTemp(startupGhost).catch(() => {});
          await this.enterGhostPreview(ghost.data);
        }
      }
      else if (startupDocument) {
        const file = await api.editorDocument(startupDocument);
        await this.loadFile(file);
        this.doc.dirty = true; this.bump("doc");
        if (file.created) void dialogs.open("trackCreated", file.created);
      } else if (startupCreate === "generator") await this.newTrack();
      else if (startupCreate === "empty") await this.cmd("newEmpty", true);
    } catch (e) {
      console.warn("Settings not loaded", e);
    } finally {
      this.tracksMovedNoticeSeen ??= false;
      this.bump("settings");
    }
  }

  dismissTracksMovedNotice() {
    if (this.tracksMovedNoticeSeen === true) return;
    this.tracksMovedNoticeSeen = true;
    this.saveSettings({ tracksMovedNoticeSeen: true });
    this.bump("settings");
  }

  saveSettings(patch: Record<string, unknown>) {
    this.settingsSave = this.settingsSave.then(() => api.saveSettings(patch)).catch((e: any) => console.warn("Settings not saved", e));
  }

  async flushSettings() { await this.settingsSave; }

  setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    if (key === "displayMode") this.collisionTabView = false;
    // Hidden Move arrows need dragging to move: hiding them turns dragging on, turning dragging off shows them again.
    if (key === "hideMoveArrows" && value && !this.settings.dragToMove) { this.settings.dragToMove = true; this.saveSettings({ dragToMove: true }); }
    if (key === "dragToMove" && !value && this.settings.hideMoveArrows) { this.settings.hideMoveArrows = false; this.saveSettings({ hideMoveArrows: false }); }
    this.settings[key] = value;
    this.saveSettings({ [key]: value });
    if (key === "uiFont") applyUiFont(this.settings.uiFont);
    if (VIEW_SETTINGS.has(key)) this.applyViewSettings();
    if (key === "displayMode") this.syncCollisionView(value as Settings["displayMode"]);
    this.bump("settings");
  }

  setSettings(patch: Partial<Settings>) {
    // The Settings dialog sends every value back: the Collision tab's temporary Both is not a choice.
    if (this.collisionTabView && patch.displayMode === this.settings.displayMode) {
      const { displayMode, ...rest } = patch;
      patch = rest;
    }
    Object.assign(this.settings, patch);
    this.saveSettings(patch as any);
    if ("uiFont" in patch) applyUiFont(this.settings.uiFont);
    if (Object.keys(patch).some((key) => VIEW_SETTINGS.has(key as keyof Settings))) this.applyViewSettings();
    if (patch.displayMode) this.syncCollisionView(patch.displayMode);
    this.bump("settings");
  }

  resetSettings() {
    this.setSettings({ ...DEFAULT_SETTINGS });
    toast.success("Settings reset to defaults");
  }

  toggleFavoriteObject(id: number) {
    const current = this.settings.favoriteObjects;
    this.setSetting("favoriteObjects", current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  }

  toggleFavoriteModelSource(key: string) {
    const current = this.settings.favoriteModelSources;
    this.setSetting("favoriteModelSources", current.includes(key) ? current.filter((value) => value !== key) : [...current, key]);
  }

  toggleFavoriteModelPart(key: string) {
    const current = this.settings.favoriteModelParts;
    this.setSetting("favoriteModelParts", current.includes(key) ? current.filter((value) => value !== key) : [...current, key]);
  }

  applyViewSettings() {
    const s = this.settings, vp = this.viewport;
    if (!vp) return;
    const modelsChanged = vp.modelMode !== s.modelMode || vp.showLabels !== s.showLabels || vp.iconSize !== s.iconSize;
    vp.iconSize = s.iconSize;
    vp.modelMode = s.modelMode;
    vp.displayMode = s.displayMode;
    vp.setSolidSides(s.solidSides);
    vp.modelEditingEnabled = s.modelEditing;
    vp.smartAlignment = s.smartAlignment;
    vp.dragToMove = s.dragToMove;
    if (vp.hideMoveArrows !== s.hideMoveArrows) { vp.hideMoveArrows = s.hideMoveArrows; vp.updateGizmo(); }
    if (vp.layers.GRID === s.hideGrid) { vp.layers.GRID = !s.hideGrid; vp.grid.visible = !s.hideGrid; vp.needsRender = true; }
    if (!s.modelEditing && vp.geometrySelection?.type === "model") vp.selectGeometry(null);
    vp.animations = s.animations;
    vp.showLabels = s.showLabels;
    if (vp.effects.enabled !== s.showEffects) { vp.effects.setEnabled(s.showEffects); vp.needsRender = true; }
    if (vp.showBloom !== s.showBloom) { vp.showBloom = s.showBloom; vp.needsRender = true; }
    if (vp.selectionBox !== s.selectionBox) { vp.selectionBox = s.selectionBox; vp.clearCache(); vp.showGeometrySelection(); }
    if (vp.showAreaVolumes !== s.showAreaVolumes) { vp.showAreaVolumes = s.showAreaVolumes; vp.scheduleRebuild(); }
    if (vp.areaOutlinesThroughWalls !== s.areaOutlinesThroughWalls) { vp.areaOutlinesThroughWalls = s.areaOutlinesThroughWalls; vp.scheduleRebuild(); }
    vp.flySpeed = s.flySpeed;
    vp.lookSensitivity = s.lookSensitivity;
    vp.hideCursorWhileLooking = s.hideCursorWhileLooking;
    vp.updateCursor();
    vp.renderer.setPixelRatio(s.quality === "low" ? 0.75 : s.quality === "medium" ? 1 : Math.min(window.devicePixelRatio, 2));
    vp.resize();
    if (modelsChanged) vp.clearCache();
    vp.applyDisplayMode();
  }

  finishTour() {
    this.tourActive = false;
    this.saveSettings({ tourDone: true });
    this.bump("ui");
  }

  addRecent(path: string | null) {
    if (!path) return;
    this.settings.recent = [path, ...this.settings.recent.filter((p) => p !== path)].slice(0, 10);
    this.saveSettings({ recent: this.settings.recent });
    this.bump("settings");
  }

  objectLabel(id: number) {
    const name = this.objectNames[id];
    return this.getObjectDocumentation(id).label || (OBJECT_INFO as any)[name]?.label || name || `Object ${hex(id)}`;
  }

  getObjectDocumentation(id: number) {
    return objectDocumentation(id, this.objectNames[id] || "", this.customObjectDocumentation);
  }

  // The object documentation in use: the editor's default JSON (object-documentation.json), or a JSON
  // chosen by the person, which replaces it entirely until Restore default.
  get usesCustomObjectDocumentation() { return Object.keys(this.customObjectDocumentation).length > 0; }
  // Either part (objects or collisions) of the person's documentation in use.
  get usesCustomDocumentation() { return this.usesCustomObjectDocumentation || !!this.customCollisionJson; }

  // What is known of a surface type on the open track (collision-documentation.js): the person's
  // documentation completes the default one.
  getCollisionDocumentation(type: number) {
    return collisionDocumentation(type, this.doc.fileName || "", this.customCollisionDocumentation);
  }
  // The documentation in use as one JSON: objects and collisions, the person's or the default.
  documentationJson() {
    return {
      version: 1,
      objects: this.usesCustomObjectDocumentation ? this.customObjectDocumentation : defaultDocumentation().json.objects,
      collisions: this.customCollisionJson || defaultCollisionDocumentation().json,
    };
  }
  // The person's collision documentation ("collisions" of a JSON), or null for the default.
  useCollisionDocumentation(json: Record<string, any> | null) {
    this.customCollisionDocumentation = json ? parseCollisionDocumentation(json) : null;
    this.customCollisionJson = json;
    this.saveSettings({ customCollisionDocumentation: json ? { collisions: json } : null });
    this.bump("settings", "doc", "kcl");
  }
  // The default collision documentation follows the online object documentation when it has one.
  private useDefaultCollisions(json: any) {
    try { useDefaultCollisionDocumentation(json?.collisions || null); } catch (error) { console.warn("Online collision documentation is not valid:", error); }
  }
  get objectDocumentationInUse(): Record<string, any> { return this.usesCustomObjectDocumentation ? this.customObjectDocumentation : defaultDocumentation().objects; }

  // Display metadata for the music already written into each game's stream folder.
  cupMusicByFolder: Record<string, Record<string, { from: string | null; file: any }>> = {};

  // The default documentation is kept up to date from data/objects.json of the object-info repository:
  // the copy downloaded last is used at start (offline too), then a newer one is downloaded. When it
  // cannot be reached or is not valid, the last valid copy stays in use.
  objectDocumentationUpdated: string | null = null;
  objectDocumentationSyncing = false;
  async updateDefaultObjectDocumentation(cached?: { fetched: string; json: any } | null, notify = false) {
    if (this.objectDocumentationSyncing) return;
    if (cached?.json) {
      try {
        useDefaultDocumentation(cached.json, { kind: "online", fetched: cached.fetched });
        this.useDefaultCollisions(cached.json);
        this.objectDocumentationUpdated = cached.fetched;
        this.bringInDefaultUpdate();
        this.bump("settings", "doc");
      } catch (error) { console.warn("Saved object documentation is not valid:", error); }
    }
    this.objectDocumentationSyncing = true;
    this.bump("settings");
    try {
      const response = await fetch(OBJECT_INFO_URL, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > 2_000_000) throw new Error("larger than 2 MB");
      const json = JSON.parse(text);
      const fetched = new Date().toISOString();
      useDefaultDocumentation(json, { kind: "online", fetched });
      this.useDefaultCollisions(json);
      this.objectDocumentationUpdated = fetched;
      this.saveSettings({ objectDocumentationOnline: { fetched, json } });
      this.bringInDefaultUpdate();
      this.bump("settings", "doc");
      if (notify) toast.success("Object documentation synced", { description: "The latest documentation from GitHub is now available." });
    } catch (error: any) {
      console.info("Object documentation not updated from GitHub:", error);
      if (notify) toast.error("Could not sync object documentation", { description: `${error.message}. Try again when GitHub is reachable.` });
    } finally {
      this.objectDocumentationSyncing = false;
      this.bump("settings");
    }
  }

  // With a documentation of the person's in use, a newer default reaches it object by object: entries
  // they did not change take the new version and new objects are added, while the objects they
  // changed, added or removed stay as they are (mergeDocumentationUpdate).
  customObjectDocumentationBase: Record<string, any> = BUILTIN_OBJECT_DOCUMENTATION;
  bringInDefaultUpdate() {
    if (!this.usesCustomObjectDocumentation) return;
    const next = defaultDocumentation().objects;
    if (JSON.stringify(next) === JSON.stringify(this.customObjectDocumentationBase)) return;
    const result = mergeDocumentationUpdate(this.customObjectDocumentation, this.customObjectDocumentationBase, next);
    this.customObjectDocumentation = result.objects;
    this.customObjectDocumentationBase = next;
    this.saveSettings({ customObjectDocumentation: { name: this.customObjectDocumentationName, objects: result.objects, base: next } });
    if (result.updated || result.added || result.removed) {
      toast.info("Object documentation updated", {
        description: `From GitHub: ${[result.updated && `${result.updated} updated`, result.added && `${result.added} new`, result.removed && `${result.removed} removed`].filter(Boolean).join(", ")}. ${result.kept ? `Your ${result.kept} own or changed ${result.kept === 1 ? "entry was" : "entries were"} kept as ${result.kept === 1 ? "it is" : "they are"}.` : "Your own entries are kept as they are."}`,
      });
    }
  }

  async replaceObjectDocumentation() {
    const file = await api.openFile(FILTERS.json, "Replace object documentation with a JSON file");
    if (!file) return;
    try {
      if (file.data.length > 2_000_000) throw new Error("The JSON file is larger than 2 MB");
      const json = JSON.parse(new TextDecoder().decode(file.data));
      // Objects, collisions or both: a JSON with only "collisions" leaves the objects' documentation as it is.
      const collisions = json?.collisions !== undefined ? parseCollisionDocumentation(json.collisions) : null;
      const objects = json?.objects !== undefined || !collisions ? parseObjectDocumentation(json) : null;
      const parts = [objects && `${Object.keys(objects).length} objects`, collisions && `${Object.keys(collisions).length} collision types`].filter(Boolean).join(" and ");
      if (!(await dialogs.confirm({
        title: "Replace the documentation?",
        description: `${file.name} (${parts}) will be used instead of the ${this.usesCustomDocumentation ? "JSON in use now" : "editor's default documentation"}.${objects ? " Objects it does not describe show as Unknown." : ""}${collisions ? " Its collision entries complete the default ones." : ""} Restore default brings the editor's documentation back at any time.`,
        confirmLabel: "Replace",
      }))) return;
      if (collisions) this.useCollisionDocumentation(json.collisions);
      if (objects) this.useObjectDocumentation(objects, file.name);
      else toast.success(`Collision documentation: ${file.name}`, { description: `${Object.keys(collisions!).length} collision types, remembered for the next launch.` });
    } catch (error: any) { toast.error("Could not use this JSON", { description: error.message }); }
  }

  // Uses parsed documentation (`objects`, from a file or the JSON editor) in place of the default
  // one, remembered in the settings; null goes back to the default documentation.
  useObjectDocumentation(objects: Record<string, any> | null, name = "") {
    this.customObjectDocumentation = objects || {};
    this.customObjectDocumentationName = objects ? name : "";
    // Kept with it: the default documentation it starts from, so later updates of the default reach
    // the entries the person did not change (see bringInDefaultUpdate).
    this.customObjectDocumentationBase = defaultDocumentation().objects;
    this.saveSettings({ objectDocumentation: {}, customObjectDocumentation: objects ? { name, objects, base: this.customObjectDocumentationBase } : null });
    this.bump("settings", "doc");
    if (objects) toast.success(`Object documentation: ${name}`, { description: `${Object.keys(objects).length} entries in use in place of the default documentation, remembered for the next launch.` });
    else toast.success("Default object documentation restored");
  }

  async restoreDefaultObjectDocumentation() {
    if (!this.usesCustomDocumentation) return;
    if (!(await dialogs.confirm({ title: "Restore the default documentation?", description: `The editor's own documentation is used again in place of ${this.customObjectDocumentationName || "the chosen JSON"}, for objects and collisions. A JSON file of yours on disk is not changed.`, confirmLabel: "Restore default" }))) return;
    if (this.customCollisionJson) this.useCollisionDocumentation(null);
    if (this.usesCustomObjectDocumentation) this.useObjectDocumentation(null);
    else toast.success("Default documentation restored");
  }

  // Saves the documentation in use as a JSON file, a starting point to edit and choose with Replace.
  async exportObjectDocumentation() {
    const path = await api.chooseSavePath("object-documentation.json", FILTERS.json, "Export object documentation");
    if (!path) return;
    try {
      await api.writeFile(path, new TextEncoder().encode(JSON.stringify(this.documentationJson(), null, 2) + "\n"));
      toast.success("Object documentation exported", { description: path });
    } catch (error: any) { toast.error("Could not export the documentation", { description: error.message }); }
  }

  // ---- UI state -------------------------------------------------------------------------
  // The Collision tab shows the collision over the model: the view switches to Both there (the toolbar
  // shows it) and back to Model when the tab is left, unless another view was chosen in between.
  collisionTabView = false;
  private syncCollisionView(mode: Settings["displayMode"]) {
    this.collisionTabView = false;
    if (mode === "collision") this.setTab("collision");
    else if (this.tool?.type === "paint" || this.tool?.type === "collision-create" || (this.tool?.type === "geometry" && this.tool.target === "collision")) this.stopTool();
  }
  setTab(tab: string, keepCollisionTool = false) {
    // A camera's field of view stays in the Cameras tab only.
    if (this.tab === "cameras" && tab !== "cameras") this.viewport?.restoreEditorFov();
    this.tab = tab;
    const s = this.settings;
    if (tab === "collision" && s.displayMode === "visual") {
      s.displayMode = "both";
      this.collisionTabView = true;
      this.applyViewSettings();
      this.bump("settings");
    } else if (tab !== "collision" && this.collisionTabView) {
      this.collisionTabView = false;
      if (s.displayMode === "both") { s.displayMode = "visual"; this.applyViewSettings(); this.bump("settings"); }
    }
    const collisionTool = this.tool?.type === "paint" || this.tool?.type === "collision-create" || (this.tool?.type === "geometry" && this.tool.target === "collision");
    if (tab === "collision" && !keepCollisionTool && this.doc.kcl && !(this.tool?.type === "geometry" && this.tool.target === "collision")) this.viewport?.setTool({ type: "geometry", target: "collision" });
    else if (tab === "collision" && !keepCollisionTool && !this.doc.kcl && collisionTool) this.stopTool();
    else if (tab !== "collision" && collisionTool) this.stopTool();
    this.bump("ui");
    if (tab === "validate") this.runValidate();
  }
  setMap2D(active: boolean) {
    if (this.map2D === active) return;
    this.stopTool();
    this.map2D = active;
    this.bump("ui");
    if (!active) this.viewport?.resize();
  }
  setHint(text: string) { this.hint = text; this.bump("ui"); }
  // For questions the track generator asks while it builds (generated-track.ts): the busy screen
  // steps aside, and the game folder can be chosen there.
  generatorHelp(text: string): GeneratorHelp {
    return {
      pause: () => { this.busy = null; this.bump("ui"); },
      resume: () => { this.busy = text; this.bump("ui"); },
      chooseTracksFolder: async () => { await this.chooseWorkspace(); return this.workspace() ? this.workspacePath("Race", "Course") : ""; },
    };
  }

  async withBusy<T>(text: string, fn: () => Promise<T>): Promise<T> {
    this.busy = text;
    this.bump("ui");
    await new Promise((r) => setTimeout(r, 30));
    try { return await fn(); } finally { this.busy = null; this.bump("ui"); }
  }

  get isEmpty() {
    const d = this.doc;
    return !d.kcl && d.fileKind === "new" && !d.kmp.KTPT.length && !d.kmp.GOBJ.length && !d.kmp.ENPT.length;
  }

  scheduleValidate() {
    clearTimeout(this.validateTimer);
    this.validateTimer = setTimeout(() => this.runValidate(), 400);
  }

  runValidate() {
    try { this.issues = validate(this.doc, this.ops, this.objectNames); } catch (e: any) { this.issues = [{ level: "error", msg: "Validator failed: " + e.message }]; }
    const order: Record<string, number> = { error: 0, warning: 1, info: 2 };
    this.issues.sort((a, b) => order[a.level] - order[b.level]);
    this.bump("ui");
  }

  // ---- Files ----------------------------------------------------------------------------
  async confirmDiscard() {
    if (!this.doc.dirty) return true;
    return dialogs.confirm({ title: "Unsaved changes", description: `"${this.doc.fileName}" has unsaved changes. Discard them?`, confirmLabel: "Discard changes", destructive: true });
  }

  openAssetEditor(options: { category?: "characters" | "objects" | "courses"; archive?: string; resource?: string; loose?: LooseFile } = {}) {
    return dialogs.open("assetEditor", { initialCategory: options.category, initialArchive: options.archive, initialResource: options.resource, looseFile: options.loose });
  }

  // Writes a file opened on its own back where it came from (Save as when it has no path yet).
  // Returns the path written, or null when cancelled.
  async writeLoose(path: string | null, name: string, data: Uint8Array) {
    const target = path || await api.chooseSavePath(name, [{ name: name.split(".").pop()!.toUpperCase(), extensions: [name.split(".").pop()!] }], `Save ${name}`);
    if (!target) return null;
    const result = await api.writeFile(target, data, { backup: this.settings.keepBackups, edited: true });
    toast.success(`${target.split(/[\\/]/).pop()} saved`, { description: result?.backup ? "The original is kept as a .bak file." : undefined });
    this.addRecent(hasBackend ? target : null);
    return target;
  }

  // Opens a model, text, effect, parameter, music or Riivolution file in its editor. The open track
  // (if any) stays as it is.
  async openLooseFile(file: LooseFile, kind: LooseKind) {
    this.addRecent(file.path);
    switch (kind) {
      case "model": return this.openAssetEditor({ category: "courses", loose: file });
      case "text": return dialogs.open("gameText", { loose: file });
      case "riivolution": return dialogs.open("riivolution", { initialFile: file });
      case "music": case "sounds":
        return dialogs.open("audio", file.path ? { file: file.path } : { loose: file });
      case "effect": case "params": case "lighting": {
        // A one-file archive in memory, so the archive editors work on it unchanged. An effect
        // also gets its other half (.breff with .breft) when it sits next to it.
        const files: LooseFile[] = [file];
        if (kind === "effect" && file.path) {
          const other = file.path.replace(/\.(breff|breft)$/i, (_m, ext: string) => ext.toLowerCase() === "breff" ? ".breft" : ".breff");
          if (other !== file.path && hasBackend && await api.exists(other)) files.push(await api.readPath(other));
        }
        const tree = newSzsTree();
        for (const f of files) setFilePath(tree, f.name, f.data);
        const saved = new Map(files.map((f) => [f.name, f.data]));
        const paths = new Map(files.map((f) => [f.name, f.path]));
        const onSave = async () => {
          for (const f of listFiles(tree)) {
            if (saved.get(f.path) === f.node.data) continue;
            const written = await this.writeLoose(paths.get(f.path) ?? null, f.path, f.node.data);
            if (!written) return false;
            saved.set(f.path, f.node.data);
            paths.set(f.path, written);
          }
          return true;
        };
        const onChange = (path: string, data: Uint8Array) => { const target = listFiles(tree).find((f: any) => f.path === path); if (target) target.node.data = data; };
        return dialogs.open(kind === "effect" ? "effects" : "params", { tree, archiveName: file.name, initialPath: file.name, onChange, onSave, mode: kind === "lighting" ? "lighting" : "data" });
      }
    }
  }

  openObjectAppearance(objectId: number) {
    return dialogs.open("objectAppearance", { objectId });
  }

  // "Characters and models" on the Track objects tab with the open track, at an object's own BRRES.
  openTrackObjects(objectId: number | null = null) {
    const names: string[] = objectId == null ? [] : this.assets?.resourceNames(objectId) || [];
    const local = this.doc.szs && names.length ? listFiles(this.doc.szs).find((file: any) =>
      names.some((name) => file.path.toLowerCase().endsWith(`${name}.brres`.toLowerCase()))) : null;
    return this.openAssetEditor({ category: "courses", archive: "$open-track", resource: local?.path });
  }

  openSelectedAssetEditor() {
    if (this.geometrySelection?.type === "model") {
      return this.openAssetEditor({ category: "courses", archive: "$open-track", resource: "course_model.brres" });
    }
    const selected = this.doc.primary;
    if (selected?.kind !== "GOBJ") return this.openAssetEditor();
    const names = this.assets?.resourceNames(selected.item.objectId) || [];
    const findResource = (tree: any) => tree && listFiles(tree).find((file: any) => names.some((name: string) => file.path.toLowerCase().endsWith(`${name}.brres`.toLowerCase())));
    const local = findResource(this.doc.szs);
    if (local) return this.openAssetEditor({ category: "courses", archive: "$open-track", resource: local.path });
    const common = findResource(this.assets?.common);
    if (common) return this.openAssetEditor({ category: "objects", archive: this.workspacePath("Race", "Common.szs"), resource: common.path });
    return this.openAssetEditor({ category: "courses" });
  }

  showHome() {
    if (this.intro) this.stopIntro();
    this.homeVisible = true;
    this.bump("ui");
  }

  enterEditor() {
    if (this.isEmpty) return;
    this.homeVisible = false;
    this.bump("ui");
    if (this.hasWindowControls && !this.maximized) void this.windowAction("maximize");
  }

  async closeTrack() {
    if (this.isEmpty || !(await this.confirmDiscard())) return;
    if (this.intro) this.stopIntro();
    this.viewport?.setTool(null);
    this.viewport?.selectGeometry(null);
    this.doc.reset();
    this.diskVersion = null;
    this.clearCupTrackLink();
    this.doc.loaded();
    await this.assets?.setTrack(null);
    this.homeVisible = true;
    this.bump("ui");
  }

  async openPath(path: string, options: { newWindow?: boolean } = {}) {
    try {
      const managed = hasBackend && !options.newWindow && /[\\/]cup-tracks[\\/]/i.test(path) ? await api.cupTrackInfo(path) : null;
      const read = () => api.readPath(managed?.path || path);
      const file = options.newWindow
        ? await this.withBusy(`Opening 3D editor for ${path.split(/[\\/]/).pop()}…`, read)
        : await read();
      await this.loadFile(file, options);
      if (managed && this.doc.filePath === managed.path) {
        this.cupTrackLink = { draft: path, label: managed.label, pending: managed.pending, target: managed.path };
        if (managed.pending) this.cupTrackTimer = setInterval(() => void this.refreshCupTrackTarget().catch(console.warn), 1000);
        this.bump("ui");
      }
    } catch (e: any) {
      toast.error(`Could not open ${path}`, { description: e.message });
      this.settings.recent = this.settings.recent.filter((p) => p !== path);
      this.saveSettings({ recent: this.settings.recent });
      this.bump("settings");
    }
  }

  // Opens an archive (no track editing) in the archive window, optionally straight in one tool.
  async openArchiveWindow(path: string, initialTool?: "params") {
    try {
      const file = await api.readPath(path);
      const bytes = await api.decodeArchiveBytes(file.data, path, this.commonPath || this.partsFolder());
      if (!isU8(bytes)) throw new Error("Not an SZS archive");
      await dialogs.open("archive", { path, name: file.name, tree: parseU8(bytes), compressed: !isU8(file.data), initialTool });
    } catch (e: any) { toast.error(`Could not open ${path}`, { description: e.message }); }
  }

  async loadFile({ path, name, data }: { path: string | null; name: string; data: Uint8Array }, { newWindow = false } = {}) {
    // Archives without a track open in their own window and leave the open track alone.
    const quick = (() => { try { return isYaz0(data) ? yaz0Decompress(data) : isU8(data) ? data : null; } catch { return null; } })();
    // So do models, game text, effects, parameters, music and Riivolution files.
    const loose = !(quick && isU8(quick)) ? looseKind(name, quick || data) : null;
    if (loose) return this.openLooseFile({ path, name, data: quick || data }, loose);
    const archiveOnly = !!quick && isU8(quick) && (() => { const t = parseU8(quick); return !["course.kmp", "course.kcl", "course_model.brres"].some((f) => findFile(t, f)); })();
    if (newWindow && hasBackend && !archiveOnly) {
      await this.withBusy(`Opening 3D editor for ${name}…`, () => api.openEditorWindow(path ? { path } : { name, data }));
      this.addRecent(path);
      return;
    }
    if (!archiveOnly && !(await this.confirmDiscard())) return;
    const d = this.doc;
    // An archive without a track (menus, characters, effects…) opens in the archive window instead.
    let archive: { path: string | null; name: string; tree: any; compressed: boolean } | null = null;
    let replaced = false;
    await this.withBusy(`Opening ${name}…`, async () => {
      try {
        let bytes = data;
        bytes = await api.decodeArchiveBytes(bytes, path, this.commonPath || this.partsFolder());
        const tree = isU8(bytes) ? parseU8(bytes) : null;
        if (tree && !["course.kmp", "course.kcl", "course_model.brres"].some((file) => findFile(tree, file))) {
          archive = { path, name, tree, compressed: !isU8(data) };
          return;
        }
        // Read whole before the open track is let go: a file that cannot be read leaves it as it is.
        const read: any = {};
        if (tree) {
          read.szs = tree;
          read.fileKind = "szs";
          const kmp = findFile(tree, "course.kmp");
          const kcl = findFile(tree, "course.kcl");
          if (kmp) read.kmp = parseKMP(kmp.data);
          else toast.warning("This SZS has no course.kmp: an empty one will be created.");
          if (kcl) read.kcl = parseKCL(kcl.data);
        } else if (String.fromCharCode(...bytes.slice(0, 4)) === "RKMD") {
          read.kmp = parseKMP(bytes);
          read.fileKind = "kmp";
        } else if (/\.kcl$/i.test(name) || bytes.length > 0x3c) {
          read.kcl = parseKCL(bytes);
          read.fileKind = "kcl";
        } else throw new Error("Unknown file format");
        d.reset();
        replaced = true;
        Object.assign(d, read);
        d.filePath = path;
        d.fileName = name;
        this.clearCupTrackLink();
        this.diskVersion = path ? { path, data: data.slice() } : null;
        d.loaded();
        this.enterEditor();
        if (!path || !/[\\/]cup-tracks[\\/]/i.test(path)) this.addRecent(path);
        await this.loadTrackAssets();
        const k = d.kmp;
        if (!startupGhost) toast.success(`Opened ${name}`, { description: `${k.GOBJ.length} objects · ${k.CKPT.reduce((s: number, g: any) => s + g.points.length, 0)} checkpoints${d.kcl ? ` · ${d.kcl.count.toLocaleString()} collision triangles` : ""}` });
      } catch (e: any) {
        console.error(e);
        if (replaced) {
          d.reset();
          d.loaded();
          this.showHome();
        }
        dialogs.alert({ title: "Could not open the file", description: `${name}: ${e.message}` });
      }
    });
    if (archive) {
      this.addRecent(path);
      await dialogs.open("archive", archive);
    }
  }

  async loadTrackAssets(frame = true) {
    const d = this.doc;
    if (!this.assets) return;
    if (!d.szs) { this.assets.setTrack(null); return; }
    this.setHint("Loading 3D models…");
    try {
      const res = await this.assets.setTrack(d.szs);
      this.setHint(res.course ? "" : "This archive has no course_model.brres: showing the collision.");
      if (res.course && frame) this.viewport.frameAll(true);
    } catch (e) {
      console.error(e);
      this.setHint("Could not load the 3D models of this track.");
    }
    this.bump("doc");
  }

  kclBytes() {
    const d = this.doc, k = d.kcl;
    if (!k) return null;
    if (d.kclGeometryChanged || !k.raw) return buildKCL(k.verts, k.flags, { allowEmpty: k.count === 0 });
    return patchKCLFlags(k);
  }

  afterKclSaved(bytes: Uint8Array) {
    const d = this.doc;
    if (d.kclGeometryChanged || !d.kcl.raw) {
      d.kclGeometryChanged = false;
      d.setKCL(parseKCL(bytes), false);
    } else d.kcl.raw = bytes;
    d.kclFlagsChanged = false;
  }

  // Files another program saved in a version the game does not read (BrawlCrate's models of version 8, 9
  // or 10…), brought to the game's before saving. One Ctrl+Z step.
  convertOldVersions() {
    const done = oldVersionFiles(this.doc.szs).filter((file: any) => file.data);
    if (!done.length) return;
    this.doc.change("Convert files for the game", () => { for (const { node, data } of done) node.data = data; }, { structural: false, archivePaths: done.map((file: any) => file.path) });
    toast.info(`${done.map((file: any) => file.name).join(", ")} converted for the game`, { description: "It was saved in a version for other games, which makes Mario Kart Wii crash. Nothing of it was lost.", duration: 9000 });
  }

  // A track with more animations than the game can play at once (made by hand, or by an earlier version of
  // the editor): it shows one of several skeletons moving, or never loads. They are joined before saving.
  // Animations an earlier version wrote wrong are written again, in the objects too.
  async joinTrackMotion() {
    if (!hasBackend || !this.doc.szs) return;
    const done: { node: any; data: Uint8Array }[] = [];
    let joined = false;
    try {
      for (const { node } of listFiles(this.doc.szs)) {
        if (!isBRRES(node.data)) continue;
        const limits = /^(course|vrcorn)(_d)?_model\.brres$/i.test(node.name);
        let model: any;
        try { model = parseBRRES(node.data); } catch { continue; }
        const changes = joinedMotion(model, { limits });
        if (!changes.length) continue;
        joined ||= changes.some((change) => !change.data);
        done.push({ node, data: await this.withBusy("Writing the animations for the game…", () => api.changeBRRESResources(node.data, changes)) });
      }
    } catch (e: any) { console.error(e); toast.warning("Could not join the track's animations", { description: `The game may show only one of them moving. ${e.message}` }); return; }
    if (!done.length) return;
    this.doc.change("Fix animations for the game", () => { for (const { node, data } of done) node.data = data; }, { structural: true });
    this.doc.emit("model");
    await this.assets?.setTrack(this.doc.szs);
    toast.info(joined ? "Animations joined for the game" : "Animations fixed for the game", { description: joined
      ? "The game plays one animation of bones and one of shapes per track, so those of this track were put together: now all of them move."
      : "Some were written by an earlier version in a way the game does not read. They were written again.", duration: 9000 });
  }

  // check: false skips the track check shown before saving (automated tests that save on purpose).
  async save(saveAs = false, { check = true }: { check?: boolean } = {}) {
    const d = this.doc;
    try { await this.refreshCupTrackTarget(); }
    catch (e: any) { toast.error("Could not resolve the cup track's destination", { description: e.message }); return false; }
    let path = d.filePath;
    let kind = d.fileKind;
    if (saveAs || !path || kind === "new" || /\.(wu8|wlz|wbz)$/i.test(path)) {
      const filters = kind === "kmp" ? FILTERS.kmp : kind === "kcl" ? FILTERS.kcl : [...FILTERS.szs, ...FILTERS.kmp, ...FILTERS.kcl];
      const def = d.fileName.replace(/\.(szs|wlz|wbz|wu8|kmp|kcl)$/i, "") + (kind === "kmp" ? ".kmp" : kind === "kcl" ? ".kcl" : ".szs");
      path = await api.chooseSavePath(d.filePath ? d.filePath.replace(/[^\\/]+$/, def) : def, filters, "Save track as");
      if (!path) return false;
      if (!/\.(szs|kmp|kcl)$/i.test(path)) path += ".szs";
      kind = path.match(/\.(szs|kmp|kcl)$/i)[1].toLowerCase();
    }
    // Intro shots the game would play differently (type 6 replay cameras, routes that run past their
    // end…) are rewritten before saving, so the saved intro is the one the preview shows. Undoable.
    if (kind !== "kcl" && introShotIssues(d.kmp).length) {
      let fixed = 0;
      this.editIntro("Fix intro cameras", (k) => { fixed = fixIntroShots(k); });
      toast.info(`${fixed} intro camera${fixed === 1 ? "" : "s"} fixed for the game`, { description: "They were saved so the game plays them as the Cameras tab shows them. Ctrl+Z undoes it.", duration: 9000 });
    }
    if (kind === "szs") { this.convertOldVersions(); await this.joinTrackMotion(); }
    // The track check runs first: errors (and warnings, unless turned off) are shown before saving,
    // with their fixes and "Save anyway".
    this.runValidate();
    if (check && !this.skipSaveCheck && this.issues.some((issue) => issue.level === "error" || (issue.level === "warning" && this.settings.saveCheckWarnings))) {
      if (!(await dialogs.open("saveCheck", {}))) return false;
    }
    if (hasBackend && this.diskVersion && path.replace(/\\/g, "/").toLowerCase() === this.diskVersion.path.replace(/\\/g, "/").toLowerCase()) {
      try {
        const current = await api.exists(path) ? (await api.readPath(path)).data : null;
        if (!current || !sameBytes(current, this.diskVersion.data)) {
          const overwrite = await dialogs.confirm({ title: "This track changed on disk", description: `Another editor window or program changed "${d.fileName}" after this window opened it. Saving here would overwrite those changes.`, confirmLabel: "Overwrite with this version", destructive: true });
          if (!overwrite) return false;
        }
      } catch (e: any) { void dialogs.alert({ title: "Could not check the track on disk", description: e.message }); return false; }
    }
    return this.withBusy("Saving…", async () => {
      try {
        let result: any;
        let written: Uint8Array;
        if (kind === "szs") {
          if (!d.szs) d.szs = newSzsTree();
          const copied = await this.copyLibraryObjects();
          if (copied.length) toast.info(`${copied.length} object file${copied.length > 1 ? "s" : ""} copied from the tracks folder`, { description: copied.slice(0, 6).join(", ") + (copied.length > 6 ? "…" : ""), duration: 9000 });
          setFile(d.szs, "course.kmp", buildKMP(d.kmp));
          const kcl = this.kclBytes();
          if (kcl) { setFile(d.szs, "course.kcl", kcl); this.afterKclSaved(kcl); }
          const missing = ["course_model.brres", "vrcorn_model.brres"].filter((f) => !findFile(d.szs, f));
          written = buildU8(d.szs);
          result = await api.writeFile(path, written, { backup: this.settings.keepBackups, edited: true, compress: "yaz0", history: this.settings.keepVersions ? this.settings.versionsKept : 0 });
          if (missing.length) toast.warning(`The SZS has no ${missing.join(" / ")}`, { description: "The game needs them: add them with File › SZS contents.", duration: 9000 });
        } else if (kind === "kmp") {
          written = buildKMP(d.kmp);
          result = await api.writeFile(path, written, { backup: this.settings.keepBackups, edited: true });
        } else {
          const kcl = this.kclBytes();
          if (!kcl) throw new Error("There is no collision to save");
          written = kcl;
          result = await api.writeFile(path, kcl, { backup: this.settings.keepBackups, edited: true });
          this.afterKclSaved(kcl);
        }
        if (hasBackend) {
          const disk = (await api.readPath(path)).data;
          const actual = kind === "szs" ? (isYaz0(disk) ? yaz0Decompress(disk) : null) : disk;
          if (!actual || !sameBytes(actual, written)) throw new Error(`The saved file could not be verified: ${path}`);
          this.diskVersion = { path, data: disk.slice() };
        }
        d.filePath = hasBackend ? path : null;
        this.collisionChoiceScope();
        d.fileName = path.split(/[\\/]/).pop();
        d.fileKind = kind;
        d.dirty = false;
        if (saveAs) this.clearCupTrackLink();
        this.addRecent(d.filePath);
        this.bump("doc");
        toast.success(`Saved ${d.fileName}`, { description: hasBackend ? `${path}${result?.backup ? " · Original kept as .bak" : ""}` : undefined, duration: 8000 });
        // Laps other than 3: the game is made to race them (see ensureLapSupport).
        const laps = d.kmp.STGI[0]?.laps;
        if (laps !== undefined && laps !== 3) void this.ensureLapSupport(laps).catch((e: any) => console.warn("Laps support", e));
        return true;
      } catch (e: any) {
        console.error(e);
        dialogs.alert({ title: "Save failed", description: e.message });
        return false;
      }
    });
  }

  async exportBytes(defaultName: string, filters: any, bytes: Uint8Array, title: string) {
    const path = await api.chooseSavePath(this.doc.filePath ? this.doc.filePath.replace(/[^\\/]+$/, defaultName) : defaultName, filters, title);
    if (!path) return null;
    await api.writeFile(path, bytes);
    toast.success(`Exported ${path.split(/[\\/]/).pop()}`);
    return path;
  }

  modelSource(partIndex: number, pieceIndex: number): ModelCopySource | null {
    const brres = this.doc.szs && this.assets?.brres(this.doc.szs, "course_model.brres");
    const model = brres && mainModel(brres, "course");
    const part = model?.objects[partIndex], piece = part && polygonPieces(part).pieces[pieceIndex];
    if (!model || !part || !piece) return null;
    return { modelName: model.name, partName: part.name, pieceIndex, triangles: [...piece.triangles] as number[],
      choiceKey: JSON.stringify([this.collisionChoiceScope(), "model", model.name, part.name, pieceIndex]),
      center: piece.min.map((v: number, i: number) => (v + piece.max[i]) / 2),
      size: piece.min.map((v: number, i: number) => piece.max[i] - v) };
  }

  selectedModelTextures() {
    const s = this.geometrySelection;
    if (s?.type !== "model" || !this.doc.szs) return [];
    const brres = this.assets?.brres(this.doc.szs, "course_model.brres");
    const model = brres && mainModel(brres, "course");
    const draw = model?.draws.find((d: any) => d.object === s.partIndex);
    const mat = draw && model.materials[draw.material];
    return [...new Set<string>((mat?.layers || []).map((l: any) => l.texture))].map((name) => brres.textures.get(name)).filter(Boolean) as any[];
  }

  previewSelectedTexture(textureName: string, rgba: Uint8Array | Uint8ClampedArray) {
    return this.viewport?.previewCourseTexture(textureName, rgba) ?? false;
  }

  commitSelectedTexture(textureName: string, rgba: Uint8Array | Uint8ClampedArray) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return false;
    try {
      const next = replaceBRRESTexture(node.data, textureName, rgba);
      this.doc.change(`Paint texture ${textureName}`, () => { node.data = next; }, { structural: false });
      this.doc.emit("model");
      return true;
    } catch (e: any) {
      toast.error("Could not save the texture", { description: e.message });
      return false;
    }
  }

  async replaceSelectedTexture(textureName: string) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    const tex = this.selectedModelTextures().find((t: any) => t.name === textureName);
    if (!node || !tex) return toast.error("Select a track model texture first");
    const file = await api.openFile(FILTERS.textureImage, `Choose a PNG or an animated GIF for ${textureName}`);
    if (!file) return;
    try {
      const result = await this.textureFromImage(node.data, tex, file, "course");
      if (!result) return;
      this.doc.change(`${result.animated ? "Animate" : "Replace"} texture ${textureName}`, () => { node.data = result.data; }, { structural: !!result.animated });
      this.doc.emit("model");
      if (result.animated) await this.assets?.setTrack(this.doc.szs);
      toast.success(`Texture ${textureName} ${result.animated ? "animated" : "replaced"}`, { description: result.animated
        ? `${result.animated} frames, played by the course model's texture-swap animation "course". Save the SZS to keep it.`
        : "The image is stored in course_model.brres. Save the SZS to keep it." });
    } catch (e: any) { toast.error("Could not replace the texture", { description: e.message }); }
  }

  // GOBJ resources can live in the course archive, Common.szs, or the model library.
  // Editing always writes a course-local BRRES, so other tracks keep their appearance.
  objectAppearanceResources(objectId: number) {
    const assets = this.assets;
    if (!assets || !this.doc.szs) return [];
    return (assets.resourceNames(objectId) as string[]).map((name: string) => {
      const file = `${name}.brres`;
      const candidates = [["track", this.doc.szs], ["common", assets.common], ["library", assets.libraryTree]] as const;
      for (const [source, tree] of candidates) {
        if (!tree) continue;
        const found = listFiles(tree).find((f: any) => f.path.toLowerCase() === file.toLowerCase() || f.path.toLowerCase().endsWith(`/${file.toLowerCase()}`));
        if (found) {
          let parsed: any = null;
          try { parsed = parseBRRES(found.node.data); } catch { /* Show the file so it can be replaced. */ }
          return { name, path: source === "track" ? found.path : file, source, data: found.node.data, textures: parsed ? [...parsed.textures.values()] : [], models: parsed?.models.map((m: any) => m.name) || [] };
        }
      }
      return { name, path: file, source: assets.library?.find(name) ? "library-pending" : "missing", data: null, textures: [], models: [] };
    });
  }

  async replaceObjectModel(objectId: number, resourceName: string) {
    const resource = this.objectAppearanceResources(objectId).find((r: any) => r.name === resourceName);
    if (!resource) return toast.error("This object has no known BRRES resource");
    const file = await api.openFile(FILTERS.brres, `Choose ${resourceName}.brres`);
    if (!file) return;
    try {
      if (!isBRRES(file.data)) throw new Error("This is not a BRRES archive");
      const incoming = parseBRRES(file.data);
      const required = resource.models.length ? resource.models : resource.data ? [] : [resourceName];
      const missing = required.filter((name: string) => !incoming.models.some((m: any) => m.name === name));
      if (missing.length) throw new Error(`Missing model(s): ${missing.join(", ")}. Keep the original model names for the game.`);
      this.doc.changeArchiveFile(`Replace ${resourceName} appearance`, resource.path, upgradeBRRES(file.data));
      toast.success(`${resourceName} updated in this track`, { description: "Save the course SZS to keep the change." });
    } catch (e: any) { toast.error("Could not replace the object model", { description: e.message }); }
  }

  async replaceObjectTexture(objectId: number, resourceName: string, textureName: string) {
    const resource = this.objectAppearanceResources(objectId).find((r: any) => r.name === resourceName);
    const tex = resource?.textures.find((t: any) => t.name === textureName);
    if (!resource?.data || !tex) return toast.error("Object texture unavailable");
    const file = await api.openFile(FILTERS.textureImage, `Choose a PNG or an animated GIF for ${textureName}`);
    if (!file) return;
    try {
      const result = await this.textureFromImage(resource.data, tex, file, "object", resourceName);
      if (!result) return;
      this.doc.changeArchiveFile(`${result.animated ? "Animate" : "Replace"} ${resourceName} texture ${textureName}`, resource.path, result.data);
      const notPlayed = result.animated && result.playback !== "plays";
      (notPlayed ? toast.warning : toast.success)(`${textureName} ${result.animated ? "animated" : "updated"} in this track`, { description: !result.animated
        ? "Save the course SZS to keep the change."
        : notPlayed ? `${result.animated} frames are in ${resourceName}.brres, but the game does not play a texture animation on this object: in a race it shows the first frame. Save the course SZS to keep the change.`
        : `${result.animated} frames, played by the texture-swap animation named after its model, as this object's own animations are. Save the course SZS to keep the change.` });
    } catch (e: any) { toast.error("Could not replace the object texture", { description: e.message }); }
  }

  // The frames of an image at a texture's size: one for a PNG (or a still GIF), every frame of an
  // animated GIF with how long each shows (ms).
  async decodeImageFrames(file: { data: Uint8Array; path?: string }, width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas is unavailable");
    const pixels = (source: CanvasImageSource) => { ctx.clearRect(0, 0, width, height); ctx.drawImage(source, 0, 0, width, height); return ctx.getImageData(0, 0, width, height).data; };
    const gif = file.data[0] === 0x47 && file.data[1] === 0x49 && file.data[2] === 0x46;
    const Decoder = (globalThis as any).ImageDecoder;
    if (gif && Decoder) {
      const decoder = new Decoder({ data: file.data, type: "image/gif" });
      try {
        await decoder.tracks.ready;
        const count = decoder.tracks.selectedTrack?.frameCount || 1;
        if (count > 512) throw new Error(`This GIF has ${count} frames; 512 at most`);
        const frames: Uint8ClampedArray[] = [], durations: number[] = [];
        for (let i = 0; i < count; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          frames.push(pixels(image));
          durations.push((image.duration ?? 0) / 1000);
          image.close();
        }
        return { frames, durations };
      } finally { decoder.close(); }
    }
    const bitmap = await createImageBitmap(new Blob([file.data as BlobPart], { type: gif ? "image/gif" : "image/png" }));
    try { return { frames: [pixels(bitmap)], durations: [0] }; } finally { bitmap.close(); }
  }

  // A texture of a BRRES from an image file. An animated GIF asks for its speed, then its first frame
  // takes the texture's place, its other frames become textures "<name>_f1"… and a texture-swap
  // animation (PAT0) shows them in turn on every layer that uses the texture: "course" for the course
  // model, named after each model otherwise (as the game names them). Returns the new BRRES and how
  // many frames it animates (0 for a still image), or null when cancelled.
  // The same for a texture known by name (the texture editors): null when cancelled or not a BRRES texture.
  async animatedTextureFromImage(brres: Uint8Array, textureName: string, file: { data: Uint8Array; path?: string }, kind: TextureTarget, resourceName = "") {
    const tex = parseBRRES(brres).textures.get(textureName);
    if (!tex) throw new Error(`Texture ${textureName} not found`);
    return this.textureFromImage(brres, tex, file, kind, resourceName);
  }

  // How many frames an image file has (1 for a PNG).
  async imageFrameCount(file: { data: Uint8Array }) {
    const gif = file.data[0] === 0x47 && file.data[1] === 0x49 && file.data[2] === 0x46, Decoder = (globalThis as any).ImageDecoder;
    if (!gif || !Decoder) return 1;
    const decoder = new Decoder({ data: file.data, type: "image/gif" });
    try { await decoder.tracks.ready; return decoder.tracks.selectedTrack?.frameCount || 1; } finally { decoder.close(); }
  }

  // A picture larger than the texture it replaces (a new shape's is a plain 8 × 8 square) would be
  // squeezed into it: the texture takes a size close to the picture's instead, a power of two, with
  // its format and mipmaps kept. Null when the picture fits.
  async grownTexture(brres: Uint8Array, name: string, picture: CanvasImageSource, width: number, height: number) {
    const tex = parseBRRES(brres).textures.get(name);
    if (!tex) throw new Error(`Texture ${name} not found`);
    const grown = grownSize(tex.width, tex.height, width, height);
    if (!grown) return null;
    const canvas = document.createElement("canvas");
    canvas.width = grown.width; canvas.height = grown.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(picture, 0, 0, grown.width, grown.height);
    const format = DIRECT_FORMATS.includes(tex.format) ? tex.format : 14;
    const levels = tex.mipmaps > 1 ? maxTextureLevels(grown.width, grown.height) : 1;
    const data = writeTEX0(name, ctx.getImageData(0, 0, grown.width, grown.height).data, grown.width, grown.height, format, levels);
    return { data: await api.changeBRRESResources(brres, [{ folder: "Textures(NW4R)", name, data }]) as Uint8Array, ...grown };
  }

  private async textureFromImage(brres: Uint8Array, tex: any, file: { data: Uint8Array; path?: string }, kind: TextureTarget, resourceName = "") {
    const still = (await this.imageFrameCount(file)) === 1;
    const picture = await createImageBitmap(new Blob([file.data as BlobPart]));
    try {
      // Every frame of an animation takes the texture's size in memory: it grows to 128 at most.
      const fit = still ? 1 : Math.min(1, 128 / Math.max(picture.width, picture.height));
      const grown = await this.grownTexture(brres, tex.name, picture, picture.width * fit, picture.height * fit);
      if (grown) {
        if (still) return { data: grown.data, animated: 0, playback: "plays" };
        brres = grown.data; tex = parseBRRES(brres).textures.get(tex.name);
      }
    } finally { picture.close(); }
    const decoded = await this.decodeImageFrames(file, tex.width, tex.height);
    let { frames, durations } = decoded;
    if (frames.length === 1) return { data: replaceBRRESTexture(brres, tex.name, frames[0]) as Uint8Array, animated: 0, playback: "plays" };
    const format = DIRECT_FORMATS.includes(tex.format) ? tex.format : 5;
    const levels = Math.max(1, tex.mipmaps || 1);
    const parsed = parseBRRES(brres);
    const main = kind === "course" ? mainModel(parsed, "course") : kind === "sky" ? mainModel(parsed, "vrcorn") : null;
    const models = (main ? [main] : parsed.models).filter(Boolean)
      .map((model: any) => ({ model, layers: textureLayers(model, tex.name) })).filter((m: any) => m.layers.length);
    if (!models.length) throw new Error(`No material of the model shows ${tex.name}`);
    // The animations it goes into, and whether the game plays them: the course model's "course" and
    // the sky's "vrcorn" always; an object's named after its model when its code plays texture
    // animations (as its own file in the game has them); another model's own looping animations,
    // which the game plays when it plays them (none: it will not play).
    const looping = [...parsed.pat.values()].filter((p: any) => p.loop && p.frames > 1).map((p: any) => p.name as string);
    const targets = (model: any): string[] => kind === "course" ? ["course"] : kind === "sky" ? ["vrcorn"]
      : kind === "model" && looping.length ? looping : [model.name];
    const playback = kind === "course" ? { status: "plays", animations: ["course"], where: "" }
      : kind === "sky" ? { status: "plays", animations: ["vrcorn"], where: "" }
      : kind === "model" ? { status: looping.length ? "plays" : "none", animations: looping.length ? looping : [...parsed.pat.keys()] as string[], where: "" }
      : objectTextureAnimationPlayback(resourceName, models.map((m: any) => m.model.name));
    const choice = await dialogs.open<any>("animatedTexture", { texture: tex.name, width: tex.width, height: tex.height, frames, durations,
      frameBytes: textureLevelsSize(tex.width, tex.height, format, levels), playback: { ...playback, kind, resource: resourceName } });
    if (!choice) return null;
    if (choice.still) return { data: replaceBRRESTexture(brres, tex.name, frames[0]) as Uint8Array, animated: 0, playback: playback.status };
    // The frames kept in the window (reduced, trimmed, or of another GIF).
    ({ frames, durations } = choice);
    // Frames of an earlier image on this texture are written again or removed.
    const own = { test: (name: string) => name.startsWith(`${tex.name}_f`) && /^\d+(_\d+)?$/.test(name.slice(tex.name.length + 2)) };
    const taken = new Set([...parsed.textures.keys()].filter((name: string) => !own.test(name)));
    const names = frameTextureNames(tex.name, frames.length, taken);
    const changes: { folder: string; name: string; data: Uint8Array | null }[] = [];
    for (let i = 1; i < frames.length; i++) changes.push({ folder: "Textures(NW4R)", name: names[i], data: writeTEX0(names[i], frames[i], tex.width, tex.height, format, levels) });
    for (const name of parsed.textures.keys()) if (own.test(name) && !names.includes(name)) changes.push({ folder: "Textures(NW4R)", name, data: null });
    const timing = frameStarts(durations, choice.speed);
    // Several models may go into one animation: each adds its layers to what the others wrote.
    const written = new Map<string, any>();
    for (const { model, layers } of models) for (const name of targets(model)) {
      written.set(name, patternWithFrames(written.get(name) || parsed.pat.get(name) || null, name, layers, names, timing));
    }
    for (const [name, animation] of written) changes.push({ folder: "AnmTexPat(NW4R)", name, data: writePAT0(animation) });
    const first = replaceBRRESTexture(brres, tex.name, frames[0]) as Uint8Array;
    const data = await this.withBusy(`Writing ${frames.length} frames of ${tex.name}…`, () => api.changeBRRESResources(first, changes)) as Uint8Array;
    return { data, animated: frames.length, playback: playback.status };
  }

  commitObjectTexture(objectId: number, resourceName: string, textureName: string, rgba: Uint8ClampedArray) {
    const resource = this.objectAppearanceResources(objectId).find((r: any) => r.name === resourceName);
    if (!resource?.data) return false;
    try {
      const next = replaceBRRESTexture(resource.data, textureName, rgba);
      this.doc.changeArchiveFile(`Paint ${resourceName} texture ${textureName}`, resource.path, next);
      return true;
    } catch (e: any) {
      toast.error("Could not paint the object texture", { description: e.message });
      return false;
    }
  }

  // Painted textures, applied when the painter's Save is pressed (one undo step per save).
  saveCourseModelBytes(textureName: string, bytes: Uint8Array) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return false;
    const animated = this.texturePatternsChanged(node.data, bytes);
    this.doc.change(`Paint texture ${textureName}`, () => { node.data = bytes; }, { structural: animated });
    this.doc.emit("model");
    // New textures and texture-swap animations (an animated GIF): the 3D view loads the model again.
    if (animated) void this.assets?.setTrack(this.doc.szs);
    return true;
  }

  // Whether a BRRES gained or changed textures (or their size) or texture-swap animations, not only pixels.
  private texturePatternsChanged(before: Uint8Array, after: Uint8Array) {
    try {
      const a = parseBRRES(before), b = parseBRRES(after);
      const key = (p: any) => [...[...p.textures.entries()].map(([name, t]: any) => `${name}:${t.width}x${t.height}`), "|", ...[...p.pat.values()].map((x: any) => `${x.name}:${x.frames}`)].join(",");
      return key(a) !== key(b);
    } catch { return false; }
  }

  saveObjectResourceBytes(objectId: number, resourceName: string, textureName: string, bytes: Uint8Array) {
    const resource = this.objectAppearanceResources(objectId).find((r: any) => r.name === resourceName);
    if (!resource) return false;
    this.doc.changeArchiveFile(`Paint ${resourceName} texture ${textureName}`, resource.path, bytes);
    return true;
  }

  saveSkyBytes(textureName: string, bytes: Uint8Array) {
    const sky = this.skyResource();
    if (!sky) return false;
    const animated = !!sky.data && this.texturePatternsChanged(sky.data, bytes);
    this.doc.changeArchiveFile(`Paint sky texture ${textureName}`, sky.path, bytes);
    if (animated) void this.assets?.setTrack(this.doc.szs);
    return true;
  }

  // ---- Sky (vrcorn_model.brres of the open track) ----------------------------------------------
  skyResource() {
    const found = this.doc.szs && listFiles(this.doc.szs).find((f: any) => /(^|\/)vrcorn_model\.brres$/i.test(f.path));
    if (!found) return null;
    let parsed: any = null;
    try { parsed = parseBRRES(found.node.data); } catch { /* Still listed so it can be replaced. */ }
    return { path: found.path, data: found.node.data as Uint8Array, parsed };
  }

  previewSkyTexture(textureName: string, rgba: Uint8Array | Uint8ClampedArray) {
    return this.viewport?.previewSkyTexture(textureName, rgba) ?? false;
  }

  commitSkyTexture(textureName: string, rgba: Uint8ClampedArray) {
    const sky = this.skyResource();
    if (!sky) return false;
    try {
      this.doc.changeArchiveFile(`Paint sky texture ${textureName}`, sky.path, replaceBRRESTexture(sky.data, textureName, rgba));
      return true;
    } catch (e: any) {
      toast.error("Could not paint the sky texture", { description: e.message });
      return false;
    }
  }

  // A sky from another track or a BRRES made elsewhere. The game draws the model named "vrcorn".
  async replaceSkyModel() {
    if (!this.doc.szs) return toast.error("Open a track archive first");
    const file = await api.openFile(FILTERS.brres, "Choose the sky BRRES (vrcorn_model.brres)");
    if (!file) return;
    try {
      if (!isBRRES(file.data)) throw new Error("This is not a BRRES archive");
      const models = parseBRRES(file.data).models.map((m: any) => m.name);
      if (!models.includes("vrcorn")) throw new Error(`The game needs a model named "vrcorn" (this BRRES has ${models.join(", ") || "no models"}).`);
      this.doc.changeArchiveFile("Replace sky", this.skyResource()?.path || "vrcorn_model.brres", upgradeBRRES(file.data));
      toast.success("Sky replaced", { description: "Save the course SZS to keep it." });
    } catch (e: any) { toast.error("Could not replace the sky", { description: e.message }); }
  }

  // ---- Dolphin ----------------------------------------------------------------------------------
  // Opens the game itself: the extracted game folder when there is one, so edits saved there show.
  async openInDolphin() {
    try {
      if (this.doc.dirty && this.doc.filePath) {
        const save = await dialogs.confirm({ title: "Save before opening the game?", description: `Dolphin reads the files on disk, so unsaved changes to ${this.doc.fileName} will not be there.`, confirmLabel: "Save and open", cancelLabel: "Open without saving" });
        if (save && !await this.save(false)) return;
      }
      let status = await api.dolphinStatus();
      if (!status.exe) {
        const exe = await api.choosePath([{ name: "Dolphin", extensions: ["exe"] }], "Where is Dolphin.exe?");
        if (!exe) return;
        await this.setSetting("dolphinPath", exe);
      }
      status = await api.dolphinStatus();
      if (!status.game) {
        const game = await api.choosePath([{ name: "Wii game", extensions: ["iso", "wbfs", "rvz", "ciso", "gcz", "wia", "dol", "elf"] }], "Choose the game to open in Dolphin");
        if (!game) return;
        await this.setSetting("dolphinGame", game);
      }
      const { game } = await api.launchDolphin();
      toast.success("Opening the game in Dolphin", { description: game });
    } catch (e: any) {
      toast.error("Could not open Dolphin", { description: e.message });
    }
  }

  // ---- Ghost preview: this window shows only the track and the ghost ------------------------------
  // preview: a drive made up to see the open track at a kart's size (startDrivePreview), with what to
  // put back on leaving it; without it, the window shows a ghost file and nothing else.
  ghostView: { ghost: any; drive: any; kart: any; check?: any; lift?: { path: any; y: number }; preview?: any } | null = null;

  // How far up the game's path is moved for the model to stand on the road. The path is the kart's
  // body position, and the model's base is taken 55 below it (ghost-drive.js); how far the body
  // really rides above the road depends on the vehicle (on a Standard Kart the base came out about 18
  // under the road). Measured once per path: the median of the gap on frames on the ground.
  private ghostLift(drive: any) {
    const heights = this.doc.heights;
    if (!drive.recorded || !heights) return 0;
    const gaps: number[] = [], step = Math.max(1, Math.floor(drive.total / 400));
    for (let f = 0; f < drive.total; f += step) {
      const pose = ghostPoseAt(drive, f);
      if (pose.airborne) continue;
      const [x, y, z] = pose.position, road = heights.groundBelow(x, z, y, 120);
      if (road != null && Math.abs(road - y) < 120) gaps.push(road - y);
    }
    if (gaps.length < 20) return 0;
    gaps.sort((a, b) => a - b);
    return Math.max(-60, Math.min(60, gaps[Math.floor(gaps.length / 2)]));
  }
  comparison: { result: any; label: string; places: any[]; index: number; group: THREE.Group } | null = null;

  // From the ghost editor: the track of the ghost's position, in a window of its own.
  // trackPath: the track to see it on, instead of the one of the ghost's position in the game.
  async openGhostPreview(ghost: any, trackPath?: string) {
    try {
      const stem = Object.entries(TRACK_NAMES).find(([, name]) => name === COURSE_NAMES[ghost.track])?.[0];
      const usual = trackPath || (stem && this.workspace() ? this.workspacePath("Race", "Course", `${stem}.szs`) : "");
      const path = usual && await api.exists(usual) ? usual : await api.choosePath(FILTERS.track, `Choose the track of this ghost (${COURSE_NAMES[ghost.track] ?? "unknown"})`);
      if (!path) return;
      const file = await api.writeTemp("ghost.rkg", buildRKG(ghost, { compressed: true }));
      await this.withBusy("Opening the track…", () => api.openEditorWindow({ path, ghost: file }));
    } catch (e: any) { toast.error("Could not open the ghost's preview", { description: e.message }); }
  }

  // Where the ghost drives on the track shown: worked out with Kinoko, or read from the game in
  // Dolphin (see the ghost-path route). Null leaves the approximation.
  private async ghostPathFor(data: Uint8Array) {
    return hasBackend ? await api.ghostPath(data, this.doc.filePath || undefined).catch(() => null) : null;
  }

  // The path read from the game since the preview opened (see GhostReplayDialog): shown at once.
  async reloadGhostPath() {
    const state = this.ghostView;
    if (!state) return;
    const found = await this.ghostPathFor(buildRKG(state.ghost, { compressed: true }));
    if (!found) return;
    attachRecordedPath(state.drive, found.data, found);
    this.bump("ui");
  }

  // Only what a player sees in a race: the game's models whatever the editor is set to show, and none
  // of the shapes that stand for sounds, triggers and other things the game does not draw. A ghost is
  // a Time Trial, and those have no item boxes either. Returns what was hidden, to put it back.
  private showOnlyRaceParts(timeTrial: boolean) {
    const vp = this.viewport, hidden: any[] = [];
    vp.modelMode = "real";
    vp.hideObject = (object: any, name: string) => (timeTrial && (object.objectId === 0x65 || /itembox/i.test(name || "")))
      || !objectShownInRace(object, name, !!this.assets?.objectModel(object.objectId));
    for (const group of [vp.overlayGroup, vp.geometryOverlay, vp.collisionToolOverlay, this.comparison?.group]) if (group?.visible) { group.visible = false; hidden.push(group); }
    const course = this.doc.szs && this.assets?.brres(this.doc.szs, "course_model.brres");
    for (const model of course?.models || []) {
      const parts = hiddenParts(model);
      if (parts.size) vp.courseGroup.traverse((o: any) => { if (o.isMesh && o.visible && o.userData.modelName === model.name && parts.has(o.userData.partIndex)) { o.visible = false; hidden.push(o); } });
    }
    return hidden;
  }

  async enterGhostPreview(data: Uint8Array) {
    const vp = this.viewport;
    if (!vp || !this.doc.kmp) return;
    try {
      const ghost = parseRKG(data), drive = buildGhostDrive(ghost, this.doc.kmp, this.doc.heights);
      const found = await this.ghostPathFor(data);
      if (found) attachRecordedPath(drive, found.data, found);
      await this.loadGhostKart(ghost);
      this.showOnlyRaceParts(true);
      this.showGhostDrive(ghost, drive, ghostTrackCheck(ghost, { fileName: this.doc.fileName, laps: this.doc.kmp.STGI?.[0]?.laps ?? null, routeLength: drive.route.length, trackNames: TRACK_NAMES, courseNames: COURSE_NAMES }));
    } catch (e: any) {
      toast.error("Could not show the ghost", { description: e.message });
    }
  }

  // The track from a kart at its real size, driving the enemy route at about race speed: how wide the
  // road is, how tall a wall or how long a straight is for the player. Esc or Back to editing leaves it,
  // with the view, the layers and the tab as they were.
  async startDrivePreview() {
    const vp = this.viewport;
    if (!vp || !this.doc.kmp || this.ghostView || this.homeVisible) return;
    let ghost: any, drive: any;
    try {
      ghost = previewGhost(this.doc.kmp);
      drive = buildGhostDrive(ghost, this.doc.kmp, this.doc.heights);
    } catch (e: any) {
      toast.error("Could not drive the track", { description: /enemy route/.test(e.message) ? "The kart follows the enemy route (Enemy points): add one around the track first." : e.message });
      return;
    }
    if (this.intro) this.stopIntro();
    this.stopTool();
    const saved = {
      layers: { ...vp.layers }, showLabels: vp.showLabels, hideObject: vp.hideObject,
      displayMode: this.settings.displayMode, hideGrid: this.settings.hideGrid, map2D: this.map2D, tab: this.tab,
      camera: vp.camera.position.clone(), target: vp.controls.target.clone(), fov: vp.camera.fov,
      selection: [...this.doc.selection], hidden: [] as any[],
    };
    if (this.map2D) this.setMap2D(false);
    await this.withBusy("Getting the kart ready…", () => this.loadGhostKart(ghost)).catch(() => {});
    saved.hidden = this.showOnlyRaceParts(false);
    this.showGhostDrive(ghost, drive, null, saved);
  }

  stopDrivePreview() {
    const state = this.ghostView, vp = this.viewport;
    if (!state?.preview || !vp) return;
    const saved = state.preview;
    vp.scene.remove(state.kart);
    // The game's vehicle shares its shapes with the template it was copied from: only a plain one is thrown away.
    if (state.kart.userData.simple) state.kart.traverse((object: any) => { object.geometry?.dispose(); object.material?.dispose?.(); });
    this.ghostView = null;
    Object.assign(vp.layers, saved.layers);
    vp.showLabels = saved.showLabels;
    vp.hideObject = saved.hideObject;
    for (const object of saved.hidden) object.visible = true;
    vp.modelMode = this.settings.modelMode;
    this.settings.displayMode = saved.displayMode;
    this.settings.hideGrid = saved.hideGrid;
    vp.applyDisplayMode();
    this.applyViewSettings();
    vp.grid.visible = vp.layers.GRID !== false;
    vp.clearCache();
    vp.scheduleRebuild();
    vp.controls.enabled = true;
    vp.camera.position.copy(saved.camera);
    vp.controls.target.copy(saved.target);
    vp.camera.lookAt(saved.target);
    vp.setCameraFov(saved.fov);
    vp.controls.update();
    if (saved.map2D) this.setMap2D(true);
    if (saved.selection.length) this.doc.select(saved.selection);
    vp.needsRender = true;
    this.bump("ui"); this.bump("settings"); this.bump("selection");
  }

  // Shows a drive with the vehicle of the assets (loadGhostKart), or a plain one of the same size.
  private showGhostDrive(ghost: any, drive: any, check: any, preview: any = null) {
    const vp = this.viewport;
    // Nothing of the editing shows: only the track and its objects.
    for (const layer of ["KTPT", "ENPT", "ITPT", "CKPT", "POTI", "AREA", "CAME", "JGPT", "CNPT", "MSPT", "KCL", "GRID"]) vp.layers[layer] = false;
    vp.showLabels = false;
    vp.grid.visible = false;
    this.settings.displayMode = "visual";
    this.settings.hideGrid = true;
    vp.applyDisplayMode();
    vp.clearCache();
    vp.scheduleRebuild();
    vp.selectGeometry(null);
    this.doc.clearSelection();
    vp.controls.enabled = false;
    const real = this.assets?.kart;
    const kart = real ? cloneModel(real.template) : simpleKart();
    kart.userData.chrBinding = real?.chr ? bindCHR(real.chr, kart) : null;
    // The vehicle's own size, measured before any effect is added (an effect, even hidden, would
    // count: the flames reach far behind it, and the drift's sparks were placed behind them).
    const body = new THREE.Box3().setFromObject(kart);
    kart.userData.size = body.getSize(new THREE.Vector3());
    kart.userData.boostFlames = this.addBoostFlames(kart, ghost.vehicle >= 18, body);
    kart.userData.driftEffects = this.addDriftEffects(kart, ghost.vehicle >= 18, body);
    vp.scene.add(kart);
    this.homeVisible = false;
    this.ghostView = { ghost, drive, kart, check, ...(preview ? { preview } : {}) };
    this.showGhostFrame(preview ? COUNTDOWN_FRAMES - 30 : 0, "chase");
    this.bump("ui");
  }

  // ---- Comparing with another version of the track --------------------------------------------------
  // data: an .szs as it is on disk. Opens the list of what differs; false if it could not be compared.
  async compareWith(data: Uint8Array, label: string) {
    const raw = await api.decodeArchiveBytes(data, "version.szs", this.commonPath || "");
    const tree = parseU8(raw), kmpFile = findFile(tree, "course.kmp"), kclFile = findFile(tree, "course.kcl");
    if (!kmpFile) throw new Error("That file is not a track: it has no course.kmp");
    const other = { szs: tree, kmp: parseKMP(kmpFile.data), kcl: kclFile ? parseKCL(kclFile.data) : null };
    const result = compareTrack({ szs: this.doc.szs, kmp: this.doc.kmp, kcl: this.doc.kcl }, other, (id: number) => this.objectLabel(id));
    void dialogs.open("trackCompare", { result, label });
    return true;
  }

  // Marks on the track: green added, red removed with a line for what moved, purple around collision.
  showComparison(result: any, label: string, index = 0) {
    this.clearComparison();
    const places = differencePlaces(result), group = new THREE.Group();
    group.name = "comparison";
    const sphere = new THREE.SphereGeometry(170, 12, 8);
    const material = (color: string, opacity = .75) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false });
    const onTop = <T extends THREE.Object3D>(object: T) => { object.renderOrder = 20; return object; };
    for (const place of places) {
      const color = DIFFERENCE_COLOURS[place.state];
      if (place.kind === "collision") {
        const box = new THREE.Box3(new THREE.Vector3(...(place.min as [number, number, number])).subScalar(100), new THREE.Vector3(...(place.max as [number, number, number])).addScalar(100));
        group.add(onTop(new THREE.Box3Helper(box, new THREE.Color(color))));
        continue;
      }
      const mark = onTop(new THREE.Mesh(sphere, material(color)));
      mark.position.set(...(place.pos as [number, number, number]));
      group.add(mark);
      if (place.from) {
        const shape = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...(place.from as [number, number, number])), new THREE.Vector3(...(place.pos as [number, number, number]))]);
        group.add(onTop(new THREE.Line(shape, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }))));
        const before = onTop(new THREE.Mesh(sphere, material(color, .3)));
        before.position.set(...(place.from as [number, number, number]));
        group.add(before);
      }
    }
    this.viewport.scene.add(group);
    this.comparison = { result, label, places, index: 0, group };
    this.goToDifference(index);
  }

  goToDifference(index: number) {
    const state = this.comparison;
    if (!state || !state.places.length) { this.bump("ui"); return; }
    state.index = ((index % state.places.length) + state.places.length) % state.places.length;
    const place = state.places[state.index], vp = this.viewport;
    if (place.key != null) this.doc.select(String(place.key));
    const target = new THREE.Vector3(...(place.pos as [number, number, number]));
    const reach = place.kind === "collision" ? Math.max(2500, Math.hypot(place.max[0] - place.min[0], place.max[2] - place.min[2]) * 1.2) : 2500;
    vp.animateCamera(target, target.clone().add(new THREE.Vector3(reach * .55, reach * .6, reach * .55)));
    vp.needsRender = true;
    this.bump("ui");
  }

  clearComparison() {
    const state = this.comparison;
    if (!state) return;
    this.viewport.scene.remove(state.group);
    state.group.traverse((object: any) => { object.geometry?.dispose(); object.material?.dispose(); });
    this.comparison = null;
    this.viewport.needsRender = true;
    this.bump("ui");
  }

  // The flames of a mushroom, behind the vehicle: one at the middle of a bike, two on a kart.
  private addBoostFlames(kart: THREE.Object3D, isBike: boolean, box: THREE.Box3) {
    const back = Number.isFinite(box.min.z) && box.min.z < 0 ? box.min.z : -90;
    const across = Number.isFinite(box.max.x) && box.max.x > 0 ? box.max.x * .4 : 40;
    const flames = new THREE.Group();
    flames.name = "boost-flames";
    const flame = (radius: number, length: number, color: number) => {
      const shape = new THREE.ConeGeometry(radius, length, 10).rotateX(-Math.PI / 2).translate(0, 0, -length / 2);
      return new THREE.Mesh(shape, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false }));
    };
    for (const x of isBike ? [0] : [-across, across]) {
      const outer = flame(20, 110, 0xff7a18), inner = flame(11, 70, 0xffe08a);
      outer.position.set(x, 45, back + 10);
      inner.position.set(x, 45, back + 10);
      flames.add(outer, inner);
    }
    flames.visible = false;
    kart.add(flames);
    return flames;
  }

  // A drift's effects at the rear wheels (one on a bike): sparks once a mini-turbo is charged, blue,
  // then orange for a super mini-turbo; light smoke while it is still charging. Shown by showGhostFrame
  // from the path's own drift state; they move only with the frame, so a frame always looks the same.
  private addDriftEffects(kart: THREE.Object3D, isBike: boolean, box: THREE.Box3) {
    // At the rear wheels, where they touch the road: a little in from the back of the vehicle.
    const back = Number.isFinite(box.min.z) && box.min.z < 0 ? box.min.z + Math.min(40, (box.max.z - box.min.z) * .12) : -80;
    const side = Number.isFinite(box.max.x) && box.max.x > 0 ? box.max.x * .75 : 60;
    const ground = Number.isFinite(box.min.y) ? box.min.y : 0;
    const group = new THREE.Group();
    group.name = "drift-effects";
    // Full colour, not added to what is behind: on a light road added colour turns white.
    const spark = new THREE.MeshBasicMaterial({ color: 0x2f9dff, transparent: true, opacity: .95, depthWrite: false });
    const glow = new THREE.MeshBasicMaterial({ color: 0x2f9dff, transparent: true, opacity: .7, depthWrite: false });
    const smoke = new THREE.MeshBasicMaterial({ color: 0xd9dde2, transparent: true, opacity: .32, depthWrite: false });
    const sparkShape = new THREE.ConeGeometry(6, 110, 5).rotateX(-Math.PI / 2).translate(0, 0, -55);
    const puffShape = new THREE.SphereGeometry(1, 10, 8);
    const wheels: { sparks: THREE.Mesh[]; puffs: THREE.Mesh[]; glow: THREE.Mesh }[] = [];
    for (const x of isBike ? [0] : [-side, side]) {
      const wheel = new THREE.Group();
      wheel.position.set(x, ground + 8, back);
      const sparks = Array.from({ length: 12 }, () => new THREE.Mesh(sparkShape, spark));
      const puffs = Array.from({ length: 4 }, () => new THREE.Mesh(puffShape, smoke));
      const light = new THREE.Mesh(puffShape, glow);
      light.scale.setScalar(18);
      // Drawn after the smoke, so the smoke never covers them.
      light.renderOrder = 2;
      for (const piece of sparks) piece.renderOrder = 3;
      for (const piece of puffs) piece.renderOrder = 1;
      wheel.add(light, ...sparks, ...puffs);
      group.add(wheel);
      wheels.push({ sparks, puffs, glow: light });
    }
    group.visible = false;
    group.userData = { wheels, spark, glow, side: isBike ? 0 : 1 };
    kart.add(group);
    return group;
  }

  private showDriftEffects(group: THREE.Group, drift: number, airborne: boolean, frame: number) {
    group.visible = drift > 0 && !airborne;
    if (!group.visible) return;
    const { wheels, spark, glow } = group.userData as { wheels: { sparks: THREE.Mesh[]; puffs: THREE.Mesh[]; glow: THREE.Mesh }[]; spark: THREE.MeshBasicMaterial; glow: THREE.MeshBasicMaterial };
    const colour = drift >= 3 ? 0xff7a14 : 0x2f9dff;
    spark.color.setHex(colour);
    glow.color.setHex(colour);
    // A number from 0 to 1 that only depends on the frame and the piece.
    const noise = (n: number) => { const v = Math.sin(n * 12.9898 + frame * 78.233) * 43758.5453; return v - Math.floor(v); };
    wheels.forEach(({ sparks, puffs, glow: light }, w) => {
      const out = wheels.length > 1 ? (w === 0 ? -1 : 1) : 0;
      light.visible = drift >= 2;
      light.scale.setScalar(16 + noise(w * 3 + 40) * 6);
      light.position.set(0, 10, 0);
      sparks.forEach((piece, i) => {
        piece.visible = drift >= 2;
        const length = .4 + noise(w * 31 + i) * .9;
        piece.scale.set(1, 1, length);
        // Backwards and a little up, out from the wheel (pointing down they went into the road).
        piece.rotation.set(.12 + noise(w * 17 + i + 5) * .5, out * .35 + (noise(w * 7 + i + 9) - .5) * 1.1, 0, "YXZ");
        piece.position.set(0, 8, 0);
      });
      puffs.forEach((piece, i) => {
        // Each puff grows and drifts back over 16 frames, one after another.
        const age = ((frame + i * 4) % 16) / 16;
        piece.visible = drift >= 1;
        // Lighter and smaller once the sparks show, so they stay in sight.
        piece.scale.setScalar((drift >= 2 ? 6 : 8) + age * (drift >= 2 ? 14 : 22));
        piece.position.set(out * age * 18, 6 + age * 14, -age * 90);
        (piece.material as THREE.MeshBasicMaterial).opacity = drift >= 2 ? .14 : .32;
      });
    });
  }

  // The ghost's own character on its own vehicle, or the usual kart if that archive is not there.
  private async loadGhostKart(ghost: any) {
    const race = this.commonPath?.replace(/[\\/][^\\/]+$/, "") || this.settings.partsFolder?.replace(/[\\/][^\\/]+$/, "");
    const file = kartArchiveName(ghost.vehicle, ghost.character);
    if (!race || !hasBackend || !this.assets) return;
    const read = async (p: string) => api.decodeArchiveBytes((await api.readPath(p)).data, p, this.commonPath || "");
    if (file) await this.assets.loadKart(read, race, file, true, { vehicle: ghost.vehicle, character: ghost.character });
    if (!this.assets.kart) await this.assets.loadKart(read, race, "mdf_kart-mr.szs", true);
  }

  showGhostFrame(frame: number, view: string) {
    const state = this.ghostView, vp = this.viewport;
    if (!state || !vp) return;
    const pose = ghostPoseAt(state.drive, frame);
    const { kart } = state;
    // From the driver's seat the kart itself would be in the way.
    kart.visible = view !== "driver";
    if (state.lift?.path !== state.drive.recorded) state.lift = { path: state.drive.recorded, y: this.ghostLift(state.drive) };
    kart.rotation.set(...(pose.rotation as [number, number, number]), "YXZ");
    // It turns about its middle, not about the point between its wheels.
    const middle = new THREE.Vector3(0, 70, 0);
    kart.position.set(...(pose.position as [number, number, number])).add(middle).sub(middle.clone().applyEuler(kart.rotation));
    kart.position.y += state.lift?.y || 0;
    // On the ground the model stands on the road. The path is the game's body position, which sinks on
    // its suspension (landings, bumps): in the game the wheels stay on the road, here they are part of
    // the model and would go under it, with the driver.
    if (!pose.airborne && this.doc.heights) {
      // The road it sank into: the highest driveable surface up to 120 above the model's base.
      const road = this.doc.heights.groundBelow(kart.position.x, kart.position.z, kart.position.y, 120);
      if (Number.isFinite(road) && road > kart.position.y) kart.position.y = road;
    }
    const flames = kart.userData.boostFlames;
    if (flames) {
      flames.visible = pose.boost > 0;
      // They flicker from frame to frame, in a way that depends only on the frame.
      flames.scale.set(pose.boost, pose.boost, pose.boost * (.8 + .35 * Math.abs(Math.sin(frame * 1.7))));
    }
    if (kart.userData.driftEffects) this.showDriftEffects(kart.userData.driftEffects, pose.drift || 0, !!pose.airborne, frame);
    const binding = kart.userData.chrBinding;
    if (binding) applyCHRFrame(binding, binding.loop ? frame % binding.frames : Math.min(frame, binding.frames));
    const camera = ghostCamera(pose, view);
    vp.camera.position.set(...camera.position);
    vp.controls.target.set(...camera.target);
    vp.camera.lookAt(...camera.target);
    vp.setCameraFov(camera.fov);
    vp.needsRender = true;
  }

  // ---- Primitive models ---------------------------------------------------------------------------
  // Beta. tris: flat triangles with their base on y = 0, centred on the origin (buildPrimitive).
  // `editable`: the shape's settings are kept in the archive (PRIMITIVE_STORE_PATH) so that it can be
  // changed later with editPrimitive; its collision then follows the model when it is moved.
  primitiveStore() {
    return readPrimitiveStore(this.doc.szs ? findFile(this.doc.szs, PRIMITIVE_STORE_PATH)?.data : null);
  }

  // Every polygon of the street-creator road a course-model polygon belongs to: a click takes the
  // whole road, so that it moves with its collision (Alt: only that polygon).
  streetPartsOf(modelName: string, partIndex: number): number[] | null {
    const brres = this.doc.szs && this.assets?.brres(this.doc.szs, "course_model.brres");
    const model = brres?.models?.find((m: any) => m.name === modelName), part = model?.objects[partIndex];
    const entry = part ? primitiveOfPart(this.primitiveStore(), modelName, part.name) : null;
    if (!entry || !isStreet(entry)) return null;
    const indices = model.objects.flatMap((o: any, i: number) => entry.parts.includes(o.name) ? [i] : []);
    return indices.length ? indices : null;
  }

  // The editable primitive a course-model polygon belongs to.
  primitiveOfPart(partIndex: number) {
    const brres = this.doc.szs && this.assets?.brres(this.doc.szs, "course_model.brres");
    const model = brres && mainModel(brres, "course"), part = model?.objects[partIndex];
    return part ? primitiveOfPart(this.primitiveStore(), model.name, part.name) : null;
  }

  // Imports the shape into the course model standing on `point`: the new model and its polygons.
  private async primitiveModel(data: Uint8Array, tris: number[][], color: string, point: number[]) {
    const path = await api.writeTemp("primitive.obj", new TextEncoder().encode(primitiveOBJ(tris, color)));
    try {
      const before = parseBRRES(data);
      let next = (await api.import3DModel(data, path, point, "")).data as Uint8Array;
      const parsed = parseBRRES(next);
      const model = parsed.models.find((m: any) => m.name === "course") || parsed.models[0];
      const prior = before.models.find((m: any) => m.name === model.name);
      const oldNames = new Set(prior?.objects.map((o: any) => o.name));
      const indices: number[] = model.objects.flatMap((o: any, i: number) => oldNames.has(o.name) ? [] : [i]);
      if (!indices.length) throw new Error("The shape was not found in the model after importing it");
      next = this.restPartOnPoint(next, model.name, indices, point);
      const parts: string[] = indices.map((i) => model.objects[i].name);
      const box = partsBox(next, model.name, parts);
      if (!box) throw new Error("The shape has no faces in the model");
      return { data: next, model: model.name as string, parts, partIndex: indices[0], matrix: placementMatrix(tris, box) };
    } finally {
      api.removeTemp(path).catch(() => {});
    }
  }

  async addPrimitive(tris: number[][], color: string, collisionType: number | null, options: { editable?: boolean; spec?: any } = {}) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return toast.error("Open a track with course_model.brres first");
    const point = await this.pickPoint("Click on the track where the shape goes · Esc for the centre of the view");
    const target = point || this.viewport?.viewCenterPoint() || [0, 0, 0];
    try {
      await this.withBusy("Adding the shape…", async () => {
        const made = await this.primitiveModel(node.data, tris, color, target);
        const collision = collisionType === null ? null
          : editTriangles(this.doc.kcl, [], placedTriangles(tris, made.matrix), makeFlag(collisionType, 0, 0));
        if (collision && collision.flags.length > KCL_MAX_TRIANGLES) throw new Error(`The collision would have more than ${KCL_MAX_TRIANGLES} triangles`);
        const store = this.primitiveStore();
        if (options.editable) store.primitives.push({ id: nextPrimitiveId(store), rev: PRIMITIVE_REVISION, model: made.model, parts: made.parts, spec: primitiveSpec(options.spec), color, collision: collisionType, matrix: made.matrix });
        const nextKCL = collision && parseKCL(buildKCL(collision.verts, collision.flags));
        this.viewport?.selectGeometry(null);
        this.doc.change(options.editable ? "Add editable primitive model" : "Add primitive model", () => {
          node.data = made.data;
          if (nextKCL) this.doc.setKCL(nextKCL, true);
          if (options.editable) this.writePrimitiveStore(store);
        }, { structural: true, archivePaths: options.editable ? [PRIMITIVE_STORE_PATH] : [] });
        this.doc.emit("model");
        await this.assets?.setTrack(this.doc.szs);
        this.viewport?.selectModelPiece(made.partIndex, 0);
        this.bump("doc");
      });
      toast.success(collisionType === null ? "Shape added" : "Shape added with its collision", {
        description: options.editable ? "Select it and press Edit this primitive… in the Inspector to change it. Ctrl+Z takes it away." : "Ctrl+Z takes it away. Save the SZS to keep it.",
      });
    } catch (e: any) {
      toast.error("Could not add the shape", { description: e.message });
    }
  }

  // ---- Imported 3D models: the polygons each import became (import-store.js) ---------------------
  importStore() {
    return readImportStore(this.doc.szs ? findFile(this.doc.szs, IMPORT_STORE_PATH)?.data : null);
  }
  private writeImportStore(store: any) {
    const bytes = writeImportStore(store);
    if (bytes) setFilePath(this.doc.szs, IMPORT_STORE_PATH, bytes);
    else if (findFile(this.doc.szs, IMPORT_STORE_PATH)) deleteFilePath(this.doc.szs, IMPORT_STORE_PATH);
  }
  // The imported model a polygon of the track model belongs to, with the indices of all its polygons.
  importedModelOf(modelName: string, partIndex: number) {
    const brres = this.doc.szs && this.assets?.brres(this.doc.szs, "course_model.brres");
    const model = brres?.models?.find((m: any) => m.name === modelName), part = model?.objects[partIndex];
    const entry = part ? importOfPart(this.importStore(), modelName, part.name) : null;
    return entry ? { entry, parts: importPartIndices(entry, model) } : null;
  }

  // After an edit that reshapes the track model (before and after: the whole file), asks whether the
  // collision under what changed should take the same shape. Returns null when the person goes back to
  // the edit, otherwise the new collision (null: leave it) and a note for the message.
  async askCollisionToo(before: Uint8Array, after: Uint8Array): Promise<{ kcl: any; note: string } | null> {
    const old = this.doc.kcl;
    if (!old?.count) return { kcl: null, note: "This track has no collision to move." };
    const next = followModelChange(old, modelTriangles(readSculptModel(before)), modelTriangles(readSculptModel(after)), { maxTriangles: KCL_MAX_TRIANGLES });
    if (!next) return { kcl: null, note: "" };
    const answer = await dialogs.choose({
      title: "Move the collision too?",
      description: `${next.moved.toLocaleString()} collision triangle${next.moved === 1 ? " is" : "s are"} on the part of the model you changed. Karts drive on the collision, not on the model: if it stays where it is, they drive on the old shape.${next.added ? ` To follow the new shape, large triangles are split (${next.added.toLocaleString()} more in all).` : ""}`,
      confirmLabel: "Move the collision too", otherLabel: "Only the model",
    });
    if (!answer) return null;
    if (answer === "other") return { kcl: null, note: "Its collision was left as it was." };
    // Built before anything changes: a collision that cannot be made leaves the track as it was.
    return { kcl: parseKCL(buildKCL(next.verts, next.flags)), note: `${next.moved.toLocaleString()} collision triangles moved with it. Ctrl+Z undoes both.` };
  }
  // Writes the track model, and the collision that goes with it, in one Ctrl+Z step. points: what stands
  // on the reshaped ground (starts, routes, objects, areas, respawns...) goes up and down with it, in
  // the same step. Returns how many of those points moved.
  applyTrackModel(label: string, data: Uint8Array, kcl: any = null, { points = false } = {}) {
    const before = points && this.doc.szs ? findFile(this.doc.szs, "course_model.brres")?.data : null;
    // Measured before anything changes: a model that cannot be read leaves the track as it was.
    const movement = before ? modelMovement(modelTriangles(readSculptModel(before)), modelTriangles(readSculptModel(data))) : null;
    let lifted = 0;
    this.doc.change(label, () => {
      setFilePath(this.doc.szs, "course_model.brres", data);
      if (kcl) this.doc.setKCL(kcl, true);
      if (movement) lifted = Object.values(liftTrackPoints(this.doc.kmp, movement) as Record<string, number>).reduce((sum, n) => sum + n, 0);
    }, { structural: !!movement, archivePaths: ["course_model.brres"] });
    return lifted;
  }

  // Scales pieces of the track model about the middle of their base, in one Ctrl+Z step. collision:
  // the course collision found under them is scaled the same way (that of editable primitives
  // follows them anyway). Returns how many collision triangles were scaled, or null if nothing was.
  async scaleModelPieces(pieces: any[], factor: number, { collision = true, label = "Scale track model" } = {}) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node || !pieces.length || !(factor > 0) || Math.abs(factor - 1) < 1e-6) return null;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const piece of pieces) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], piece.min[a]); max[a] = Math.max(max[a], piece.max[a]); }
    const move = { center: [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2], translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [factor, factor, factor] };
    const store = this.primitiveStore();
    const plain = pieces.filter((piece: any) => !primitiveOfPart(store, piece.modelName, piece.mesh?.userData?.modelPart?.name));
    const tris = collision && plain.length ? this.collisionOfSelectedModelParts(plain) : [];
    const data = await this.transformedModelPieces(node.data, pieces, move);
    this.doc.beginEdit();
    node.data = data;
    const whole = [...new Map(pieces.map((piece: any) => [`${piece.modelName}:${piece.partIndex}`, { modelName: piece.modelName, partName: piece.mesh?.userData?.modelPart?.name }])).values()].filter((p) => p.partName);
    this.movePrimitiveCollision(whole, move);
    if (tris.length) this.doc.setKCL(this.movedCollision(tris, move), true);
    this.doc.endEdit(label);
    this.doc.emit("model");
    await this.assets?.setTrack(this.doc.szs);
    this.bump("doc");
    return tris.length;
  }

  // The course collision under the parts a gizmo drag is about to write, found where the file still
  // has them. Not for editable primitives, whose collision
  // follows them, nor for selections too large to look through quickly.
  private collisionBeforeMove() {
    if (!this.doc.kcl?.count || !this.viewport) return [];
    const store = this.primitiveStore();
    const pieces = this.viewport.modelSelections().filter((piece: any) => !primitiveOfPart(store, piece.modelName, piece.mesh?.userData?.modelPart?.name));
    if (!pieces.length || pieces.reduce((sum: number, piece: any) => sum + piece.vertexIndices.length, 0) > 150000) return [];
    return this.collisionOfSelectedModelParts(pieces);
  }

  // The track model with these pieces moved ({ center, translation, rotation, scale }). A promise only
  // when a skeleton first needs a bone to be moved by, which the conversion tools add.
  private transformedModelPieces(data: Uint8Array, pieces: any[], move: any): Uint8Array | Promise<Uint8Array> {
    const models = new Map<string, Map<number, Set<number>>>();
    for (const piece of pieces) {
      const parts = models.get(piece.modelName) || new Map<number, Set<number>>(), indices = parts.get(piece.partIndex) || new Set<number>();
      for (const index of piece.positionIndices) indices.add(index);
      parts.set(piece.partIndex, indices);
      models.set(piece.modelName, parts);
    }
    const pending = [...models];
    const step = (): Uint8Array | Promise<Uint8Array> => {
      while (pending.length) {
        const [name, parts] = pending[0], result: any = moveModelParts(data, name, parts, move);
        if (result.parents) return api.addParentBones(data, name, result.parents).then((next: Uint8Array) => { data = next; return step(); });
        data = result.data;
        pending.shift();
      }
      return data;
    };
    return step();
  }

  // The course collision with these triangles moved as moveModelParts moves a model.
  private movedCollision(tris: number[], { center, translation = [0, 0, 0], rotation = [0, 0, 0, 1], scale = [1, 1, 1] }: any) {
    const kcl = this.doc.kcl, verts = kcl.verts.slice(), p = new THREE.Vector3();
    const matrix = new THREE.Matrix4().makeTranslation(center[0] + translation[0], center[1] + translation[1], center[2] + translation[2])
      .multiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion(...rotation)))
      .multiply(new THREE.Matrix4().makeScale(scale[0], scale[1], scale[2]))
      .multiply(new THREE.Matrix4().makeTranslation(-center[0], -center[1], -center[2]));
    const mirrored = matrix.determinant() < 0;
    for (const tri of tris) {
      const corners = [0, 1, 2].map((k) => p.fromArray(verts, tri * 9 + k * 3).applyMatrix4(matrix).toArray());
      // A mirror turns the triangle's face round: its corners go the other way.
      (mirrored ? [corners[0], corners[2], corners[1]] : corners).forEach((corner, k) => verts.set(corner, tri * 9 + k * 3));
    }
    return parseKCL(buildKCL(verts, kcl.flags));
  }

  private writePrimitiveStore(store: any) {
    const bytes = writePrimitiveStore(store);
    if (bytes) setFilePath(this.doc.szs, PRIMITIVE_STORE_PATH, bytes);
    else if (findFile(this.doc.szs, PRIMITIVE_STORE_PATH)) deleteFilePath(this.doc.szs, PRIMITIVE_STORE_PATH);
  }

  // Replaces an editable primitive with the same shape built from new settings, where its model stands
  // now; its old collision goes and the new one comes, in one Undo step.
  async editPrimitive(id: number, tris: number[][], color: string, collisionType: number | null, spec: any) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    const store = this.primitiveStore(), entry = store.primitives.find((p: any) => p.id === id);
    if (!node || !entry) return toast.error("This primitive is no longer in the track");
    try {
      await this.withBusy("Changing the shape…", async () => {
        const box = partsBox(node.data, entry.model, entry.parts);
        if (!box) throw new Error("Its model was deleted from the track");
        let data = node.data;
        for (const part of entry.parts) data = clearBRRESPolygon(data, entry.model, part);
        const made = await this.primitiveModel(data, tris, color, standPoint(box));
        const old = matchTriangles(this.doc.kcl, entryCollision(entry));
        const add = collisionType === null ? [] : placedTriangles(tris, made.matrix);
        const collision = old.length || add.length ? editTriangles(this.doc.kcl, old, add, makeFlag(collisionType ?? 0, 0, 0)) : null;
        if (collision && collision.flags.length > KCL_MAX_TRIANGLES) throw new Error(`The collision would have more than ${KCL_MAX_TRIANGLES} triangles`);
        Object.assign(entry, { rev: PRIMITIVE_REVISION, model: made.model, parts: made.parts, spec: primitiveSpec(spec), color, collision: collisionType, matrix: made.matrix });
        const nextKCL = collision && parseKCL(buildKCL(collision.verts, collision.flags));
        this.viewport?.selectGeometry(null);
        this.doc.change(`Edit ${primitiveName(entry)}`, () => {
          node.data = made.data;
          if (nextKCL) this.doc.setKCL(nextKCL, true);
          this.writePrimitiveStore(store);
        }, { structural: true, archivePaths: [PRIMITIVE_STORE_PATH] });
        this.doc.emit("model");
        await this.assets?.setTrack(this.doc.szs);
        this.viewport?.selectModelPiece(made.partIndex, 0);
        this.bump("doc");
      });
      toast.success(`${primitiveName(entry)} changed`, { description: "Ctrl+Z brings back the shape it had." });
    } catch (e: any) {
      toast.error("Could not change the shape", { description: e.message });
    }
  }

  // Moving the whole model of editable primitives moves their collision the same way, in the move's
  // own history step (the primitives file is added to what it restores).
  private movePrimitiveCollision(moved: { modelName: string; partName: string }[], move: any) {
    if (!this.doc.szs || !this.doc.pending) return;
    const store = this.primitiveStore();
    const entries = store.primitives.filter((p: any) => moved.some((m) => m.modelName === p.model && p.parts.includes(m.partName)));
    if (!entries.length) return;
    let kcl = this.doc.kcl;
    for (const entry of entries) {
      const before = entryCollision(entry);
      entry.matrix = composeMove(entry.matrix, move);
      if (!before.length || !kcl) continue;
      const pairs = matchTrianglePairs(kcl, before);
      if (!pairs.length) continue;
      const next = moveTriangles(kcl, pairs, entryCollision(entry));
      kcl = parseKCL(buildKCL(next.verts, next.flags));
    }
    // A road's objects (item boxes, lamps' effects…) go with it; weather stays where it is.
    const m = moveMatrix(move);
    for (const entry of entries) for (const kept of entry.objects || []) {
      if (kept.fixed) continue;
      const object = this.doc.kmp.GOBJ.find((o: any) => o.objectId === kept.objectId && Math.hypot(o.pos[0] - kept.pos[0], o.pos[1] - kept.pos[1], o.pos[2] - kept.pos[2]) < 10);
      kept.pos = applyMatrix(m, kept.pos);
      if (!object) continue;
      object.pos = [...kept.pos];
      object.rot = [object.rot?.[0] || 0, turnedYaw(m, object.rot?.[1] || 0), object.rot?.[2] || 0];
    }
    this.doc.pending.archiveFiles = [{ path: PRIMITIVE_STORE_PATH, data: findFile(this.doc.szs, PRIMITIVE_STORE_PATH)?.data ?? null }];
    this.writePrimitiveStore(store);
    if (kcl && kcl !== this.doc.kcl) this.doc.setKCL(kcl, true);
  }

  // ---- Minimap (map_model.brres of the open track) ---------------------------------------------
  minimapResource() {
    const found = this.doc.szs && listFiles(this.doc.szs).find((f: any) => /(^|\/)map_model\.brres$/i.test(f.path));
    return found ? { path: found.path, data: found.node.data as Uint8Array } : null;
  }

  saveMinimapBytes(label: string, bytes: Uint8Array) {
    if (!this.doc.szs) return false;
    this.doc.changeArchiveFile(label, this.minimapResource()?.path || "map_model.brres", bytes);
    return true;
  }

  // A minimap from another track or made elsewhere. The game draws the model named "map".
  async replaceMinimap() {
    if (!this.doc.szs) return toast.error("Open a track archive first");
    const file = await api.openFile(FILTERS.brres, "Choose the minimap BRRES (map_model.brres)");
    if (!file) return;
    try {
      if (!isBRRES(file.data)) throw new Error("This is not a BRRES archive");
      const models = parseBRRES(file.data).models.map((m: any) => m.name);
      if (!models.includes("map")) throw new Error(`The game needs a model named "map" (this BRRES has ${models.join(", ") || "no models"}).`);
      this.saveMinimapBytes("Replace minimap", upgradeBRRES(file.data));
      toast.success("Minimap replaced", { description: "Save the course SZS to keep it." });
    } catch (e: any) { toast.error("Could not replace the minimap", { description: e.message }); }
  }

  async copySelectedModel() {
    const s = this.geometrySelection;
    if (s?.type !== "model") return false;
    const source = this.modelSource(s.partIndex, s.pieceIndex);
    if (!source) return false;
    const copy = await this.prepareModelCopy(source, "Copy");
    if (!copy) return true;
    this.modelClipboard = copy;
    this.lastClipboard = "model";
    toast.success(`Copied ${s.name}`, { duration: 1500 });
    this.bump("ui");
    return true;
  }

  async copyElements() {
    const entries = await this.prepareObjectCopies(this.ops.copySelection(), "Copy");
    if (!entries) return false;
    if (!entries.length) { toast.warning("Select something to copy"); return false; }
    this.kmpClipboard = entries;
    this.lastClipboard = "kmp";
    toast.success(`Copied ${entries.length} element${entries.length > 1 ? "s" : ""}`, { duration: 1500 });
    this.bump("ui");
    return true;
  }

  private collisionChoiceScope() {
    const path = this.doc.filePath?.replace(/\\/g, "/").toLowerCase();
    const scope = path || this.collisionChoiceTrack || `unsaved:${crypto.randomUUID()}`;
    if (this.collisionChoiceTrack && scope !== this.collisionChoiceTrack) {
      const migrated: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(this.settings.collisionCopyChoices || {})) {
        try { const parts = JSON.parse(key); if (parts[0] === this.collisionChoiceTrack) { parts[0] = scope; migrated[JSON.stringify(parts)] = value; } } catch {}
      }
      if (Object.keys(migrated).length) {
        this.settings.collisionCopyChoices = { ...this.settings.collisionCopyChoices, ...migrated };
        this.saveSettings({ collisionCopyChoices: migrated });
      }
    }
    this.collisionChoiceTrack = scope;
    return scope;
  }

  resetCollisionCopyChoices() {
    this.setSetting("collisionCopyChoices", {});
    toast.success("Collision copy choices reset", { description: "Copy and Duplicate will ask again for each object or model part." });
  }

  private async chooseCollisionCopy(key: string, label: string, count: number, action: string, model: boolean) {
    if (!count) return false; // no collision under it: nothing to ask
    if (hasBackend) {
      await this.flushSettings();
      try { this.settings.collisionCopyChoices = (await api.getSettings()).collisionCopyChoices || {}; } catch {}
    }
    const remembered = this.settings.collisionCopyChoices?.[key];
    if (typeof remembered === "boolean") return remembered;
    const answer = await dialogs.open<{ include: boolean; remember: boolean }>("copyCollision", {
      label, count, action, scope: model ? "this model part in this track" : "this object type in this track",
    });
    if (!answer) return null;
    if (answer.remember) {
      this.settings.collisionCopyChoices = { ...this.settings.collisionCopyChoices, [key]: answer.include };
      this.saveSettings({ collisionCopyChoices: { [key]: answer.include } });
      this.bump("settings");
    }
    return answer.include;
  }

  private async prepareModelCopy(source: ModelCopySource, action: string): Promise<ModelCopySource | null> {
    const archive = this.doc.szs, kcl = this.doc.kcl, node = archive && findFile(archive, "course_model.brres");
    if (!node) return null;
    const bytes = node.data;
    let piece: any = null;
    this.viewport?.courseGroup?.traverse((mesh: any) => {
      if (!piece && mesh.isMesh && mesh.userData.modelName === source.modelName && mesh.userData.modelPart?.name === source.partName)
        piece = this.viewport?.modelPieceSelection(mesh, source.triangles[0]);
    });
    const collision = snapshotCollision(kcl, piece ? this.collisionOfSelectedModelParts([piece]) : []);
    const include = await this.chooseCollisionCopy(source.choiceKey, `${source.partName} ${source.pieceIndex + 1}`, collision.tris.length, action, true);
    if (include === null) return null;
    if (this.doc.szs !== archive || node.data !== bytes || this.doc.kcl !== kcl) { toast.info("The track changed. Select the model again."); return null; }
    return { ...source, data: bytes.slice(), ...(include ? { collision } : {}) };
  }

  private async prepareObjectCopies(entries: any[], action: string) {
    const archive = this.doc.szs, kcl = this.doc.kcl, kmp = this.doc.kmp, groups = new Map<number, any[]>();
    for (const entry of entries.filter((e) => e.kind === "GOBJ")) {
      if (!groups.has(entry.item.objectId)) groups.set(entry.item.objectId, []);
      groups.get(entry.item.objectId)!.push({ entry, collision: snapshotCollision(kcl, this.collisionOfObjects([entry.item])) });
    }
    for (const [id, group] of groups) {
      const key = JSON.stringify([this.collisionChoiceScope(), "object", id]);
      const label = `${this.objectLabel(id)}${group.length > 1 ? ` (${group.length} objects)` : ""}`;
      const include = await this.chooseCollisionCopy(key, label, group.reduce((n, item) => n + item.collision.tris.length, 0), action, false);
      if (include === null) return null;
      if (include) for (const item of group) item.entry.collision = item.collision;
    }
    if (this.doc.szs !== archive || this.doc.kcl !== kcl || this.doc.kmp !== kmp) { toast.info("The track changed. Select the objects again."); return null; }
    return entries;
  }

  private pasteCopiesWithCollision(entries: any[], delta: number[], label: string) {
    const collision = appendCopiedCollision(this.doc.kcl, entries.map((entry) => entry.collision), delta);
    if (collision !== this.doc.kcl) buildKCL(collision.verts, collision.flags);
    return this.ops.pasteCopies(entries, delta, label, collision !== this.doc.kcl ? () => this.doc.setKCL(collision, true) : null);
  }

  // Pastes the copied elements under the mouse on the 2D map, or around the point the 3D view
  // orbits. Heights follow the ground between the two places.
  pasteElements() {
    const entries = this.kmpClipboard;
    if (!entries?.length) return toast.warning("Copy something first (Ctrl+C)");
    const center = copiesCenter(entries);
    if (!center) return;
    let target: number[] | null;
    if (this.map2D) {
      const v = this.map2DView, at = this.map2DPointer ?? [v.cx, v.cz];
      target = [at[0], 0, at[1]];
    } else target = this.viewport?.viewCenterPoint() ?? null;
    if (!target?.every(Number.isFinite)) target = [center[0], 0, center[2]];
    const delta = [target[0] - center[0], 0, target[2] - center[2]];
    // Pasting on top of the originals would look like nothing happened.
    const minimum = this.map2D ? 24 / this.map2DView.scale : (this.settings.iconSize || 150) * 2;
    if (Math.hypot(delta[0], delta[2]) < minimum) { delta[0] += minimum * 2; delta[2] += minimum * 2; }
    const h = this.doc.heights;
    if (h) {
      const from = h.heightAt(center[0], center[2], center[1]), to = h.heightAt(center[0] + delta[0], center[2] + delta[2], center[1]);
      if (from !== null && to !== null) delta[1] = to - from;
    }
    let n = 0;
    try { n = this.pasteCopiesWithCollision(entries, delta, "Paste"); }
    catch (error: any) { return toast.error("Could not paste", { description: error.message }); }
    if (n) toast(`Pasted ${n} element${n > 1 ? "s" : ""}`, { duration: 1500 });
  }

  async addModelFromPart(partIndex: number, pieceIndex = 0) {
    const source = this.modelSource(partIndex, pieceIndex);
    if (source) await this.pasteModel(source, true);
  }

  // Mario's kart for start positions, from the game folder next to Common.szs (Race/Kart).
  loadKartModel(force = false) {
    const race = this.commonPath?.replace(/[\\/][^\\/]+$/, "") || this.settings.partsFolder?.replace(/[\\/][^\\/]+$/, "");
    if (!race || !hasBackend) return Promise.resolve();
    return this.assets?.loadKart(async (p: string) => api.decodeArchiveBytes((await api.readPath(p)).data, p, this.commonPath || ""), race, 'mdf_kart-mr.szs', force).then(() => this.bump("doc"));
  }

  // ---- Workspace: the extracted game's "files" folder ---------------------------------------------
  // Everything else is found inside it: Race/Common.szs (objects), Race/Course (tracks and model
  // parts), Scene/UI (game text and menu screens) and sound (music and sound effects).
  riivolutionWorkspace: any = null;
  async readRiivolutionWorkspace(path: string) {
    const file = await api.readPath(path);
    return findRiivolutionWorkspace(path, new TextDecoder().decode(file.data), {
      exists: api.exists, listDir: api.listDir, join: winPath, parse: parseRiivolution, externalPath,
    });
  }
  workspace() {
    if (this.settings.workspace) return this.settings.workspace;
    // Older settings: the folder above Race/Common.szs.
    return this.commonPath ? this.commonPath.replace(/[\\/][^\\/]+[\\/][^\\/]+$/, "") : "";
  }
  workspacePath(...parts: string[]) {
    if (this.riivolutionWorkspace) return resolveRiivolutionPath(this.riivolutionWorkspace, parts, winPath);
    const root = this.workspace();
    return root ? winPath(root, ...parts) : "";
  }
  workspaceInfo: { common: boolean; tracks: number; ui: boolean; music: number; soundArchive: boolean } | null = null;

  // The laps patch as Riivolution pieces (lap-patch.js), for a game folder without rel/StaticR.rel
  // to change: its .bin files beside the workspace, which "Generate from this workspace" puts in a mod.
  lapPatchFolder() {
    const root = this.riivolutionWorkspace?.sdRoot || this.workspace();
    return root ? winPath(root, "..", "editor-patches", "laps") : "";
  }
  // The pieces' files (the same in every region), with the places of `parts` (the PAL ones by default).
  async writeLapPatchFiles(parts: any[] = LAP_PATCH_PARTS) {
    const folder = this.lapPatchFolder();
    if (!folder) throw new Error("Choose the game folder first (Settings › Game files)");
    for (const f of lapPatchFiles()) await api.writeFile(winPath(folder, f.name), f.bytes);
    return parts.map((p: any) => ({ ...p, path: winPath(folder, p.name) }));
  }
  // The pieces for the game folder's own StaticR.rel, of whatever region it is: { region, parts }.
  async workspaceLapParts() {
    const path = this.workspacePath("rel", "StaticR.rel");
    if (!path) return null;
    try { return lapPatchParts(new Uint8Array((await api.readPath(path)).data)); } catch { return null; }
  }
  async lapPatchFilesReady() {
    const folder = this.lapPatchFolder();
    if (!folder) return false;
    return (await Promise.all(lapPatchFiles().map((f: any) => api.exists(winPath(folder, f.name))))).every(Boolean);
  }
  // A mod engine of the workspace that races each track's laps by itself: Pulsar (its
  // LoadCustomLapCount sets the race's laps from the KMP's STGI) or LE-CODE (which reads the STGI lap
  // counter, as Wiimm's KMP guide says). Found by its files: Pulsar's .pul binaries (Binaries/*.pul,
  // or .pul files named in the Riivolution XML), LE-CODE's lecode-*.bin.
  async lapModEngine(): Promise<"pulsar" | "lecode" | ""> {
    const text = this.settings.riivolutionXml ? await api.readPath(this.settings.riivolutionXml).then((f: any) => new TextDecoder().decode(f.data)).catch(() => "") : "";
    if (/\.pul\b/i.test(text)) return "pulsar";
    if (/lecode|le-code/i.test(text)) return "lecode";
    const roots = [this.riivolutionWorkspace?.sdRoot, this.workspace(), this.workspace() && winPath(this.workspace(), "..")].filter(Boolean) as string[];
    for (const root of roots) {
      const pul: string[] = await api.listDir(winPath(root, "Binaries"), ["pul"]).catch(() => []);
      if (pul.length) return "pulsar";
      for (const folder of [root, winPath(root, "rel")]) {
        const bins: string[] = await api.listDir(folder, ["bin"]).catch(() => []);
        if (bins.some((name) => /(^|[\\/])lecode-[^\\/]*\.bin$/i.test(name))) return "lecode";
      }
    }
    return "";
  }

  // A track with laps other than 3 is raced with them, without asking: nothing to do under Pulsar or
  // LE-CODE, which read them; the game folder's StaticR.rel is patched (a .bak copy of it kept) when it
  // is the original; without a StaticR.rel, the patch's pieces for Riivolution are written once (and
  // the person is told, as they then go through a Riivolution mod). Returns what it found or did.
  private lapSupportChecked = "";
  async ensureLapSupport(laps: number, { tell = true } = {}): Promise<"engine" | "patched" | "pieces" | "pieces-ready" | "unknown" | "none" | "skip"> {
    if (!hasBackend || laps === 3 || !this.workspace()) return "skip";
    if (await this.lapModEngine()) return "engine";
    const state = await this.workspaceLapPatchState();
    if (state === "patched") return "patched";
    if (state === "original") {
      const path = this.workspacePath("rel", "StaticR.rel");
      const data = new Uint8Array((await api.readPath(path)).data);
      await api.writeFile(path, setLapPatch(data, true), { backup: true, edited: true });
      return "patched";
    }
    if (state === "missing") {
      if (await this.lapPatchFilesReady()) return "pieces-ready";
      await this.writeLapPatchFiles();
      if (tell && this.lapSupportChecked !== "pieces") toast.warning("The laps come with a patch for Riivolution", { description: "This game folder has no rel/StaticR.rel to change: the editor wrote the laps patch (getlapcount.bin, coursemap.bin), pieces of code that Riivolution writes into the game's StaticR.rel. Generate from this workspace in the Riivolution creator puts them in the mod, for Mario Kart Wii PAL only.", duration: 12000 });
      this.lapSupportChecked = "pieces";
      return "pieces";
    }
    return "unknown";
  }

  // Whether the game folder's own StaticR.rel carries the laps patch.
  async workspaceLapPatchState() {
    const path = this.workspacePath("rel", "StaticR.rel");
    if (!path) return "missing";
    try { return lapPatchState(new Uint8Array((await api.readPath(path)).data)); } catch { return "missing"; }
  }

  async refreshWorkspaceInfo() {
    const root = this.workspace();
    if (!root || !hasBackend) { this.workspaceInfo = null; this.bump("settings"); return; }
    const count = (path: string, ext: string[]) => path ? api.listDir(path, ext).then((l: string[]) => l.length).catch(() => 0) : Promise.resolve(0);
    const [common, tracks, ui, music, soundArchive] = await Promise.all([
      api.exists(this.workspacePath("Race", "Common.szs")), count(this.workspacePath("Race", "Course"), ["szs"]),
      count(this.workspacePath("Scene", "UI"), ["szs"]).then((n: number) => n > 0), count(this.workspacePath("sound", "strm"), ["brstm"]),
      api.exists(this.workspacePath("sound", "revo_kart.brsar")),
    ]);
    this.workspaceInfo = { common, tracks, ui, music, soundArchive };
    this.bump("settings");
  }

  async useWorkspaceCommon(path: string) {
    if (!path || !(await api.exists(path))) return;
    if (this.assets?.common && this.commonPath?.toLowerCase() === path.toLowerCase()) return;
    if (this.assets?.common && this.commonPath && !(await dialogs.confirm({
      title: "Common.szs found in this workspace",
      description: "A different Common.szs is already loaded. Use the one from this workspace for object names and shared models?",
      confirmLabel: "Use workspace Common.szs",
      cancelLabel: "Keep current Common.szs",
    }))) return;
    if (!(await this.loadCommonFrom(path, true))) toast.error("Could not load the workspace Common.szs", { description: path });
  }

  // Sets the game folder and loads what the editor uses from it. Accepts the "files" folder
  // itself or a folder that contains it (e.g. the root of an extracted disc).
  async setWorkspace(path: string) {
    const root = await findWorkspaceRoot(path, { exists: api.exists, listDir: api.listDir, join: winPath });
    if (!root) {
      toast.error("No Mario Kart Wii files found", { description: "Choose a Riivolution XML to locate the mod files instead.", action: { label: "Open XML…", onClick: () => void this.chooseRiivolutionWorkspace() } });
      return false;
    }
    if (root === this.settings.workspace && !this.riivolutionWorkspace) {
      await this.useWorkspaceCommon(winPath(root, "Race", "Common.szs"));
      await this.refreshWorkspaceInfo();
      return true;
    }
    this.riivolutionWorkspace = null;
    this.workspaceInfo = null;
    this.trackFiles = null;
    this.setSettings({ workspace: root, riivolutionXml: "", partsFolder: "" });
    localStorage.setItem("mkwii-ui-folder", winPath(root, "Scene", "UI"));
    await this.useWorkspaceCommon(winPath(root, "Race", "Common.szs"));
    this.loadLibrary();
    await this.refreshWorkspaceInfo();
    const info = this.workspaceInfo;
    toast.success("Workspace set", { description: info ? `${info.tracks} tracks · ${info.music} music streams${this.assets?.common ? " · Common.szs loaded" : ""}${info.ui ? " · menus and game text" : ""}` : root });
    return true;
  }

  async chooseWorkspace() {
    const path = await api.chooseFolder("Choose the extracted game's files folder (with Race, Scene and sound)", this.workspace());
    if (path) await this.setWorkspace(path);
  }

  async chooseRiivolutionWorkspace() {
    const file = await api.openFile([{ name: "Riivolution XML", extensions: ["xml"] }], "Choose the Riivolution XML for the mod files");
    if (!file?.path) return;
    try {
      const workspace = await findRiivolutionWorkspace(file.path, new TextDecoder().decode(file.data), {
        exists: api.exists, listDir: api.listDir, join: winPath, parse: parseRiivolution, externalPath,
      });
      if (!workspace) throw new Error("The XML does not point to available Mario Kart Wii resources under its SD root.");
      this.riivolutionWorkspace = workspace;
      this.workspaceInfo = null;
      this.trackFiles = null;
      this.setSettings({ workspace: workspace.sdRoot, riivolutionXml: file.path, partsFolder: "" });
      const ui = this.workspacePath("Scene", "UI");
      if (ui) localStorage.setItem("mkwii-ui-folder", ui);
      const common = this.workspacePath("Race", "Common.szs");
      await this.useWorkspaceCommon(common);
      this.loadLibrary();
      await this.refreshWorkspaceInfo();
      toast.success("Riivolution workspace set", { description: file.path });
    } catch (error: any) { toast.error("Could not use this Riivolution XML", { description: error.message }); }
  }

  // Folder with the game's track archives used by the model part browser: the chosen one,
  // otherwise Race/Course of the workspace, otherwise the open track's folder.
  partsFolder() {
    if (this.settings.partsFolder) return this.settings.partsFolder;
    if (this.settings.workspace) return this.workspacePath("Race", "Course");
    if (this.commonPath) return this.commonPath.replace(/[\\/][^\\/]+$/, "") + "\\Course";
    return this.doc.filePath?.replace(/[\\/][^\\/]+$/, "") || "";
  }

  async choosePartsFolder() {
    const path = await api.chooseFolder("Choose the folder with the track .szs files (e.g. files\\Race\\Course)", this.partsFolder());
    if (path) { this.setSetting("partsFolder", path); this.trackFiles = null; void this.loadLibrary(); }
    return path;
  }

  // Listing filenames is cheap. Keep the picker current even while the model archive index
  // is still processing a large mod (which can have thousands of tracks).
  async refreshTrackFiles() {
    if (this.trackRefreshBusy || !hasBackend) return;
    const folder = this.partsFolder();
    if (!folder) { if (this.trackFiles) { this.trackFiles = null; this.bump("settings"); } return; }
    this.trackRefreshBusy = true;
    try {
      const files: string[] = await api.listDir(folder, ["szs", "wlz", "wbz", "wu8"]);
      if (this.partsFolder() !== folder) return;
      const previous = this.trackFiles;
      const changed = previous?.folder !== folder || previous.files.length !== files.length || previous.files.some((file, i) => file !== files[i]);
      if (changed) this.trackFiles = { folder, files };
      const infoChanged = !!this.workspaceInfo && folder === this.workspacePath("Race", "Course") && this.workspaceInfo.tracks !== files.length;
      if (infoChanged)
        this.workspaceInfo = { ...this.workspaceInfo, tracks: files.length };
      if (changed || infoChanged) this.bump("settings", "doc");
    } catch {
      if (this.partsFolder() === folder && this.trackFiles?.folder === folder) { this.trackFiles = null; this.bump("settings"); }
    } finally { this.trackRefreshBusy = false; }
  }

  // Indexes the object models of every track in the tracks folder, so objects whose model is
  // neither in this track nor in Common.szs (for example custom objects of modded tracks) are shown,
  // and their files are copied into this track when it is saved.
  async loadLibrary() {
    const folder = this.partsFolder();
    if (!folder || !hasBackend || !this.assets) { this.library = null; this.trackFiles = null; this.assets?.setLibrary(null); this.bump("settings"); return; }
    if (this.library?.folder !== folder) this.assets.setLibrary(null);
    this.library = { folder, tracks: 0, models: 0, loading: true };
    this.bump("settings");
    await this.refreshTrackFiles();
    try {
      const index = await api.archiveIndex(folder);
      this.trackArchives = [...index.archives]
        .sort((a: any, b: any) => Number(/_d\.(szs|wlz|wbz|wu8)$/i.test(a.name)) - Number(/_d\.(szs|wlz|wbz|wu8)$/i.test(b.name)))
        .map((a: any) => ({ archive: `${folder}\\${a.name}`, name: a.name, label: trackLabel(a.name), files: new Set<string>(a.files.map((p: string) => p.toLowerCase())) }));
      const byName = new Map<string, any>();
      const SKIP = /^(course_model|vrcorn_model|map_model|course|course_d)$/i;
      // Single-player archives first, so the _d copies are used only for models found nowhere else.
      const archives = [...index.archives].sort((a: any, b: any) => Number(/_d\.(szs|wlz|wbz|wu8)$/i.test(a.name)) - Number(/_d\.(szs|wlz|wbz|wu8)$/i.test(b.name)));
      for (const archive of archives) {
        for (const path of archive.files) {
          const m = path.match(/^([^/]+)\.brres$/i);
          if (!m || SKIP.test(m[1]) || byName.has(m[1].toLowerCase())) continue;
          const stem = m[1].toLowerCase();
          const files = archive.files.filter((p: string) => {
            const parts = p.toLowerCase().split("/");
            return parts.length === 1 ? parts[0].replace(/\.[^.]+$/, "") === stem : parts.slice(0, -1).includes(stem);
          });
          byName.set(stem, { stem: m[1], archive: `${folder}\\${archive.name}`, archiveName: archive.name, label: trackLabel(archive.name), files });
        }
      }
      if (this.partsFolder() !== folder) return;
      this.assets.setLibrary({
        find: (name: string) => byName.get(name.toLowerCase()) || null,
        fetch: (entry: any) => Promise.all(entry.files.map(async (path: string) => ({ path, data: await api.readArchiveFile(entry.archive, path) }))),
      });
      this.library = { folder, tracks: index.archives.length, models: byName.size, loading: false };
      await this.refreshTrackFiles();
      this.viewport?.clearCache();
    } catch (e: any) {
      if (this.partsFolder() !== folder) return;
      this.library = { folder, tracks: 0, models: 0, loading: false, error: e.message };
      this.assets.setLibrary(null);
    }
    this.bump("settings", "doc");
  }

  // Before saving: copies into the SZS the files of placed objects whose model comes from another
  // track of the tracks folder, so the game finds them too.
  async copyLibraryObjects() {
    const d = this.doc, assets = this.assets, lib = assets?.library;
    if (!lib || !d.szs) return [] as string[];
    const copied: string[] = [];
    for (const id of new Set<number>(d.kmp.GOBJ.map((o: any) => o.objectId))) {
      const names: string[] = assets.resourceNames(id);
      if (names.some((n) => findFile(d.szs, `${n}.brres`) || (assets.common && findFile(assets.common, `${n}.brres`)))) continue;
      const entry = names.map((n) => lib.find(n)).find(Boolean);
      if (!entry) continue;
      for (const f of await assets.loadFromLibrary(entry)) {
        if (findFile(d.szs, f.path)) continue;
        setFilePath(d.szs, f.path, f.data);
        copied.push(`${f.path} (${entry.label})`);
      }
    }
    return copied;
  }

  // ---- Track switcher (tracks folder) ---------------------------------------------------
  currentTrackFile() {
    const t = this.trackFiles, path = this.doc.filePath;
    if (!t || !path) return null;
    const dir = path.replace(/[\\/][^\\/]+$/, "").toLowerCase(), name = path.split(/[\\/]/).pop()!;
    return dir === t.folder.replace(/[\\/]+$/, "").toLowerCase() && t.files.includes(name) ? name : null;
  }

  async switchTrack(file: string) {
    const t = this.trackFiles;
    if (!t || file === this.currentTrackFile()) return;
    await this.openPath(`${t.folder}\\${file}`, { newWindow: true });
  }

  // Previous / next track of the folder, staying among single-player or multiplayer (_d) archives.
  async adjacentTrack(direction: number) {
    const t = this.trackFiles;
    if (!t?.files.length) return;
    const current = this.currentTrackFile();
    const multi = !!current && /_d\.(szs|wlz|wbz|wu8)$/i.test(current);
    const list = t.files.filter((f) => /_d\.(szs|wlz|wbz|wu8)$/i.test(f) === multi);
    if (!list.length) return;
    const index = current ? list.indexOf(current) : -1;
    await this.switchTrack(list[(index + direction + list.length) % list.length]);
  }

  openModelParts() {
    if (!this.doc.szs || !findFile(this.doc.szs, "course_model.brres")) return toast.error("Open a track with course_model.brres first");
    if (!hasBackend) return toast.error("Adding game model parts requires the desktop app and ABMatt");
    dialogs.open("modelParts");
  }

  openGameObjects() {
    if (!this.doc.szs) return toast.error("Open a track archive (.szs) first");
    dialogs.open("gameObjects");
  }

  // Places an object taken from another track: its settings and model files come with it.
  placeGameObject(o: { objectId: number; settings?: number[]; scale?: number[]; presence?: number; files?: { path: string; data: Uint8Array }[] }) {
    this.startPlacing("GOBJ", o);
  }

  // A placeable object with the user's own 3D model: the model becomes the resource of an existing
  // object type in this track (the game keeps that type's behaviour), then the object is placed.
  async createObjectFromModel(objectId: number, path: string, animation = "") {
    const resource = (this.assets?.resourceNames(objectId) as string[] | undefined)?.[0];
    if (!resource || !this.doc.szs) { toast.error("This object type has no model resource"); return false; }
    try {
      const { data, warnings } = await this.withBusy("Converting 3D model…", () => api.convertModelBRRES(path, animation, resource));
      if (warnings.length) toast.warning("The model was changed to fit the game", { description: warnings.join("\n"), duration: 15000 });
      if (!parseBRRES(data).models.some((m: any) => m.name === resource)) throw new Error(`The converted model is not named ${resource}`);
      const existing = listFiles(this.doc.szs).find((f: any) => f.path.toLowerCase() === `${resource}.brres`.toLowerCase() || f.path.toLowerCase().endsWith(`/${resource}.brres`.toLowerCase()));
      this.doc.changeArchiveFile(`Model of ${this.objectLabel(objectId)} from ${path.split(/[\\/]/).pop()}`, existing?.path || `${resource}.brres`, data);
      this.placeGameObject({ objectId });
      toast.success(`${this.objectLabel(objectId)} now uses your model`, { description: "Click on the track to place it (Shift+click for several). Save the SZS to keep it." });
      return true;
    } catch (e: any) {
      toast.error("Could not create the object", { description: e.message });
      return false;
    }
  }

  // Adds one polygon (or one connected piece of it) from any game BRRES to course_model.brres.
  async addGamePart(source: Uint8Array, opts: { model: string; part: string; piece: number[] | null; placement: "view" | "original" | "click"; tag: string; label: string;
    collision?: { tris: number[]; verts: Float32Array; flags: Uint16Array; box: { min: number[]; max: number[] } } | null }) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) { toast.error("This track has no course_model.brres"); return false; }
    let clicked: number[] | null = null;
    if (opts.placement === "click") {
      clicked = await this.pickPoint(`Click on the track where ${opts.label} goes · Esc to cancel`);
      if (!clicked) return false;
    }
    try {
      await this.withBusy(`Adding ${opts.label}…`, async () => {
        const before = parseBRRES(node.data), prior = mainModel(before, "course");
        const target = clicked || (opts.placement === "view" ? this.viewport?.viewCenterPoint() || [0, 0, 0] : null);
        let next = await api.importModelPart(node.data, source, { model: opts.model, part: opts.part, piece: opts.piece, target, tag: opts.tag });
        const model = parseBRRES(next).models.find((m: any) => m.name === prior?.name);
        const oldNames = new Set(prior?.objects.map((o: any) => o.name));
        const partIndex = model?.objects.findIndex((o: any) => !oldNames.has(o.name)) ?? -1;
        if (partIndex < 0) throw new Error("The added model part was not found");
        if (clicked) next = this.restPartOnPoint(next, model.name, partIndex, clicked);
        // Collision copied with the part: moved by the same offset as the model (box centre to box centre).
        let kcl: any = null;
        if (opts.collision?.tris.length) {
          const placed = parseBRRES(next).models.find((m: any) => m.name === prior?.name).objects[partIndex];
          const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
          for (let i = 0; i < placed.posed.length; i++) { const a = i % 3; lo[a] = Math.min(lo[a], placed.posed[i]); hi[a] = Math.max(hi[a], placed.posed[i]); }
          const { box, tris, verts, flags } = opts.collision;
          const delta = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2 - (box.min[a] + box.max[a]) / 2);
          const old = this.doc.kcl, oldCount = old?.count || 0;
          const newVerts = new Float32Array((oldCount + tris.length) * 9), newFlags = new Uint16Array(oldCount + tris.length);
          if (old) { newVerts.set(old.verts.subarray(0, oldCount * 9)); newFlags.set(old.flags.subarray(0, oldCount)); }
          tris.forEach((t, i) => {
            for (let k = 0; k < 9; k++) newVerts[(oldCount + i) * 9 + k] = verts[t * 9 + k] + delta[k % 3];
            newFlags[oldCount + i] = flags[t];
          });
          kcl = { ...(old || {}), verts: newVerts, flags: newFlags, count: oldCount + tris.length, valid: null };
        }
        this.viewport?.selectGeometry(null);
        this.doc.change(`Add model part ${opts.label}`, () => { node.data = next; if (kcl) this.doc.setKCL(kcl, true); }, { structural: true });
        this.doc.emit("model");
        await this.assets?.setTrack(this.doc.szs);
        this.viewport?.selectModelPiece(partIndex, 0);
        this.bump("doc");
      });
      toast.success(`${opts.label} added`, { description: `${opts.collision?.tris.length ? `${opts.collision.tris.length} collision triangles came with it. ` : ""}It is selected under Track model. Move, rotate or scale it, then save the SZS.` });
      return true;
    } catch (e: any) {
      toast.error("Could not add the model part", { description: e.message });
      return false;
    }
  }

  async importTrackModel() {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return toast.error("Open a track with course_model.brres first");
    const picked = await api.openFile(FILTERS.importModel, "Choose a 3D model");
    if (!picked) return;
    if (!picked.path) return toast.error("Choose a model file in the desktop app so its materials can be loaded");
    return this.importTrackModelPath(picked.path);
  }

  // 3D models dropped on the window: ask (unless turned off), copy them with the files dropped
  // alongside (textures, .bin, .mtl) to a temporary folder, then import each model.
  async importDroppedModels(files: { name: string; data: Uint8Array }[], point: number[] | null = null) {
    const models = files.filter((f) => MODEL_FILE.test(f.name));
    if (!this.doc.szs || !findFile(this.doc.szs, "course_model.brres")) return toast.error("Open a track with course_model.brres first", { description: "Dropped 3D models are added to the track model." });
    if (!hasBackend) return toast.error("Importing 3D models requires the desktop app");
    if (this.settings.confirmModelDrop) {
      const answer = await dialogs.open<{ dontAsk: boolean }>("importDrop", { names: models.map((m) => m.name), extra: files.length - models.length });
      if (!answer) return;
      if (answer.dontAsk) this.setSetting("confirmModelDrop", false);
    }
    let paths: Record<string, string>;
    try { paths = await this.withBusy("Reading dropped files…", () => api.stageFiles(files)); }
    catch (e: any) { return toast.error("Could not read the dropped files", { description: e.message }); }
    for (const m of models) await this.importTrackModelPath(paths[m.name], point);
  }

  // ---- Track model animations (CHR0 in course_model.brres) -------------------------------
  courseAnimations() {
    const brres = this.doc.szs && this.assets?.brres(this.doc.szs, "course_model.brres");
    return brres ? [...brres.chr.values()] : [];
  }

  selectAnimation(name: string | null) {
    this.selectedAnimation = name;
    if (name) { this.selectedLook = null; this.viewport?.selectGeometry(null); this.doc.clearSelection(); }
    this.bump("ui");
  }

  selectLook(id: string | null) {
    this.selectedLook = id;
    if (id) { this.selectedAnimation = null; this.viewport?.selectGeometry(null); this.doc.clearSelection(); }
    this.bump("ui");
  }

  // Shows one frame (pauses playback so the frame stays on screen).
  showAnimationFrame(frame: number) {
    if (this.settings.animations) this.setSetting("animations", false);
    this.viewport?.setAnimationFrame(frame);
    this.bump("ui");
  }

  setAnimationLoop(name: string, loop: boolean) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return;
    try {
      const next = setCHR0Loop(node.data, name, loop);
      this.doc.change(`${loop ? "Loop" : "Play once"} animation ${name}`, () => { node.data = next; }, { structural: false });
      this.doc.emit("model");
    } catch (e: any) { toast.error("Could not change the animation", { description: e.message }); }
  }

  // The keyframes of the track model's animations (bones, texture movement, colours, swaps, visibility).
  async editTrackAnimations(initial?: { kind: string; name: string }) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return toast.warning("Open a track with course_model.brres to edit its animations.");
    const next = await dialogs.open("animationEditor", { brres: node.data, title: "course_model.brres", initial }) as Uint8Array | null;
    if (!next) return;
    this.doc.change("Edit animations", () => { node.data = next; }, { structural: true });
    this.doc.emit("model");
    await this.assets?.setTrack(this.doc.szs);
    toast.success("Animations changed", { description: "Save the SZS to keep the change." });
  }

  // The vertices (positions and texture coordinates) of a track model part, value by value.
  async editTrackVertices(modelName: string, partIndex: number) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    const part = node && parseBRRES(node.data).models.find((m: any) => m.name === modelName)?.objects[partIndex];
    if (!node || !part) return toast.warning("Select a part of the track model first.");
    const next = await dialogs.open("vertexEditor", { brres: node.data, modelName, partName: part.name }) as Uint8Array | null;
    if (!next) return;
    const answer = await this.askCollisionToo(node.data, next).catch((e: any) => { toast.error("Could not move the collision", { description: e.message }); return { kcl: null, note: "" }; });
    // Cancelled: the vertices were confirmed in their own window, so only the collision stays.
    this.applyTrackModel(`Edit vertices of ${part.name}`, next, answer?.kcl);
    await this.assets?.setTrack(this.doc.szs);
  }

  // Places one of the game's ambient sound emitters (river, waterfall, sea, audience…) at a point;
  // it gets its own route, as every sound emitter needs one.
  // Any other sound of the game is placed through one of them: the emitter's sound in revo_kart.brsar
  // is pointed at the chosen one (for every track that has this emitter).
  async addAmbientSound(point: number[]) {
    const chosen = await dialogs.open("ambientSound", {}) as number | { objectId: number; sound: number; name: string } | null;
    if (chosen == null) return;
    const objectId = typeof chosen === "number" ? chosen : chosen.objectId;
    if (typeof chosen === "object") {
      try { await this.redirectAmbientSound(objectId, chosen.sound); }
      catch (e: any) { return toast.error("Could not change the emitter's sound", { description: e.message }); }
    }
    this.ops.add("GOBJ", point, { objectId });
    toast.success("Sound added", { description: `${typeof chosen === "object" ? `The ${ambientSoundOf(objectId)?.label.toLowerCase()} emitter now plays ${chosen.name} (revo_kart.brsar was saved, with a .bak copy of the original). ` : ""}Its route is selected with it in Routes: stretch it along the place the sound comes from. Save the SZS to keep it.` });
  }

  // The track slot's own sound group (beginner_course.szs → GRP_GP_N_BEGINNER), loaded with it.
  trackSoundGroup(archive: any): string | null { return trackSoundGroup(archive, this.doc.fileName || this.doc.filePath || ""); }

  // Points an ambient emitter's sound at another sound of revo_kart.brsar and saves the file (keeping a
  // .bak of the original the first time). Returns the new archive bytes.
  async redirectAmbientSound(objectId: number, soundIndex: number): Promise<Uint8Array> {
    const ambient = ambientSoundOf(objectId), path = this.workspacePath("sound", "revo_kart.brsar");
    if (!ambient || !path) throw new Error("Choose the game folder first (Settings › Game files)");
    const file = await api.readPath(path), archive = parseBRSAR(await api.decodeArchiveBytes(file.data, file.path));
    const index = archive.sounds.findIndex((s: any) => s.name === ambient.sound);
    if (index < 0) throw new Error(`${ambient.sound} was not found in revo_kart.brsar`);
    const problem = raceSoundProblem(archive, soundIndex, [this.trackSoundGroup(archive)].filter(Boolean));
    if (problem) throw new Error(problem);
    const next = redirectSound(archive.data, index, soundIndex);
    await api.writeFile(path, next, { backup: true, edited: true });
    return next;
  }

  // Gives an ambient emitter its own sound back, from the .bak copy of revo_kart.brsar.
  async restoreAmbientSound(objectId: number): Promise<Uint8Array> {
    const ambient = ambientSoundOf(objectId), path = this.workspacePath("sound", "revo_kart.brsar");
    if (!ambient || !path) throw new Error("Choose the game folder first (Settings › Game files)");
    if (!(await api.exists(path + ".bak"))) throw new Error("There is no .bak copy of revo_kart.brsar to take its sound from");
    const read = async (p: string) => parseBRSAR(await api.decodeArchiveBytes((await api.readPath(p)).data, p));
    const [archive, original] = await Promise.all([read(path), read(path + ".bak")]);
    const index = archive.sounds.findIndex((s: any) => s.name === ambient.sound), was = original.sounds.findIndex((s: any) => s.name === ambient.sound);
    if (index < 0 || was < 0) throw new Error(`${ambient.sound} was not found in revo_kart.brsar`);
    const next = redirectSound(archive.data, index, soundEntryTarget(original, was));
    await api.writeFile(path, next, { backup: true, edited: true });
    return next;
  }

  // Where an object type's effect files are: already in this track, in a track of the tracks folder
  // (the first that has them all, single-player archives first), or nowhere (null).
  effectSource(objectId: number): { inTrack: boolean; archive?: string; label?: string } | null {
    const files = effectObjectFiles(objectId);
    if (!files.length) return null;
    if (this.doc.szs && files.every((p: string) => findFile(this.doc.szs, p))) return { inTrack: true };
    const found = this.trackArchives.find((a) => files.every((p: string) => a.files.has(p.toLowerCase())));
    return found ? { inTrack: false, archive: found.archive, label: found.label } : null;
  }

  // Places one of the game's effect objects (embers, snow, leaves, a torch flame, waterfalls…) at a
  // point, or where the track is clicked next (Add › Effect…). Its effect files come into the track
  // from the track of the game folder that has them.
  async addEffect(at?: number[]) {
    if (!this.doc.szs) return toast.error("Open a track archive (.szs) first");
    const objectId = await dialogs.open("addEffect", {}) as number | null;
    if (objectId == null) return;
    const found = effectObjectOf(objectId), source = this.effectSource(objectId);
    if (!found || !source) return toast.error("The files of this effect were not found in the game folder");
    const effect = { ...found, label: found.label || this.objectLabel(objectId) };
    const point = at || await this.pickPoint(`Click on the track where ${effect.label} goes · Esc for the centre of the view`) || this.viewport?.viewCenterPoint() || [0, 0, 0];
    try {
      if (!source.inTrack) {
        const files = effectObjectFiles(objectId).filter((p: string) => !findFile(this.doc.szs, p));
        const read = await this.withBusy(`Copying ${effect.label} from ${source.label}…`, () => Promise.all(files.map(async (p: string) => ({ path: p, data: await api.readArchiveFile(source.archive!, p) }))));
        for (const f of read) this.doc.changeArchiveFile(`Effect files of ${effect.label}`, f.path, f.data);
      }
      this.ops.add("GOBJ", point, { objectId });
      toast.success(`${effect.label} added`, { description: `${source.inTrack ? "Its files were already in this track." : `Its files were copied from ${source.label}.`} Move it like any object; Edit this effect… in the Inspector changes how it looks. Save the SZS to keep it.` });
    } catch (e: any) { toast.error("Could not add the effect", { description: e.message }); }
  }

  // Opens the effects editor on an object's effect (its files in this track).
  editObjectEffect(objectId: number) {
    const files = objectEffectFiles(objectId).filter((p: string) => this.doc.szs && findFile(this.doc.szs, p));
    if (!files.length) return toast.warning("This object's effect files are not in the track", { description: "Add them with Add an effect here…, or from another track with File › SZS contents." });
    void dialogs.open("effects", { initialPath: files.find((p: string) => /\.breff$/i.test(p)) || files[0] });
  }

  // Opens Sounds and music on the samples an ambient sound emitter plays (shared by every track).
  async replaceAmbientSound(objectId: number) {
    const ambient = ambientSoundOf(objectId), path = this.workspacePath("sound", "revo_kart.brsar");
    if (!ambient) return;
    if (!path) return toast.warning("Choose the game folder first", { description: "The sounds are in sound/revo_kart.brsar of the game folder." });
    try {
      const file = await api.readPath(path);
      const found = ambientSoundSamples(parseBRSAR(await api.decodeArchiveBytes(file.data, file.path)), ambient);
      if (!found) return toast.error("The samples of this sound were not found in revo_kart.brsar");
      if (!(await dialogs.confirm({ title: `Replace the ${ambient.label.toLowerCase()} sound?`,
        description: `Its sound is in revo_kart.brsar, which every track shares: replacing it changes the ${ambient.label.toLowerCase()} of every track${found.sharing.length ? `, and ${found.sharing.map((s: any) => s.label.toLowerCase()).join(" and ")}, which use the same samples` : ""}. Sounds and music opens on its ${found.samples.length} sample${found.samples.length === 1 ? "" : "s"} (${found.bank.name}).`, confirmLabel: "Open its samples" }))) return;
      await dialogs.open("audio", { search: found.bank.name });
    } catch (e: any) { toast.error("Could not read the sound archive", { description: e.message }); }
  }

  // The SCN0 scenes (lights, fog, cameras) stored in the track model.
  async editTrackScene() {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return toast.warning("Open a track with course_model.brres to edit its scenes.");
    const next = await dialogs.open("scene", { brres: node.data, title: "course_model.brres" }) as Uint8Array | null;
    if (!next) return;
    this.doc.change("Edit scene lights and cameras", () => { node.data = next; }, { structural: false });
    this.doc.emit("model");
  }

  async deleteAnimation(name: string) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return;
    if (!(await dialogs.confirm({ title: "Delete animation", description: `Remove the animation "${name}" from course_model.brres? The model parts it moved stay where they are in their rest pose.`, confirmLabel: "Delete", destructive: true }))) return;
    try {
      await this.withBusy("Removing animation…", async () => {
        const next = await api.deleteAnimation(node.data, name);
        this.doc.change(`Delete animation ${name}`, () => { node.data = next; }, { structural: true });
        this.doc.emit("model");
        await this.assets?.setTrack(this.doc.szs);
      });
      this.selectAnimation(null);
      toast.success(`Animation ${name} removed`, { description: "Save the SZS to keep the change." });
    } catch (e: any) { toast.error("Could not remove the animation", { description: e.message }); }
  }

  // Imports a 3D model file on disk (with its animation, if any) into course_model.brres.
  // point: where to put it (drop position); undefined asks for a click, null uses the view centre.
  async importTrackModelPath(path: string, point?: number[] | null) {
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return toast.error("Open a track with course_model.brres first");
    const picked = { path };
    // Files that can hold animations: shown playing, to choose one or none.
    let animation = "";
    if (/\.(fbx|gltf|glb|dae|blend)$/i.test(path)) {
      let list: { name: string; frames: number; objects: number }[] = [];
      try { list = await this.withBusy("Reading animations…", () => api.modelAnimations(path)); }
      catch (e: any) { console.warn("Could not list the animations", e); }
      if (list.length) {
        const chosen = await dialogs.open<string>("animationChoice", { file: path.split(/[\\/]/).pop(), animations: list, source: { path } });
        if (chosen === null) return;
        animation = chosen;
      }
    }
    if (point === undefined) point = await this.pickPoint(`Click on the track where ${path.split(/[\\/]/).pop()} goes · Esc for the centre of the view`);
    try {
      let importedAnimation: any = null, importedShapes = false, warnings: string[] = [], newParts: number[] = [];
      const fileName = path.split(/[\\/]/).pop() || "model";
      await this.withBusy("Importing 3D model…", async () => {
        const before = parseBRRES(node.data);
        const target = point || this.viewport?.viewCenterPoint() || [0, 0, 0];
        const imported = await api.import3DModel(node.data, picked.path, target, animation);
        let next = imported.data;
        warnings = imported.warnings;
        const parsed = parseBRRES(next);
        // The animations of a track are kept as one: the new one is that of the bones that came with the model.
        const moving = new Set([...before.chr.values()].flatMap((animation: any) => [...animation.bones.keys()]));
        importedAnimation = [...parsed.chr.values()].find((animation: any) => [...animation.bones.keys()].some((bone) => !moving.has(bone)));
        const shapesOf = (file: any) => [...file.shp.values()].reduce((sum: number, animation: any) => sum + animation.entries.size, 0);
        importedShapes = shapesOf(parsed) > shapesOf(before);
        const model = parsed.models.find((m: any) => m.name === "course") || parsed.models[0];
        const prior = before.models.find((m: any) => m.name === model.name);
        const oldNames = new Set(prior?.objects.map((o: any) => o.name));
        newParts = model.objects.flatMap((o: any, i: number) => oldNames.has(o.name) ? [] : [i]);
        if (!newParts.length) throw new Error("The imported model object was not found");
        // The whole of it, as its animation shows it, stands on the chosen point.
        if (!importedAnimation && !importedShapes) { if (point) next = this.restPartOnPoint(next, model.name, newParts, point); }
        else {
          const box = partsBounds(model, newParts)!;
          const stand = [(box.min[0] + box.max[0]) / 2, box.min[1], (box.min[2] + box.max[2]) / 2];
          const placed: any = moveModelParts(next, model.name, wholeParts(model, newParts), { center: stand, translation: target.map((v: number, i: number) => v - stand[i]) });
          next = placed.data || next;
        }
        this.viewport?.selectGeometry(null);
        // Its polygons (one per material) are remembered as one model: a click selects them together.
        const store = addImport(this.importStore(), model.name, fileName, newParts.map((i: number) => model.objects[i].name));
        this.doc.change("Import 3D track model", () => { node.data = next; this.writeImportStore(store); }, { structural: true, archivePaths: [IMPORT_STORE_PATH] });
        this.doc.emit("model");
        await this.assets?.setTrack(this.doc.szs);
        this.viewport?.selectModelParts(newParts);
        if (importedAnimation) this.setSetting("animations", true);
        this.bump("doc");
      });
      // Its size, which a model made elsewhere seldom has right: a track drawn in metres is a hundred
      // times too small for the game.
      const vp = this.viewport, selection = vp?.geometrySelection;
      if (selection?.type === "model" && this.settings.askModelScale !== false) {
        const size = vp.geometryBox(selection).getSize(new THREE.Vector3()).toArray();
        const answer = await dialogs.open<{ factor: number; dontAsk: boolean }>("modelScale", { name: fileName, size });
        if (answer?.dontAsk) this.setSetting("askModelScale", false);
        if (answer && Math.abs(answer.factor - 1) > 1e-6) {
          try {
            await this.scaleModelPieces(vp.modelSelections(), answer.factor, { collision: false, label: `Scale ${fileName} ×${+answer.factor.toFixed(3)}` });
            vp.selectModelParts(newParts);
          } catch (e: any) { toast.error("Could not scale the model", { description: e.message }); }
        }
      }
      toast.success(importedAnimation ? "Animated 3D model imported" : "3D model imported", {
        description: importedAnimation
          ? "It is playing in the 3D view. Save the SZS to see it in the game."
          : importedShapes ? "Its shape animation plays in the game; the 3D view shows its first frame. Save the SZS to keep it."
          : "It is selected as a whole: Alt + click selects one piece of it. Move, rotate or scale it (the Inspector has its size), then add its collision with Generate collision… and save the SZS.",
      });
      if (warnings.length) toast.warning("The model was changed to fit the game", { description: warnings.join("\n"), duration: 15000 });
    } catch (e: any) { toast.error("Could not import 3D model", { description: e.message }); }
  }

  editCollisionVertex(vertex: number, axis: number, value: number) {
    const selected = this.selectedCollisionTriangles();
    const kcl = this.doc.kcl;
    if (!kcl) return;
    // The two triangles of a wall solid from both sides are edited as one.
    const twin = selected.length === 2 && reversedTwins(kcl)[selected[0]] === selected[1];
    const tri = selected.length === 1 ? selected[0] : twin ? this.geometrySelection.tri : -1;
    if (tri < 0 || tri >= kcl.count || !Number.isFinite(value) || vertex < 0 || vertex > 2 || axis < 0 || axis > 2) return;
    const index = tri * 9 + vertex * 3 + axis;
    if (kcl.verts[index] === value) return;
    this.doc.change("Edit collision vertex", () => {
      const at = tri * 9 + vertex * 3, from = Array.from(kcl.verts.subarray(at, at + 3) as Float32Array);
      kcl.verts = kcl.verts.slice();
      kcl.verts[index] = value;
      if (twin) {
        const other = (selected[0] === tri ? selected[1] : selected[0]) * 9, far = (k: number) => Math.hypot(...from.map((v, a) => v - kcl.verts[other + k * 3 + a]));
        const corner = [0, 1, 2].reduce((best, k) => far(k) < far(best) ? k : best, 0);
        for (let a = 0; a < 3; a++) kcl.verts[other + corner * 3 + a] = kcl.verts[at + a];
      }
      this.doc.setKCL(kcl, true);
    }, { structural: false });
    this.viewport?.showGeometrySelection();
    this.viewport?.updateGizmo();
  }

  editCollisionType(type: number) {
    const selected = this.selectedCollisionTriangles();
    const kcl = this.doc.kcl;
    if (!kcl || !selected.length || type < 0 || type > 31) return;
    this.doc.change("Edit collision type", () => { for (const tri of selected) kcl.flags[tri] = (kcl.flags[tri] & ~31) | type; }, { structural: false, kclFlags: true });
  }

  // The other settings of the selected collision: variant (bits 5–7), shadow (8–10) and the Trickable
  // flag (0x2000), the rest of each flag kept.
  editCollisionFlag(patch: { variant?: number; shadow?: number; trickable?: boolean }) {
    const selected = this.selectedCollisionTriangles();
    const kcl = this.doc.kcl;
    if (!kcl || !selected.length) return;
    const set = (flag: number) => {
      if (patch.variant !== undefined) flag = (flag & ~0xe0) | ((patch.variant & 7) << 5);
      if (patch.shadow !== undefined) flag = (flag & ~0x700) | ((patch.shadow & 7) << 8);
      if (patch.trickable !== undefined) flag = patch.trickable ? flag | 0x2000 : flag & ~0x2000;
      return flag;
    };
    if (selected.every((tri) => set(kcl.flags[tri]) === kcl.flags[tri])) return;
    const what = patch.variant !== undefined ? "variant" : patch.shadow !== undefined ? "shadow" : "Trickable";
    this.doc.change(`Edit collision ${what}`, () => { for (const tri of selected) kcl.flags[tri] = set(kcl.flags[tri]); }, { structural: false, kclFlags: true });
  }

  // Selects collision triangles (from the list in the Collision tab), selecting triangles if needed;
  // focus: the view moves to them.
  selectCollisionTriangles(tris: number[], { focus = false, mode = "replace" }: { focus?: boolean; mode?: "replace" | "add" | "toggle" } = {}) {
    const vp = this.viewport;
    if (!vp || !this.doc.kcl || !tris.length) return;
    if (!(this.tool?.type === "geometry" && this.tool.target === "collision")) this.startGeometryEditing("collision");
    vp.selectGeometry({ type: "collision", tris, tri: tris[0] }, mode);
    if (focus && vp.geometrySelection) vp.frameBox(vp.geometryBox(vp.geometrySelection).expandByScalar(400));
  }

  // New collision of a surface type: a shape drawn in the 3D view, or (gate) a trigger gate clicked on the road.
  addCollision(type: number, kind: CollisionShapeKind | "gate", variant?: number) {
    this.setPaint({ type, ...(variant !== undefined ? { variant } : this.paint.type !== type ? { variant: 0 } : {}) });
    if (kind === "gate") { this.setPaint({ gate: true }); this.startPainting(); return; }
    this.setCollisionShape({ kind });
    this.startCollisionDrawing(kind);
  }

  // Where a placed object's model is drawn: KMP position, rotation and scale plus the display offset.
  private objectModelTransform(object: any) {
    const display = OBJECT_DISPLAY[this.objectNames[object.objectId]] || (object.objectId === 0x65 ? OBJECT_DISPLAY.itembox : null);
    const pos = object.pos, rot = object.rot, scale = object.scale;
    return new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0], pos[1] + objectDisplayY(display, object), pos[2]),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * Math.PI / 180, rot[1] * Math.PI / 180, rot[2] * Math.PI / 180, "ZYX")),
      new THREE.Vector3(...scale.map((value: number) => (Math.abs(value) < .001 ? .001 : value) * (display?.scale || 1))),
    );
  }

  // Static course collision from the selected model part, or from every selected object that has a
  // loaded model. Surfaces can be copied as they are, simplified, or replaced by one box each.
  // Course collision that belongs to the selected objects: what Generate collision made from their
  // models (surfaces, simplified surfaces or box) where they stand, and collision the track itself
  // has on an object's model. Found from the model, as the KCL does not record where it came from.
  collisionOfSelectedObjects(): number[] {
    const d = this.doc;
    if (!d.kcl?.count) return [];
    return this.collisionOfObjects(d.selectedInfos().filter((info: any) => info.kind === "GOBJ").map((info: any) => info.item));
  }

  private collisionOfObjects(objects: any[]): number[] {
    const d = this.doc;
    if (!d.kcl?.count) return [];
    const local = new Map<number, number[][][]>();
    const found = new Set<number>();
    for (const object of objects) {
      if (!local.has(object.objectId)) {
        const template = this.assets?.objectModel(object.objectId)?.template;
        local.set(object.objectId, template ? modelCollisionTriangles(template) : []);
      }
      const tris = local.get(object.objectId)!;
      if (!tris.length) continue;
      const transform = this.objectModelTransform(object);
      const placed = transformCollisionTriangles(tris, transform);
      let size = 0;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const tri of placed) for (const p of tri) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
      size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
      // Simplified collision moves corners by a fraction of the model's size.
      const tolerance = Math.max(10, size * 0.03);
      for (const t of collisionOfModel(d.kcl, placed, collisionBoxFromTriangles(tris, transform), tolerance)) found.add(t);
    }
    return [...found];
  }

  collisionOfSelectedModelParts(selected?: any[]): number[] {
    const part = this.geometrySelection;
    if ((!selected && part?.type !== "model") || !this.doc.kcl?.count) return [];
    const found = new Set<number>();
    for (const piece of selected || part.pieces || [part]) {
      if (!piece.mesh?.parent) continue;
      const tris = pieceTriangles(piece);
      if (!tris.length) continue;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const tri of tris) for (const p of tri) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p[a]); hi[a] = Math.max(hi[a], p[a]); }
      const tolerance = Math.max(10, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.03);
      for (const t of collisionOfModel(this.doc.kcl, tris, collisionBoxFromTriangles(tris), tolerance)) found.add(t);
    }
    return [...found];
  }

  async removeCollisionForSelection() {
    const d = this.doc, kcl = d.kcl, archive = d.szs;
    if (!archive || !kcl?.count) return toast.info("No collision to remove");
    const part = this.geometrySelection?.type === "model" ? this.geometrySelection : null;
    const objects = d.selectedInfos().filter((info: any) => info.kind === "GOBJ");
    if (!part && !objects.length) return toast.info("Select a track model part or an object first");
    const parts = part?.pieces || (part ? [part] : []);
    const label = part ? (parts.length === 1 ? part.name : `${parts.length} track model parts`)
      : objects.length === 1 ? this.objectLabel(objects[0].item.objectId) : `${objects.length} objects`;
    const triangles = part ? this.collisionOfSelectedModelParts() : this.collisionOfSelectedObjects();
    if (!triangles.length) return dialogs.alert({ title: "No collision found", description: `No course collision matching ${label} was found.` });
    const confirmed = await dialogs.confirm({
      title: `Remove collision · ${label}?`,
      description: `Remove all ${triangles.length.toLocaleString()} collision triangles matching ${label}? The model stays in the track. Ctrl+Z restores the collision. Save the SZS to keep this change.`,
      confirmLabel: "Remove collision", destructive: true,
    });
    if (!confirmed) return;
    if (d.szs !== archive || d.kcl !== kcl) return toast.info("The track changed. Select the model or object again.");
    try {
      const next = deleteCollisionTriangles(kcl, triangles, { allowEmpty: true });
      buildKCL(next.verts, next.flags, { allowEmpty: true });
      d.change(`Remove collision for ${label}`, () => d.setKCL(next, true));
      toast.success(`${triangles.length.toLocaleString()} collision triangles removed`, { description: "Ctrl+Z restores them. Save the SZS to keep the change." });
    } catch (error: any) { toast.error("Could not remove collision", { description: error.message }); }
  }

  async generateCollisionForSelection() {
    if (!this.doc.szs) return toast.error("Open a track SZS to add collision");
    const part = this.geometrySelection?.type === "model" ? this.geometrySelection : null;
    // Each source: its triangles in model space and where they are placed in the course.
    // doubled: whether each one's material shows both sides, so that nothing tells which one is solid.
    const sources: { tris: number[][][]; doubled: boolean[]; transform: THREE.Matrix4 | null }[] = [];
    let label = "", skipped = 0, objects = 0;
    if (part?.mesh?.parent) {
      for (const piece of part.pieces || [part]) {
        const doubled: boolean[] = [];
        if (piece.mesh?.parent) sources.push({ tris: pieceTriangles(piece, doubled), doubled, transform: null });
      }
      label = sources.length === 1 ? part.name : `${sources.length} track model parts`;
    } else {
      const selected = this.doc.selectedInfos().filter((info: any) => info.kind === "GOBJ").map((info: any) => info.item);
      const local = new Map<number, { tris: number[][][]; doubled: boolean[] }>();
      for (const object of selected) {
        if (!local.has(object.objectId)) {
          const template = this.assets?.objectModel(object.objectId)?.template, doubled: boolean[] = [];
          local.set(object.objectId, { tris: template ? modelCollisionTriangles(template, { doubled }) : [], doubled });
        }
        const { tris, doubled } = local.get(object.objectId)!;
        if (!tris.length) { skipped++; continue; }
        sources.push({ tris, doubled, transform: this.objectModelTransform(object) });
      }
      objects = sources.length;
      if (!selected.length) return toast.error("Select a track model part or an object first");
      if (!objects) return toast.error(selected.length > 1 ? "None of the selected objects has a loaded 3D model" : "This object has no loaded 3D model");
      const names = [...new Set(selected.map((object: any) => this.objectLabel(object.objectId)))];
      label = objects === 1 ? names[0] : `${objects} objects`;
    }

    const archive = this.doc.szs;
    const n = (value: number) => value.toLocaleString();
    const placed = sources.map((source) => transformCollisionTriangles(source.tris, source.transform));
    const all = placed.flat();
    if (!all.length) return toast.error("The selected model has no usable triangles");
    // Large models take a moment to compare with the course collision.
    const coverage = all.length > 20000 ? await this.withBusy("Checking existing collision…", async () => collisionCoverage(all, this.doc.kcl, 60)) : collisionCoverage(all, this.doc.kcl, 60);
    const covered = coverage.filter(Boolean).length;
    // The only hard limit is the KCL format's: 65,534 triangles for the whole course.
    const room = KCL_MAX_TRIANGLES - (this.doc.kcl?.count ?? 0);
    if (room < 12) return toast.error("course.kcl is full", { description: `The KCL format holds ${n(KCL_MAX_TRIANGLES)} triangles. Delete or simplify some collision first.` });
    // Faces that need their other side too: all but the floors, where the model shows both, or everywhere.
    const steep = all.map((tri) => !isFloorTriangle(tri)), doubled = sources.flatMap((source) => source.doubled);
    const shown = steep.filter((is, i) => is && doubled[i]).length, any = steep.filter(Boolean).length;
    const tooBig = all.length + shown > room;
    const detail = tooBig ? room : Math.min(1500, all.length + shown);
    const values = await dialogs.form({
      title: `Generate collision · ${label}`,
      description: [
        `${n(all.length)} model triangles${skipped ? ` (${skipped} selected object${skipped > 1 ? "s have" : " has"} no loaded model and ${skipped > 1 ? "are" : "is"} skipped)` : ""}.`,
        covered ? `${n(covered)} of them already lie on course collision.` : "None of them has collision yet.",
        tooBig ? `course.kcl has room for ${n(room)} more triangles (the KCL format holds ${n(KCL_MAX_TRIANGLES)}), so the model is simplified to fit.` : "",
        `The result is added to course.kcl and can be undone. It is static${objects ? ": it stays where the object is now and does not follow routes or animations" : ": animated model parts will not move it"}.`,
      ].filter(Boolean).join(" "),
      fields: [
        {
          key: "shape", label: "Shape", type: "select", value: tooBig ? "simple" : "mesh",
          options: [["mesh", `Model surfaces (${n(all.length)})`], ["simple", "Simplified surfaces"], ["box", `Bounding box (${sources.length * 12} triangles)`]],
        },
        { key: "detail", label: "Simplified triangles", type: "number", value: detail, min: 12, max: room, step: 1, hint: "Fewer triangles keep the KCL light; more follow the model closer.", visible: (v) => v.shape === "simple" },
        { key: "surface", label: "Surface", type: "select", value: "auto", options: [["auto", "Auto: road on top, wall on the sides"], ...KCL_TYPES.map((type: any) => [String(type.id), type.name] as [string, string])] },
        ...(any ? [{
          key: "sides", label: "Walls solid from", type: "select" as const, value: shown ? "shown" : "model",
          options: [
            ...(shown ? [["shown", `Both sides, as the model shows (+${n(shown)})`]] : []),
            ["model", shown ? "Only the side each face has" : "The side the model shows"],
            ...(any > shown ? [["both", `Both sides everywhere (+${n(any)})`]] : []),
          ] as [string, string][],
          hint: shown ? "This model shows its faces from both sides, but a wall of the collision is solid only from the side it faces: karts would go through the ones turned the other way." : "A wall of the collision is solid only from the side it faces: from the other one karts go through it.",
          visible: (v: any) => v.shape !== "box" && (v.surface === "auto" || KCL_SOLID_TYPES.has(Number(v.surface))),
        }] : []),
        { key: "uncovered", label: "Only where there is no collision", type: "switch", value: covered > 0, hint: covered ? `Skips the ${n(covered)} triangles that already have collision, so nothing is doubled.` : "Nothing to skip: none of the model has collision yet." },
      ],
      confirmLabel: "Generate",
    });
    if (!values || this.doc.szs !== archive) return;

    let index = 0;
    const keep = placed.map((tris) => tris.filter(() => !(values.uncovered && coverage[index++])));
    let remaining = keep.flat();
    if (!remaining.length) return toast.info("This model already has collision everywhere", { description: "Turn off \"Only where there is no collision\" to add it again." });
    if (values.shape !== "box" && values.sides && values.sides !== "model" && (values.surface === "auto" || KCL_SOLID_TYPES.has(Number(values.surface)))) {
      remaining = withOtherSides(remaining, values.sides === "both" ? null : doubled.filter((_, i) => !(values.uncovered && coverage[i])));
    }
    let chosen: number[][][];
    if (values.shape === "box") {
      // One box per source, measured in the model's own space so rotated objects get a turned box.
      chosen = sources.flatMap((source, i) => {
        if (!keep[i].length) return [];
        const kept = values.uncovered ? transformCollisionTriangles(keep[i], source.transform ? source.transform.clone().invert() : null) : source.tris;
        return collisionBoxFromTriangles(kept, source.transform);
      });
    } else if (values.shape === "simple") {
      const target = Math.max(12, Math.min(room, Math.round(Number(values.detail)) || detail));
      chosen = await this.withBusy("Simplifying the model…", async () => simplifyCollisionTriangles(remaining, target));
    } else chosen = remaining;
    if (chosen.length > room) return toast.error("Not enough room in course.kcl", { description: `${n(chosen.length)} triangles, but the KCL format holds ${n(KCL_MAX_TRIANGLES)} and only ${n(room)} are free. Choose Simplified surfaces with at most ${n(room)} triangles.` });
    const flags = values.surface === "auto" ? chosen.map((tri) => isFloorTriangle(tri) ? 0x00 : 0x0C) : Number(values.surface);
    try {
      await this.withBusy("Generating collision…", async () => {
        const first = this.doc.kcl?.count ?? 0;
        const next = appendCollisionTriangles(this.doc.kcl, chosen, flags);
        buildKCL(next.verts, next.flags); // Validate the full course before committing an undoable edit.
        this.doc.change(`Generate collision for ${label}`, () => this.doc.setKCL(next, true));
        this.setTab("collision");
        this.viewport?.setTool({ type: "geometry", target: "collision" });
        // Select what was added so its surface can be changed in one go.
        const added = Array.from({ length: chosen.length }, (_, i) => first + i);
        this.viewport?.selectGeometry({ type: "collision", tris: added, tri: first });
      });
      toast.success(`${n(chosen.length)} collision triangles added`, { description: "They are selected, with arrows on the side they are solid from: change their surface in Collision if needed, then save the SZS." });
    } catch (error: any) { toast.error("Could not generate collision", { description: error.message }); }
  }

  private selectedCollisionTriangles(): number[] {
    const s = this.geometrySelection;
    return s?.type === "collision" ? [...new Set(s.tris || [s.tri])].filter((tri: number) => tri >= 0 && tri < (this.doc.kcl?.count ?? 0)) as number[] : [];
  }

  startCollisionDrawing(kind: CollisionShapeKind = this.collisionShape.kind) {
    this.collisionShape.kind = kind;
    this.collisionDraft = [];
    this.viewport?.showCollisionDraft([]);
    this.viewport?.setTool({ type: "collision-create" });
    this.setTab("collision", true);
    this.setHint(this.collisionHint());
  }

  setCollisionShape(patch: Partial<CollisionShapeState>) {
    Object.assign(this.collisionShape, patch);
    if (patch.kind && this.tool?.type === "collision-create") this.startCollisionDrawing(patch.kind);
    else if (this.collisionDraft.length) this.showCollisionPreview(this.hover?.point);
    this.bump("ui");
  }

  collisionHint() {
    const shape = COLLISION_SHAPES[this.collisionShape.kind], n = this.collisionDraft.length;
    const count = Number.isFinite(shape.points) ? `${n} of ${shape.points} points` : `${n} point${n === 1 ? "" : "s"}`;
    const close = this.collisionShape.kind === "polygon" && n >= 3 ? " · Enter or click the first point to close" : "";
    return `${shape.label}: ${shape.help} ${count} placed${close} · Backspace removes the last point · Esc cancels`;
  }

  private shapeTriangles(points: number[][]) {
    const { kind, height, segments, bothSides } = this.collisionShape;
    const tris = buildCollisionShape(kind, points, { height, segments, eye: this.viewport?.camera.position.toArray() });
    return bothSides && COLLISION_SHAPES[kind].flat && KCL_SOLID_TYPES.has(this.paint.type) ? withOtherSides(tris) : tris;
  }

  // Draft points plus the shape it would make with the point under the cursor.
  private showCollisionPreview(hover?: number[]) {
    const draft = this.collisionDraft, need = COLLISION_SHAPES[this.collisionShape.kind].points;
    let tris: number[][][] = [];
    const points = hover && draft.length < need ? [...draft, hover] : draft;
    if (points.length >= Math.min(need, 3)) {
      try { tris = this.shapeTriangles(points); } catch { /* not a valid shape yet */ }
    }
    this.viewport?.showCollisionDraft(draft, tris);
  }

  private addCollisionPoint(point: number[]) {
    if (this.tool?.type !== "collision-create") return;
    const shape = COLLISION_SHAPES[this.collisionShape.kind], draft = this.collisionDraft;
    // Polygon: clicking near the first corner closes it.
    if (this.collisionShape.kind === "polygon" && draft.length >= 3) {
      const first = draft[0], size = Math.max(150, this.settings.iconSize);
      if (Math.hypot(point[0] - first[0], point[1] - first[1], point[2] - first[2]) < size) { this.finishCollisionShape(); return; }
    }
    draft.push([...point]);
    if (draft.length < shape.points) {
      this.showCollisionPreview(point);
      this.setHint(this.collisionHint());
      this.bump("ui");
      return;
    }
    this.finishCollisionShape();
  }

  undoCollisionPoint() {
    if (!this.collisionDraft.length) return;
    this.collisionDraft.pop();
    this.showCollisionPreview(this.hover?.point);
    this.setHint(this.collisionHint());
  }

  finishCollisionShape() {
    if (this.tool?.type !== "collision-create") return;
    const kind = this.collisionShape.kind, first = this.doc.kcl?.count ?? 0;
    try {
      const tris = this.shapeTriangles(this.collisionDraft);
      const next = appendCollisionTriangles(this.doc.kcl, tris, this.paint.type);
      const label = COLLISION_SHAPES[kind].label.toLowerCase();
      this.doc.change(tris.length === 1 ? "Add collision triangle" : `Add collision ${label}`, () => this.doc.setKCL(next, true));
      this.collisionDraft = [];
      this.viewport?.setTool({ type: "geometry", target: "collision" });
      this.viewport?.selectGeometry({ type: "collision", tris: tris.map((_, i) => first + i), tri: first + tris.length - 1 });
      this.setHint(`${COLLISION_SHAPES[kind].label} added (${tris.length} triangle${tris.length === 1 ? "" : "s"}). Move, rotate or scale it with the gizmo; change its surface in Collision › Show.`);
    } catch (e: any) {
      // The last click did not make a valid shape: keep the others.
      if (Number.isFinite(COLLISION_SHAPES[kind].points)) this.collisionDraft.pop();
      this.showCollisionPreview(this.hover?.point);
      toast.warning(e.message);
      this.bump("ui");
    }
  }

  flipCollisionTriangle() {
    const selected = this.selectedCollisionTriangles();
    const kcl = this.doc.kcl;
    if (!kcl || !selected.length) return;
    const twins = reversedTwins(kcl), chosen = new Set(selected);
    if (selected.every((tri) => chosen.has(twins[tri]))) return toast.info("Already solid from both sides", { description: "There is no side to swap. Solid on this side leaves only the one you are looking at." });
    this.doc.change("Flip collision normal", () => this.doc.setKCL(flipCollisionTriangles(kcl, selected), true));
    this.viewport?.showGeometrySelection();
  }

  // Which side of the selected collision stops karts: the one the view is on, or both.
  setCollisionSolidSide(side: "view" | "both", triangles?: number[]) {
    const selected = triangles || this.selectedCollisionTriangles(), kcl = this.doc.kcl;
    if (!kcl || !selected.length || !this.viewport) return;
    try {
      const next: any = side === "both" ? solidBothSides(kcl, selected) : solidTowards(kcl, selected, this.viewport.camera.position.toArray());
      if (next.kcl === kcl) return toast.info(side === "both" ? "Already solid from both sides" : "Already solid on this side only");
      this.doc.change(side === "both" ? "Collision solid from both sides" : "Collision solid on this side", () => this.doc.setKCL(next.kcl, true));
      const tri = this.geometrySelection?.tri;
      this.viewport.selectGeometry({ type: "collision", tris: next.tris, tri: next.tris.includes(tri) ? tri : next.tris[0] });
      const count = next.added ?? next.turned + next.removed;
      toast.success(side === "both" ? `Solid from both sides: ${count.toLocaleString()} triangle${count === 1 ? "" : "s"} added` : `Solid on this side: ${count.toLocaleString()} triangle${count === 1 ? "" : "s"} changed`, { description: "Ctrl+Z undoes it." });
    } catch (e: any) { toast.warning(e.message); }
  }

  // Grows the selection to the whole flat wall it is part of.
  selectWholeWall() {
    const selected = this.selectedCollisionTriangles(), kcl = this.doc.kcl;
    if (!kcl || !selected.length) return;
    this.viewport?.selectGeometry({ type: "collision", tris: flatWalls(kcl, selected), tri: this.geometrySelection.tri });
  }

  // Walls of the collision that karts would go through from the enemy route.
  wallsFacingAway(): number[] { return this.doc.kcl ? wallsFacingAway(this.doc.kcl, this.doc.kmp.ENPT).away : []; }

  // Shows collision triangles in the Collision tab, selected.
  showCollisionTriangles(tris: number[]) {
    this.setTab("collision");
    this.selectCollisionTriangles(tris.filter((tri) => tri < (this.doc.kcl?.count ?? 0)), { focus: true });
  }

  duplicateCollisionTriangle() {
    const selected = this.selectedCollisionTriangles();
    const kcl = this.doc.kcl;
    if (!kcl || !selected.length) return;
    try {
      const next = duplicateCollisionTriangles(kcl, selected);
      this.doc.change("Duplicate collision triangles", () => this.doc.setKCL(next, true));
      this.viewport?.selectGeometry({ type: "collision", tris: selected.map((_, i) => kcl.count + i), tri: kcl.count + selected.length - 1 });
    } catch (e: any) { toast.warning(e.message); }
  }

  deleteCollisionTriangle() {
    const selected = this.selectedCollisionTriangles();
    const kcl = this.doc.kcl;
    if (!kcl || !selected.length) return;
    let next;
    try { next = deleteCollisionTriangles(kcl, selected); }
    catch (e: any) { toast.warning(e.message); return; }
    this.viewport?.selectGeometry(null);
    this.doc.change("Delete collision triangles", () => this.doc.setKCL(next, true));
  }

  async pasteModel(source = this.modelClipboard, atView = true) {
    if (!source) return toast.warning("Copy a track model object first");
    if (!source.data) source = await this.prepareModelCopy(source, atView ? "Copy" : "Duplicate");
    if (!source?.data) return;
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return toast.error("This track has no course_model.brres");
    const archive = this.doc.szs, bytes = node.data;
    const offset = Math.max(1500, source.size[0] * 1.5);
    const target = atView ? this.viewport?.viewCenterPoint() : null;
    const delta = target?.every(Number.isFinite) ? target.map((v: number, i: number) => v - source.center[i]) : [offset, 0, 0];
    if (Math.hypot(...delta) < Math.max(...source.size, 300)) { delta[0] += offset; }
    try {
      const collision = appendCopiedCollision(this.doc.kcl, [source.collision], delta);
      if (collision !== this.doc.kcl) buildKCL(collision.verts, collision.flags);
      await this.withBusy("Adding track model…", async () => {
        // The copy becomes a polygon of its own, so it never merges with the original (or with
        // other copies) when they are placed next to each other.
        const before = parseBRRES(node.data), prior = mainModel(before, "course");
        const oldNames = new Set(prior?.objects.map((o: any) => o.name));
        const targetCenter = source.center.map((v: number, i: number) => v + delta[i]);
        const next = await api.importModelPart(source!.data!, node.data, { model: source!.modelName, part: source!.partName, triangles: source!.triangles, target: targetCenter, tag: "Copy" });
        if (this.doc.szs !== archive || node.data !== bytes) throw new Error("The track changed while the model was being copied. Try again.");
        const model = parseBRRES(next).models.find((m: any) => m.name === prior?.name);
        const partIndex = model?.objects.findIndex((o: any) => !oldNames.has(o.name)) ?? -1;
        if (partIndex < 0) throw new Error("The copied model object is missing");
        const remembered = this.settings.collisionCopyChoices[source!.choiceKey];
        if (typeof remembered === "boolean") {
          const key = JSON.stringify([this.collisionChoiceScope(), "model", model.name, model.objects[partIndex].name, 0]);
          this.settings.collisionCopyChoices = { ...this.settings.collisionCopyChoices, [key]: remembered };
          this.saveSettings({ collisionCopyChoices: { [key]: remembered } });
        }
        this.viewport?.selectGeometry(null);
        this.doc.change("Add track model object", () => { node.data = next; if (collision !== this.doc.kcl) this.doc.setKCL(collision, true); }, { structural: true });
        this.doc.emit("model");
        await this.assets?.setTrack(this.doc.szs);
        this.viewport?.selectModelPiece(partIndex, 0);
        this.bump("doc");
      });
      toast.success("Track model object added", { description: source.collision?.tris.length ? "Its collision was copied to the same place. Ctrl+Z undoes both. Save the SZS to keep the change." : "Drag the arrows to move it, then save the SZS." });
    } catch (e: any) { toast.error("Could not add the model object", { description: e.message }); }
  }

  async deleteSelectedModel() {
    const s = this.geometrySelection;
    if (s?.type !== "model") return;
    const selected = (s.pieces || [s]).slice().sort((a: any, b: any) => b.partIndex - a.partIndex || b.pieceIndex - a.pieceIndex);
    const node = this.doc.szs && findFile(this.doc.szs, "course_model.brres");
    if (!node) return toast.error("The selected model object is unavailable");
    // A polygon that is a single object (e.g. a part added from another track) is emptied directly:
    // ABMatt cannot remove the last faces of a polygon.
    const brres = this.assets?.brres(this.doc.szs, "course_model.brres");
    const parts = brres && mainModel(brres, "course")?.objects;
    try {
      await this.withBusy("Deleting model object…", async () => {
        let next = node.data;
        const counts = new Map<number, number>();
        for (const piece of selected) counts.set(piece.partIndex, (counts.get(piece.partIndex) || 0) + 1);
        const cleared = new Set<number>();
        for (const piece of selected) {
          if (cleared.has(piece.partIndex)) continue;
          const source = this.modelSource(piece.partIndex, piece.pieceIndex);
          const part = parts?.[piece.partIndex];
          if (!source || !part) throw new Error("A selected model part is unavailable");
          if (counts.get(piece.partIndex) === polygonPieces(part).pieces.length) {
            next = clearBRRESPolygon(next, source.modelName, source.partName);
            cleared.add(piece.partIndex);
          } else next = await api.deleteModel(next, source.modelName, source.partName, source.center, source.triangles);
        }
        this.viewport?.selectGeometry(null);
        this.doc.change(`Delete ${selected.length} track model part${selected.length === 1 ? "" : "s"}`, () => { node.data = next; }, { structural: true });
        this.doc.emit("model");
        await this.assets?.setTrack(this.doc.szs);
        this.bump("doc");
      });
      toast.success("Model object deleted", { description: "Save the SZS to keep the change." });
    } catch (e: any) { toast.error("Could not delete this model object", { description: e.message }); }
  }

  // ---- Commands -------------------------------------------------------------------------
  async cmd(name: string, inPlace = false) {
    const d = this.doc, vp = this.viewport, ops = this.ops;
    switch (name) {
      case "open": {
        const f = await api.openFile(FILTERS.editable, "Open");
        if (f) {
          try { await this.loadFile(f, { newWindow: true }); }
          catch (e: any) { toast.error("Could not open another editor window", { description: e.message }); }
        }
        break;
      }
      case "save": return this.save(false);
      case "saveAs": return this.save(true);
      case "home": this.showHome(); break;
      case "editor": this.enterEditor(); break;
      case "closeTrack": return this.closeTrack();
      case "newEmpty": {
        if (hasBackend && !inPlace) return this.openEditorWindow({ create: "empty" });
        if (!(await this.confirmDiscard())) return;
        d.reset();
        this.diskVersion = null;
        this.clearCupTrackLink();
        d.fileKind = "szs";
        d.fileName = "New Track.szs";
        d.loaded();
        this.enterEditor();
        this.assets?.setTrack(null);
        toast("Empty project created", { description: "Import a collision (Collision tab) or start placing elements." });
        break;
      }
      case "newTrack": return this.newTrack({ inPlace });
      case "importTrackModel": return this.importTrackModel();
      case "modelParts": return this.openModelParts();
      case "gameObjects": return this.openGameObjects();
      case "undo": { const l = d.undo(); if (l) toast(`Undo: ${l}`, { duration: 1500 }); break; }
      case "redo": { const l = d.redo(); if (l) toast(`Redo: ${l}`, { duration: 1500 }); break; }
      case "delete": {
        if (this.geometrySelection?.type === "collision") this.deleteCollisionTriangle();
        else if (this.geometrySelection?.type === "model") await this.deleteSelectedModel();
        else {
          // The collision made for the deleted objects goes with them, in the same undo step.
          const collision = this.collisionOfSelectedObjects();
          let removed = 0;
          const n = ops.deleteSelection(collision.length ? () => {
            try { d.setKCL(deleteCollisionTriangles(d.kcl, collision), true); removed = collision.length; } catch { /* the KCL would be empty: keep it */ }
          } : null);
          if (n) toast(`Deleted ${n} element${n > 1 ? "s" : ""}`, { duration: removed ? 6000 : 1500, description: removed ? `${removed.toLocaleString()} collision triangle${removed === 1 ? "" : "s"} of the deleted object${n > 1 ? "s" : ""} removed too. Ctrl+Z brings both back.` : undefined });
        }
        break;
      }
      case "copy": if (!(await this.copySelectedModel())) await this.copyElements(); break;
      case "paste":
        if (this.lastClipboard === "model" || (!this.kmpClipboard && this.modelClipboard)) await this.pasteModel();
        else this.pasteElements();
        break;
      case "duplicate": {
        const s = this.geometrySelection;
        if (s?.type === "collision") this.duplicateCollisionTriangle();
        else if (s?.type === "model") {
          const source = this.modelSource(s.partIndex, s.pieceIndex);
          if (source) await this.pasteModel(source, false);
        } else if (d.selectedInfos().some((i: any) => i.kind === "GOBJ")) {
          const entries = await this.prepareObjectCopies(ops.copySelection(), "Duplicate");
          if (entries) {
            const offset = this.map2D ? 48 / this.map2DView.scale : (this.settings.iconSize || 150) * 4;
            try { this.pasteCopiesWithCollision(entries, [offset, 0, offset], "Duplicate"); }
            catch (error: any) { toast.error("Could not duplicate", { description: error.message }); }
          }
        } else if (this.map2D) ops.duplicateSelection(48 / this.map2DView.scale); // 48 px on the map
        else ops.duplicateSelection();
        break;
      }
      case "snapGround": {
        if (!d.heights) return toast.warning("No collision loaded: nothing to snap to.");
        const n = ops.snapSelectionToGround();
        toast(`${n} element${n !== 1 ? "s" : ""} placed on the ground`, { duration: 1500 });
        break;
      }
      case "alignRoute": ops.alignSelectionToRoute(); break;
      case "distribute": if (!ops.distributeSelection()) toast.warning("Select at least 3 points"); break;
      case "makeFirst": { const why = ops.makeFirstPoint(); if (why) toast.warning(why); else toast.success("It is now the first point"); break; }
      case "billRoute": { const why = ops.makeDefaultBillRoute(); if (why) toast.warning(why); else toast.success("Bullet Bill now takes this way"); break; }
      case "unlink": { const why = ops.unlinkSelection(); if (why) toast.warning(why); break; }
      case "selectSameType": if (!ops.selectSameType()) toast.warning("Select an area or a camera"); break;
      case "fillBetween": {
        const answer = await dialogs.form({ title: "Fill in between", description: "Copies of the first element, evenly spaced on the line to the second (position, rotation, scale and width blend from one to the other).", confirmLabel: "Add", fields: [
          { key: "count", label: "How many", type: "number", value: 3, min: 1, max: 100, step: 1 },
        ] });
        if (!answer) break;
        const why = ops.fillBetween(Math.max(1, Math.min(100, Math.round(Number(answer.count) || 1))));
        if (why) toast.warning(why);
        break;
      }
      case "selectAll": this.selectAllSimilar(); break;
      case "exportKMP": await this.exportBytes(d.fileName.replace(/\.\w+$/, "") + ".kmp", FILTERS.kmp, buildKMP(d.kmp), "Export KMP"); break;
      case "exportKCL": {
        const b = this.kclBytes();
        if (!b) return toast.warning("No collision to export");
        await this.exportBytes("course.kcl", FILTERS.kcl, b, "Export KCL");
        break;
      }
      case "exportKCLObj": {
        if (!d.kcl) return toast.warning("No collision to export");
        const { obj, mtl } = kclToOBJ(d.kcl);
        const p = await this.exportBytes("collision.obj", FILTERS.obj, textEncoder.encode(obj), "Export collision as OBJ");
        if (p) await api.writeFile(p.replace(/[^\\/]+$/, "collision.mtl"), textEncoder.encode(mtl));
        break;
      }
      case "exportModelBrres": {
        const node = d.szs && findFile(d.szs, "course_model.brres");
        if (!node) return toast.warning("This track has no course_model.brres");
        await this.exportBytes("course_model.brres", FILTERS.brres, node.data, "Export track model (BRRES)");
        break;
      }
      case "exportModel3D": {
        const node = d.szs && findFile(d.szs, "course_model.brres");
        if (!node) return toast.warning("This track has no course_model.brres");
        const base = (d.fileName || "course").replace(/\.[^.]+$/, "");
        const path = await api.chooseSavePath(d.filePath ? d.filePath.replace(/[^\\/]+$/, `${base}_model.dae`) : `${base}_model.dae`, FILTERS.exportModel, "Export track model with textures");
        if (!path) break;
        try {
          const files = await this.withBusy("Exporting track model…", () => api.exportModel(node.data, path));
          toast.success("Track model exported", { description: `${files.length} files (model, textures, materials) in ${path.replace(/[\\/][^\\/]+$/, "")}` });
          api.reveal(path);
        } catch (e: any) { toast.error("Could not export the track model", { description: e.message }); }
        break;
      }
      case "exportModelObj": {
        if (!d.extraModel) return toast.warning("Only available for tracks created with the generator.");
        const { obj, mtl } = modelToOBJ(d.extraModel);
        const p = await this.exportBytes("course_model.obj", FILTERS.obj, textEncoder.encode(obj), "Export track model as OBJ");
        if (p) await api.writeFile(p.replace(/[^\\/]+$/, "course_model.mtl"), textEncoder.encode(mtl));
        break;
      }
      case "importKMP": {
        const f = await api.openFile(FILTERS.kmp, "Import KMP");
        if (!f) return;
        try {
          const kmp = parseKMP(f.data);
          d.change("Import KMP", () => { d.kmp = kmp; d.selection.clear(); });
          d.emit("selection");
          toast.success("KMP imported");
        } catch (e: any) { dialogs.alert({ title: "Import failed", description: e.message }); }
        break;
      }
      case "importKCL": {
        const f = await api.openFile(FILTERS.kcl, "Import KCL");
        if (!f) return;
        try {
          let bytes = f.data;
          bytes = await api.decodeArchiveBytes(bytes, f.path, this.commonPath || this.partsFolder());
          const kcl = parseKCL(bytes);
          d.change("Import KCL", () => { d.kcl = kcl; });
          d.kclGeometryChanged = false;
          d.setKCL(kcl, false);
          vp.frameAll();
          toast.success(`Collision imported: ${kcl.count.toLocaleString()} triangles`);
        } catch (e: any) { dialogs.alert({ title: "Import failed", description: e.message }); }
        break;
      }
      case "exportKMPJson": await this.exportBytes(d.fileName.replace(/\.\w+$/, "") + ".kmp.json", FILTERS.json, textEncoder.encode(kmpToJSON(d.kmp)), "Export KMP as JSON"); break;
      case "exportKCLJson": {
        if (!d.kcl) return toast.warning("No collision to export");
        await this.exportBytes("course.kcl.json", FILTERS.json, textEncoder.encode(kclToJSON(d.kcl)), "Export KCL as JSON");
        break;
      }
      case "importKMPJson": {
        const f = await api.openFile(FILTERS.json, "Import KMP from JSON");
        if (!f) return;
        try {
          const kmp = kmpFromJSON(new TextDecoder().decode(f.data));
          d.change("Import KMP from JSON", () => { d.kmp = kmp; d.selection.clear(); });
          d.emit("selection");
          toast.success("KMP imported");
        } catch (e: any) { dialogs.alert({ title: "Import failed", description: e.message }); }
        break;
      }
      case "importKCLJson": {
        const f = await api.openFile(FILTERS.json, "Import KCL from JSON");
        if (!f) return;
        try {
          const { verts, flags } = kclFromJSON(new TextDecoder().decode(f.data));
          const kcl = parseKCL(buildKCL(verts, flags, { allowEmpty: flags.length === 0 }));
          d.change("Import KCL from JSON", () => { d.kcl = kcl; });
          d.kclGeometryChanged = false;
          d.setKCL(kcl, false);
          vp.frameAll();
          toast.success(`Collision imported: ${kcl.count.toLocaleString()} triangles`);
        } catch (e: any) { dialogs.alert({ title: "Import failed", description: e.message }); }
        break;
      }
      case "importOBJCollision": return this.importObjCollision();
      case "referenceModel": return this.loadReferenceModel();
      case "szsContents": return dialogs.open("szs", {});
      case "objflow": return this.loadObjFlow();
      case "stageSettings": {
        if (!d.kmp.STGI[0]) { toast.warning("This track has no track settings (STGI)"); break; }
        return dialogs.open("trackSettings");
      }
      case "preferences": return this.cmd("settingsDialog");
      case "settingsDialog": return dialogs.open("settings");
      case "gameText": return dialogs.open("gameText", { search: "" });
      case "gameScreens": return dialogs.open("gameScreens");
      case "cups": return dialogs.open("cups", {});
      case "thp": return dialogs.open("thp", {});
      case "trackNameText": {
        // The name of the open track in the game's text (Common.bmg), found by its English name.
        const file = this.currentTrackFile() || this.doc.fileName || "";
        return dialogs.open("gameText", { search: trackLabel(file) !== file ? trackLabel(file) : "" });
      }
      case "help": return dialogs.open("help", { tab: "start" });
      case "shortcuts": return dialogs.open("help", { tab: "keys" });
      case "workspace": return dialogs.open("workspace", {});
      case "audio": return dialogs.open("audio", {});
      case "riivolution": return dialogs.open("riivolution", {});
      case "assets": return this.openAssetEditor();
      case "gameParams": {
        const common = this.workspacePath("Race", "Common.szs");
        if (!common) return toast.warning("Choose the game folder first", { description: "The game data files (.bin, .bcp, .bsp) are in Race/Common.szs of the game folder." });
        return this.openArchiveWindow(common, "params");
      }
      case "workspaceEffects": return this.workspace() ? dialogs.open("effects", { workspace: true }) : toast.warning("Choose the game folder first", { description: "The effects are read from every archive of the game folder." });
      case "effects": return this.doc.szs ? dialogs.open("effects", {}) : toast.warning("Open a track archive (.szs) to edit its effects.");
      case "lighting": return this.doc.szs ? dialogs.open("params", { mode: "lighting" }) : toast.warning("Open a track archive (.szs) to edit its lighting.");
      case "sky": return this.doc.szs ? dialogs.open("sky", {}) : toast.warning("Open a track archive (.szs) to edit its sky.");
      case "dolphin": return this.openInDolphin();
      case "ghosts": return dialogs.open("ghosts", {});
      case "ghostRecord": return dialogs.open("ghostRecord", {});
      case "trackGhosts": return this.workspace() ? dialogs.open("trackGhosts", {}) : toast.warning("Choose the game folder first", { description: "A track's ghosts are in Race/TimeAttack, in the game folder." });
      case "materials": return this.doc.szs ? dialogs.open("materials", {}) : toast.warning("Open a track archive (.szs) to edit its materials.");
      case "trackAnimations": return this.editTrackAnimations();
      case "trackScene": return this.editTrackScene();
      case "sculpt": return this.doc.szs ? dialogs.open("sculpt", {}) : toast.warning("Open a track archive (.szs) to sculpt its model.");
      case "addStreet": return this.addStreet();
      case "primitive": return this.doc.szs ? dialogs.open("primitive", {}) : toast.warning("Open a track archive (.szs) to add a primitive model.");
      case "versions": return this.doc.filePath && hasBackend ? dialogs.open("versions", {}) : toast.warning("Save the track first", { description: "Versions are kept each time a track file is saved." });
      case "fog": return this.doc.szs ? dialogs.open("fog", {}) : toast.warning("Open a track archive (.szs) to edit its fog.");
      case "drivePreview": return this.startDrivePreview();
      case "postEffects": return this.doc.szs ? dialogs.open("postEffects", {}) : toast.warning("Open a track archive (.szs) to edit its bloom and depth of field.");
      case "mapColour": return this.workspace() ? dialogs.open("mapColour", {}) : toast.warning("Choose the game folder first");
      case "minimap": return this.doc.szs ? dialogs.open("minimap", {}) : toast.warning("Open a track archive (.szs) to edit its minimap.");
      case "trackObjects": return this.doc.szs ? this.openTrackObjects() : toast.warning("Open a track archive (.szs) to edit its objects.");
      case "about": return dialogs.open("about", {});
      case "tour": this.tourActive = true; this.bump("ui"); break;
    }
  }

  async newTrack({ showCreated = true, inPlace = false } = {}): Promise<boolean> {
    const d = this.doc;
    const res: any = await dialogs.open("generator", { hasSzs: !!d.szs });
    if (!res) return false;
    const separate = hasBackend && !inPlace;
    if (!separate && !res.keepSzs && !(await this.confirmDiscard())) return false;
    return this.withBusy("Building the track…", async () => {
      try {
        const szs = res.keepSzs ? d.szs : null;
        const { out, tree, kclBytes } = await generateTrackArchive(res.points, res.params, szs, (text) => { this.busy = text; this.bump("ui"); }, this.workspace() ? this.workspacePath("Race", "Course") : "", this.generatorHelp("Building the track…"));
        trackDraft.forget();
        if (separate) {
          // The generator is a modal here. Only the completed track belongs in a separate 3D
          // editor; the current document and its unsaved work must stay untouched.
          await api.openEditorWindow({ name: "New Track.szs", data: buildU8(tree), view: "visual",
            ...(showCreated ? { created: { length: out.length, tris: kclBytes ? parseKCL(kclBytes).count : 0, keptSzs: !!szs } } : {}) });
          return true;
        }
        d.reset();
        d.szs = tree;
        this.diskVersion = null;
        this.clearCupTrackLink();
        d.kmp = out.kmp;
        d.kcl = parseKCL(kclBytes);
        d.kclGeometryChanged = false;
        d.extraModel = out.model;
        d.fileKind = "szs";
        d.fileName = "New Track.szs";
        d.loaded();
        await this.assets?.setTrack(d.szs);
        this.collisionTabView = false;
        this.setTab("outline");
        this.settings.displayMode = "visual";
        this.applyViewSettings(); this.bump("settings");
        this.enterEditor();
        d.dirty = true;
        this.bump("doc");
        if (showCreated) void dialogs.open("trackCreated", { length: out.length, tris: d.kcl.count, keptSzs: !!szs });
        return true;
      } catch (e: any) {
        console.error(e);
        dialogs.alert({ title: "Track generation failed", description: e.message });
        return false;
      }
    });
  }

  // The street creator: a road (or a ring) shaped like a new track's, in its own space, then put on
  // the track where the person clicks, turned along the view. It joins the track's model, collision
  // and objects in one step, and stays a road: it can be moved like a model piece (its collision and
  // objects follow) and changed again with editStreet. No start line, checkpoints or routes of its own.
  async addStreet() {
    const d = this.doc, node = d.szs && findFile(d.szs, "course_model.brres");
    if (!node) return toast.warning("Open a track with course_model.brres to add a road to it.");
    if (!hasBackend) return toast.warning("Adding a road needs the desktop app", { description: "Its model is built with the included model converter." });
    const res: any = await dialogs.open("street", {});
    if (!res) return;
    const join = res.params.open === false ? "none" : res.params.join || "none";
    const params = { ...res.params, join };
    const vp = this.viewport;
    const view = vp ? [vp.controls.target.x - vp.camera.position.x, vp.controls.target.z - vp.camera.position.z] : [0, 1];
    if (join === "none") {
      const point = await this.pickPoint("Click on the track where the road goes (its middle) · Esc for the centre of the view");
      const target = point || vp?.viewCenterPoint() || [0, 0, 0];
      // Along the view, in steps of 15°, so that roads put one after the other line up.
      const step = Math.PI / 12, angle = Math.round(Math.atan2(view[0], view[1]) / step) * step;
      const xs = res.points.map((p: any) => p.x), zs = res.points.map((p: any) => p.z);
      const anchor = [(Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2];
      const matrix = streetMatrix(target, Math.hypot(view[0], view[1]) > 1 ? [Math.sin(angle), Math.cos(angle)] : [0, 1], anchor);
      return this.buildStreet(null, res.points, params, matrix);
    }
    // An end joins the track where it is clicked, or the end of a road added before when the click
    // is near one (it carries that road on). Esc: not added; the street creator keeps the road.
    const ends = streetEnds(this.primitiveStore().primitives);
    const pick = async (which: string) => {
      const point = await this.pickPoint(`Click on the track where end ${which} joins it (near the end of a road added before: it carries it on) · Esc to cancel`);
      if (!point) return null;
      const end = nearestEnd(ends, point);
      return { point: end ? end.pos : point, end };
    };
    const notAdded = () => toast.message("The road was not added", { description: "Add a road opens it again as you left it." });
    const a = await pick("A");
    if (!a) return notAdded();
    try {
      if (join === "a") {
        // Along the track's enemy route there (the way the camera looks along it), or on from the road.
        let into: number[] = a.end ? a.end.out : this.travelDirection(a.point);
        if (!a.end && into[0] * view[0] + into[1] * view[1] < 0) into = [-into[0], -into[1]];
        return await this.buildStreet(null, res.points, params, joinEndA(res.points, a.point, into));
      }
      const b = await pick("B");
      if (!b) return notAdded();
      const fitted = fitBetween(res.points, a.point, b.point);
      const note = Math.abs(fitted.stretch - 1) > 0.02 ? `It was ${fitted.stretch > 1 ? "stretched" : "shortened"} to ${Math.round(fitted.stretch * 100)}% of its length to reach both places.` : "";
      return await this.buildStreet(null, fitted.points, params, fitted.matrix, note);
    } catch (e: any) {
      dialogs.alert({ title: "Could not add the road", description: e.message });
    }
  }

  // Opens a road of the street creator again; Apply builds it again where it stands now.
  async editStreet(id: number) {
    const entry = this.primitiveStore().primitives.find((p: any) => p.id === id);
    if (!entry || !isStreet(entry)) return toast.error("This road is no longer in the track");
    const res: any = await dialogs.open("street", { initial: { points: entry.spec.points, params: entry.spec.params } });
    if (res) await this.buildStreet(id, res.points, res.params, entry.matrix);
  }

  // Takes a road of the street creator out of the track: its polygons, collision and objects.
  removeStreet(id: number) {
    const d = this.doc, node = d.szs && findFile(d.szs, "course_model.brres");
    const store = this.primitiveStore(), entry = store.primitives.find((p: any) => p.id === id);
    if (!node || !entry) return toast.error("This road is no longer in the track");
    let data: Uint8Array = node.data;
    for (const part of entry.parts) { try { data = clearBRRESPolygon(data, entry.model, part); } catch { /* deleted since */ } }
    const old = matchTriangles(d.kcl, entryCollision(entry));
    // The track's walls the road had taken out come back.
    const walls = entry.removedWalls || [];
    const collision = old.length || walls.length ? editTriangles(d.kcl, old, walls.map((w: any) => w.tri), walls.map((w: any) => w.flag)) : null;
    const kcl = collision && parseKCL(buildKCL(collision.verts, collision.flags));
    const gobjs = d.kmp.GOBJ.filter((o: any) => !(entry.objects || []).some((k: any) => k.objectId === o.objectId && Math.hypot(o.pos[0] - k.pos[0], o.pos[1] - k.pos[1], o.pos[2] - k.pos[2]) < 10));
    store.primitives = store.primitives.filter((p: any) => p !== entry);
    this.viewport?.selectGeometry(null);
    d.change(`Remove ${primitiveName(entry)}`, () => {
      node.data = data;
      if (kcl) d.setKCL(kcl, true);
      d.kmp.GOBJ = gobjs;
      this.writePrimitiveStore(store);
    }, { structural: true, archivePaths: [PRIMITIVE_STORE_PATH] });
    d.emit("model");
    void this.assets?.setTrack(d.szs);
    this.bump("doc");
    toast.success(`${primitiveName(entry)} removed`, { description: `${old.length.toLocaleString()} collision triangles went with it.${walls.length ? ` ${walls.length.toLocaleString()} wall triangles of the track it had taken out are back.` : ""} Ctrl+Z brings it back.` });
  }

  // Builds a road at `matrix` (its own space to the track) and puts it in the track in one Undo step,
  // in place of road `id` when it is given.
  private async buildStreet(id: number | null, points: any[], rawParams: any, matrix: number[], note = "") {
    const d = this.doc, node = d.szs && findFile(d.szs, "course_model.brres");
    if (!node) return;
    const { groundAt: _drop, ...params } = { ...rawParams, street: true };
    await this.withBusy(id ? "Changing the road…" : "Building the road…", async () => {
      try {
        const store = this.primitiveStore(), entry = id ? store.primitives.find((p: any) => p.id === id) : null;
        if (id && !entry) throw new Error("This road is no longer in the track");
        // What the road it replaces put in the track: its polygons, collision and objects.
        let data: Uint8Array = node.data;
        if (entry) for (const part of entry.parts) { try { data = clearBRRESPolygon(data, entry.model, part); } catch { /* deleted since */ } }
        const oldTris = entry ? matchTriangles(d.kcl, entryCollision(entry)) : [];
        const gobjs = d.kmp.GOBJ.filter((o: any) => !(entry?.objects || []).some((k: any) => k.objectId === o.objectId && Math.hypot(o.pos[0] - k.pos[0], o.pos[1] - k.pos[1], o.pos[2] - k.pos[2]) < 10));
        // The ground under the road (its pillars), without the road it replaces.
        const without = oldTris.length ? editTriangles(d.kcl, oldTris, [], 0) : null;
        const heights = without ? new HeightMap({ verts: without.verts, flags: without.flags, count: without.flags.length }) : d.heights;
        const record: (number | null)[] = [];
        const out = buildStreet(points, params, (x: number, z: number, top: number) => {
          const p = applyMatrix(matrix, [x, top, z]), g = heights?.groundBelow(p[0], p[2], p[1], 0);
          return g === null || g === undefined ? null : top - (p[1] - g) / (matrix[5] || 1);
        }, record);
        const place = (v: number[]) => [...applyMatrix(matrix, v.slice(0, 3)), ...applyMatrix(matrix, v.slice(3, 6)), ...applyMatrix(matrix, v.slice(6, 9))];
        const tris: number[][] = [];
        for (let t = 0; t < out.flags.length; t++) tris.push(place(Array.from(out.verts.subarray(t * 9, t * 9 + 9))));
        // The track's walls standing on the new road (not other roads' own): taken out if the
        // person agrees, and kept with the road so that removing it puts them back.
        const others = new Set<number>(store.primitives.filter((p: any) => p !== entry && isStreet(p)).flatMap((p: any) => matchTriangles(d.kcl, entryCollision(p))));
        for (const t of oldTris) others.add(t);
        // Walls the person chose to keep before (by their middle) are not asked about again.
        const middle = (t: number) => [0, 1, 2].map((c) => Math.round((d.kcl.verts[t * 9 + c] + d.kcl.verts[t * 9 + 3 + c] + d.kcl.verts[t * 9 + 6 + c]) / 3));
        const keptBefore: number[][] = entry?.keptWalls || [];
        const walls = wallsOnRoad(d.kcl, drivableTriangles(tris, out.flags), { skip: others })
          .filter((t: number) => { const m = middle(t); return !keptBefore.some((k) => Math.hypot(k[0] - m[0], k[1] - m[1], k[2] - m[2]) < 5); });
        let removed: number[] = [], kept: number[][] = [];
        if (walls.length) {
          this.busy = null; this.bump("ui");
          const answer = await dialogs.choose({
            title: "Take out the track's walls on the road?",
            description: `${walls.length.toLocaleString()} wall triangle${walls.length === 1 ? " of the track stands" : "s of the track stand"} on the new road, where karts would hit ${walls.length === 1 ? "it" : "them"}. Only the collision is taken out: a wall that is part of the track's model stays visible. Whole triangles go, so the opening can be a little wider than the road. Removing the road puts them back.`,
            confirmLabel: "Take them out", otherLabel: "Keep them",
          });
          if (!answer) { toast.message(id ? "The road was not changed" : "The road was not added"); return; }
          if (answer !== "other") removed = walls; else kept = walls.map(middle);
          this.busy = id ? "Changing the road…" : "Building the road…"; this.bump("ui");
        }
        const takenOut = removed.map((t) => ({ tri: Array.from(d.kcl.verts.subarray(t * 9, t * 9 + 9), (v: number) => Math.round(v * 100) / 100), flag: d.kcl.flags[t] }));
        const collision = editTriangles(d.kcl, [...oldTris, ...removed], tris, out.flags);
        if (collision.flags.length > KCL_MAX_TRIANGLES) throw new Error(`The collision would have ${collision.flags.length.toLocaleString()} triangles, more than the ${KCL_MAX_TRIANGLES.toLocaleString()} the editor can save. Make the road shorter or simpler.`);
        const kcl = parseKCL(buildKCL(collision.verts, collision.flags));
        // Objects along the road go with it; weather stays in the middle of the track, once.
        let added = out.kmp.GOBJ.filter((o: any) => !STREET_FIXED_OBJECTS.has(o.objectId) || !gobjs.some((g: any) => g.objectId === o.objectId))
          .map((o: any) => STREET_FIXED_OBJECTS.has(o.objectId) ? o : { ...o, pos: applyMatrix(matrix, o.pos), rot: [o.rot?.[0] || 0, turnedYaw(matrix, o.rot?.[1] || 0), o.rot?.[2] || 0] });
        this.busy = "Adding the road to the track model…"; this.bump("ui");
        const model = await api.generatedStreet(data, { ...out.model, tris: out.model.tris.map((tri: any) => ({ ...tri, v: place(tri.v) })) });
        const before = parseBRRES(data), after = parseBRRES(model.data);
        const course = after.models.find((m: any) => m.name === "course") || after.models[0];
        const oldNames = new Set((before.models.find((m: any) => m.name === course.name)?.objects || []).map((o: any) => o.name));
        const parts: string[] = course.objects.filter((o: any) => !oldNames.has(o.name)).map((o: any) => o.name);
        if (!parts.length) throw new Error("The road was not found in the track model after adding it");
        // The files its objects need (effects, item boxes), from the game's tracks.
        const wanted = [...new Set<string>(added.flatMap((o: any) => OBJECT_FILES[o.objectId] || []))].filter((p) => !findFile(d.szs, p));
        const copies = newSzsTree();
        const holder = { kmp: { GOBJ: added } };
        // "Leave these objects out" takes them off the list.
        if (wanted.length) { await addObjectFiles(holder, copies, this.workspace() ? this.workspacePath("Race", "Course") : "", (text) => { this.busy = text; this.bump("ui"); }, this.generatorHelp(id ? "Changing the road…" : "Building the road…")); added = holder.kmp.GOBJ; }
        const files = wanted.flatMap((path) => { const found = findFile(copies, path); return found ? [{ path, data: found.data }] : []; });
        const removedWalls = [...(entry?.removedWalls || []), ...takenOut], keptWalls = [...keptBefore, ...kept];
        const record2 = { model: course.name, parts, spec: { shape: "street", points: points.map((p: any) => ({ ...p })), params, ground: record }, color: "", collision: 0, matrix, ...(removedWalls.length ? { removedWalls } : {}), ...(keptWalls.length ? { keptWalls } : {}),
          objects: added.map((o: any) => ({ objectId: o.objectId, pos: [...o.pos], ...(STREET_FIXED_OBJECTS.has(o.objectId) ? { fixed: true } : {}) })) };
        const saved = entry ? Object.assign(entry, record2) : { id: nextPrimitiveId(store), ...record2 };
        if (!entry) store.primitives.push(saved);
        this.viewport?.selectGeometry(null);
        d.change(entry ? `Edit ${primitiveName(saved)}` : "Add road", () => {
          node.data = model.data;
          d.setKCL(kcl, true);
          for (const f of files) setFilePath(d.szs, f.path, f.data);
          d.kmp.GOBJ = [...gobjs, ...added];
          this.writePrimitiveStore(store);
        }, { structural: true, archivePaths: [...files.map((f) => f.path), PRIMITIVE_STORE_PATH] });
        if (!entry) streetDraft.forget();
        d.emit("model");
        await this.assets?.setTrack(d.szs);
        const indices = parts.map((name) => course.objects.findIndex((o: any) => o.name === name)).filter((i) => i >= 0);
        if (indices.length) this.viewport?.selectModelParts(indices);
        this.bump("doc");
        const extras = [added.some((o: any) => o.objectId === 0x65) && "item boxes", out.lamps && `${out.lamps} street lamps`, params.weather && params.weather !== "none" && "weather"].filter(Boolean);
        const wallNote = removed.length ? ` ${removed.length.toLocaleString()} wall triangles of the track were taken out.` : "";
        toast.success(entry ? `${primitiveName(saved)} changed` : "Road added", { description: `${out.flags.length.toLocaleString()} collision triangles${extras.length ? `, ${extras.join(", ")}` : ""}.${wallNote}${note ? ` ${note}` : ""} Move or turn it with the toolbar: its collision and objects follow. Edit this road… in the Inspector changes it. Ctrl+Z takes it back.${model.warnings?.length ? ` ${model.warnings[0]}` : ""}` });
      } catch (e: any) {
        console.error(e);
        dialogs.alert({ title: id ? "Could not change the road" : "Could not add the road", description: e.message });
      }
    });
  }

  async importObjCollision() {
    const f = await api.openFile(FILTERS.obj, "Import OBJ as collision");
    if (!f) return;
    let groups: any[];
    try { groups = parseOBJ(new TextDecoder().decode(f.data)); } catch (e: any) { return dialogs.alert({ title: "Invalid OBJ", description: e.message }); }
    if (!groups.length) return dialogs.alert({ title: "Invalid OBJ", description: "No faces found." });
    const res: any = await dialogs.open("importObj", { groups });
    if (!res) return;
    const verts: number[] = [], flags: number[] = [];
    for (const g of groups) {
      const flag = res.flags[g.material];
      for (let i = 0; i < g.verts.length; i += 9) {
        for (let k = 0; k < 9; k += 3) {
          const x = g.verts[i + k] * res.scale, y = g.verts[i + k + 1] * res.scale, z = g.verts[i + k + 2] * res.scale;
          if (res.zUp) verts.push(x, z, -y); else verts.push(x, y, z);
        }
        flags.push(flag);
        // The other side of a wall, for models whose faces are not all turned to the road.
        const at = verts.length - 9, tri = [0, 3, 6].map((c) => verts.slice(at + c, at + c + 3));
        if (res.bothSides && KCL_SOLID_TYPES.has(flag & 0x1f) && !isFloorTriangle(tri)) { verts.push(...tri[0], ...tri[2], ...tri[1]); flags.push(flag); }
      }
    }
    await this.withBusy("Building collision…", async () => {
      try {
        const kcl = parseKCL(buildKCL(verts, flags));
        const d = this.doc;
        d.change("Import OBJ collision", () => { d.kcl = kcl; });
        d.kclGeometryChanged = false;
        d.setKCL(kcl, false);
        this.viewport.frameAll();
        toast.success(`Collision built: ${kcl.count.toLocaleString()} triangles`);
      } catch (e: any) {
        dialogs.alert({ title: "Could not build the collision", description: e.message });
      }
    });
  }

  // Reference model: any BRRES (custom objects/tracks), a model inside an SZS, or an OBJ.
  async loadReferenceModel() {
    const f = await api.openFile(FILTERS.model, "Load reference model");
    if (!f) return;
    try {
      let bytes = f.data;
      bytes = await api.decodeArchiveBytes(bytes, f.path, this.commonPath || this.partsFolder());
      const root = new THREE.Group();
      let label = "";
      if (isBRRES(bytes) || isU8(bytes)) {
        const archives = isU8(bytes)
          ? listFiles(parseU8(bytes)).filter((x: any) => /\.brres$/i.test(x.path) && !/map_model|vrcorn/i.test(x.path)).map((x: any) => x.node.data)
          : [bytes];
        let models = 0;
        for (const data of archives) {
          const b = parseBRRES(data);
          const m = mainModel(b, f.name.replace(/\.\w+$/, ""));
          if (!m) continue;
          root.add(new BrresModelBuilder(b).build(m, { skinned: false }));
          models++;
        }
        if (!models) throw new Error("No 3D model found in this file");
        label = `${models} model${models > 1 ? "s" : ""} from ${f.name}`;
      } else {
        const groups = parseOBJ(new TextDecoder().decode(bytes));
        groups.forEach((g: any, i: number) => {
          const geom = new THREE.BufferGeometry();
          geom.setAttribute("position", new THREE.BufferAttribute(g.verts, 3));
          geom.computeVertexNormals();
          root.add(new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ color: new THREE.Color().setHSL((i * 0.17) % 1, 0.35, 0.55), side: THREE.DoubleSide })));
        });
        label = `${groups.length} materials from ${f.name}`;
      }
      this.viewport.setReferenceModel(root);
      this.viewport.frameBox(new THREE.Box3().setFromObject(root));
      toast.success("Reference model loaded", { description: `${label}. Toggle it in View › Layers.` });
    } catch (e: any) {
      dialogs.alert({ title: "Could not load the model", description: e.message });
    }
  }

  // Loose track files dropped together (course_model.brres, course.kcl, course.kmp, object .brres…)
  // are assembled into a new SZS archive in memory.
  // point: where the files were dropped on the track (used for 3D models).
  async loadFiles(files: { name: string; data: Uint8Array }[], point: number[] | null = null, { newWindow = false } = {}) {
    if (files.some((f) => MODEL_FILE.test(f.name))) return this.importDroppedModels(files, point);
    if (newWindow && files.length > 1 && files.every((f) => /\.(szs|wlz|wbz|wu8)$/i.test(f.name))) {
      for (const file of files) await this.loadFile({ path: null, ...file }, { newWindow: true });
      return;
    }
    if (files.length === 1) return this.loadFile({ path: null, ...files[0] }, { newWindow });
    if (newWindow && hasBackend) {
      const tree = newSzsTree();
      for (const file of files) setFile(tree, file.name, await api.decodeArchiveBytes(file.data, null, this.commonPath || this.partsFolder()));
      return this.openEditorWindow({ name: "Custom Track.szs", data: buildU8(tree) });
    }
    if (!(await this.confirmDiscard())) return;
    const d = this.doc;
    await this.withBusy("Assembling track files…", async () => {
      try {
        const read: any = { szs: newSzsTree() };
        for (const f of files) {
          let data = f.data;
          if (/\.(kmp|kcl|brres)$/i.test(f.name)) data = await api.decodeArchiveBytes(data, null, this.commonPath || this.partsFolder());
          setFile(read.szs, f.name, data);
        }
        const kmp = findFile(read.szs, "course.kmp"), kcl = findFile(read.szs, "course.kcl");
        if (kmp) read.kmp = parseKMP(kmp.data);
        if (kcl) read.kcl = parseKCL(kcl.data);
        d.reset();
        this.diskVersion = null;
        this.clearCupTrackLink();
        Object.assign(d, read);
        d.fileKind = "szs";
        d.fileName = "Custom Track.szs";
        d.loaded();
        this.enterEditor();
        d.dirty = true;
        await this.loadTrackAssets();
        toast.success(`${files.length} files assembled into a new SZS`, { description: "Use Save as to write the .szs archive." });
      } catch (e: any) {
        console.error(e);
        dialogs.alert({ title: "Could not open these files", description: e.message });
      }
    });
  }

  // Race/Common.szs: official object list + shared object models.
  async loadObjFlow() {
    const f = await api.openFile(FILTERS.objflow, "Open Race/Common.szs (or ObjFlow.bin)");
    if (f) await this.applyCommon(f, false);
  }

  async loadCommonFrom(path: string, quiet: boolean) {
    try { return await this.applyCommon(await api.readPath(path), quiet); }
    catch (e: any) { if (!quiet) dialogs.alert({ title: "Could not read Common.szs", description: e.message }); return false; }
  }

  async applyCommon({ path, data }: { path: string | null; data: Uint8Array }, quiet: boolean) {
    try {
      let bytes = data;
      bytes = await api.decodeArchiveBytes(bytes, path, this.commonPath || this.partsFolder());
      let tree = null;
      if (isU8(bytes)) {
        tree = parseU8(bytes);
        const node = findFile(tree, "ObjFlow.bin");
        if (!node) throw new Error("ObjFlow.bin was not found in this archive (use Race/Common.szs)");
        bytes = node.data;
      }
      const parsed = parseObjFlow(bytes);
      const names = Object.fromEntries(Object.entries(parsed).map(([id, v]: any) => [id, v.name]));
      const resources = Object.fromEntries(Object.entries(parsed).map(([id, v]: any) => [id, v.resources]));
      this.objectNames = { ...BUILTIN_OBJECTS, ...Object.fromEntries(Object.entries(names).map(([k, v]) => [Number(k), v as string])) };
      this.assets.setObjectInfo(Object.fromEntries(Object.entries(parsed).map(([k, v]) => [Number(k), v])));
      if (tree) this.assets.setCommon(tree);
      if (tree && path) { this.commonPath = path; void this.loadKartModel(true); }
      this.saveSettings({ objectNames: names, objectResources: resources, ...(tree && path ? { commonPath: path } : {}) });
      this.viewport.clearCache();
      this.bump("doc", "settings");
      if (!quiet) toast.success(`${Object.keys(names).length} object names loaded`, { description: tree ? "Shared object models are available too." : undefined });
      return true;
    } catch (e: any) {
      if (!quiet) dialogs.alert({ title: "Could not read the object list", description: e.message });
      return false;
    }
  }

  async pickObject(current: number, purpose: "add" | "change" = "change"): Promise<number | null> {
    return dialogs.open("objectPicker", { current, purpose }) as Promise<number | null>;
  }

  // ---- Placing / painting -----------------------------------------------------------------
  startPlacing(kind: string, extra: any = {}) {
    if (kind === "STGI" || !this.viewport) return;
    this.viewport.setTool({ type: "place", kind, ...extra });
  }

  // Shared by the 3D viewport and the flat map so both placement modes use
  // the same document operation, selection and undo history.
  // `single`: one element per Add, whatever its kind (the 2D map unless "Add several" is on).
  placeAt(point: number[], shift = false, single = false) {
    const t = this.viewport?.tool;
    if (t?.type !== "place") return;
    if (t.kind === "PICK") {
      const done = this.pointPick;
      this.pointPick = null;
      this.viewport.setTool(null);
      done?.(point);
      return;
    }
    this.ops.add(t.kind, point, { objectId: t.objectId, settings: t.settings, scale: t.scale, presence: t.presence, files: t.files });
    if (single || (!PATH_KINDS.includes(t.kind) && !shift)) this.viewport.setTool(null);
  }

  startPainting() {
    if (!this.doc.kcl) return toast.warning("Load or create a collision first.");
    this.viewport.setTool({ type: "paint" });
    this.setTab("collision", true);
  }

  startGeometryEditing(target: "collision" | "model") {
    if (target === "collision" && !this.doc.kcl) return toast.warning("Load collision first.");
    if (target === "model" && !(this.doc.szs && findFile(this.doc.szs, "course_model.brres"))) return toast.warning("Load a track with course_model.brres first.");
    if (target === "model") {
      this.setSetting("modelEditing", true);
      this.viewport.setTool(null);
      this.setTab("outline");
      return;
    }
    this.viewport.setTool({ type: "geometry", target });
    this.setTab("collision", true);
  }

  stopTool() { this.viewport?.setTool(null); }

  get paintFlag() { return makeFlag(this.paint.type, this.paint.variant, this.paint.shadow); }
  // Whether the brush places a gate across the road (a trigger type, with the gate choice on).
  get paintsGate() { return GATE_TYPES.has(this.paint.type) && this.paint.gate; }

  // The way karts go at a point: along the nearest enemy route, else the way the camera looks.
  private travelDirection(point: number[]): [number, number] {
    const along = routeDirection(this.doc.kmp.ENPT, point);
    if (along) return along as [number, number];
    const look = new THREE.Vector3();
    this.viewport.camera.getWorldDirection(look);
    return [look.x, look.z];
  }

  // A trigger gate where the road was clicked: an upright rectangle across the road (wall to wall),
  // facing the karts, with the brush's type and variant; with gateBack, just before it one facing
  // ahead with backVariant, for karts going back. The road keeps its own collision.
  addTriggerGate(point: number[]) {
    const kcl = this.doc.kcl, vp = this.viewport;
    if (!kcl || !vp) return;
    const groundAt = (x: number, y: number, z: number) => {
      const g = vp.groundBelow(x, y, z);
      return g ? { y: g.y, normalY: g.normalY, type: g.tri >= 0 ? kcl.flags[g.tri] & 0x1f : 0 } : null;
    };
    const gate = gateAcross(point, this.travelDirection(point), groundAt);
    const { type, variant, shadow, gateBack, backVariant } = this.paint, count = kcl.count;
    const tris = gatePair(gate, variant, gateBack ? backVariant : null);
    const verts = new Float32Array((count + tris.length) * 9), flags = new Uint16Array(count + tris.length);
    verts.set(kcl.verts.subarray(0, count * 9));
    flags.set(kcl.flags.subarray(0, count));
    tris.forEach((t: { tri: number[]; variant: number }, i: number) => { verts.set(t.tri, (count + i) * 9); flags[count + i] = makeFlag(type, t.variant, shadow); });
    const next = parseKCL(buildKCL(verts, flags));
    const name = (KCL_TYPES as any[]).find((t) => t.id === type)?.name || "Trigger";
    this.doc.change(`Add ${name} gate`, () => { this.doc.setKCL(next, true); }, { structural: false });
    const back = gateBack ? ` Going back, karts cross a gate with variant ${backVariant} just before it.` : "";
    toast.success(`${name} gate added (variant ${variant})`, { description: `${Math.round(gate.width)} units wide, across the road, facing the karts: they drive through it, and the road stays road.${back} Select it with Select triangles to move or delete it.` });
  }
  setPaint(patch: Partial<PaintState>) { Object.assign(this.paint, patch); this.bump("ui"); }

  private paintAt(g: any) {
    const p = this.paint, d = this.doc;
    if (!this.painted) return;
    if ((p.brush === "fill" || p.brush === "plane") && this.painted.has(g.tri)) return;
    const flag = this.paintFlag;
    const changed = this.paintTargets(g).filter((t) => d.kcl.flags[t] !== flag);
    for (const t of changed) { d.kcl.flags[t] = flag; this.painted.add(t); }
    this.painted.add(g.tri);
    if (changed.length) this.viewport.refreshKCLColors(changed);
  }

  private paintTargets(g: any): number[] {
    const kcl = this.doc.kcl, p = this.paint;
    if (p.brush === "single") return [g.tri];
    const v = kcl.verts;
    if (p.brush === "radius") {
      const out = [], r2 = p.radius * p.radius;
      for (let t = 0; t < kcl.count; t++) {
        const cx = (v[t * 9] + v[t * 9 + 3] + v[t * 9 + 6]) / 3, cy = (v[t * 9 + 1] + v[t * 9 + 4] + v[t * 9 + 7]) / 3, cz = (v[t * 9 + 2] + v[t * 9 + 5] + v[t * 9 + 8]) / 3;
        if ((cx - g.point[0]) ** 2 + (cy - g.point[1]) ** 2 + (cz - g.point[2]) ** 2 <= r2) out.push(t);
      }
      return out;
    }
    const adj = this.kclAdjacency();
    const seedFlag = kcl.flags[g.tri];
    const normal = (t: number) => {
      const ax = v[t * 9 + 3] - v[t * 9], ay = v[t * 9 + 4] - v[t * 9 + 1], az = v[t * 9 + 5] - v[t * 9 + 2];
      const bx = v[t * 9 + 6] - v[t * 9], by = v[t * 9 + 7] - v[t * 9 + 1], bz = v[t * 9 + 8] - v[t * 9 + 2];
      const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      return n.map((x) => x / l);
    };
    const n0 = normal(g.tri);
    const ok = p.brush === "fill"
      ? (t: number) => kcl.flags[t] === seedFlag
      : (t: number) => { const n = normal(t); return Math.abs(n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2]) > 0.985; };
    const seen = new Set([g.tri]), queue = [g.tri];
    while (queue.length && seen.size < 60000) {
      const t = queue.pop();
      for (const nb of adj[t]) if (!seen.has(nb) && ok(nb)) { seen.add(nb); queue.push(nb); }
    }
    return [...seen];
  }

  private kclAdjacency() {
    const kcl = this.doc.kcl;
    if (this.adjacency?.verts === kcl.verts) return this.adjacency.list;
    const byVertex = new Map<string, number[]>();
    const key = (t: number, k: number) => `${Math.round(kcl.verts[t * 9 + k * 3])},${Math.round(kcl.verts[t * 9 + k * 3 + 1])},${Math.round(kcl.verts[t * 9 + k * 3 + 2])}`;
    for (let t = 0; t < kcl.count; t++) for (let k = 0; k < 3; k++) {
      const kk = key(t, k);
      if (!byVertex.has(kk)) byVertex.set(kk, []);
      byVertex.get(kk).push(t);
    }
    const list: number[][] = Array.from({ length: kcl.count }, () => []);
    for (const tris of byVertex.values()) for (const a of tris) for (const b of tris) if (a !== b) list[a].push(b);
    this.adjacency = { verts: kcl.verts, list };
    return list;
  }

  // ---- Selection helpers --------------------------------------------------------------------
  selectChildren(info: any) { this.doc.select(info.item.points.map((p: any) => String(p.uid))); }

  // The collision that fires cannon `index`: Cannon activator (0x11) triangles of that variant.
  showCannonTrigger(index: number) {
    if (!this.doc.kcl || !this.viewport) return;
    if (this.settings.displayMode === "visual") this.setSetting("displayMode", "both");
    this.viewport.kclHidden.delete(0x11);
    this.viewport.rebuildKCL();
    this.viewport.setKCLHighlight({ mode: "custom", type: 0x11, variant: index });
    const n = this.viewport.kclHighlightCount;
    if (n) toast(`${n} trigger triangle${n === 1 ? "" : "s"} in yellow`, { description: "The highlight is under Collision › Highlight; set it to None to clear it." });
    else toast.warning("This cannon has no trigger", { description: `No Cannon activator collision has variant ${index}, so nothing in the track fires it. Paint one with type Cannon activator and variant ${index}.` });
    this.bump("ui");
  }

  selectObjectsById(id: number) {
    this.doc.select(this.doc.kmp.GOBJ.filter((o: any) => o.objectId === id).map((o: any) => String(o.uid)));
    this.viewport.focusSelection();
  }

  selectAllSimilar() {
    const d = this.doc, p = d.primary;
    if (!p) return;
    let keys: any[];
    if (p.group) keys = p.group.points.map((x: any) => x.uid);
    else if (p.route) keys = p.route.points.map((x: any) => x.uid);
    else if (p.kind === "GOBJ") keys = d.kmp.GOBJ.filter((o: any) => o.objectId === p.item.objectId).map((o: any) => o.uid);
    else if (p.list) keys = p.list.map((x: any) => x.uid);
    if (keys) d.select(keys.map(String));
  }

  toggleLayer(layer: string) {
    const vp = this.viewport;
    vp.layers[layer] = !vp.layers[layer];
    if (layer === "GRID") { this.settings.hideGrid = !vp.layers.GRID; this.saveSettings({ hideGrid: this.settings.hideGrid }); this.bump("settings"); }
    vp.scheduleRebuild();
    vp.applyDisplayMode();
    this.bump("ui", "doc");
  }

  // ---- KMP cameras: corner preview of the selected camera and the intro -----------------------
  cameraFrame = 0; // frame of the selected camera shown in the corner preview
  intro: { frame: number; playing: boolean } | null = null; // intro watched in the 3D view
  private introCache = new Map<number, any[]>();
  private introRaf = 0;

  // Battle end points (MSPT) only matter in battle arenas: shown when the track has some, its file is a
  // battle arena, or it has no checkpoints (arenas have none; every race track does).
  usesBattleEnds(): boolean {
    const k = this.doc.kmp;
    return k.MSPT.length > 0 || trackKind(this.doc.fileName || "") === "battle" || !k.CKPT.some((group: any) => group.points?.length);
  }
  selectedCamera(): number {
    const infos = this.doc.selectedInfos();
    return infos.length === 1 && infos[0].kind === "CAME" ? infos[0].index : -1;
  }
  cameraPoses(index: number) {
    let poses = this.introCache.get(index);
    if (!poses) { poses = simulateCamera(this.doc.kmp, index); this.introCache.set(index, poses); }
    return poses;
  }
  refreshCameraViews() {
    const vp = this.viewport;
    if (!vp) return;
    if (this.intro) { this.showIntroFrame(); return; }
    const i = this.selectedCamera();
    if (i < 0 || !this.settings.cameraPreview) { vp.setCameraInset(null); return; }
    const poses = this.cameraPoses(i);
    vp.setCameraInset(poses[Math.min(this.cameraFrame, poses.length - 1)] || null);
  }
  setCameraFrame(frame: number) { this.cameraFrame = Math.max(0, frame | 0); this.refreshCameraViews(); this.bump("intro"); }
  introTimeline() { return introTimeline(this.doc.kmp); }

  watchIntro(fromFrame = 0) {
    const timeline = this.introTimeline();
    if (!timeline.shots.length) { toast.warning("This track has no intro cameras", { description: "Add shots in the Cameras tab." }); return; }
    this.stopTool();
    this.intro = { frame: Math.max(0, Math.min(fromFrame, timeline.total - 1)), playing: true };
    this.viewport?.setCameraInset(null);
    this.showIntroFrame();
    cancelAnimationFrame(this.introRaf);
    let last = performance.now(), pending = 0;
    const tick = (now: number) => {
      if (!this.intro) return;
      if (this.intro.playing) {
        pending += ((now - last) * 60) / 1000; // the game runs cameras at 60 frames per second
        const steps = Math.floor(pending);
        pending -= steps;
        if (steps) {
          const total = this.introTimeline().total;
          this.intro.frame = Math.min(total - 1, this.intro.frame + steps);
          if (this.intro.frame >= total - 1) {
            this.intro.playing = false;
            // Played from the keyframe timeline: back to editing at the last frame.
            if (this.tab === "cameras") { this.finishIntro(); return; }
          }
          this.showIntroFrame();
          this.bump("intro");
        }
      } else pending = 0;
      last = now;
      this.introRaf = requestAnimationFrame(tick);
    };
    this.introRaf = requestAnimationFrame(tick);
    this.bump("intro", "ui");
  }
  showIntroFrame() {
    if (!this.intro) return;
    const at = introPose(this.doc.kmp, this.introTimeline(), this.intro.frame, this.introCache);
    this.viewport?.setCameraShot(at?.pose ?? null);
  }
  seekIntro(frame: number) { if (!this.intro) return; this.intro.frame = Math.max(0, Math.min(this.introTimeline().total - 1, frame | 0)); this.showIntroFrame(); this.bump("intro"); }
  toggleIntroPlay() {
    if (!this.intro) return;
    if (!this.intro.playing && this.intro.frame >= this.introTimeline().total - 1) this.intro.frame = 0;
    this.intro.playing = !this.intro.playing;
    this.bump("intro");
  }
  stopIntro() {
    if (!this.intro) return;
    cancelAnimationFrame(this.introRaf);
    this.intro = null;
    this.viewport?.setCameraShot(null);
    this.refreshCameraViews();
    this.bump("intro", "ui");
  }
  // Stops playback and goes on editing at the frame it reached (the timeline playhead moves there).
  finishIntro() {
    if (!this.intro) return;
    const frame = this.intro.frame;
    this.stopIntro();
    this.setIntroPlayhead(frame);
  }
  // Play / pause of the keyframe timeline: plays from the playhead (from the start when it is at the end).
  toggleIntroTimelinePlay() {
    if (this.intro) { this.finishIntro(); return; }
    const { total } = this.introTimeline();
    this.watchIntro(this.introPlayhead >= total - 1 ? 0 : this.introPlayhead);
  }

  // Editing the intro chain. The editor view (position, orbit target, field of view) becomes a shot.
  viewPose() {
    const vp = this.viewport;
    return { position: vp.camera.position.toArray().map(Math.round), target: vp.controls.target.toArray().map(Math.round), fov: Math.round(vp.camera.fov * 10) / 10 };
  }
  // Puts the editor view exactly on a camera pose, without the transition of viewFromPose.
  setViewPose(pose: { position: number[]; target: number[]; fov: number } | null) {
    const vp = this.viewport;
    if (!vp || !pose) return;
    vp.camAnim = null;
    vp.setCameraFov(pose.fov || 45);
    vp.camera.position.set(...(pose.position as [number, number, number]));
    vp.controls.target.set(...(pose.target as [number, number, number]));
    vp.controls.update();
    vp.needsRender = true;
  }
  private rewriteIntro(k: any, chain: number[]) { setIntroChain(k, chain); }
  addIntroShot() {
    const view = this.viewPose();
    this.doc.change("Add intro shot", () => {
      const k = this.doc.kmp;
      const cam = { ...make.CAME(view.position), type: 5, viewStart: view.target, viewEnd: [...view.target], zoomStart: view.fov, zoomEnd: view.fov, time: 180 };
      k.CAME.push(cam);
      this.rewriteIntro(k, [...introChain(k), k.CAME.length - 1]);
      this.doc.selection = new Set([String(cam.uid)]);
    });
    this.doc.emit("selection");
  }
  setShotFromView(index: number, part: "position" | "start" | "end") {
    const view = this.viewPose();
    this.doc.change(part === "position" ? "Camera position from view" : `Camera look-at ${part} from view`, () => {
      const cam = this.doc.kmp.CAME[index];
      if (!cam) return;
      if (part === "position") cam.pos = view.position;
      else if (part === "start") { cam.viewStart = view.target; cam.zoomStart = view.fov; }
      else { cam.viewEnd = view.target; cam.zoomEnd = view.fov; }
    });
  }
  // Puts the editor view where a camera is at a frame (to adjust it from there).
  viewFromCamera(index: number, frame = 0) {
    const pose = this.cameraPoses(index)[Math.min(frame, this.cameraPoses(index).length - 1)];
    if (!pose) return;
    const vp = this.viewport;
    vp.setCameraFov(pose.fov);
    vp.animateCamera(new THREE.Vector3(...pose.target), new THREE.Vector3(...pose.position));
  }
  moveIntroShot(index: number, direction: number) {
    const chain = introChain(this.doc.kmp), at = chain.indexOf(index), to = at + direction;
    if (at < 0 || to < 0 || to >= chain.length) return;
    [chain[at], chain[to]] = [chain[to], chain[at]];
    this.doc.change("Reorder intro", () => this.rewriteIntro(this.doc.kmp, chain));
  }
  removeFromIntro(index: number) {
    this.doc.change("Remove shot from intro", () => this.rewriteIntro(this.doc.kmp, introChain(this.doc.kmp).filter((i) => i !== index)));
  }
  appendToIntro(index: number) {
    this.doc.change("Add camera to intro", () => this.rewriteIntro(this.doc.kmp, [...introChain(this.doc.kmp).filter((i) => i !== index), index]));
  }
  // ---- Intro keyframes (Cameras tab timeline) ----
  // The playhead is a frame of the whole intro; the corner preview shows the intro there.
  introPlayhead = 0;
  introKeyframes() { return introKeyframes(this.doc.kmp); }
  // Keyframe under the playhead (within 2 frames), if any.
  introKeyAtPlayhead() {
    return this.introKeyframes().keys.find((k: any) => Math.abs(k.frame - this.introPlayhead) <= 2) || null;
  }
  setIntroPlayhead(frame: number) {
    const timeline = this.introTimeline();
    this.introPlayhead = Math.max(0, Math.round(frame));
    if (timeline.shots.length) {
      const f = Math.min(this.introPlayhead, timeline.total - 1);
      const shot = timeline.shots.find((s: any) => f < s.start + s.frames) || timeline.shots[timeline.shots.length - 1];
      const uid = String(this.doc.kmp.CAME[shot.index].uid);
      if (this.doc.selection.size !== 1 || !this.doc.selection.has(uid)) this.doc.select([uid]);
      this.cameraFrame = f - shot.start;
      this.refreshCameraViews();
      if (this.settings.introFollow && !this.intro) this.setViewPose(this.introPoseAtPlayhead());
    }
    this.bump("intro");
  }
  // The intro camera at the playhead: a keyframe's own pose on a keyframe (the start of the next
  // shot at a cut), the last pose after the end.
  introPoseAtPlayhead() {
    const key = this.introKeyAtPlayhead();
    if (key) return key.pose;
    const timeline = this.introTimeline();
    if (!timeline.total) return null;
    return introPose(this.doc.kmp, timeline, Math.min(this.introPlayhead, timeline.total - 1), this.introCache)?.pose ?? null;
  }
  // Moves the playhead to the previous / next keyframe.
  stepIntroKey(direction: -1 | 1) {
    const { keys } = this.introKeyframes();
    const head = this.intro ? this.intro.frame : this.introPlayhead;
    const key = direction < 0 ? [...keys].reverse().find((k: any) => k.frame < head - 2) : keys.find((k: any) => k.frame > head + 2);
    if (!key) return;
    if (this.intro) this.finishIntro();
    this.setIntroPlayhead(key.frame);
  }
  // Changes a keyframe's pose from typed values; `side` as in setKeyPose.
  setIntroKeyPose(key: any, pose: { position: number[]; target: number[]; fov: number }, side: "both" | "before" | "after" = "both") {
    if (![...pose.position, ...pose.target, pose.fov].every(Number.isFinite)) return;
    this.editIntro("Intro keyframe", (k) => { setKeyPose(k, key, pose, side); });
    this.setIntroPlayhead(key.frame);
  }
  // Rewrites intro shots that the game plays differently from the preview (see introShotIssues).
  fixIntroCameras() {
    let fixed = 0;
    this.editIntro("Fix intro cameras", (k) => { fixed = fixIntroShots(k); });
    this.setIntroPlayhead(this.introPlayhead);
    toast.success(`${fixed} intro camera${fixed === 1 ? "" : "s"} fixed`, { description: "They now play in the game as the preview shows them. Save the SZS to keep it." });
  }
  // Removes the cut at a keyframe: the shot before now ends where the next one starts.
  joinIntroCut(key: any) {
    if (!key.afterPose || key.before === null) return;
    this.editIntro("Remove intro cut", (k) => { setKeyPose(k, key, key.afterPose, "before"); });
    this.setIntroPlayhead(key.frame);
  }
  // Runs an intro edit; cameras and routes it leaves unused are deleted afterwards.
  private editIntro(label: string, fn: (k: any) => number[] | void) {
    const k = this.doc.kmp;
    const tooShort = () => new Set(introChain(k).filter((i) => shotSpeedLimits(k.CAME[i]).length).map((i) => k.CAME[i].uid));
    const shortBefore = tooShort();
    const before = new Set<number>(introChain(k).map((i) => k.CAME[i].route).filter((r) => r !== 0xff));
    const routes = k.POTI.length;
    this.doc.change(label, () => {
      const dropped = fn(k) || [];
      const intro = new Set(introChain(k)), area = new Set(k.AREA.map((a: any) => a.camera));
      const removable = dropped.filter((i) => !intro.has(i) && !area.has(i) && i !== selectionIndex(k) && !k.CAME.some((c: any) => c.next === i));
      if (removable.length) this.ops.removeFlat("CAME", new Set(removable));
      const users = (r: number) => [...k.CAME, ...k.GOBJ, ...k.AREA].filter((e: any) => e.route === r).length;
      const unused = [...before, ...Array.from({ length: Math.max(0, k.POTI.length - routes) }, (_, n) => routes + n)].filter((r) => r < k.POTI.length && !users(r));
      if (unused.length) this.ops.removeRoutes(new Set(unused));
      this.doc.invalidate();
    });
    // A look-at point has a top speed: a shot too short for its change of view never reaches its
    // keyframe, in the preview and in the game.
    if ([...tooShort()].some((uid) => !shortBefore.has(uid))) toast.warning("A shot is too short for its change of view", {
      description: "Its look-at point cannot reach the next keyframe in time (it is marked on the timeline). Make the shot longer or the change of view smaller.",
    });
  }
  // Puts the view's pose on the keyframe under the playhead, or adds a keyframe there: inside a
  // shot it splits the shot, after the end it adds a shot that flies from the last keyframe.
  setIntroKeyFromView(side: "both" | "before" | "after" = "both") {
    const pose = this.viewPose();
    const key = this.introKeyAtPlayhead();
    const { shots, total } = this.introTimeline();
    if (key) {
      this.editIntro("Intro keyframe from view", (k) => { setKeyPose(k, key, pose, side); });
      this.setIntroPlayhead(key.frame);
      return;
    }
    const frame = this.introPlayhead;
    if (!shots.length || frame > total) {
      this.editIntro("Add intro keyframe", (k) => { appendShot(k, pose, shots.length ? frame - total : 180); });
      this.setIntroPlayhead(shots.length ? frame : 180);
      return;
    }
    const shot = shots.find((s: any) => frame < s.start + s.frames) || shots[shots.length - 1];
    this.editIntro("Add intro keyframe", (k) => {
      const added = splitShot(k, shot.index, frame - shot.start);
      setKeyPose(k, { before: shot.index, after: added }, pose, "both");
    });
    this.setIntroPlayhead(frame);
  }
  moveIntroKey(key: any, frame: number) {
    let to = key.frame;
    this.editIntro("Move intro keyframe", (k) => { to = moveKey(k, key, frame); });
    this.setIntroPlayhead(to);
  }
  removeIntroKey(key: any) {
    this.editIntro("Delete intro keyframe", (k) => removeKey(k, key));
    this.setIntroPlayhead(Math.min(this.introPlayhead, this.introTimeline().total));
  }
  // Moves the 3D view to a camera pose.
  viewFromPose(pose: { position: number[]; target: number[]; fov: number } | null) {
    if (!pose) return;
    const vp = this.viewport;
    vp.setCameraFov(pose.fov);
    vp.animateCamera(new THREE.Vector3(...pose.target), new THREE.Vector3(...pose.position));
  }

  setSelectionCamera(index: number) {
    this.doc.change("Selection screen camera", () => setCameraHeader(this.doc.kmp, introIndex(this.doc.kmp), index));
  }

  // ---- Window (desktop app) ------------------------------------------------------------------
  async openEditorWindow(request: { path?: string; create?: string; name?: string; data?: Uint8Array }) {
    try { return await this.withBusy(`Opening 3D editor${request.name ? ` for ${request.name}` : ""}…`, () => api.openEditorWindow(request)); }
    catch (e: any) { toast.error("Could not open another editor window", { description: e.message }); return null; }
  }
  get hasWindowControls() { return typeof (window as any).__winctl === "function"; }
  private windowStateTimer: any = null;
  // Windows can maximize or restore the window by itself (snap, Win+arrows): read the state back.
  watchWindowState() {
    if (!this.hasWindowControls) return;
    window.addEventListener("resize", () => {
      clearTimeout(this.windowStateTimer);
      this.windowStateTimer = setTimeout(() => this.windowAction("state"), 80);
    });
    this.windowAction("state");
  }
  async windowAction(action: string, arg?: string) {
    if (!this.hasWindowControls) return;
    if (action === "close" && this.doc.dirty) {
      const ok = await dialogs.confirm({ title: "Unsaved changes", description: `"${this.doc.fileName}" has unsaved changes. Close anyway?`, confirmLabel: "Close without saving", destructive: true });
      if (!ok) return;
    }
    if (action === "close") (window as any).__closingApproved = true;
    const state = await (window as any).__winctl(action, arg);
    this.maximized = !!state?.maximized;
    this.bump("ui");
  }

  // ---- Keyboard ----------------------------------------------------------------------------
  handleKey(e: KeyboardEvent) {
    if (this.ghostView) { // nothing to edit in a ghost preview; Esc leaves the editor's own drive
      if (e.key === "Escape" && this.ghostView.preview && !document.querySelector("[role=dialog]")) { e.preventDefault(); this.stopDrivePreview(); }
      return;
    }
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || document.querySelector("[role=dialog]") || this.tourActive) return;
    const vp = this.viewport;
    if (!vp) return;
    if (this.homeVisible) {
      const ctrl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
      if (ctrl && key === "o") this.cmd("open");
      else if (ctrl && key === "n") this.cmd("newTrack");
      else if (ctrl && key === ",") this.cmd("settingsDialog");
      else if (ctrl && key === "/") this.cmd("shortcuts");
      else if (key === "f1") this.cmd("help");
      else return;
      e.preventDefault();
      return;
    }
    // Watching the intro: Space plays / pauses, arrows step, Esc goes back to editing.
    // From the keyframe timeline (Cameras tab), pausing goes back to editing at that frame.
    if (this.intro) {
      const step = e.shiftKey ? 60 : 1, timeline = this.tab === "cameras";
      if (e.key === "Escape") timeline ? this.finishIntro() : this.stopIntro();
      else if (e.key === " ") timeline ? this.finishIntro() : this.toggleIntroPlay();
      else if (timeline && (e.key === "," || e.key === ".")) this.stepIntroKey(e.key === "," ? -1 : 1);
      else if (e.key === "ArrowLeft") this.seekIntro(this.intro.frame - step);
      else if (e.key === "ArrowRight") this.seekIntro(this.intro.frame + step);
      else return;
      e.preventDefault();
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (e.target === vp.canvas && !ctrl && !e.altKey && ["w", "a", "s", "d", "q", "e"].includes(k)) return;
    if (vp.rmbDown && !ctrl) return; // flying with WASD
    // In the middle of a drag or a paint stroke Esc (or undo) calls it off; the other keys wait for its end.
    if (vp.dragging || this.map2DDrag || this.painted) {
      if (k === "escape" || (ctrl && k === "z")) { if (!vp.cancelDrag()) this.map2DDrag?.(); }
      e.preventDefault();
      return;
    }
    let handled = true;
    if (ctrl && k === "z" && !e.shiftKey) this.cmd("undo");
    else if (ctrl && (k === "y" || (k === "z" && e.shiftKey))) this.cmd("redo");
    else if (ctrl && k === "s") this.cmd(e.shiftKey ? "saveAs" : "save");
    else if (ctrl && k === "o") this.cmd("open");
    else if (ctrl && k === "n") this.cmd("newTrack");
    else if (ctrl && k === "d") this.cmd("duplicate");
    else if (ctrl && k === "x") this.cmd("delete");
    else if (ctrl && k === "c") this.cmd("copy");
    else if (ctrl && k === "v") this.cmd("paste");
    else if (ctrl && k === "a") this.cmd("selectAll");
    else if (ctrl && k === ",") this.cmd("settingsDialog");
    else if (ctrl && k === "/") this.cmd("shortcuts");
    else if (ctrl && (e.key === "PageUp" || e.key === "PageDown")) { e.preventDefault(); this.adjacentTrack(e.key === "PageUp" ? -1 : 1); }
    else if (ctrl) handled = false;
    else if (this.tab === "cameras" && !this.map2D && !e.altKey && this.handleIntroKey(e)) return;
    else if (k === "enter" && this.tool?.type === "collision-create") this.finishCollisionShape();
    else if (k === "backspace" && this.tool?.type === "collision-create") this.undoCollisionPoint();
    else if (k === "delete" || k === "backspace") this.cmd("delete");
    else if (k === "escape") {
      if (vp.tool) vp.setTool(null);
      else if (vp.geometrySelection) vp.selectGeometry(null);
      else this.doc.clearSelection();
    }
    // 2D map: Q / E turn the selection anticlockwise / clockwise on the map by 15° (Shift: 90°).
    // The map shows +Z downward, so a growing yaw turns anticlockwise there.
    else if (this.map2D && (k === "q" || k === "e")) {
      if (!this.ops.rotateSelectionYaw((k === "q" ? 1 : -1) * (e.shiftKey ? 90 : 15))) handled = false;
    }
    else if (k === "w") vp.setMode("translate");
    else if (k === "e") vp.setMode("rotate");
    else if (k === "r") vp.setMode("scale");
    else if (k === "g") this.cmd("snapGround");
    else if (k === "f") vp.focusSelection();
    else if (k === "home") vp.frameAll();
    else if (k === "t") vp.topView();
    else if (k === "a") {
      const p = this.doc.primary;
      if (p && (PATH_KINDS.includes(p.kind) || p.kind === "GROUP" || p.kind === "ROUTE")) this.startPlacing(p.kind === "GROUP" ? p.section : p.kind === "ROUTE" ? "POTI" : p.kind);
      else handled = false;
    }
    else if (k === "f1") this.cmd("help");
    else handled = false;
    if (handled) e.preventDefault();
  }
  // Keyframe timeline keys (Cameras tab): K adds / updates the keyframe at the playhead from the
  // view, Space plays, , and . jump between keyframes, the arrows move the playhead (Shift: 1 s),
  // Delete removes the keyframe at the playhead. Returns whether the key was used.
  private handleIntroKey(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    const key = this.introKeyAtPlayhead();
    if (k === "k") this.setIntroKeyFromView();
    else if (k === " ") this.toggleIntroTimelinePlay();
    else if (k === "," || k === ".") this.stepIntroKey(k === "," ? -1 : 1);
    else if (k === "arrowleft" || k === "arrowright") this.setIntroPlayhead(this.introPlayhead + (k === "arrowleft" ? -1 : 1) * (e.shiftKey ? 60 : 1));
    // Only while a shot touching that keyframe is selected (the playhead selects it): any other
    // camera is still deleted as a camera.
    else if ((k === "delete" || k === "backspace") && key && [key.before, key.after].includes(this.selectedCamera())) this.removeIntroKey(key);
    else return false;
    e.preventDefault();
    // Space must not also press the button that has the focus.
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    return true;
  }
}

export const editor = new Editor();
(window as any).app = editor; // used by the automated UI tests
export { KIND_LABEL, SECTION_LABEL, LAYERS, hasBackend };
