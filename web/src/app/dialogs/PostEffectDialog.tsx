// Bloom (posteffect.bblm) and depth of field (posteffect.bdof) of the open track, as RiiStudio edits
// them. Changes go into the track on Apply, as one step that can be undone.

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SelectBox } from "@/components/ui/select-box";
import { buildPostEffect, parsePostEffect, POSTEFFECT_FORMATS, posteffectKind } from "../../../js/formats/posteffect.js";
import { listFiles } from "../../../js/formats/u8.js";
import { InfoTip } from "../common";
import { editor } from "../editor";
import { NumberField } from "../number-field";

const toHex = (c: number[]) => "#" + c.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string, alpha: number) => [...[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)), alpha];

export function PostEffectDialog({ close }: { close: (value: any) => void }) {
  const doc = editor.doc;
  const files = React.useMemo(() => listFiles(doc.szs).filter((f: any) => posteffectKind(f.node.data)), []);
  const [path, setPath] = React.useState<string>(files[0]?.path || "");
  const [edits, setEdits] = React.useState<Record<string, any>>({});
  const file = files.find((f: any) => f.path === path);
  const parsed = React.useMemo(() => { try { return file ? parsePostEffect(file.node.data) : null; } catch { return null; } }, [file]);
  const values = { ...(parsed?.values || {}), ...(edits[path] || {}) };
  const edit = (key: string, v: any) => setEdits((all) => ({ ...all, [path]: { ...(all[path] || {}), [key]: v } }));
  // The 3D view follows the bloom the game starts with; closing the window goes back to the track's own.
  const main = files.find((f: any) => /(^|\/)posteffect\.bblm$/.test(f.path)), mainEdits = main && edits[main.path];
  React.useEffect(() => { if (main && mainEdits) editor.viewport?.setBloom({ ...parsePostEffect(main.node.data).values, ...mainEdits }); }, [main, mainEdits]);
  React.useEffect(() => () => editor.refreshBloom(), []);
  const changed = Object.values(edits).some((e) => Object.keys(e).length);

  const apply = () => {
    try {
      const steps = files.filter((f: any) => edits[f.path] && Object.keys(edits[f.path]).length);
      for (const f of steps) doc.changeArchiveFile(`${POSTEFFECT_FORMATS[posteffectKind(f.node.data)!].title}: ${f.path}`, f.path, buildPostEffect(f.node.data, edits[f.path]));
      close(true);
    } catch (e: any) { toast.error("Could not change the effect", { description: e.message }); }
  };

  return <div className="flex h-full min-h-0 flex-col gap-3">
    <div className="shrink-0">
      <DialogTitle className="text-sm">Bloom and depth of field</DialogTitle>
      <DialogDescription className="text-xs">The glow around bright parts (bloom) and the blur of far parts (depth of field) of this track. The 3D view shows the bloom of the track while you change it; the depth of field shows only in the game.</DialogDescription>
    </div>
    {!files.length ? <p className="text-xs text-muted-foreground">This track has no bloom or depth of field file (posteffect/posteffect.bblm or .bdof).</p> : <>
      <SelectBox aria-label="Effect file" value={path} onChange={(e) => setPath(e.target.value)} className="h-8 shrink-0 rounded-md border bg-background px-1.5 text-xs">
        {files.map((f: any) => <option key={f.path} value={f.path}>{POSTEFFECT_FORMATS[posteffectKind(f.node.data)!].title}: {f.path}</option>)}
      </SelectBox>
      {!parsed ? <p className="text-xs text-muted-foreground">This file could not be read.</p> :
        <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-x-6 gap-y-1.5 overflow-y-auto sm:grid-cols-2" data-posteffect={parsed.kind}>
          {POSTEFFECT_FORMATS[parsed.kind].fields.map((f: any) => <div key={f.key} className="flex items-center gap-2 text-xs">
            <span className="flex w-36 shrink-0 items-center gap-1 text-muted-foreground">{f.label}{f.help && <InfoTip title={f.label} text={f.help} />}</span>
            {f.type === "rgba" ? <>
              <input type="color" aria-label={f.label} value={toHex(values[f.key])} onChange={(e) => edit(f.key, fromHex(e.target.value, values[f.key][3]))} className="h-7 w-12 cursor-pointer rounded border bg-transparent p-0.5" />
              <span className="text-muted-foreground">Alpha</span>
              <NumberField commit integer aria-label={`${f.label} alpha`} value={values[f.key][3]} min={0} max={255} onValue={(a: number) => edit(f.key, [...values[f.key].slice(0, 3), a])} className="h-7 w-16 px-1.5 text-xs" />
            </> : f.options ? <SelectBox aria-label={f.label} value={values[f.key]} onChange={(e) => edit(f.key, Number(e.target.value))} className="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5 text-xs">
              {f.options.map((o: string, i: number) => <option key={i} value={i}>{o}</option>)}
              {values[f.key] >= f.options.length && <option value={values[f.key]}>{values[f.key]} (unknown)</option>}
            </SelectBox> : <NumberField commit integer={f.type !== "f32"} aria-label={f.label} value={values[f.key]}
              min={f.type === "f32" ? undefined : 0} max={f.type === "u8" ? 255 : f.type === "u16" ? 65535 : undefined}
              onValue={(v: number) => edit(f.key, v)} className="h-7 min-w-0 flex-1 px-1.5 text-xs" />}
          </div>)}
        </div>}
      {parsed?.kind === "PBLM" && <p className="m-0 shrink-0 text-[11px] text-muted-foreground">An area of type "Bloom Swap" changes the bloom while a kart is inside it.</p>}
    </>}
    <div className="flex shrink-0 justify-end gap-2">
      <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
      <Button disabled={!changed} onClick={apply}>Apply</Button>
    </div>
  </div>;
}
