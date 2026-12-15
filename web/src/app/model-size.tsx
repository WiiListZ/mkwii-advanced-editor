// How big a piece of the track model is, said in the game's own measures: karts and track lengths.
// Used when a 3D model is imported (ModelScaleDialog) and in the Inspector of the track model.
import * as React from "react";
import { NumberField } from "./number-field";
import { cn } from "@/lib/utils";

export const KART_WIDTH = 150; // a Standard Kart M, across
export const TRACK_LENGTH = [20000, 50000]; // most of the game's tracks, end to end

const units = (value: number) => Math.round(value).toLocaleString();
export const sizeText = (size: number[]) => size.map(units).join(" × ");
export const kartsText = (length: number) => {
  const karts = length / KART_WIDTH;
  return karts >= 10 ? `about ${Math.round(karts).toLocaleString()} karts` : karts >= 1 ? `about ${+karts.toFixed(1)} karts` : "smaller than a kart";
};

// The usual factors, with the one that makes it as long as a track marked, when one does.
export function scaleChoices(longest: number) {
  return [1, 10, 100, 1000, .1, .01].filter((factor) => factor === 1 || (longest * factor >= 20 && longest * factor <= 1000000))
    .map((factor) => ({ factor, length: longest * factor, track: longest * factor >= TRACK_LENGTH[0] * .6 && longest * factor <= TRACK_LENGTH[1] * 1.6 }));
}

// A factor to scale by: the usual ones, any other, or the length it should have.
export function ScalePicker({ longest, factor, onFactor }: { longest: number; factor: number; onFactor: (factor: number) => void }) {
  const choices = scaleChoices(longest);
  const custom = !choices.some((c) => Math.abs(c.factor - factor) < 1e-9);
  return <div className="flex flex-col gap-1" role="radiogroup" aria-label="Scale">
    {choices.map((c) => (
      <label key={c.factor} className={cn("flex cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-1.5 text-[13px]", Math.abs(c.factor - factor) < 1e-9 ? "border-primary bg-primary/10" : "hover:bg-accent/60")}>
        <input type="radio" name="model-scale" className="accent-primary" checked={Math.abs(c.factor - factor) < 1e-9} onChange={() => onFactor(c.factor)} aria-label={`Scale ×${c.factor}`} />
        <span className="w-14 font-medium tabular-nums">×{c.factor}</span>
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">{units(c.length)} units long, {kartsText(c.length)}{c.factor === 1 ? " (as it is)" : ""}</span>
        {c.track && <span className="text-[11px] text-muted-foreground">the length of a track</span>}
      </label>
    ))}
    <div className={cn("flex flex-wrap items-center gap-2 rounded-md border px-2.5 py-1.5 text-[13px]", custom && "border-primary bg-primary/10")}>
      <span className="text-xs text-muted-foreground">Other: ×</span>
      <NumberField aria-label="Scale factor" className="h-7 w-24 text-xs" min={0.001} max={10000} step={0.1} commit value={+factor.toPrecision(6)} onValue={(v) => v > 0 && onFactor(v)} />
      <span className="text-xs text-muted-foreground">or as long as</span>
      <NumberField aria-label="Length after scaling" className="h-7 w-28 text-xs" min={1} max={10000000} step={1000} integer commit value={Math.round(longest * factor)} onValue={(v) => v > 0 && longest > 0 && onFactor(v / longest)} />
      <span className="text-xs text-muted-foreground">units</span>
    </div>
  </div>;
}
