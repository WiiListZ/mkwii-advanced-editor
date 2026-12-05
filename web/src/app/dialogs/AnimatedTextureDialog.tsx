// An animated image chosen for a texture: its frames play here at the speed chosen, as the game will
// play them (60 frames a second). Every frame becomes a whole texture in the track, so a long GIF
// makes it heavy: then the window explains it and offers to reduce the GIF, to trim it here, or to
// choose another one. Resolves with { speed, frames, durations } (the frames kept), { still: true }
// for the first frame only, or null.

import * as React from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { NumberField } from "../number-field";
import { api, FILTERS } from "../../../js/api.js";
import { everyToFit, frameStarts, GAME_FPS, HEAVY_FRAME_BYTES, keepFrames } from "../../../js/editor/animated-texture.js";
import { editor } from "../editor";

const SPEEDS = [0.25, 0.5, 1, 2, 4];

// What the game does with it: the course model plays its "course" animation; an object only plays
// the texture animations its code knows (see object-texture-animations.js).
type Playback = { status: "plays" | "other" | "none"; animations: string[]; where: string; kind: "course" | "sky" | "object" | "model"; resource: string };

function PlaybackNote({ playback }: { playback: Playback }) {
  const list = playback.animations.join(", ");
  const text = playback.kind === "course"
    ? "In the game: the track model plays its texture-swap animation \"course\" in a loop, so the GIF plays in races."
    : playback.kind === "sky"
      ? "In the game: the sky plays its texture-swap animation \"vrcorn\" in a loop (as GBA Bowser Castle 3's does), so the GIF plays in races."
    : playback.kind === "model"
      ? playback.status === "plays"
        ? `In the game: the GIF goes into this model's own looping texture animations (${list}), so it moves whenever the game plays them.`
        : `Will not play in the game: ${list ? `this model's own texture animations (${list}) do not loop or last a single frame (like a driver's expressions), so a GIF cannot move in them` : "this model has no texture animation, so the game plays none on it"}. The texture shows the GIF's first frame.`
    : playback.status === "plays"
      ? `In the game: ${playback.resource} has texture animations of its own in the game's files (${list}, in ${playback.where}), which its code plays. Whether it shows this one all the time or only at certain moments depends on the object: check it in Dolphin.`
      : playback.status === "other"
        ? `Will not play in the game: ${playback.resource}'s own texture animations have other names (${list}), which its code uses for something else. In a race the texture stays on the GIF's first frame.`
        : `Will not play in the game: ${playback.resource} has no texture animation in any of the game's files, so its code plays none. In a race the texture stays on the GIF's first frame. To see a GIF move, put it on a texture of the track model.`;
  return <p className={playback.status === "plays" ? "m-0 text-muted-foreground" : "m-0 font-medium"} data-animated-playback={playback.kind === "course" || playback.kind === "sky" ? playback.kind : playback.status}>{text}</p>;
}

const size = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;

export function AnimatedTextureDialog({ texture, width, height, frames: initialFrames, durations: initialDurations, frameBytes, playback, close }: {
  texture: string; width: number; height: number; frames: Uint8ClampedArray[]; durations: number[]; frameBytes: number; playback: Playback;
  close: (value: { speed: number; frames: Uint8ClampedArray[]; durations: number[] } | { still: true } | null) => void;
}) {
  const [source, setSource] = React.useState({ frames: initialFrames, durations: initialDurations });
  const [speed, setSpeed] = React.useState(1);
  // The frames kept: a range, one every N. "trimming" shows the controls.
  const [cut, setCut] = React.useState({ from: 0, to: initialFrames.length - 1, every: 1 });
  const [trimming, setTrimming] = React.useState(false);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const kept = React.useMemo(() => keepFrames(source.durations, cut), [source, cut]);
  const timing = React.useMemo(() => frameStarts(kept.durations, speed), [kept, speed]);
  const images = React.useMemo(() => kept.indices.map((i: number) => new ImageData(new Uint8ClampedArray(source.frames[i]), width, height)), [kept, source, width, height]);
  const extra = (kept.indices.length - 1) * frameBytes, full = (source.frames.length - 1) * frameBytes;
  const heavy = extra > HEAVY_FRAME_BYTES, wasHeavy = full > HEAVY_FRAME_BYTES;
  // Plays the frames on the game's clock: each frame stays until the next one's start.
  React.useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !images.length) return;
    let handle = 0;
    const begin = performance.now();
    const draw = (now: number) => {
      const frame = Math.floor(((now - begin) / 1000) * GAME_FPS) % timing.length;
      let shown = 0;
      timing.starts.forEach((start: number, i: number) => { if (start <= frame) shown = i; });
      ctx.putImageData(images[shown], 0, 0);
      handle = requestAnimationFrame(draw);
    };
    handle = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(handle);
  }, [timing, images]);
  const last = source.frames.length - 1;
  const reduce = () => { setCut({ from: 0, to: last, every: everyToFit(source.frames.length, frameBytes) }); setTrimming(false); };
  const another = async () => {
    const file = await api.openFile(FILTERS.textureImage, `Choose another GIF for ${texture}`);
    if (!file) return;
    try {
      const next = await editor.decodeImageFrames(file, width, height);
      if (next.frames.length < 2) return void toast.info("This image has a single frame", { description: "Choose an animated GIF, or close this window and use the image as a still texture." });
      setSource(next);
      setCut({ from: 0, to: next.frames.length - 1, every: 1 });
      setTrimming(false);
    } catch (e: any) { toast.error("Could not read the image", { description: e.message }); }
  };
  const seconds = timing.length / GAME_FPS;
  return <div className="flex flex-col gap-3" data-animated-texture>
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <DialogTitle className="text-base">Animated texture · {texture}</DialogTitle>
        <DialogDescription className="text-xs">This image has {source.frames.length} frames. They play in turn on the texture, in a loop, as a texture-swap animation (PAT0) of the model.</DialogDescription>
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => close(null)}><X /></Button>
    </div>
    <div className="flex gap-4">
      <div className="flex size-[220px] shrink-0 items-center justify-center rounded border bg-[repeating-conic-gradient(#2a2f36_0%_25%,#1b1f24_0%_50%)] bg-[length:16px_16px]">
        <canvas ref={canvas} width={width} height={height} className="max-h-full max-w-full [image-rendering:pixelated]" style={{ width: width >= height ? 216 : undefined, height: height > width ? 216 : undefined }} aria-label="Preview" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-xs">
        <div className="font-medium">Speed</div>
        <div className="flex flex-wrap items-center gap-1">
          {SPEEDS.map((s) => <Button key={s} size="sm" variant={speed === s ? "secondary" : "ghost"} className="h-7 px-2 text-xs" aria-pressed={speed === s} onClick={() => setSpeed(s)}>{s}×</Button>)}
          <NumberField aria-label="Speed" value={speed} min={0.05} max={20} step={0.05} onValue={(v) => v > 0 && setSpeed(v)} className="h-7 w-20 text-xs" data-animated-speed />
        </div>
        <input type="range" aria-label="Speed slider" min={0.05} max={4} step={0.05} value={Math.min(4, speed)} onChange={(e) => setSpeed(Number(e.target.value))} />
        <p className="m-0 text-muted-foreground" data-animated-summary>One loop lasts {seconds.toFixed(2)} s ({timing.length} game frames at {GAME_FPS} a second). 1× is the speed of the image itself.</p>
        <PlaybackNote playback={playback} />
      </div>
    </div>
    <div className="flex flex-col gap-2 border-t pt-2 text-xs" data-animated-weight={heavy ? "heavy" : "ok"}>
      <p className={heavy ? "m-0 font-medium" : "m-0 text-muted-foreground"} data-animated-size>
        {kept.indices.length} of {source.frames.length} frames · about {size(extra)} more in the track{kept.indices.length < source.frames.length ? ` (with all of them: ${size(full)})` : ""}.
      </p>
      {wasHeavy && <p className="m-0 text-muted-foreground" data-animated-heavy>
        This GIF is heavy. Each of its frames becomes a whole texture of the track, the size and format of {texture}: with all {source.frames.length} frames the track grows by {size(full)}. The Wii has little memory for a track, and one that is too large can crash the game or lose objects in a race (the exact limit depends on the rest of the track, so try it in Dolphin). You can let the editor reduce it, trim it yourself, or choose another GIF: a shorter one, or put this one on a smaller texture.
      </p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {wasHeavy && <Button size="sm" variant="secondary" onClick={reduce} data-animated-reduce>Reduce it for me</Button>}
        <Button size="sm" variant={trimming ? "secondary" : "ghost"} aria-pressed={trimming} onClick={() => setTrimming(!trimming)} data-animated-trim>Trim it myself</Button>
        <Button size="sm" variant="ghost" onClick={() => void another()} data-animated-another>Choose another GIF…</Button>
        {(cut.from > 0 || cut.to < last || cut.every > 1) && <Button size="sm" variant="ghost" onClick={() => setCut({ from: 0, to: last, every: 1 })}>All frames</Button>}
      </div>
      {cut.every > 1 && <p className="m-0 text-muted-foreground" data-animated-reduced>One frame in {cut.every} is kept, each showing for the frames it stands for: a loop lasts as long as before and moves less smoothly.</p>}
      {trimming && <div className="flex flex-wrap items-center gap-2" data-animated-trim-controls>
        <label className="flex items-center gap-1">From frame <NumberField integer aria-label="First frame" value={cut.from + 1} min={1} max={cut.to + 1} onValue={(v) => setCut((c) => ({ ...c, from: Math.max(0, Math.min(c.to, v - 1)) }))} className="h-7 w-16 text-xs" /></label>
        <label className="flex items-center gap-1">to <NumberField integer aria-label="Last frame" value={cut.to + 1} min={cut.from + 1} max={last + 1} onValue={(v) => setCut((c) => ({ ...c, to: Math.max(c.from, Math.min(last, v - 1)) }))} className="h-7 w-16 text-xs" /></label>
        <label className="flex items-center gap-1">keep one every <NumberField integer aria-label="Keep one frame every" value={cut.every} min={1} max={Math.max(1, last + 1)} onValue={(v) => setCut((c) => ({ ...c, every: Math.max(1, v) }))} className="h-7 w-16 text-xs" /> frames</label>
      </div>}
    </div>
    <div className="flex justify-end gap-2 border-t pt-2">
      <Button size="sm" variant="ghost" className="mr-auto" onClick={() => close({ still: true })}>Use the first frame only</Button>
      <Button size="sm" variant="outline" onClick={() => close(null)}>Cancel</Button>
      <Button size="sm" disabled={kept.indices.length < 2} title={kept.indices.length < 2 ? "Keep at least two frames, or use the first frame only" : heavy ? `Adds about ${size(extra)} to the track` : undefined}
        onClick={() => close({ speed, frames: kept.indices.map((i: number) => source.frames[i]), durations: kept.durations })} data-animated-apply>{heavy ? "Apply anyway" : "Apply"}</Button>
    </div>
  </div>;
}
