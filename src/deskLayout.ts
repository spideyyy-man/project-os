// Pure layout helpers for the Notes desk (tested).
export const DESK_CATEGORIES = ["Ideas", "Learning", "Tasks", "Random Thoughts"] as const;
export const NOTE_W = { sm: 200, md: 240, lg: 290 } as const;
export type NoteSize = keyof typeof NOTE_W;

/** Longer notes get a larger sheet so the preview stays readable. */
export const noteSize = (body: string): NoteSize => (body.length > 600 ? "lg" : body.length > 160 ? "md" : "sm");

/** Where an unplaced note goes: a loose grid in creation order, with a small stable offset so it looks hand-placed. */
export function autoPlace(index: number, deskWidth: number, seed = index): { x: number; y: number } {
  const cell = 260, row = 220;
  const cols = Math.max(1, Math.floor((deskWidth - 32) / cell));
  const jitter = ((seed * 37) % 17) - 8;
  return { x: 24 + (index % cols) * cell + jitter, y: 24 + Math.floor(index / cols) * row + (((seed * 53) % 13) - 6) };
}

/** Keeps a dragged note on the desk: never left of or above the edge, never past the right edge. */
export function clampToDesk(x: number, y: number, noteWidth: number, deskWidth: number): { x: number; y: number } {
  return { x: Math.round(Math.min(Math.max(0, x), Math.max(0, deskWidth - noteWidth))), y: Math.round(Math.min(Math.max(0, y), 20000)) };
}

export const categoryClass = (c: string) =>
  ({ Ideas: "cat-ideas", Learning: "cat-learning", Tasks: "cat-tasks", "Random Thoughts": "cat-thoughts" } as Record<string, string>)[c] ?? "cat-custom";

/**
 * Runs note saves one after another. A draft without an id is created once, and later saves update it,
 * even when closing the editor and the autosave timer save at the same moment.
 */
export function noteSaver<D extends { id: string | null }, R extends { id: string }>(save: (id: string | null, draft: D) => Promise<R>) {
  let chain: Promise<unknown> = Promise.resolve();
  let created: string | null = null, draftNo = 0;
  return {
    /** A fresh draft: forget the id of the previous new note (a save still in flight can't bring it back). */
    reset() { created = null; draftNo++; },
    created: () => created,
    /** Settles when every queued save has finished; rejects if the last one failed. */
    idle: () => chain,
    save(draft: D): Promise<R> {
      const no = draftNo;
      const p = chain.catch(() => undefined)
        .then(() => save(draft.id ?? (no === draftNo ? created : null), draft))
        .then(r => { if (!draft.id && no === draftNo) created = r.id; return r; });
      chain = p;
      return p;
    },
  };
}
