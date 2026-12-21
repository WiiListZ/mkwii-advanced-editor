// The choice of an animation, with the model playing it before anything is imported.
import * as React from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { LoaderCircle, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "../../../js/api.js";
import { applyCHRFrame, bindCHR, BrresModelBuilder } from "../../../js/editor/brresmodel.js";

export type AnimationInfo = { name: string; frames: number; objects?: number };
// path: a model file on disk. brres: a resource's model, with the BRRES its animations come from.
export type AnimationSource = { path: string } | { brres: any; model: any; donor: any };

type Loaded = { root: THREE.Object3D; pose: (name: string, seconds: number) => void };

// Older files (most of Sketchfab's) keep their colours in an extension three.js no longer reads.
const SPECULAR = "KHR_materials_pbrSpecularGlossiness";
const specularColours = (parser: any) => {
  const of = (index: number) => parser.json.materials[index].extensions?.[SPECULAR];
  return {
    name: SPECULAR,
    getMaterialType: (index: number) => of(index) ? THREE.MeshStandardMaterial : null,
    extendMaterialParams: (index: number, params: any) => {
      const colours = of(index);
      if (!colours) return Promise.resolve();
      const [red, green, blue, alpha] = colours.diffuseFactor ?? [1, 1, 1, 1];
      params.color = new THREE.Color().setRGB(red, green, blue, THREE.LinearSRGBColorSpace);
      params.opacity = alpha;
      return colours.diffuseTexture ? parser.assignTexture(params, "map", colours.diffuseTexture, THREE.SRGBColorSpace) : Promise.resolve();
    },
  };
};

async function fromGLTF(data: Uint8Array, names: string[]): Promise<Loaded> {
  const gltf = await new GLTFLoader().register(specularColours as any).parseAsync(data.slice().buffer, "");
  if (names.some((name) => !gltf.animations.some((clip) => clip.name === name))) throw new Error("The file names its animations differently");
  // The game shows the colour texture: no metal, which is black without something to reflect.
  gltf.scene.traverse((o: any) => { for (const m of [o.material].flat()) if (m?.isMeshStandardMaterial) Object.assign(m, { metalness: 0, metalnessMap: null, roughness: 1, roughnessMap: null, normalMap: null }); });
  const mixer = new THREE.AnimationMixer(gltf.scene);
  let current = "", start = 0, length = 0;
  return {
    root: gltf.scene,
    pose: (name, seconds) => {
      if (name !== current) {
        mixer.stopAllAction();
        const clip = gltf.animations.find((item) => item.name === name);
        if (clip) mixer.clipAction(clip).play();
        // A clip can start later than zero: the game's frames count from its first key.
        length = clip?.duration ?? 0;
        start = clip ? Math.min(length, ...clip.tracks.map((track) => track.times[0])) : 0;
        current = name;
      }
      if (length) mixer.setTime(Math.max(0, Math.min(start + seconds, length - 1e-4)));
    },
  };
}

async function load(source: AnimationSource, names: string[]): Promise<Loaded> {
  if ("brres" in source) {
    const root = new BrresModelBuilder(source.brres).build(source.model, { skinned: true, lit: null });
    let current = "", binding: any = null;
    const rest: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][] = [];
    root.traverse((o: any) => { if (o.isBone) rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]); });
    return {
      root,
      pose: (name, seconds) => {
        if (name !== current) {
          // Bones the animation does not move go back to their rest pose.
          for (const [bone, position, turn, scale] of rest) { bone.position.copy(position); bone.quaternion.copy(turn); bone.scale.copy(scale); }
          const chr = source.donor.chr.get(name);
          current = name; binding = chr ? bindCHR(chr, root) : null;
        }
        if (binding) applyCHRFrame(binding, Math.min(seconds * 60, binding.frames));
      },
    };
  }
  // A GLB can be shown as it is. Anything else, or a GLB three.js cannot read, goes through Blender.
  if (/\.glb$/i.test(source.path)) {
    try { return await fromGLTF((await api.readPath(source.path)).data, names); }
    catch (error) { console.warn("The GLB is prepared with Blender", error); }
  }
  return fromGLTF(await api.modelPreview(source.path), []);
}

// The room the model takes: over the whole animation, since a run can leave the place it starts from.
function roomOf(model: Loaded, name: string, seconds: number) {
  const box = new THREE.Box3(), point = new THREE.Vector3();
  for (let i = 0; i <= (seconds ? 8 : 0); i++) {
    model.pose(name, seconds * i / 8);
    model.root.updateMatrixWorld(true);
    model.root.traverse((o: any) => {
      if (!o.isMesh) return;
      if (o.isSkinnedMesh) o.skeleton.update();
      const count = o.geometry.attributes.position.count, step = Math.max(1, Math.floor(count / 600));
      for (let v = 0; v < count; v += step) box.expandByPoint(o.getVertexPosition(v, point).applyMatrix4(o.matrixWorld));
    });
  }
  return box;
}

function Preview({ source, animation, all }: { source: AnimationSource; animation: string; all: AnimationInfo[] }) {
  const host = React.useRef<HTMLDivElement>(null);
  const [model, setModel] = React.useState<Loaded | null>(null);
  const [error, setError] = React.useState("");
  const [playing, setPlaying] = React.useState(true);
  // With every animation chosen, they play one after the other.
  const [turn, setTurn] = React.useState(0);
  const shown = animation === "*" ? all[turn % all.length]?.name ?? "" : animation === "-" ? "" : animation;
  const frames = all.find((item) => item.name === shown)?.frames ?? 0;
  const [frame, setFrame] = React.useState(0);
  const state = React.useRef({ model: null as Loaded | null, shown, frames, playing, seconds: 0, cycle: animation === "*" });
  const fresh = state.current.shown !== shown;
  Object.assign(state.current, { model, shown, frames, playing, cycle: animation === "*" });
  if (fresh) state.current.seconds = 0;

  React.useEffect(() => {
    let gone = false;
    load(source, all.map((item) => item.name)).then((result) => { if (!gone) setModel(result); }, (reason) => { if (!gone) setError(reason.message); });
    return () => { gone = true; };
  }, []);

  React.useEffect(() => {
    const el = host.current;
    if (!el || !model) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); }
    catch { setError("3D is not available here"); return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setClearColor(0x11151c);
    el.append(renderer.domElement);
    const world = new THREE.Scene(), camera = new THREE.PerspectiveCamera(45, 1, .1, 1e7);
    world.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 2, 1.5); world.add(sun);
    const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true;
    world.add(model.root);
    model.root.traverse((o) => { o.frustumCulled = false; });
    let framed: string | null = null;
    const frameModel = (name: string, seconds: number) => {
      const box = roomOf(model, name, seconds), radius = box.isEmpty() ? 1 : Math.max(box.getSize(new THREE.Vector3()).length() / 2, 1e-4);
      // The side the model is seen from stays when another animation is chosen.
      const side = framed === null ? new THREE.Vector3(.9, .5, 1) : camera.position.clone().sub(controls.target);
      if (!box.isEmpty()) box.getCenter(controls.target);
      camera.position.copy(controls.target).add(side.normalize().multiplyScalar(radius * 2.2));
      camera.near = radius / 200; camera.far = radius * 400; camera.updateProjectionMatrix();
      framed = name;
    };
    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.render(world, camera);
    };
    const observer = new ResizeObserver(resize); observer.observe(el); resize();
    let handle = 0, last = performance.now();
    const tick = (now: number) => {
      const s = state.current, length = s.frames / 60;
      if (s.playing && length) {
        s.seconds += Math.max(0, Math.min(.1, (now - last) / 1000));
        if (s.seconds >= length) { s.seconds %= length; if (s.cycle) setTurn((value) => value + 1); }
      }
      last = now;
      if (framed !== s.shown) frameModel(s.shown, length);
      model.pose(s.shown, s.seconds);
      setFrame(Math.floor(s.seconds * 60));
      controls.update(); renderer.render(world, camera);
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(handle); observer.disconnect(); controls.dispose();
      model.root.traverse((o: any) => { o.geometry?.dispose(); for (const m of [o.material].flat()) { m?.map?.dispose(); m?.dispose?.(); } });
      renderer.dispose(); renderer.domElement.remove();
    };
  }, [model]);

  return <div className="flex min-h-0 flex-col gap-2" data-animation-preview={error ? "failed" : model ? "ready" : "loading"} data-shown={shown} data-frame={frame}>
    <div ref={host} className="relative h-[340px] overflow-hidden rounded-md border bg-[#11151c] [&>canvas]:size-full">
      {!model && <div className="absolute inset-0 flex items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
        {error ? `No preview: ${error.slice(0, 200)}. The model can still be imported.` : <><LoaderCircle className="size-4 animate-spin" /> Preparing the preview… You can import without waiting for it.</>}
      </div>}
    </div>
    <div className="flex items-center gap-2 text-xs">
      <Button size="icon-sm" variant="secondary" disabled={!model || !frames} aria-label={playing ? "Pause the preview" : "Play the preview"} onClick={() => setPlaying(!playing)}>{playing ? <Pause /> : <Play />}</Button>
      <input type="range" aria-label="Frame of the preview" className="min-w-0 flex-1 accent-primary" min={0} max={Math.max(1, frames - 1)} value={Math.min(frame, Math.max(0, frames - 1))} disabled={!model || !frames}
        onChange={(e) => { state.current.seconds = Number(e.target.value) / 60; setPlaying(false); }} />
      <span className="w-20 shrink-0 text-right tabular-nums text-muted-foreground">{frames ? `${Math.min(frame, frames)} / ${frames}` : "Still"}</span>
    </div>
    <p className="m-0 truncate text-xs text-muted-foreground">{shown ? `${shown} · drag to turn, wheel to zoom` : "The model without animation · drag to turn, wheel to zoom"}</p>
  </div>;
}

export function AnimationChoiceDialog({ file, animations, purpose, source, close }: { file: string; animations: AnimationInfo[]; purpose?: "convert" | "animation"; source?: AnimationSource; close: (v: any) => void }) {
  // A standalone BRRES can hold every animation as its own CHR0 ("*"); a track model plays only one.
  const all = purpose === "convert" && animations.length > 1;
  const [choice, setChoice] = React.useState(all ? "*" : animations[0]?.name ?? "-");
  const count = `${animations.length} animation${animations.length === 1 ? "" : "s"}`;
  const option = (value: string, title: string, detail: string) => (
    <label key={value} className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 ${choice === value ? "border-primary bg-primary/10" : "hover:bg-accent/60"}`}>
      <input type="radio" name="animation" className="accent-primary" checked={choice === value} onChange={() => setChoice(value)} />
      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium" title={title}>{title}</span><span className="block text-xs text-muted-foreground">{detail}</span></span>
    </label>
  );
  return <>
    <DialogHeader>
      <DialogTitle>{purpose === "convert" ? "Convert model and skeleton" : purpose === "animation" ? "Import CHR0 animation" : "Choose the animation"}</DialogTitle>
      <DialogDescription>{purpose === "convert" ? `${file} has ${count}. Choose which animations the BRRES should include as CHR0; the model and skeleton are kept either way.`
        : purpose === "animation" ? `${file} has ${count}. The preview plays the chosen one on this model.`
        : `${file} has ${count}. Mario Kart Wii plays one animation per imported model, looping, as a CHR0 in course_model.brres.`}</DialogDescription>
    </DialogHeader>
    <div className={source ? "grid min-h-0 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]" : ""}>
      <div className="flex max-h-[400px] flex-col gap-1.5 overflow-y-auto">
        {all && option("*", `All animations (${animations.length})`, "One CHR0 per animation of the armature")}
        {purpose === "convert" && option("-", "Model and skeleton only", "Keep the rig without creating a CHR0 animation")}
        {animations.map((a) => option(a.name, a.name, `${a.frames} frames · ${(a.frames / 60).toFixed(2)} s${a.objects ? ` · ${a.objects} object${a.objects > 1 ? "s" : ""}` : ""}`))}
        {!purpose && option("-", "No animation", "Import the model in its rest pose")}
      </div>
      {source && <Preview source={source} animation={choice} all={animations} />}
    </div>
    <DialogFooter>
      <Button variant="outline" onClick={() => close(null)}>Cancel</Button>
      <Button onClick={() => close(choice)}>{purpose === "convert" ? "Convert" : "Import"}</Button>
    </DialogFooter>
  </>;
}
