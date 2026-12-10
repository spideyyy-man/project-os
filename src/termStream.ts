// Merges a terminal's replay snapshot (`term_buffer`) with its live `term-data` chunks without losing or repeating output.
export interface Chunk { seq: number; data: string }

export class ChunkMerger {
  /** Sequence number of the last chunk shown. */
  seq = 0;
  private ready = false;
  private queue: Chunk[];
  constructor(private write: (data: string) => void, early: Chunk[] = []) { this.queue = [...early]; }

  /** A live chunk: held back until the replay has been shown, then shown only if it is newer than what was shown. */
  push(c: Chunk) { if (this.ready) this.apply(c); else this.queue.push(c); }

  /** The snapshot (`seq` = the last chunk it contains) arrived: show it, then the live chunks that came in meanwhile and are not in it. */
  replay(buf: string, seq: number) {
    if (buf && seq > this.seq) this.write(buf);
    this.seq = Math.max(this.seq, seq);
    this.ready = true;
    const held = this.queue.sort((a, b) => a.seq - b.seq);
    this.queue = [];
    held.forEach(c => this.apply(c));
  }

  private apply(c: Chunk) { if (c.seq > this.seq) { this.seq = c.seq; this.write(c.data); } }
}

/** Live chunks for terminals the UI does not know yet (the process started before its entry was created). */
// shortcut: bounded (per terminal and in the number of terminals), so output of a terminal this window never adopts cannot pile up.
export function holdEarly(map: Map<string, Chunk[]>, id: string, c: Chunk, perId = 5000, maxIds = 50) {
  let list = map.get(id);
  if (!list) { if (map.size >= maxIds) map.delete(map.keys().next().value as string); list = []; map.set(id, list); }
  if (list.length < perId) list.push(c);
}
