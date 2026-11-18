import { describe, expect, it } from "vitest";
import { placeTab } from "./components/ProjectDetail";
import { pending, scanTook } from "./components/Inbox";
import type { Candidate } from "./types";

describe("project page tabs", () => {
  it("lands on Work by default and for old task/terminal links", () => {
    for (const t of [undefined, "work", "tasks", "terminal"]) expect(placeTab(t)).toEqual({ tab: "work", sub: "overview" });
  });
  it("puts the old secondary tabs under More", () => {
    expect(placeTab("roadmap")).toEqual({ tab: "more", sub: "roadmap" });
    expect(placeTab("overview")).toEqual({ tab: "more", sub: "overview" });
    expect(placeTab("knowledge")).toEqual({ tab: "more", sub: "knowledge" });
  });
  it("keeps Git and Preview as their own tabs", () => {
    expect(placeTab("git").tab).toBe("git");
    expect(placeTab("preview").tab).toBe("preview");
  });
});

describe("projects inbox", () => {
  const c = (name: string, x: Partial<Candidate> = {}): Candidate => ({ path: `D:\\dev\\${name}`, name, markers: [], language: "Rust", gitRemote: null, lastModified: null, alreadyTracked: false, ignored: false, possibleMatch: null, ...x });
  const items = [c("alpha"), c("beta", { ignored: true }), c("gamma", { alreadyTracked: true }), c("delta", { language: "Python" })];
  it("shows only folders waiting for a decision", () => {
    expect(pending(items, "").map(x => x.name)).toEqual(["alpha", "delta"]);
  });
  it("filters by name, path or language", () => {
    expect(pending(items, "PYTH").map(x => x.name)).toEqual(["delta"]);
    expect(pending(items, "dev\\alp").map(x => x.name)).toEqual(["alpha"]);
  });
  it("lists ignored folders separately, never tracked ones", () => {
    expect(pending(items, "", true).map(x => x.name)).toEqual(["beta"]);
  });
});

describe("inbox scan duration", () => {
  it("reads as seconds, then minutes and seconds", () => {
    expect([0, 48, 60, 185].map(scanTook)).toEqual(["under a second", "48 s", "1 min 00 s", "3 min 05 s"]);
  });
});
