// The first window a new user sees: what the editor is, and three ways on: a short trailer of what it
// does (screenshots of the editor in turn, each with a line about it), the Discord server, or Done.
// Shown once (settings.welcomeDone), and again from Help › Welcome.

import * as React from "react";
import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "../../../js/api.js";
import { DISCORD_URL, DiscordIcon } from "../updates";
import { cn } from "@/lib/utils";

const SLIDES: { image: string; title: string; text: string }[] = [
  { image: "editor", title: "Tracks in 3D, with the game's real models", text: "Open any track and edit it where you see it: objects, item boxes, routes, checkpoints, areas, cameras and the track model itself." },
  { image: "map-2d", title: "A 2D map for the routes", text: "Checkpoints, enemy and item routes, starts and objects from above, placed and lined up with a click." },
  { image: "track-generator-3d", title: "New tracks, drawn from above", text: "Draw a layout and the road, walls, collision, routes and item boxes are built for you, ready to race." },
  { image: "collision", title: "Collision you can see and paint", text: "Every surface by type: road, walls, boost panels, off-road, Sound Triggers… listed, painted or drawn as shapes." },
  { image: "cups", title: "Cups and tracks", text: "Put your tracks in the game's cups or in new ones (LE-CODE and Pulsar), with their icons, music and preview videos." },
  { image: "effects", title: "Particle effects", text: "Fire, snow, waterfalls and sparks of every archive: change how they look, or bring in emitters from other effects." },
  { image: "audio", title: "Sounds and music", text: "Listen to every sound of the game, replace music and sound effects with your own, and set their loops." },
  { image: "assets", title: "Characters and models", text: "Karts, drivers and objects: their models, textures (animated GIFs too) and animations." },
  { image: "game-text", title: "Game text", text: "Menu and race messages, in every language of the game, with a preview of how they look." },
  { image: "riivolution", title: "Ready to play", text: "Make a Riivolution mod of your changes for Dolphin or a Wii, without sharing any of Nintendo's files." },
];
const SLIDE_MS = 5000;

export function WelcomeDialog({ close }: { close: (value: any) => void }) {
  const [trailer, setTrailer] = React.useState(false);
  const [index, setIndex] = React.useState(0);
  const [paused, setPaused] = React.useState(false);
  // Each slide shows for SLIDE_MS, then the next; the progress bar fills meanwhile.
  React.useEffect(() => {
    if (!trailer || paused) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % SLIDES.length), SLIDE_MS);
    return () => clearTimeout(timer);
  }, [trailer, paused, index]);
  React.useEffect(() => {
    if (!trailer) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setIndex((i) => (i + 1) % SLIDES.length);
      else if (e.key === "ArrowLeft") setIndex((i) => (i + SLIDES.length - 1) % SLIDES.length);
      else if (e.key === " ") { e.preventDefault(); setPaused((p) => !p); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [trailer]);
  const slide = SLIDES[index];
  const buttons = <div className="flex flex-wrap items-center justify-end gap-2">
    {!trailer && <Button variant="secondary" onClick={() => { setIndex(0); setPaused(false); setTrailer(true); }} data-welcome-trailer><Play /> Show me what it can do</Button>}
    <Button variant="secondary" onClick={() => api.openUrl(DISCORD_URL)} data-welcome-discord><DiscordIcon /> Join the Discord server</Button>
    <Button onClick={() => close(true)} data-welcome-done>Done</Button>
  </div>;

  return <div className="flex flex-col gap-4" data-welcome>
    <div className="flex items-start gap-3">
      <img src="icon.png" alt="" className="size-12 shrink-0" />
      <div className="min-w-0 flex-1">
        <DialogTitle className="text-xl">Welcome to MKWii Advanced Editor</DialogTitle>
        <DialogDescription className="text-sm">
          An editor for Mario Kart Wii tracks, made to be used with your eyes: you open a track and see it as the game draws it, with its real models, and change it right there.
        </DialogDescription>
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => close(true)}><X /></Button>
    </div>
    {!trailer ? <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      <p className="m-0">Place objects and item boxes, draw the routes the CPUs and items follow, paint collision, set up the intro cameras, or create a whole new track from a drawing. Then put your tracks in cups with their music and videos, change sounds, effects and game text, and make a mod for Dolphin or a Wii.</p>
      <p className="m-0">It works with the files of your own copy of the game: choose its folder in Settings › Game files.</p>
    </div> : <div className="flex flex-col gap-2" data-welcome-slide={index}>
      <div className="relative aspect-[1200/712] w-full overflow-hidden rounded-md border bg-black">
        {SLIDES.map((s, i) => <img key={s.image} src={`welcome/${s.image}.webp`} alt={s.title} draggable={false}
          className={cn("absolute inset-0 size-full object-cover transition-[opacity,transform] ease-out", i === index ? "scale-[1.06] opacity-100" : "scale-100 opacity-0")}
          style={{ transitionDuration: i === index ? `700ms, ${SLIDE_MS + 700}ms` : "700ms, 700ms" }} />)}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/60 to-transparent px-4 pb-3 pt-10 text-white">
          <div className="text-base font-semibold">{slide.title}</div>
          <div className="text-[13px] text-white/85">{slide.text}</div>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Previous" className="absolute left-2 top-1/2 -translate-y-1/2 bg-black/40 text-white hover:bg-black/60 hover:text-white" onClick={() => setIndex((i) => (i + SLIDES.length - 1) % SLIDES.length)}><ChevronLeft /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Next" className="absolute right-2 top-1/2 -translate-y-1/2 bg-black/40 text-white hover:bg-black/60 hover:text-white" onClick={() => setIndex((i) => (i + 1) % SLIDES.length)}><ChevronRight /></Button>
      </div>
      <div className="flex items-center gap-2">
        <Button size="icon-sm" variant="ghost" aria-label={paused ? "Play" : "Pause"} onClick={() => setPaused((p) => !p)}>{paused ? <Play /> : <Pause />}</Button>
        <div className="flex flex-1 gap-1">
          {SLIDES.map((s, i) => <button key={s.image} type="button" aria-label={s.title} title={s.title} onClick={() => setIndex(i)} className="h-1.5 flex-1 cursor-pointer overflow-hidden rounded-full bg-muted">
            <span className={cn("block h-full bg-foreground/80", i < index ? "w-full" : i === index ? "w-full origin-left" : "w-0")}
              style={i === index ? { animation: `welcome-fill ${SLIDE_MS}ms linear forwards`, animationPlayState: paused ? "paused" : "running" } : undefined} key={i === index ? `fill-${index}` : undefined} />
          </button>)}
        </div>
        <span className="w-12 text-right text-[11px] tabular-nums text-muted-foreground">{index + 1} / {SLIDES.length}</span>
      </div>
      <style>{"@keyframes welcome-fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }"}</style>
    </div>}
    {buttons}
  </div>;
}
