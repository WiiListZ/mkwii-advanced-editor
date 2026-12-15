// The controls of the drive preview (editor.startDrivePreview): a kart at its real size drives the
// track's enemy route, to see how big the track is for the player.
import * as React from "react";
import { ArrowLeft, Pause, Play, SkipBack } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ghostPoseAt, roadWidthAt } from "../../js/editor/ghost-drive.js";
import { COUNTDOWN_FRAMES, FRAMES_PER_SECOND, ghostClock } from "../../js/formats/rkg.js";
import { editor } from "./editor";

const VIEWS = [["chase", "Behind"], ["driver", "Driver"], ["side", "Side"], ["above", "Above"]] as const;
const SPEEDS = [.5, 1, 2] as const;
const START = COUNTDOWN_FRAMES - 30;

export const timeText = (clock: number) => {
  if (clock < 0) return "Start";
  const minutes = Math.floor(clock / 60);
  return `${minutes}:${(clock - minutes * 60).toFixed(1).padStart(4, "0")}`;
};

// The frame each lap starts at.
export function lapStarts(ghost: any, total: number) {
  const starts: { lap: number; frame: number }[] = [{ lap: 1, frame: COUNTDOWN_FRAMES }];
  for (let f = COUNTDOWN_FRAMES; f < total; f++) { const { lap } = ghostClock(ghost, f); if (lap > starts[starts.length - 1].lap) starts.push({ lap, frame: f }); }
  return starts.filter((s) => s.frame < total);
}

// The whole drive as a bar: a click anywhere jumps there, dragging moves through it, and the marks are
// where each lap starts. Arrow keys jump two seconds (ten with Shift).
function Timeline({ ghost, total, frame, onSeek, onHold }: { ghost: any; total: number; frame: number; onSeek: (frame: number) => void; onHold: (held: boolean) => void }) {
  const bar = React.useRef<HTMLDivElement>(null);
  const [hover, setHover] = React.useState<number | null>(null);
  const dragging = React.useRef(false);
  const last = Math.max(1, total - 1);
  const frameAt = (e: React.PointerEvent) => {
    const box = bar.current!.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * last);
  };
  const laps = React.useMemo(() => lapStarts(ghost, total), [ghost, total]);
  const release = () => { if (!dragging.current) return; dragging.current = false; onHold(false); };
  const at = (f: number) => `${f / last * 100}%`;
  const hovered = hover === null ? null : ghostClock(ghost, hover);
  return <div ref={bar} role="slider" tabIndex={0} aria-label="Position in the race" aria-valuemin={0} aria-valuemax={last} aria-valuenow={frame} aria-valuetext={timeText(ghostClock(ghost, frame).clock)} data-drive-timeline
    className="relative mx-3 h-8 flex-1 cursor-pointer touch-none select-none rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); dragging.current = true; onHold(true); onSeek(frameAt(e)); }}
    onPointerMove={(e) => { const f = frameAt(e); setHover(f); if (dragging.current) onSeek(f); }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onPointerLeave={() => setHover(null)}
    onKeyDown={(e) => {
      const jump = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
      const to = e.key === "Home" ? 0 : e.key === "End" ? last : jump ? frame + jump * (e.shiftKey ? 10 : 2) * FRAMES_PER_SECOND : null;
      if (to === null) return;
      e.preventDefault();
      onSeek(Math.round(Math.max(0, Math.min(last, to))));
    }}>
    <div className="absolute inset-x-0 top-2 h-2 overflow-hidden rounded-full bg-input"><div className="h-full bg-primary" style={{ width: at(frame) }} /></div>
    {laps.map((s) => <React.Fragment key={s.lap}>
      <div className="pointer-events-none absolute top-1 h-4 w-px bg-foreground/60" style={{ left: at(s.frame) }} />
      <span className="pointer-events-none absolute top-[19px] -translate-x-1/2 whitespace-nowrap text-[10px] leading-none text-muted-foreground" style={{ left: at(s.frame) }}>Lap {s.lap}</span>
    </React.Fragment>)}
    <div className="pointer-events-none absolute top-1 size-4 -translate-x-1/2 rounded-full border border-primary/60 bg-background shadow" style={{ left: at(frame) }} />
    {hovered && <div className="pointer-events-none absolute bottom-full mb-1 -translate-x-1/2 whitespace-nowrap rounded border bg-popover px-1.5 py-0.5 text-[11px] tabular-nums text-popover-foreground shadow" style={{ left: at(hover!) }} data-drive-hover>
      {hovered.clock < 0 ? "Start" : `Lap ${hovered.lap} · ${timeText(hovered.clock)}`}
    </div>}
  </div>;
}

export function DrivePlayer() {
  const state = editor.ghostView!;
  const { ghost, drive, kart } = state;
  const total = drive.total;
  const [view, setView] = React.useState<string>("chase");
  const [frame, setFrame] = React.useState(START);
  const [playing, setPlaying] = React.useState(true);
  const [speed, setSpeed] = React.useState<number>(1);
  // Where the drive is, between frames too: a jump on the timeline moves it and the drive goes on from there.
  const position = React.useRef(START), held = React.useRef(false);
  const seek = (to: number) => { position.current = to; setFrame(to); };
  const shown = Math.max(0, Math.min(total - 1, frame));
  React.useEffect(() => { editor.showGhostFrame(shown, view); }, [shown, view]);
  React.useEffect(() => {
    if (!playing) return;
    let handle = 0, last = performance.now();
    const step = (now: number) => {
      if (!held.current) position.current += (now - last) / 1000 * FRAMES_PER_SECOND * speed;
      last = now;
      if (!held.current && position.current >= total - 1) { seek(total - 1); setPlaying(false); return; }
      setFrame(Math.floor(position.current));
      handle = requestAnimationFrame(step);
    };
    handle = requestAnimationFrame(step);
    return () => cancelAnimationFrame(handle);
  }, [playing, speed, total]);
  const togglePlay = () => {
    if (!playing && shown >= total - 1) seek(START);
    setPlaying(!playing);
  };
  const toggle = React.useRef(togglePlay);
  toggle.current = togglePlay;
  // Space plays and pauses (Esc, handled by the editor, goes back to editing).
  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.ctrlKey || e.altKey || e.metaKey || document.querySelector("[role=dialog]")) return;
      e.preventDefault();
      if (!e.repeat) toggle.current();
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, []);
  const { clock, lap, finished } = ghostClock(ghost, shown);
  const clockText = timeText(clock);
  const lapSeconds = drive.route.length / ghost.speed / FRAMES_PER_SECOND;
  const pose = ghostPoseAt(drive, shown);
  const width = roadWidthAt(drive, shown), kartWidth = kart.userData.size?.x || 170;
  const real = !kart.userData.simple;
  return <div className="absolute inset-0 z-10 flex flex-col justify-between" data-drive-preview data-frame={shown} data-playing={playing} onContextMenu={(e) => e.preventDefault()}>
    <div className="flex items-start gap-3 p-3">
      <div className="min-w-0 rounded bg-[#10151a]/85 px-2.5 py-1.5 text-white">
        <div className="text-xs font-semibold">{finished ? "Finished" : clock < 0 ? "On the start line" : `Lap ${lap} of ${ghost.laps}`} · {clockText}</div>
        <div className="text-[11px] text-white/70">One lap takes about {lapSeconds.toFixed(0)} s at race speed</div>
        <div className="text-[11px] text-white/70" data-road-width={width == null ? "" : Math.round(width)}>
          {width == null ? "Road width: no collision to measure it" : `Road here: ${Math.round(width).toLocaleString()} units, about ${Math.max(1, Math.round(width / kartWidth))} karts side by side`}
        </div>
        <div className="text-[11px] text-white/70" data-drive-kart={real ? "game" : "plain"}>{real ? "Standard Kart M, from the game folder" : "Plain kart at the size of the game's karts (theirs come from the game folder)"}{pose.airborne ? " · in the air" : ""}</div>
      </div>
      <div className="ml-auto flex gap-1 rounded bg-[#10151a]/85 p-1">
        {VIEWS.map(([id, text]) => <Button key={id} size="sm" variant={view === id ? "secondary" : "ghost"} className="h-7 px-2 text-xs text-white hover:text-white" aria-pressed={view === id} onClick={() => setView(id)}>{text}</Button>)}
      </div>
    </div>
    <div className="flex items-center gap-2 bg-background/90 p-3">
      <Button size="sm" variant="secondary" className="h-7 gap-1 px-2 text-xs" title="Space" onClick={togglePlay} aria-label={playing ? "Pause" : "Play"}>{playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}{playing ? "Pause" : "Play"}</Button>
      <Button size="icon-sm" variant="ghost" aria-label="To the start" title="To the start" onClick={() => { setPlaying(false); seek(START); }}><SkipBack /></Button>
      <Timeline ghost={ghost} total={total} frame={shown} onSeek={seek} onHold={(value) => { held.current = value; }} />
      <div className="flex gap-0.5">
        {SPEEDS.map((value) => <Button key={value} size="sm" variant={speed === value ? "secondary" : "ghost"} className="h-7 px-2 text-xs" aria-pressed={speed === value} onClick={() => setSpeed(value)}>{value}×</Button>)}
      </div>
      <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" title="Esc" onClick={() => editor.stopDrivePreview()}><ArrowLeft className="size-3.5" /> Back to editing</Button>
    </div>
  </div>;
}
