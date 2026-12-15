// The layout and settings of the track generator, kept when its window closes without a finished
// track (Cancel, or a build that failed), so opening it again carries on from there.
export type TrackDraft = { points: any[]; params: any; tab: string };

let draft: TrackDraft | null = null;

export const trackDraft = {
  get: (): TrackDraft | null => draft,
  keep: (next: TrackDraft) => { draft = next; },
  // Once a track was built from it, the next one starts fresh.
  forget: () => { draft = null; },
};
