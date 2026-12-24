// Beta: shape the track model's terrain with a brush. The model is drawn with its textures, as the 3D
// view shows it (plain grey when the view has not loaded it). Nothing reaches the track until Apply,
// which asks whether its collision should follow.

import * as React from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Redo2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { readSculptModel, sculptPositions, writeSculptModel } from "../../../js/editor/model-sculpt.js";
import { findFile } from "../../../js/formats/u8.js";
import { dialogs } from "../dialogs-store";
import { useHistoryKeys } from "../edit-history";
import { editor } from "../editor";

type Mode = "raise" | "lower" | "flatten" | "smooth";
const MODES: [Mode, string, string][] = [["raise", "Raise", "Lift the ground under the brush"], ["lower", "Lower", "Push the ground down"], ["flatten", "Flatten", "Bring it to the height where the stroke began"], ["smooth", "Smooth", "Even out bumps"]];
const MAX_HISTORY = 30;

// The track model from the 3D view, its materials and textures shared. Parts the brush moves get their
// own positions, read from the sculpted arrays; where a triangle moved, its normals follow its face so
// the light on it changes with the new slope. Null when the 3D view has not loaded this model.
function texturedCopies(sculpt: any) {
  const sources: any[] = [];
  editor.viewport?.courseGroup?.traverse((o: any) => { if (o.isMesh && o.userData.modelName === sculpt.model && o.userData.modelPart) sources.push(o); });
  if (!sources.length) return null;
  editor.viewport.courseGroup.updateMatrixWorld(true);
  const group = new THREE.Group(), owned: THREE.BufferGeometry[] = [], live: any[] = [];
  const shared = new Map<any, any>();
  for (const source of sources) {
    const part = source.userData.modelPart, index = source.userData.partIndex, array = sculpt.arrays.get(part.positionArrayId);
    const moves = sculpt.parts.has(index) && array && part.positionIds.length === source.geometry.attributes.position.count;
    let geometry = source.geometry;
    if (moves) {
      // Several draws of one part share a geometry: the copy is made once.
      if (!shared.has(source.geometry)) {
        const copy = new THREE.BufferGeometry();
        for (const [name, attribute] of Object.entries(source.geometry.attributes) as [string, any][]) {
          if (name === "skinIndex" || name === "skinWeight") continue;
          copy.setAttribute(name, name === "position" || name === "normal" ? attribute.clone() : attribute);
        }
        if (!copy.attributes.normal) copy.computeVertexNormals();
        const entry = { geometry: copy, part, array, start: Float32Array.from(copy.attributes.position.array as Float32Array), normals: Float32Array.from(copy.attributes.normal.array as Float32Array) };
        shared.set(source.geometry, entry); owned.push(copy); live.push(entry);
      }
      geometry = shared.get(source.geometry).geometry;
    }
    const copy = new THREE.Mesh(geometry, source.material);
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(source.matrixWorld);
    copy.renderOrder = source.renderOrder;
    copy.visible = source.visible;
    copy.frustumCulled = false;
    group.add(copy);
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const refresh = (normals: boolean) => {
    for (const { geometry, part, array, start, normals: original } of live) {
      const out = geometry.attributes.position.array as Float32Array, ids = part.positionIds, from = array.positions;
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (id < 0) continue;
        out[i * 3] = from[id * 3]; out[i * 3 + 1] = from[id * 3 + 1]; out[i * 3 + 2] = from[id * 3 + 2];
      }
      geometry.attributes.position.needsUpdate = true;
      if (!normals) continue;
      const n = geometry.attributes.normal.array as Float32Array;
      for (let t = 0; t + 2 < ids.length; t += 3) {
        let moved = false;
        for (let k = t * 3; k < t * 3 + 9; k++) if (Math.abs(out[k] - start[k]) > 1e-3) { moved = true; break; }
        if (!moved) { n.set(original.subarray(t * 3, t * 3 + 9), t * 3); continue; }
        a.fromArray(out, t * 3); b.fromArray(out, t * 3 + 3); c.fromArray(out, t * 3 + 6);
        c.sub(b); b.sub(a); c.cross(b).normalize();
        // Keep the side the file's normals face.
        if (c.x * original[t * 3] + c.y * original[t * 3 + 1] + c.z * original[t * 3 + 2] < 0) c.negate();
        for (let k = 0; k < 3; k++) c.toArray(n, (t + k) * 3);
      }
      geometry.attributes.normal.needsUpdate = true;
      geometry.computeBoundingSphere();
    }
  };
  return { group, refresh, dispose: () => { for (const g of owned) g.dispose(); } };
}

export function SculptDialog({ close }: { close: (value: any) => void }) {
  const node = editor.doc.szs ? findFile(editor.doc.szs, "course_model.brres") : null;
  const [mode, setMode] = React.useState<Mode>("raise");
  const [radius, setRadius] = React.useState(3000);
  const [strength, setStrength] = React.useState(40);
  const [busy, setBusy] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [movePoints, setMovePoints] = React.useState(true);
  const [, repaint] = React.useReducer((n) => n + 1, 0);
  const host = React.useRef<HTMLDivElement>(null);
  const state = React.useRef<any>(null);
  const settings = React.useRef({ mode, radius, strength });
  settings.current = { mode, radius, strength };
  const past = React.useRef<any[]>([]), future = React.useRef<any[]>([]);

  const sculpt = React.useMemo(() => { try { const read = node ? readSculptModel(node.data) : null; return read?.corners.length ? read : null; } catch { return null; } }, []);
  const snapshot = () => ({ arrays: [...sculpt.arrays].map(([id, a]: any) => [id, a.positions.slice()]) });
  const restore = (step: any) => {
    for (const [id, positions] of step.arrays) sculpt.arrays.get(id).positions.set(positions);
    state.current?.refresh(true);
  };
  const undo = () => { const step = past.current.pop(); if (!step) return; future.current.push(snapshot()); restore(step); setDirty(past.current.length > 0); repaint(); };
  const redo = () => { const step = future.current.pop(); if (!step) return; past.current.push(snapshot()); restore(step); setDirty(true); repaint(); };
  useHistoryKeys({ undo, redo } as any, () => { void apply(); });

  React.useEffect(() => {
    const el = host.current!;
    if (!sculpt) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch { return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setClearColor(0x11151c);
    el.append(renderer.domElement);
    renderer.domElement.style.display = "block";
    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, .9));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(.6, 1, .4);
    scene.add(sun);
    const corners: Int32Array = sculpt.corners, count = corners.length / 2;
    const flat = new Float32Array(count * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(flat, 3));
    const refresh = (normals: boolean) => {
      for (let i = 0; i < count; i++) {
        const positions = sculpt.arrays.get(corners[i * 2]).positions, id = corners[i * 2 + 1];
        flat[i * 3] = positions[id * 3]; flat[i * 3 + 1] = positions[id * 3 + 1]; flat[i * 3 + 2] = positions[id * 3 + 2];
      }
      geometry.attributes.position.needsUpdate = true;
      if (normals) { geometry.computeVertexNormals(); geometry.computeBoundingSphere(); geometry.computeBoundingBox(); }
    };
    refresh(true);
    const plain = new THREE.MeshLambertMaterial({ color: 0x9aa6ad, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, plain);
    scene.add(mesh);
    // With its textures: the model as the 3D view shows it, its materials shared, while the plain
    // mesh above stays hidden and only takes the brush's ray. Sculpted parts get their own positions.
    const textured = texturedCopies(sculpt);
    const refreshPlain = refresh;
    const refreshAll = (normals: boolean) => { refreshPlain(normals); textured?.refresh(normals); };
    el.dataset.textured = String(!!textured);
    if (textured) { mesh.material = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }); scene.add(textured.group); }
    const camera = new THREE.PerspectiveCamera(50, 1, 10, 2e6);
    const { center, radius: size } = geometry.boundingSphere!;
    camera.position.set(center.x + size * .3, center.y + size * .9, center.z + size * .9);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(center);
    controls.enableDamping = true;
    // Left paints, as in the other brushes; right turns the view and middle moves it.
    controls.mouseButtons = { LEFT: null as any, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 48 }, (_, i) => new THREE.Vector3(Math.cos(i / 48 * Math.PI * 2), 0, Math.sin(i / 48 * Math.PI * 2)))), new THREE.LineBasicMaterial({ color: 0xfacc15, depthTest: false, transparent: true }));
    ring.visible = false;
    ring.renderOrder = 10;
    scene.add(ring);
    let width = 0, height = 0;
    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      if (w === width && h === height) return;
      width = w; height = h;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = "100%"; renderer.domElement.style.height = "100%";
      camera.aspect = w / h; camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    let frame = 0;
    const loop = () => { frame = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); };
    loop();

    const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
    const hit = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      return ray.intersectObject(mesh, false)[0]?.point || null;
    };
    let stroke: { height: number; pending: any } | null = null;
    const dab = (point: THREE.Vector3) => {
      const { mode: brush, radius: size, strength: force } = settings.current;
      const target = [point.x, brush === "flatten" ? stroke!.height : point.y, point.z];
      const options = { mode: brush, radius: size, strength: force };
      let moved = 0;
      for (const array of sculpt.arrays.values()) moved += sculptPositions(array.positions, target, options);
      if (moved) { if (stroke?.pending) { past.current = [...past.current.slice(-(MAX_HISTORY - 1)), stroke.pending]; future.current = []; stroke.pending = null; setDirty(true); repaint(); } refreshAll(false); }
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const point = hit(e);
      if (!point) return;
      renderer.domElement.setPointerCapture(e.pointerId);
      stroke = { height: point.y, pending: snapshot() };
      dab(point);
    };
    const move = (e: PointerEvent) => {
      const point = hit(e);
      ring.visible = !!point;
      if (point) { ring.position.copy(point); ring.position.y += 5; ring.scale.setScalar(settings.current.radius); }
      if (stroke && point) dab(point);
    };
    const up = () => { if (!stroke) return; stroke = null; refreshAll(true); };
    const canvas = renderer.domElement;
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    state.current = { refresh: refreshAll, camera, canvas, mesh };
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
      canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up); canvas.removeEventListener("pointercancel", up);
      geometry.dispose(); plain.dispose(); textured?.dispose(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); state.current = null;
    };
  }, []);

  const apply = async () => {
    if (!dirty || !node || busy) return;
    setBusy(true);
    try {
      const next = writeSculptModel(node.data, sculpt);
      const answer = await editor.askCollisionToo(node.data, next);
      if (answer === null) return;
      const lifted = editor.applyTrackModel("Sculpt the track model", next, answer.kcl, { points: movePoints });
      const moved = lifted ? `${lifted.toLocaleString()} point${lifted === 1 ? "" : "s"} of routes, objects and starts moved with the ground. ` : "";
      toast.success(answer.kcl ? "Track model and collision sculpted" : "Track model sculpted", { description: `${answer.note ? `${answer.note} ` : ""}${moved}Save the SZS to keep it.` });
      close(true);
    } catch (e: any) { toast.error("Could not apply the sculpting", { description: e.message }); }
    finally { setBusy(false); }
  };
  const leave = async () => {
    if (dirty && !await dialogs.confirm({ title: "Discard the sculpting?", description: "These changes have not been applied to the track.", confirmLabel: "Discard", destructive: true })) return;
    close(null);
  };

  return <div className="flex h-full min-h-0 flex-col gap-3">
    <div className="flex shrink-0 items-start gap-2">
      <div className="min-w-0 flex-1">
        <DialogTitle className="text-sm">Sculpt the track model (beta)</DialogTitle>
        <DialogDescription className="text-xs">Left-drag shapes the model · right-drag turns the view · middle-drag moves it · wheel zooms.</DialogDescription>
      </div>
      <Button size="icon-sm" variant="ghost" title="Close" aria-label="Close sculpting" onClick={leave}><X /></Button>
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-1">
      {MODES.map(([id, text, title]) => <Button key={id} size="sm" variant={mode === id ? "secondary" : "ghost"} className="h-8 px-2.5 text-xs" title={title} aria-pressed={mode === id} onClick={() => setMode(id)}>{text}</Button>)}
      <label className="flex items-center gap-1.5 px-2 text-[11px] text-muted-foreground">Size<input type="range" aria-label="Brush size" min={200} max={20000} step={100} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="w-24" /></label>
      <label className="flex items-center gap-1.5 px-2 text-[11px] text-muted-foreground">Strength<input type="range" aria-label="Brush strength" min={5} max={200} step={5} value={strength} onChange={(e) => setStrength(Number(e.target.value))} className="w-24" /></label>
      <Button size="icon-sm" variant="ghost" disabled={!past.current.length} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 /></Button>
      <Button size="icon-sm" variant="ghost" disabled={!future.current.length} onClick={redo} title="Redo (Ctrl+Y)" aria-label="Redo"><Redo2 /></Button>
    </div>
    <div ref={host} className="relative min-h-0 flex-1 bg-[#11151c]" data-sculpt>
      {!sculpt && <p className="p-3 text-xs text-muted-foreground" data-sculpt-empty>{node ? "This track's model cannot be sculpted: all of its parts move with a bone. Coconut Mall and Koopa Cape, among others, are made this way." : "This track has no course_model.brres to sculpt."}</p>}
    </div>
    <div className="flex shrink-0 items-center justify-end gap-2">
      <span className="mr-auto text-[11px] text-muted-foreground">{sculpt?.skipped ? `${sculpt.skipped} part${sculpt.skipped === 1 ? " moves" : "s move"} with a bone and cannot be sculpted. ` : ""}Heights only: this cannot make overhangs. Apply asks whether to move the collision too.</span>
      <label className="flex cursor-pointer items-center gap-2 text-xs" title="Enemy and item routes, objects and their routes, start positions, areas, respawn, cannon and mission points on the sculpted ground go up and down with it. Cameras stay where they are.">
        <Checkbox checked={movePoints} onCheckedChange={(checked) => setMovePoints(checked === true)} aria-label="Move routes and objects with the ground" data-sculpt-points />
        Move routes and objects with the ground
      </label>
      <Button variant="ghost" onClick={leave}>Cancel</Button>
      <Button disabled={!dirty || busy} onClick={apply}>Apply</Button>
    </div>
  </div>;
}
