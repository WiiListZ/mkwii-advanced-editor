// Chooses an ambient sound to place on the track: the game's sound emitters, each with Listen
// (its samples from revo_kart.brsar, when the game folder is chosen), and every other sound effect
// of the game, to find and listen to. Resolves with the object ID.

import * as React from "react";
import { Play, Search, Square, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api } from "../../../js/api.js";
import { listWaves, parseBRSAR, readWave, soundBank } from "../../../js/formats/brsar.js";
import { AMBIENT_SOUNDS, ambientSoundSamples } from "../../../js/data/ambient-sounds.js";
import { audioContext } from "../audio-convert";
import { editor } from "../editor";

// The list of every sound draws only the rows in view (thousands of them), each this tall.
const ROW = 34;
const KIND = { 1: "sequence", 3: "wave" } as Record<number, string>;

export function AmbientSoundDialog({ close }: { close: (objectId: number | null) => void }) {
  const [archive, setArchive] = React.useState<any>(null);
  const [state, setState] = React.useState("Reading revo_kart.brsar…");
  const [playing, setPlaying] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const source = React.useRef<AudioBufferSourceNode[]>([]);
  const scroller = React.useRef<HTMLDivElement>(null), list = React.useRef<HTMLDivElement>(null);
  const [view, setView] = React.useState({ top: 0, height: 600 });
  const onScroll = () => { const el = scroller.current; if (el) setView({ top: el.scrollTop, height: el.clientHeight }); };
  React.useLayoutEffect(onScroll, []);
  const path = editor.workspacePath("sound", "revo_kart.brsar");
  React.useEffect(() => {
    if (!path) { setState("Choose the game folder (Settings › Game files) to listen to the sounds and see all of them."); return; }
    api.readPath(path).then(async (f: any) => { setArchive(parseBRSAR(await api.decodeArchiveBytes(f.data, f.path))); setState(""); })
      .catch((e: any) => setState(`Could not read the sound archive: ${e.message}`));
  }, [path]);
  const waves = React.useMemo(() => archive ? listWaves(archive) : [], [archive]);
  const stop = () => { for (const s of source.current) { try { s.stop(); } catch { /* already stopped */ } } source.current = []; setPlaying(null); };
  React.useEffect(() => stop, []);
  // Every sound effect of the game but the emitters' own and the music (streams).
  const emitterSounds = React.useMemo(() => new Set(AMBIENT_SOUNDS.map((a) => a.sound)), []);
  const others = React.useMemo(() => (archive?.sounds || []).filter((s: any) => (s.type === 1 || s.type === 3) && s.name && !emitterSounds.has(s.name)), [archive, emitterSounds]);
  // The samples a sound plays: a wave sound's own wave, or the bank of a sequenced sound.
  const byKey = React.useMemo(() => new Map(waves.map((w: any) => [w.key, w])), [waves]);
  const byBank = React.useMemo(() => {
    const banks = new Map<number, any[]>();
    for (const w of waves) if (w.kind === "Bank sample") { if (!banks.has(w.fileId)) banks.set(w.fileId, []); banks.get(w.fileId)!.push(w); }
    return banks;
  }, [waves]);
  const samplesOf = (sound: any) => {
    if (sound.type === 3) { const wave = byKey.get(`s${sound.index}`); return wave ? [wave] : []; }
    const bank = soundBank(archive, sound.index);
    return bank ? byBank.get(bank.fileId) || [] : [];
  };
  const play = async (key: string, samples: any[], loop: boolean) => {
    stop();
    if (!samples.length) return toast.error("This sound's samples were not found in revo_kart.brsar");
    try {
      const ctx = audioContext();
      await ctx.resume();
      // Every sample at once, as the emitter plays them (looping), or once for another sound.
      for (const sample of samples) {
        const clip = readWave(archive, sample), length = clip.channels[0].length;
        const buffer = ctx.createBuffer(clip.channels.length, length, clip.sampleRate);
        clip.channels.forEach((c: Int16Array, i: number) => buffer.copyToChannel(Float32Array.from(c, (v) => v / 32768), i));
        const node = ctx.createBufferSource();
        node.buffer = buffer; node.loop = loop && clip.loop; node.loopStart = clip.loopStart / clip.sampleRate;
        node.connect(ctx.destination); node.start();
        if (!node.loop) node.onended = () => { source.current = source.current.filter((n) => n !== node); if (!source.current.length) setPlaying((p) => p === key ? null : p); };
        source.current.push(node);
      }
      setPlaying(key);
    } catch (e: any) { toast.error("Could not play the sound", { description: e.message }); }
  };
  const listenEmitter = (objectId: number) => {
    const ambient = AMBIENT_SOUNDS.find((a) => a.objectId === objectId)!, found = archive && ambientSoundSamples(archive, ambient, waves);
    void play(`e${objectId}`, found?.samples || [], true);
  };
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const emitters = AMBIENT_SOUNDS.filter((a) => matches(`${a.label} ${a.object} ${a.sound}`));
  const found = others.filter((s: any) => matches(s.name));
  // A sequenced sound plays a few notes from a bank shared by many sounds: its samples all at once
  // would not be the sound, so Listen is offered only when the bank is the sound's alone (few samples).
  const SHARED_BANK = 4;
  const PlayButton = ({ id, label, onPlay, unavailable }: { id: string; label: string; onPlay: () => void; unavailable?: string }) =>
    <Button size="icon-sm" variant="ghost" disabled={!archive || !!unavailable} title={unavailable} aria-label={playing === id ? `Stop ${label}` : `Listen to ${label}`} onClick={() => playing === id ? stop() : onPlay()}>
      {playing === id ? <Square className="fill-current" /> : <Play className="fill-current" />}
    </Button>;
  return <div className="flex flex-col gap-3" data-ambient-sounds>
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <DialogTitle className="text-base">Add a sound here</DialogTitle>
        <DialogDescription className="text-xs">The game's ambient sounds: an invisible emitter plays one in a loop, heard as karts come near it and its route. Its own sound can be replaced in Sounds and music, for every track at once.</DialogDescription>
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => { stop(); close(null); }}><X /></Button>
    </div>
    <div className="relative">
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search (e.g. river, SE_CC_ENV, VO_)" aria-label="Search sounds" className="h-8 pl-7 text-xs" data-sound-search />
    </div>
    {state && <p className="m-0 text-xs text-muted-foreground">{state}</p>}
    <div ref={scroller} onScroll={onScroll} className="relative flex max-h-[56vh] flex-col overflow-y-auto rounded-md border" data-sound-list>
      {!!emitters.length && <div data-sound-section="emitters">
        <div className="sticky top-0 z-10 border-b bg-background px-2.5 py-1.5 text-xs font-semibold">Sound emitters <span className="font-normal text-muted-foreground">{emitters.length}</span></div>
        <div className="divide-y">
          {emitters.map((a) => <div key={a.objectId} className="flex items-center gap-2 px-2.5 py-1.5" data-ambient={a.object}>
            <PlayButton id={`e${a.objectId}`} label={a.label} onPlay={() => listenEmitter(a.objectId)} />
            <div className="min-w-0 flex-1"><div className="text-xs font-medium">{a.label}</div><div className="font-mono text-[10.5px] text-muted-foreground">{a.object} · {a.sound}</div></div>
            <Button size="sm" variant="secondary" onClick={() => { stop(); close(a.objectId); }}>Add</Button>
          </div>)}
        </div>
      </div>}
      {archive && <div data-sound-section="all">
        <div className="sticky top-0 z-10 border-y bg-background px-2.5 py-1.5">
          <div className="text-xs font-semibold">All the game's sounds <span className="font-normal text-muted-foreground">{found.length}</span></div>
          <div className="text-[10.5px] text-muted-foreground">To listen to and find. A track can hold only the game's ten sound emitters; another sound plays in a track through an emitter whose sound is replaced in Sounds and music.</div>
        </div>
        <div ref={list} className="relative" style={{ height: found.length * ROW }}>
          {(() => {
            // Rows in view, and a few around them, at their place in the whole list.
            const at = (list.current?.offsetTop ?? 0), first = Math.max(0, Math.floor((view.top - at) / ROW) - 10);
            const last = Math.min(found.length, Math.ceil((view.top - at + view.height) / ROW) + 10);
            return found.slice(first, Math.max(first, last)).map((s: any, i: number) => <div key={s.index} className="absolute inset-x-0 flex items-center gap-2 border-b px-2.5" style={{ top: (first + i) * ROW, height: ROW }} data-game-sound={s.name}>
            {(() => {
              const samples = samplesOf(s);
              const unavailable = !samples.length ? "Its samples were not found in revo_kart.brsar"
                : s.type === 1 && samples.length > SHARED_BANK ? `Its notes come from a bank of ${samples.length} samples shared with other sounds: they cannot be heard as this sound here` : undefined;
              return <PlayButton id={`s${s.index}`} label={s.name} unavailable={unavailable} onPlay={() => void play(`s${s.index}`, samples, false)} />;
            })()}
            <div className="min-w-0 flex-1 truncate font-mono text-[11px]">{s.name}</div>
            <span className="shrink-0 text-[10.5px] text-muted-foreground">{KIND[s.type]}</span>
          </div>);
          })()}
        </div>
      </div>}
      {!emitters.length && (!archive || !found.length) && <p className="m-0 p-3 text-xs text-muted-foreground">No sound matches "{query}".</p>}
    </div>
    <p className="m-0 text-[11px] text-muted-foreground">The emitter gets a short route of its own: stretch it along a river or a shore to spread the sound. Listen plays its samples on their own; in the game they loop with the emitter's sequence.</p>
  </div>;
}
