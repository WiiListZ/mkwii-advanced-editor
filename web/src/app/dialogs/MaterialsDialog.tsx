// Material settings of the open track's models. Changes go straight into the model, with undo in
// the main window, and the 3D view redraws them with its own TEV preview.

import * as React from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ALPHA_OPS, ANISOTROPY, ATTENUATION, BLEND_FACTORS, COMPARE, CULL_MODES, DIFFUSE_FUNCTIONS, MAG_FILTERS, MIN_FILTERS, materialSettingsPatch, materialsSharingShader, setBRRESMaterial, setBRRESTevStages, WRAP_MODES } from "../../../js/formats/material-edit.js";
import { NumberField } from "../number-field";

// What each TEV stage field means, as the GX documentation names it.
const COLOR_IN = ["Previous colour", "Previous alpha", "Register 0 colour", "Register 0 alpha", "Register 1 colour", "Register 1 alpha", "Register 2 colour", "Register 2 alpha", "Texture colour", "Texture alpha", "Raster (light) colour", "Raster (light) alpha", "One", "Half", "Konst", "Zero"].map((t, i) => [i, t]);
const ALPHA_IN = ["Previous alpha", "Register 0 alpha", "Register 1 alpha", "Register 2 alpha", "Texture alpha", "Raster (light) alpha", "Konst", "Zero"].map((t, i) => [i, t]);
const BIAS = [[0, "None"], [1, "+0.5"], [2, "−0.5"], [3, "Compare mode"]];
const OP = [[0, "Add: D + ((1−C)·A + C·B)"], [1, "Subtract: D − ((1−C)·A + C·B)"]];
const SCALE = [[0, "×1"], [1, "×2"], [2, "×4"], [3, "×0.5"]];
const DEST = [[0, "Previous"], [1, "Register 0"], [2, "Register 1"], [3, "Register 2"]];
const CHANNEL = [[0, "Light channel 0"], [1, "Light channel 1"], [5, "Bump alpha"], [6, "Bump alpha (normalised)"], [7, "None"]];
const KONST_FRACTIONS = [[0, "1"], [1, "7/8"], [2, "3/4"], [3, "5/8"], [4, "1/2"], [5, "3/8"], [6, "1/4"], [7, "1/8"]];
const KONST_PARTS = [16, 20, 24, 28].flatMap((base, c) => [0, 1, 2, 3].map((k) => [base + k, `Konst ${k} ${"RGBA"[c]}`]));
const KCSEL = [...KONST_FRACTIONS, ...[0, 1, 2, 3].map((k) => [12 + k, `Konst ${k} RGB`]), ...KONST_PARTS];
const KASEL = [...KONST_FRACTIONS, ...KONST_PARTS];
const EIGHT = (name: string) => Array.from({ length: 8 }, (_, i) => [i, `${name} ${i}`]);
const SWAP = [0, 1, 2, 3].map((i) => [i, `Swap table ${i}`]);
import { parseBRRES } from "../../../js/formats/brres.js";
import { listFiles } from "../../../js/formats/u8.js";
import { editor } from "../editor";
import { useEditor } from "../hooks";
import { SelectBox } from "@/components/ui/select-box";

const toHex = (rgba: number[]) => "#" + rgba.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string, alpha = 1) => [...[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)), Math.round(alpha * 255)];

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex items-center gap-2 text-xs"><span className="w-36 shrink-0 text-muted-foreground">{label}</span>{children}</label>;
}

function Colour({ label, value, onCommit }: { label: string; value: number[]; onCommit: (hex: string) => void }) {
  const ref = React.useRef<HTMLInputElement>(null), latest = React.useRef(onCommit);
  latest.current = onCommit;
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const listener = () => latest.current(el.value);
    el.addEventListener("change", listener);
    return () => el.removeEventListener("change", listener);
  }, []);
  React.useEffect(() => { if (ref.current) ref.current.value = toHex(value); }, [value]);
  return <Row label={label}><input ref={ref} type="color" aria-label={label} defaultValue={toHex(value)} className="h-7 w-12 cursor-pointer rounded border bg-transparent p-0.5" /></Row>;
}

export function MaterialsDialog({ close }: { close: (value: any) => void }) {
  useEditor("doc");
  const files = editor.doc.szs ? listFiles(editor.doc.szs).filter((f: any) => /\.brres$/i.test(f.path)) : [];
  const [path, setPath] = React.useState<string>(() => files.find((f: any) => /(^|\/)course_model\.brres$/i.test(f.path))?.path || files[0]?.path || "");
  const [name, setName] = React.useState("");
  const [filter, setFilter] = React.useState("");
  const node = files.find((f: any) => f.path === path)?.node;
  const parsed = React.useMemo(() => { try { return node ? parseBRRES(node.data) : null; } catch { return null; } }, [node?.data]);
  const entries = (parsed?.models || []).flatMap((model: any) => model.materials.map((material: any) => ({ model: model.name, material })));
  const shown = entries.filter((e: any) => e.material.name.toLowerCase().includes(filter.toLowerCase()));
  const current = entries.find((e: any) => e.material.name === name) || shown[0] || null;
  const material = current?.material, gx = material?.gx;
  const ref0 = Math.round((gx?.alphaTest?.ref0 ?? 0) * 255), ref1 = Math.round((gx?.alphaTest?.ref1 ?? 0) * 255);
  // An alpha test that can throw pixels away (anything but "always" passes).
  const cutting = !!gx && !(gx.alphaTest.op === 0 ? (gx.alphaTest.comp0 === 7 && gx.alphaTest.comp1 === 7) : (gx.alphaTest.comp0 === 7 || gx.alphaTest.comp1 === 7));
  const apply = (label: string, patch: any) => {
    try { editor.doc.changeArchiveFile(`${label}: ${material.name}`, path, setBRRESMaterial(node.data, current.model, material.name, patch)); }
    catch (e: any) { toast.error("Could not change the material", { description: e.message }); }
  };
  const select = (value: number, options: any[], label: string, onChange: (value: number) => void) =>
    <Row label={label}><SelectBox aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-xs">
      {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
    </SelectBox></Row>;

  return <div className="flex h-full min-h-0 flex-col gap-3">
    <div className="flex shrink-0 items-start gap-2">
      <div className="min-w-0 flex-1">
        <DialogTitle className="text-sm">Materials</DialogTitle>
        <DialogDescription className="text-xs">How the track's models are drawn. Changes show in the 3D view; Ctrl+Z in the main window undoes them, and saving the SZS keeps them.</DialogDescription>
      </div>
      <Button size="icon-sm" variant="ghost" title="Close" aria-label="Close materials" onClick={() => close(true)}><X /></Button>
    </div>
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-[280px_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col gap-1.5">
        <SelectBox aria-label="Model file" value={path} onChange={(e) => { setPath(e.target.value); setName(""); }} className="h-8 rounded-md border bg-background px-1.5 text-xs">
          {files.map((f: any) => <option key={f.path} value={f.path}>{f.path}</option>)}
        </SelectBox>
        <input aria-label="Filter materials" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8 rounded-md border bg-background px-2 text-xs" />
        <div className="min-h-0 flex-1 overflow-y-auto border">
          {shown.map((e: any) => <button key={`${e.model}/${e.material.name}`} type="button" onClick={() => setName(e.material.name)}
            className={cn("block w-full cursor-pointer truncate border-b px-2 py-1 text-left text-xs hover:bg-accent", e.material.name === material?.name && "bg-accent")} title={e.material.name}>{e.material.name}</button>)}
        </div>
      </div>
      {!material ? <p className="text-xs text-muted-foreground">No materials in this file.</p> : !gx ? <p className="text-xs text-muted-foreground">The settings of {material.name} could not be read.</p> :
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pr-1">
        <section className="flex flex-col gap-1.5">
          <div className="text-xs font-semibold">{material.name}</div>
          <p className="text-[11px] text-muted-foreground">{material.layers.length ? `Textures: ${material.layers.map((l: any) => l.texture).join(", ")}` : "No textures."} {gx.stages.length} TEV stage{gx.stages.length === 1 ? "" : "s"}.</p>
          {select(material.cull, CULL_MODES, "Faces shown", (cull) => apply("Faces shown", { cull }))}
        </section>
        <section className="flex flex-col gap-1.5">
          <div className="text-xs font-semibold">Transparency</div>
          <Row label="Translucent"><input type="checkbox" aria-label="Translucent" checked={!!material.xlu} onChange={(e) => apply("Translucent", { translucent: e.target.checked, blend: { enabled: e.target.checked, src: 4, dst: 5 }, depthWrite: !e.target.checked })} /></Row>
          <Row label="Blending"><input type="checkbox" aria-label="Blending" checked={!!gx.blend?.enabled} onChange={(e) => apply("Blending", { blend: { enabled: e.target.checked } })} /></Row>
          {gx.blend?.enabled && select(gx.blend.src, BLEND_FACTORS, "Source", (src) => apply("Blend source", { blend: { src } }))}
          {gx.blend?.enabled && select(gx.blend.dst, BLEND_FACTORS, "Target", (dst) => apply("Blend target", { blend: { dst } }))}
          <Row label={`Cut-out below ${ref0}`}><input type="range" aria-label="Alpha cut-out" min={0} max={255} defaultValue={ref0} key={`${material.name}/${ref0}`}
            onPointerUp={(e) => { const ref = Number(e.currentTarget.value); apply("Alpha cut-out", { alpha: { ref, comp: 6 }, ...(ref > 0 ? { earlyZ: false } : {}) }); }} className="min-w-0 flex-1" /></Row>
          <details className="text-xs" data-alpha-compare>
            <summary className="cursor-pointer text-muted-foreground">Alpha comparison in full</summary>
            <div className="mt-1.5 flex flex-col gap-1.5">
              <p className="m-0 text-[11px] text-muted-foreground">A pixel is drawn when (alpha {COMPARE[gx.alphaTest.comp0]?.[1].toString().toLowerCase()} {ref0}) {ALPHA_OPS[gx.alphaTest.op]?.[1].toString().toLowerCase()} (alpha {COMPARE[gx.alphaTest.comp1]?.[1].toString().toLowerCase()} {ref1}).</p>
              {select(gx.alphaTest.comp0, COMPARE, "First test", (comp) => apply("Alpha test", { alpha: { comp } }))}
              <Row label="First value"><NumberField commit integer aria-label="First alpha value" value={ref0} min={0} max={255} onValue={(ref: number) => apply("Alpha test", { alpha: { ref } })} className="h-7 w-20 px-1.5 text-xs" /></Row>
              {select(gx.alphaTest.op, ALPHA_OPS, "Joined with", (op) => apply("Alpha test", { alpha: { op } }))}
              {select(gx.alphaTest.comp1, COMPARE, "Second test", (comp1) => apply("Alpha test", { alpha: { comp1 } }))}
              <Row label="Second value"><NumberField commit integer aria-label="Second alpha value" value={ref1} min={0} max={255} onValue={(ref1v: number) => apply("Alpha test", { alpha: { ref1: ref1v } })} className="h-7 w-20 px-1.5 text-xs" /></Row>
            </div>
          </details>
          {gx.dstAlpha && <>
            <Row label="Fixed alpha in the picture"><input type="checkbox" aria-label="Destination alpha" checked={gx.dstAlpha.enabled} onChange={(e) => apply("Destination alpha", { dstAlpha: { enabled: e.target.checked } })} /></Row>
            {gx.dstAlpha.enabled && <Row label="Alpha written"><NumberField commit integer aria-label="Destination alpha value" value={gx.dstAlpha.value} min={0} max={255} onValue={(value: number) => apply("Destination alpha", { dstAlpha: { value } })} className="h-7 w-20 px-1.5 text-xs" /></Row>}
          </>}
          <p className="text-[11px] text-muted-foreground">Translucent materials normally also sit in the model's separate drawing list, which this does not move. Check them in Dolphin: overlapping ones can draw in the wrong order.</p>
        </section>
        <section className="flex flex-col gap-1.5">
          <div className="text-xs font-semibold">Depth</div>
          <Row label="Hidden behind others"><input type="checkbox" aria-label="Depth test" checked={!!gx.zmode?.test} onChange={(e) => apply("Depth test", { depthTest: e.target.checked })} /></Row>
          <Row label="Hides what is behind"><input type="checkbox" aria-label="Depth write" checked={!!gx.zmode?.write} onChange={(e) => apply("Depth write", { depthWrite: e.target.checked })} /></Row>
          {gx.zmode?.test && select(gx.zmode.func, COMPARE, "Drawn when nearer by", (depthFunc) => apply("Depth comparison", { depthFunc }))}
          <Row label="Compare before texturing"><input type="checkbox" aria-label="Compare depth before texturing" checked={!!material.earlyZ} onChange={(e) => apply("Depth before texturing", { earlyZ: e.target.checked })} /></Row>
          {material.earlyZ && cutting && <p className="m-0 text-[11px] text-destructive">With an alpha test, depth must be compared after texturing: otherwise the cut-out parts still hide what is behind them.</p>}
        </section>
        <TextureSettings material={material} select={select} apply={apply} />
        <LightChannels gx={gx} select={select} apply={apply} />
        <CopyFrom entries={entries} material={material} apply={apply} />
        <TevStages key={material.name} gx={gx} shared={materialsSharingShader(node.data, current.model, material.name)} select={select}
          onChange={(stages: any[]) => { try { editor.doc.changeArchiveFile(`TEV stages: ${material.name}`, path, setBRRESTevStages(node.data, current.model, material.name, stages)); } catch (e: any) { toast.error("Could not change the TEV stages", { description: e.message }); } }} />
        <section className="flex flex-col gap-1.5">
          <div className="text-xs font-semibold">Colours</div>
          {gx.chans.map((chan: any, i: number) => <Colour key={`c${i}`} label={`Material colour ${i + 1}`} value={chan.matColor} onCommit={(hex) => apply("Material colour", { channel: [{ index: i, rgba: fromHex(hex, chan.matColor[3]) }] })} />)}
          {[1, 2, 3].map((i) => <Colour key={`r${i}`} label={`TEV colour ${i}`} value={gx.regs[i]} onCommit={(hex) => apply("TEV colour", { color: [{ index: i, rgba: fromHex(hex, gx.regs[i][3]) }] })} />)}
          {[0, 1, 2, 3].map((i) => <Colour key={`k${i}`} label={`Constant colour ${i}`} value={gx.konst[i]} onCommit={(hex) => apply("Constant colour", { color: [{ index: i, rgba: fromHex(hex, gx.konst[i][3]), konst: true }] })} />)}
          <p className="text-[11px] text-muted-foreground">Which of these change the look depends on how the material's TEV stages use them.</p>
        </section>
      </div>}
    </div>
    <div className="flex shrink-0 justify-end"><Button onClick={() => close(true)}>Done</Button></div>
  </div>;
}

// The material's TEV stages: each one combines four inputs into a colour and an alpha, in order.
function TevStages({ gx, shared, select, onChange }: { gx: any; shared: string[]; select: any; onChange: (stages: any[]) => void }) {
  const [open, setOpen] = React.useState(0);
  const stages = gx.stages;
  const set = (i: number, fn: (s: any) => void) => { const next = structuredClone(stages); fn(next[i]); onChange(next); };
  const others = shared.length - 1;
  return <section className="flex flex-col gap-1.5" data-tev-stages>
    <div className="text-xs font-semibold">TEV stages ({stages.length})</div>
    <p className="text-[11px] text-muted-foreground">Each stage computes D ± ((1 − C)·A + C·B), with bias and scale, into an output register; the last stage's colour and alpha are the pixel's.{others > 0 ? ` This shader is shared with ${others} other material${others === 1 ? "" : "s"} (${shared.join(", ")}): they change too.` : ""}</p>
    {stages.map((stage: any, i: number) => <div key={i} className="rounded-md border">
      <button type="button" className="flex w-full cursor-pointer items-center px-2 py-1 text-left text-xs hover:bg-accent/60" onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}>
        <span className="flex-1 font-medium">Stage {i}</span><span className="text-muted-foreground">{stage.texEnabled ? `texture map ${stage.texMap}` : "no texture"}</span>
      </button>
      {open === i && <div className="flex flex-col gap-1.5 border-t p-2">
        <div className="text-[11px] font-medium text-muted-foreground">Inputs</div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!stage.texEnabled} onChange={(e) => set(i, (s) => { s.texEnabled = e.target.checked; })} /> Uses a texture</label>
        {stage.texEnabled && select(stage.texMap, EIGHT("Texture map"), "Texture", (v: number) => set(i, (s) => { s.texMap = v; }))}
        {stage.texEnabled && select(stage.texCoord, EIGHT("Coordinates"), "Coordinates", (v: number) => set(i, (s) => { s.texCoord = v; }))}
        {select(stage.channel, CHANNEL, "Raster", (v: number) => set(i, (s) => { s.channel = v; }))}
        {select(stage.kcsel, KCSEL, "Konst colour", (v: number) => set(i, (s) => { s.kcsel = v; }))}
        {select(stage.kasel, KASEL, "Konst alpha", (v: number) => set(i, (s) => { s.kasel = v; }))}
        <div className="text-[11px] font-medium text-muted-foreground">Colour</div>
        {(["a", "b", "c", "d"] as const).map((k) => <React.Fragment key={k}>{select(stage.color[k], COLOR_IN, k.toUpperCase(), (v: number) => set(i, (s) => { s.color[k] = v; }))}</React.Fragment>)}
        {select(stage.color.sub, OP, "Operation", (v: number) => set(i, (s) => { s.color.sub = v; }))}
        {select(stage.color.bias, BIAS, "Bias", (v: number) => set(i, (s) => { s.color.bias = v; }))}
        {select(stage.color.scale, SCALE, "Scale", (v: number) => set(i, (s) => { s.color.scale = v; }))}
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!stage.color.clamp} onChange={(e) => set(i, (s) => { s.color.clamp = e.target.checked ? 1 : 0; })} /> Clamp colour to 0–1</label>
        {select(stage.color.dest, DEST, "Output", (v: number) => set(i, (s) => { s.color.dest = v; }))}
        <div className="text-[11px] font-medium text-muted-foreground">Alpha</div>
        {(["a", "b", "c", "d"] as const).map((k) => <React.Fragment key={k}>{select(stage.alpha[k], ALPHA_IN, k.toUpperCase(), (v: number) => set(i, (s) => { s.alpha[k] = v; }))}</React.Fragment>)}
        {select(stage.alpha.sub, OP, "Operation", (v: number) => set(i, (s) => { s.alpha.sub = v; }))}
        {select(stage.alpha.bias, BIAS, "Bias", (v: number) => set(i, (s) => { s.alpha.bias = v; }))}
        {select(stage.alpha.scale, SCALE, "Scale", (v: number) => set(i, (s) => { s.alpha.scale = v; }))}
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!!stage.alpha.clamp} onChange={(e) => set(i, (s) => { s.alpha.clamp = e.target.checked ? 1 : 0; })} /> Clamp alpha to 0–1</label>
        {select(stage.alpha.dest, DEST, "Output", (v: number) => set(i, (s) => { s.alpha.dest = v; }))}
        {select(stage.alpha.rswap, SWAP, "Raster swap", (v: number) => set(i, (s) => { s.alpha.rswap = v; }))}
        {select(stage.alpha.tswap, SWAP, "Texture swap", (v: number) => set(i, (s) => { s.alpha.tswap = v; }))}
      </div>}
    </div>)}
    <div className="flex gap-2">
      <Button size="sm" variant="secondary" disabled={stages.length >= 16} onClick={() => {
        // A new stage passes the previous result on: D = previous, A = B = C = zero.
        const last = structuredClone(stages.at(-1));
        const next = [...structuredClone(stages), { ...last, texEnabled: false, color: { a: 15, b: 15, c: 15, d: 0, bias: 0, sub: 0, clamp: 1, scale: 0, dest: 0 }, alpha: { ...last.alpha, a: 7, b: 7, c: 7, d: 0, bias: 0, sub: 0, clamp: 1, scale: 0, dest: 0 } }];
        onChange(next); setOpen(next.length - 1);
      }}>Add stage</Button>
      <Button size="sm" variant="ghost" disabled={stages.length <= 1} onClick={() => onChange(structuredClone(stages).slice(0, -1))}>Remove last stage</Button>
    </div>
    <p className="text-[11px] text-muted-foreground">A new stage passes the previous result on unchanged. Check unusual combinations in Dolphin.</p>
  </section>;
}

// Each texture's sampler (how it repeats and is filtered) and its scale, rotation and translation.
function TextureSettings({ material, select, apply }: { material: any; select: any; apply: (label: string, patch: any) => void }) {
  if (!material.layers.length) return null;
  const vec = (label: string, value: number[], onCommit: (v: number[]) => void, step = 0.1) => <Row label={label}><div className="flex min-w-0 flex-1 gap-1">
    {value.map((v, i) => <NumberField key={i} commit step={step} aria-label={`${label} ${"XY"[i]}`} value={Number(v.toFixed(4))} onValue={(n: number) => { const next = [...value]; next[i] = n; onCommit(next); }} className="h-7 min-w-0 flex-1 px-1.5 text-xs" />)}
  </div></Row>;
  return <section className="flex flex-col gap-1.5" data-texture-settings>
    <div className="text-xs font-semibold">Textures</div>
    {material.layers.map((layer: any, i: number) => {
      const set = (label: string, patch: any) => apply(label, { layer: [{ index: i, ...patch }] });
      const srt = material.srt[i];
      const setSrt = (patch: any) => apply("Texture SRT", { srt: [{ index: i, ...patch }] });
      return <details key={i} className="rounded-md border px-2 py-1" open={material.layers.length === 1}>
        <summary className="cursor-pointer text-xs font-medium">{i}: {layer.texture || "(no name)"}</summary>
        <div className="mt-1.5 flex flex-col gap-1.5 pb-1">
          {select(layer.wrapS, WRAP_MODES, "Across (U)", (wrapS: number) => set("Texture wrap", { wrapS }))}
          {select(layer.wrapT, WRAP_MODES, "Down (V)", (wrapT: number) => set("Texture wrap", { wrapT }))}
          {select(layer.minFilter, MIN_FILTERS, "When smaller", (minFilter: number) => set("Texture filter", { minFilter }))}
          {select(layer.magFilter, MAG_FILTERS, "When larger", (magFilter: number) => set("Texture filter", { magFilter }))}
          <Row label="LOD bias"><NumberField commit step={0.5} aria-label="LOD bias" value={layer.lodBias} min={-4} max={3.99} onValue={(lodBias: number) => set("LOD bias", { lodBias })} className="h-7 w-20 px-1.5 text-xs" /></Row>
          {select(layer.anisotropy, ANISOTROPY, "Anisotropy", (anisotropy: number) => set("Anisotropy", { anisotropy }))}
          <Row label="Clamp LOD bias"><input type="checkbox" aria-label="Clamp LOD bias" checked={layer.biasClamp} onChange={(e) => set("Clamp LOD bias", { biasClamp: e.target.checked })} /></Row>
          <Row label="Edge LOD"><input type="checkbox" aria-label="Edge LOD" checked={layer.edgeLod} onChange={(e) => set("Edge LOD", { edgeLod: e.target.checked })} /></Row>
          {srt?.enabled ? <>
            {vec("Scale", srt.scale, (scale) => setSrt({ scale }))}
            <Row label="Rotation (°)"><NumberField commit aria-label="Texture rotation" value={Number(srt.rot.toFixed(3))} onValue={(rot: number) => setSrt({ rot })} className="h-7 w-24 px-1.5 text-xs" /></Row>
            {vec("Translation", srt.trans, (trans) => setSrt({ trans }), 0.05)}
          </> : <p className="m-0 text-[11px] text-muted-foreground">This texture has no scale, rotation and translation of its own.</p>}
        </div>
      </details>;
    })}
    <p className="m-0 text-[11px] text-muted-foreground">An animation of the texture (SRT0) replaces the scale, rotation and translation while it plays.</p>
  </section>;
}

// How the game's lights colour the material (GX light channels).
function LightChannels({ gx, select, apply }: { gx: any; select: any; apply: (label: string, patch: any) => void }) {
  if (!gx.chans.length) return null;
  const SOURCE = [[0, "Material colour"], [1, "Vertex colours"]];
  return <section className="flex flex-col gap-1.5" data-light-channels>
    <div className="text-xs font-semibold">Lighting</div>
    {gx.chans.map((chan: any, i: number) => {
      const set = (part: "color" | "alpha", patch: any) => apply("Lighting", { channel: [{ index: i, [part]: patch }] });
      return <details key={i} className="rounded-md border px-2 py-1" open={i === 0}>
        <summary className="cursor-pointer text-xs font-medium">Channel {i}</summary>
        <div className="mt-1.5 flex flex-col gap-1.5 pb-1">
          {(["color", "alpha"] as const).map((part) => { const c = chan[part]; return <React.Fragment key={part}>
            <div className="text-[11px] font-medium text-muted-foreground">{part === "color" ? "Colour" : "Alpha"}</div>
            <Row label="Lit by the lights"><input type="checkbox" aria-label={`Channel ${i} ${part} lighting`} checked={c.enabled} onChange={(e) => set(part, { enabled: e.target.checked })} /></Row>
            {select(c.matSrc, SOURCE, "Base from", (matSrc: number) => set(part, { matSrc }))}
            {c.enabled && <>
              {select(c.ambSrc, SOURCE, "Ambient from", (ambSrc: number) => set(part, { ambSrc }))}
              {select(c.diffuse, DIFFUSE_FUNCTIONS, "Diffuse", (diffuse: number) => set(part, { diffuse }))}
              {select(c.attn, ATTENUATION, "Attenuation", (attn: number) => set(part, { attn }))}
              <Row label="Lights used"><div className="flex gap-1">{Array.from({ length: 8 }, (_, l) => <label key={l} className="flex items-center gap-0.5 text-[11px]">
                <input type="checkbox" aria-label={`Channel ${i} ${part} light ${l}`} checked={!!(c.lights & (1 << l))} onChange={(e) => set(part, { lights: e.target.checked ? c.lights | (1 << l) : c.lights & ~(1 << l) })} />{l}</label>)}</div></Row>
            </>}
          </React.Fragment>; })}
          <Colour label="Ambient colour" value={chan.ambColor} onCommit={(hex) => apply("Ambient colour", { channel: [{ index: i, ambient: fromHex(hex, Math.round(chan.ambColor[3] * 255)) }] })} />
        </div>
      </details>;
    })}
    <p className="m-0 text-[11px] text-muted-foreground">The lights themselves come from the track's posteffect.blight.</p>
  </section>;
}

// Takes the drawing settings of another material of the same file (as RiiStudio's material presets):
// faces, transparency, alpha and depth tests, colours, lighting and the samplers of the textures both
// have. Textures and TEV stages stay as they are.
function CopyFrom({ entries, material, apply }: { entries: any[]; material: any; apply: (label: string, patch: any) => void }) {
  const [from, setFrom] = React.useState("");
  const others = entries.filter((e) => e.material.name !== material.name && e.material.gx);
  if (!others.length) return null;
  const copy = () => {
    const src = others.find((e) => e.material.name === from)?.material;
    if (!src) return;
    apply(`Settings from ${src.name}`, materialSettingsPatch(src, material));
  };
  return <section className="flex flex-col gap-1.5" data-copy-material>
    <div className="text-xs font-semibold">Settings of another material</div>
    <div className="flex items-center gap-2">
      <SelectBox aria-label="Copy settings from" value={from} onChange={(e) => setFrom(e.target.value)} className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-xs">
        <option value="">Choose a material…</option>
        {others.map((e) => <option key={`${e.model}/${e.material.name}`} value={e.material.name}>{e.material.name}</option>)}
      </SelectBox>
      <Button size="sm" variant="secondary" disabled={!from} onClick={copy}>Use its settings</Button>
    </div>
    <p className="m-0 text-[11px] text-muted-foreground">Faces, transparency, alpha and depth tests, colours, lighting and texture filtering. The textures and TEV stages stay.</p>
  </section>;
}
