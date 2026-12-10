import { describe, expect, it } from "vitest";
import { ChunkMerger, holdEarly, type Chunk } from "./termStream";

const run = (early: Chunk[] = []) => { const out: string[] = []; return { out, m: new ChunkMerger(d => out.push(d), early) }; };

describe("ChunkMerger", () => {
  it("holds live chunks until the replay is shown, then drops those the replay already contains", () => {
    const { out, m } = run();
    m.push({ seq: 4, data: "d" }); m.push({ seq: 5, data: "e" });  // arrive while the snapshot is being fetched
    m.replay("abcd", 4);                                            // snapshot already includes seq 4
    expect(out).toEqual(["abcd", "e"]);
    expect(m.seq).toBe(5);
  });
  it("shows live chunks in order after the replay and ignores repeats", () => {
    const { out, m } = run();
    m.replay("", 0);
    m.push({ seq: 1, data: "a" }); m.push({ seq: 1, data: "a" }); m.push({ seq: 2, data: "b" });
    expect(out).toEqual(["a", "b"]);
  });
  it("keeps chunks that arrived before the terminal entry existed", () => {
    const { out, m } = run([{ seq: 2, data: "b" }, { seq: 1, data: "a" }]);
    m.replay("", 0);
    expect(out).toEqual(["a", "b"]);
  });
  it("does not show an older snapshot over output already shown", () => {
    const { out, m } = run();
    m.replay("abc", 3);
    m.replay("ab", 2);
    expect(out).toEqual(["abc"]);
  });
});

describe("holdEarly", () => {
  it("bounds what is kept", () => {
    const map = new Map<string, Chunk[]>();
    for (let i = 0; i < 5; i++) holdEarly(map, "a", { seq: i, data: "x" }, 3);
    expect(map.get("a")).toHaveLength(3);
    holdEarly(map, "b", { seq: 1, data: "x" }, 3, 1);
    expect([...map.keys()]).toEqual(["b"]);
  });
});
