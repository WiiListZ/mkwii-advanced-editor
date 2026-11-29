// Chooses a particle effect to place on the track: the game's objects that are only an effect, those
// whose effect plays on an event, and the objects with a model and an effect; each with where its
// files come from (this track, or the track of the game folder that has them). Resolves with the
// object ID.

import * as React from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { EFFECT_OBJECTS, EVENT_EFFECT_OBJECTS, MODEL_EFFECT_OBJECTS } from "../../../js/data/effect-objects.js";
import { editor } from "../editor";

type Row = { objectId: number; object: string; label: string; files: string[] };

export function AddEffectDialog({ close }: { close: (objectId: number | null) => void }) {
  const [query, setQuery] = React.useState("");
  const sections = React.useMemo(() => {
    const named = (list: any[]): Row[] => list.map((e) => {
      const name = editor.objectLabel(e.objectId);
      return { objectId: e.objectId, object: e.object || name, label: e.label || name, files: e.files };
    });
    return [
      { id: "effects", title: "Effects", note: "", rows: named(EFFECT_OBJECTS) },
      { id: "events", title: "Effects the game plays on an event", note: "The game starts these when something happens (karts entering water, the start of a race, a demo): placed on their own they may show nothing.", rows: named(EVENT_EFFECT_OBJECTS) },
      { id: "models", title: "Objects with a model and an effect", note: "They come whole, with their model, as any track places them.", rows: named(MODEL_EFFECT_OBJECTS).sort((a, b) => a.label.localeCompare(b.label)) },
    ];
  }, []);
  const sources = React.useMemo(() => new Map(sections.flatMap((s) => s.rows).map((e) => [e.objectId, editor.effectSource(e.objectId)])), [sections]);
  const noFolder = !editor.trackArchives.length;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (e: Row) => {
    const text = `${e.label} ${e.object} ${e.files.join(" ")} 0x${e.objectId.toString(16)}`.toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const shown = sections.map((s) => ({ ...s, rows: s.rows.filter(matches) })).filter((s) => s.rows.length);
  return <div className="flex flex-col gap-3" data-add-effect>
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <DialogTitle className="text-base">Add an effect here</DialogTitle>
        <DialogDescription className="text-xs">The game's particle effects: placed on the track, each plays its effect where it stands. Move it like any object, and change how it looks with Edit this effect… in the Inspector.</DialogDescription>
      </div>
      <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={() => close(null)}><X /></Button>
    </div>
    <div className="relative">
      <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search (e.g. snow, waterfall, coin, effect file)" aria-label="Search effects" className="h-8 pl-7 text-xs" data-effect-search />
    </div>
    {noFolder && <p className="m-0 text-xs text-muted-foreground">Choose the game folder (Settings › Game files) for the effects that this track does not have yet.</p>}
    <div className="flex max-h-[56vh] flex-col overflow-y-auto rounded-md border">
      {!shown.length && <p className="m-0 p-3 text-xs text-muted-foreground">No effect matches "{query}".</p>}
      {shown.map((section) => <div key={section.id} data-effect-section={section.id}>
        <div className="sticky top-0 z-10 border-b bg-background px-2.5 py-1.5">
          <div className="text-xs font-semibold">{section.title} <span className="font-normal text-muted-foreground">{section.rows.length}</span></div>
          {section.note && <div className="text-[10.5px] text-muted-foreground">{section.note}</div>}
        </div>
        <div className="divide-y">
          {section.rows.map((e) => {
            const source = sources.get(e.objectId);
            return <div key={e.objectId} className="flex items-center gap-2 px-2.5 py-1.5" data-effect={e.object}>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium">{e.label}</div>
                <div className="text-[10.5px] text-muted-foreground">{e.object !== e.label && <><span className="font-mono">{e.object}</span> · </>}{!source ? "not in the game folder" : source.inTrack ? "already in this track" : `copied from ${source.label}`}</div>
              </div>
              <Button size="sm" variant="secondary" disabled={!source} onClick={() => close(e.objectId)}>Add</Button>
            </div>;
          })}
        </div>
      </div>)}
    </div>
    <p className="m-0 text-[11px] text-muted-foreground">An effect's files serve every object of its kind in the track: editing one changes them all. Some play only at moments of the race (fireworks, confetti), as in the game.</p>
  </div>;
}
