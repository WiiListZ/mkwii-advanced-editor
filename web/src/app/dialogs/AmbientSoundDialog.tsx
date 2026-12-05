// Chooses an ambient sound to place on the track: the game's sound emitters, and every other sound
// effect of the game, each with Listen (from revo_kart.brsar, when the game folder is chosen; the
// sequenced ones are played from their score and instrument bank). Another sound is added through an
// emitter whose sound is pointed at it in revo_kart.brsar. Resolves with the object ID, or with
// { objectId, sound, name } for another sound carried by an emitter.

import * as React from "react";
import { Play, Search, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "../../../js/api.js";
import { listWaves, parseBRSAR, raceSoundProblem, readWave, soundPlayedBy, waveInfo } from "../../../js/formats/brsar.js";
import { renderSequence, sequenceLoops } from "../../../js/formats/rseq.js";
import { AMBIENT_SOUNDS } from "../../../js/data/ambient-sounds.js";
import { audioContext } from "../audio-convert";
import { editor } from "../editor";
import { cn } from "@/lib/utils";

// The list of every sound draws only the rows in view (thousands of them), each this tall.
const ROW = 34;
const KIND = { 1: "sequence", 3: "wave" } as Record<number, string>;
type Chosen = number | { objectId: number; sound: number; name: string } | null;

export function AmbientSoundDialog({ close }: { close: (chosen: Chosen) => void }) {
  const [archive, setArchive] = React.useState<any>(null);
  const [state, setState] = React.useState("Reading revo_kart.brsar…");
  const [playing, setPlaying] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  // A sound to add through an emitter, and the emitter chosen for it.
  const [carry, setCarry] = React.useState<any>(null);
  const [carrier, setCarrier] = React.useState<number | null>(null);
  const [busy, setBusy] = React.useState(false);
  const source = React.useRef<AudioBufferSourceNode[]>([]);
  const scroller = React.useRef<HTMLDivElement>(null), list = React.useRef<HTMLDivElement>(null);
  const [view, setView] = React.useState({ top: 0, height: 600 });
  const onScroll = () => { const el = scroller.current; if (el) setView({ top: el.scrollTop, height: el.clientHeight }); };
  React.useLayoutEffect(onScroll, [carry]);
  const path = editor.workspacePath("sound", "revo_kart.brsar");
  React.useEffect(() => {
    if (!path) { setState("Choose the game folder (Settings › Game files) to listen to the sounds and see all of them."); return; }
    api.readPath(path).then(async (f: any) => { setArchive(parseBRSAR(await api.decodeArchiveBytes(f.data, f.path))); setState(""); })
      .catch((e: any) => setState(`Could not read the sound archive: ${e.message}`));
  }, [path]);
  const waves = React.useMemo(() => archive ? listWaves(archive) : [], [archive]);
  const byKey = React.useMemo(() => new Map(waves.map((w: any) => [w.key, w])), [waves]);
  const trackGroup = React.useMemo(() => archive ? editor.trackSoundGroup(archive) : null, [archive]);
  const stop = () => { for (const s of source.current) { try { s.stop(); } catch { /* already stopped */ } } source.current = []; setPlaying(null); };
  React.useEffect(() => stop, []);
  // Every sound effect of the game but the emitters' own and the music (streams).
  const emitterSounds = React.useMemo(() => new Set(AMBIENT_SOUNDS.map((a) => a.sound)), []);
  const others = React.useMemo(() => (archive?.sounds || []).filter((s: any) => (s.type === 1 || s.type === 3) && s.name && !emitterSounds.has(s.name)), [archive, emitterSounds]);
  const indexOf = (name: string) => archive ? archive.sounds.findIndex((s: any) => s.name === name) : -1;
  // Whether a sound goes on until the game stops it (a river, an engine, a crowd) or ends, read once.
  const loopsCache = React.useMemo(() => new Map<number, boolean | null>(), [archive]);
  const loopsOf = (sound: any): boolean | null => {
    if (!loopsCache.has(sound.index)) {
      let loops: boolean | null = null;
      try { loops = sound.type === 1 ? sequenceLoops(archive, sound.index) : byKey.has(`s${sound.index}`) ? waveInfo(archive, byKey.get(`s${sound.index}`)).loop : null; } catch { loops = null; }
      loopsCache.set(sound.index, loops);
    }
    return loopsCache.get(sound.index)!;
  };
  // A sound as the game plays it: a wave sound's wave, or a sequenced sound played from its score.
  const play = async (key: string, index: number, loop: boolean) => {
    stop();
    const sound = archive?.sounds[index];
    if (!sound) return;
    try {
      const ctx = audioContext();
      await ctx.resume();
      setPlaying(key);
      await new Promise((r) => setTimeout(r)); // shows Stop before a long sequence is rendered
      let clip: { sampleRate: number; channels: Float32Array[]; loop: boolean; loopStart: number };
      if (sound.type === 1) {
        const out = renderSequence(archive, index, { waves, maxSeconds: loop ? 8 : 12 });
        clip = { sampleRate: out.sampleRate, channels: out.channels, loop: loop && out.loops, loopStart: 0 };
      } else {
        const wave = byKey.get(`s${index}`);
        if (!wave) throw new Error("Its wave was not found in revo_kart.brsar");
        const w = readWave(archive, wave);
        clip = { sampleRate: w.sampleRate, channels: w.channels.map((c: Int16Array) => Float32Array.from(c, (v) => v / 32768)), loop: loop && w.loop, loopStart: w.loopStart };
      }
      const buffer = ctx.createBuffer(clip.channels.length, clip.channels[0].length, clip.sampleRate);
      clip.channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
      const node = ctx.createBufferSource();
      node.buffer = buffer; node.loop = clip.loop; node.loopStart = clip.loopStart / clip.sampleRate;
      node.connect(ctx.destination); node.start();
      if (!node.loop) node.onended = () => { source.current = source.current.filter((n) => n !== node); if (!source.current.length) setPlaying((p) => p === key ? null : p); };
      source.current.push(node);
    } catch (e: any) { setPlaying(null); toast.error("Could not play the sound", { description: e.message }); }
  };
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const emitters = AMBIENT_SOUNDS.filter((a) => matches(`${a.label} ${a.object} ${a.sound}`));
  const found = others.filter((s: any) => matches(s.name));
  const inTrack = (objectId: number) => (editor.doc.kmp?.GOBJ || []).filter((o: any) => o.objectId === objectId).length;
  const playedBy = (name: string) => { const i = indexOf(name); return i >= 0 ? soundPlayedBy(archive, i) : null; };
  const restore = async (objectId: number) => {
    setBusy(true);
    try { setArchive(parseBRSAR(await editor.restoreAmbientSound(objectId))); toast.success("Its own sound is back", { description: "revo_kart.brsar was saved." }); }
    catch (e: any) { toast.error("Could not give the emitter its own sound back", { description: e.message }); }
    setBusy(false);
  };
  const startCarry = (sound: any) => {
    stop();
    // An emitter this track does not have yet, from the least common ones (the end of the list).
    const free = [...AMBIENT_SOUNDS].reverse().find((a) => !inTrack(a.objectId)) || AMBIENT_SOUNDS[AMBIENT_SOUNDS.length - 1];
    setCarrier(free.objectId); setCarry(sound);
  };
  const PlayButton = ({ id, label, onPlay, unavailable }: { id: string; label: string; onPlay: () => void; unavailable?: string }) =>
    <Button size="icon-sm" variant="ghost" disabled={!archive || !!unavailable} title={unavailable} aria-label={playing === id ? `Stop ${label}` : `Listen to ${label}`} onClick={() => playing === id ? stop() : onPlay()}>
      {playing === id ? <Square className="fill-current" /> : <Play className="fill-current" />}
    </Button>;

  if (carry) {
    const emitter = AMBIENT_SOUNDS.find((a) => a.objectId === carrier)!, loops = loopsOf(carry);
    return <div className="flex flex-col gap-3" data-sound-carry={carry.name}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <DialogTitle className="text-base">Add {carry.name}</DialogTitle>
          <DialogDescription className="text-xs">A track can hold only the game's ten sound emitters, so this sound is played by one of them.</DialogDescription>
        </div>
        <PlayButton id={`s${carry.index}`} label={carry.name} onPlay={() => void play(`s${carry.index}`, carry.index, false)} />
        <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => { stop(); close(null); }}><X /></Button>
      </div>
      <div className="flex flex-col gap-1.5 text-xs">
        <p className="m-0">The emitter you choose is changed in revo_kart.brsar to play {carry.name} instead of its own sound. The file is shared by every track: each track with this emitter, the game's and those of mods that use this file, plays {carry.name} there too.</p>
        <p className="m-0 text-muted-foreground">revo_kart.brsar is saved right away, with a .bak copy of the original the first time. Restore, next to the emitter in this list, gives it its own sound back.</p>
        {loops === false && <p className="m-0 text-muted-foreground">{carry.name} does not loop: the emitter may play it only once, when it starts.</p>}
      </div>
      <div className="flex max-h-[42vh] flex-col divide-y overflow-y-auto rounded-md border" role="radiogroup" aria-label="Emitter">
        {AMBIENT_SOUNDS.map((a) => {
          const count = inTrack(a.objectId), now = playedBy(a.sound);
          return <button key={a.objectId} type="button" role="radio" aria-checked={carrier === a.objectId} onClick={() => setCarrier(a.objectId)} data-carrier={a.object}
            className={cn("flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-left hover:bg-muted/60", carrier === a.objectId && "bg-muted")}>
            <span className={cn("size-3 shrink-0 rounded-full border", carrier === a.objectId && "border-4 border-foreground")} />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium">{a.label}</span>
              <span className="block font-mono text-[10.5px] text-muted-foreground">{a.object}{now ? ` · now plays ${now.name}` : ""}</span>
            </span>
            {count > 0 && <span className="shrink-0 text-[10.5px] text-muted-foreground">{count} in this track</span>}
          </button>;
        })}
      </div>
      {inTrack(emitter.objectId) > 0 && <p className="m-0 text-[11px] text-muted-foreground">This track already has {inTrack(emitter.objectId) === 1 ? "a" : inTrack(emitter.objectId)} {emitter.label.toLowerCase()} emitter{inTrack(emitter.objectId) === 1 ? "" : "s"}: {inTrack(emitter.objectId) === 1 ? "it" : "they"} will play {carry.name} too.</p>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setCarry(null)}>Back</Button>
        <Button onClick={() => { stop(); close({ objectId: emitter.objectId, sound: carry.index, name: carry.name }); }} data-carry-add>Add with the {emitter.label.toLowerCase()} emitter</Button>
      </div>
    </div>;
  }

  return <div className="flex flex-col gap-3" data-ambient-sounds>
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <DialogTitle className="text-base">Add a sound here</DialogTitle>
        <DialogDescription className="text-xs">The game's ambient sounds: an invisible emitter plays one in a loop, heard as karts come near it and its route. Any other sound of a race can be added too, played by one of these emitters.</DialogDescription>
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => { stop(); close(null); }}><X /></Button>
    </div>
    <div className="relative">
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search (e.g. river, SE_CC_ENV, SE_ITM)" aria-label="Search sounds" className="h-8 pl-7 text-xs" data-sound-search />
    </div>
    {state && <p className="m-0 text-xs text-muted-foreground">{state}</p>}
    <div ref={scroller} onScroll={onScroll} className="relative flex max-h-[56vh] flex-col overflow-y-auto rounded-md border" data-sound-list>
      {!!emitters.length && <div data-sound-section="emitters">
        <div className="sticky top-0 z-10 border-b bg-background px-2.5 py-1.5 text-xs font-semibold">Sound emitters <span className="font-normal text-muted-foreground">{emitters.length}</span></div>
        <div className="divide-y">
          {emitters.map((a) => {
            const now = archive ? playedBy(a.sound) : null, index = indexOf(a.sound);
            return <div key={a.objectId} className="flex items-center gap-2 px-2.5 py-1.5" data-ambient={a.object}>
              <PlayButton id={`e${a.objectId}`} label={a.label} unavailable={archive && index < 0 ? `${a.sound} was not found in revo_kart.brsar` : undefined} onPlay={() => void play(`e${a.objectId}`, index, true)} />
              <div className="min-w-0 flex-1"><div className="text-xs font-medium">{a.label}</div><div className="truncate font-mono text-[10.5px] text-muted-foreground">{a.object} · {now ? `now plays ${now.name}` : a.sound}</div></div>
              {now && <Button size="sm" variant="ghost" disabled={busy} title={`Gives it its own sound (${a.sound}) back, from the .bak copy of revo_kart.brsar`} onClick={() => void restore(a.objectId)} data-ambient-restore>Restore</Button>}
              <Button size="sm" variant="secondary" onClick={() => { stop(); close(a.objectId); }}>Add</Button>
            </div>;
          })}
        </div>
      </div>}
      {archive && <div data-sound-section="all">
        <div className="sticky top-0 z-10 border-y bg-background px-2.5 py-1.5">
          <div className="text-xs font-semibold">All the game's sounds <span className="font-normal text-muted-foreground">{found.length}</span></div>
          <div className="text-[10.5px] text-muted-foreground">Add… puts one in the track through an emitter. Only the sounds loaded in every race{trackGroup ? ` or with this track's slot (${trackGroup})` : ""} can be played there.</div>
        </div>
        <div ref={list} className="relative" style={{ height: found.length * ROW }}>
          {(() => {
            // Rows in view, and a few around them, at their place in the whole list.
            const at = (list.current?.offsetTop ?? 0), first = Math.max(0, Math.floor((view.top - at) / ROW) - 10);
            const last = Math.min(found.length, Math.ceil((view.top - at + view.height) / ROW) + 10);
            return found.slice(first, Math.max(first, last)).map((s: any, i: number) => {
              const problem = raceSoundProblem(archive, s.index, trackGroup ? [trackGroup] : []);
              const silent = s.type === 3 && !byKey.has(`s${s.index}`) ? "Its wave was not found in revo_kart.brsar" : undefined;
              const loops = loopsOf(s);
              return <div key={s.index} className="absolute inset-x-0 flex items-center gap-2 border-b px-2.5" style={{ top: (first + i) * ROW, height: ROW }} data-game-sound={s.name}>
                <PlayButton id={`s${s.index}`} label={s.name} unavailable={silent} onPlay={() => void play(`s${s.index}`, s.index, false)} />
                <div className="min-w-0 flex-1 truncate font-mono text-[11px]">{s.name}</div>
                <span className="shrink-0 text-[10.5px] text-muted-foreground">{KIND[s.type]}{loops ? " · loops" : ""}</span>
                <span title={problem || undefined}>
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={!!problem} onClick={() => startCarry(s)} data-sound-add>Add…</Button>
                </span>
              </div>;
            });
          })()}
        </div>
      </div>}
      {!emitters.length && (!archive || !found.length) && <p className="m-0 p-3 text-xs text-muted-foreground">No sound matches "{query}".</p>}
    </div>
    <p className="m-0 text-[11px] text-muted-foreground">The emitter gets a short route of its own: stretch it along a river or a shore to spread the sound. Listen plays the sound from its notes and samples: close to the game, without its 3D effects.</p>
  </div>;
}
