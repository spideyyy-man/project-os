import { describe, expect, it, vi } from "vitest";
// The pure helpers under test live in modules that also import the xterm-based terminal store (browser-only).
vi.mock("./terminals", () => ({ terminals: {}, initTerminals: async () => undefined }));
import { parseDiff, sideBySide } from "./components/GitPage";
import { filterItems } from "./components/CommandPalette";
import { applyFilters } from "./components/ProjectsPage";
import { parseEnv, splitArgs } from "./components/PreviewsPage";
import { inQuietHours } from "./components/ShellExtras";
import { timedOverlaps } from "./components/CalendarPage";
import { ringOffset, wheelStep, type WheelGesture } from "./components/Gateway";
import type { Project } from "./types";

const project = (over: Partial<Project>): Project => ({ id: "p", name: "P", description: "", status: "active", priority: "medium", projectType: "web", techStack: "", workspaceId: null, domainId: null, tags: [],
  startDate: null, targetDate: null, primaryPath: null, githubUrl: null, liveUrl: null, createdAt: 0, updatedAt: Date.now() / 1000, ...over });

describe("diff parsing", () => {
  const raw = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n keep\n-old\n+new\n tail\n";
  it("numbers old/new lines and classifies", () => {
    const l = parseDiff(raw);
    expect(l.filter(x => x.kind === "meta")).toHaveLength(3);
    expect(l.find(x => x.kind === "del")).toMatchObject({ text: "old", old: 2, new: null });
    expect(l.find(x => x.kind === "add")).toMatchObject({ text: "new", old: null, new: 2 });
    expect(l[l.length - 1]).toMatchObject({ kind: "ctx", text: "tail", old: 3, new: 3 });
  });
  it("pairs deletions with additions side by side", () => {
    const rows = sideBySide(parseDiff(raw)).filter(([a]) => a?.kind !== "meta" && a?.kind !== "hunk");
    expect(rows.map(([a, b]) => [a?.text, b?.text])).toEqual([["keep", "keep"], ["old", "new"], ["tail", "tail"]]);
  });
});

describe("command palette filter", () => {
  it("requires every word and ranks label matches first", () => {
    const items = [{ label: "Open Git", keywords: "repo" }, { label: "Git repo api", hint: "" }, { label: "Calendar" }];
    expect(filterItems(items, "git repo").map(i => i.label)).toEqual(["Git repo api", "Open Git"]);
    expect(filterItems(items, "")).toHaveLength(3);
  });
});

describe("project filters", () => {
  const ps = [project({ id: "a", name: "Alpha", priority: "low", techStack: "Rust", tags: ["cli"] }), project({ id: "b", name: "Beta", priority: "critical", status: "planning" })];
  it("filters and sorts", () => {
    const f = { q: "", status: "", priority: "", type: "", stack: "", tag: "", sort: "priority" as const };
    expect(applyFilters(ps, f).map(p => p.id)).toEqual(["b", "a"]);
    expect(applyFilters(ps, { ...f, stack: "rust" }).map(p => p.id)).toEqual(["a"]);
    expect(applyFilters(ps, { ...f, status: "planning" }).map(p => p.id)).toEqual(["b"]);
    expect(applyFilters(ps, { ...f, sort: "progress" }, { a: 80, b: null }).map(p => p.id)).toEqual(["a", "b"]);
  });
});

describe("run configuration parsing", () => {
  it("splits quoted args and env lines", () => {
    expect(splitArgs('run dev -- --host "my box"')).toEqual(["run", "dev", "--", "--host", "my box"]);
    expect(parseEnv("A=1\n# comment\nB = x=y\n")).toEqual([["A", "1"], ["B", " x=y"]]);
  });
});

describe("quiet hours", () => {
  const at = (h: number, m = 0) => new Date(2026, 0, 1, h, m);
  it("handles ranges over midnight", () => {
    expect(inQuietHours("22:00-07:00", at(23))).toBe(true);
    expect(inQuietHours("22:00-07:00", at(6, 59))).toBe(true);
    expect(inQuietHours("22:00-07:00", at(12))).toBe(false);
    expect(inQuietHours("09:00-17:00", at(12))).toBe(true);
    expect(inQuietHours("", at(12))).toBe(false);
  });
});

describe("calendar overlaps", () => {
  it("finds overlapping timed items on the same day", () => {
    const r = timedOverlaps([
      { id: "1", day: "2026-11-10", time: "09:00", minutes: 60, label: "A" },
      { id: "2", day: "2026-11-10", time: "09:30", minutes: 30, label: "B" },
      { id: "3", day: "2026-11-10", time: "10:00", minutes: 30, label: "C" },
      { id: "4", day: "2026-11-11", time: "09:15", minutes: 30, label: "D" },
    ]);
    expect(r).toEqual([{ day: "2026-11-10", a: "A", b: "B" }]);
  });
});

describe("gateway ring", () => {
  it("places neighbours symmetrically, including across the wrap-around", () => {
    expect([8, 0, 1].map(i => ringOffset(i, 0, 9))).toEqual([-1, 0, 1]);
    expect(ringOffset(4, 0, 9)).toBe(4);
    expect(ringOffset(5, 0, 9)).toBe(-4);
    expect(ringOffset(0, 8, 9)).toBe(1);
  });
  it("turns one gate per wheel gesture, however long its momentum lasts", () => {
    const g: WheelGesture = { acc: 0, last: -Infinity, spent: false };
    // a 2-second trackpad flick: an event every 16 ms with decaying delta → one step
    const flick = Array.from({ length: 125 }, (_, i) => wheelStep(g, 120 * 0.97 ** i, 1000 + i * 16));
    expect(flick.filter(Boolean)).toEqual([1]);
    // after a pause, the next gesture (one mouse notch back) turns again
    expect(wheelStep(g, -100, 4000)).toBe(-1);
    // separate notches turn one gate each; tiny jitter below the threshold does nothing
    expect(wheelStep(g, 100, 4300)).toBe(1);
    expect(wheelStep(g, 5, 4600)).toBe(0);
  });
});
