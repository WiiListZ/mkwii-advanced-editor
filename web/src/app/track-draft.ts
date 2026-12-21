// The layout and settings of the track generator, kept when its window closes without a finished
// track (Cancel, or a build that failed), so opening it again carries on from there.
export type TrackDraft = { points: any[]; params: any; tab: string };

function draftStore() {
  let draft: TrackDraft | null = null;
  return {
    get: (): TrackDraft | null => draft,
    keep: (next: TrackDraft) => { draft = next; },
    // Once a track was built from it, the next one starts fresh.
    forget: () => { draft = null; },
  };
}

export const trackDraft = draftStore();
// The street creator's: a road added to the open track.
export const streetDraft = draftStore();
