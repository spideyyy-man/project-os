import { describe, expect, it, vi } from "vitest";
// The pure helpers under test live in modules that also import the xterm-based terminal store (browser-only).
vi.mock("./terminals", () => ({ terminals: {}, initTerminals: async () => undefined }));
import { parseDiff, sideBySide } from "./components/GitPage";
import { filterItems } from "./components/CommandPalette";
import { applyFilters } from "./components/ProjectsPage";
import { parseEnv, splitArgs } from "./components/PreviewsPage";
import { inQuietHours } from "./components/ShellExtras";
import { recommend } from "./components/CommandCenter";
import { timedOverlaps } from "./components/CalendarPage";
import { toCsv } from "./components/Analytics";
import { ringOffset } from "./components/Gateway";
import type { Analytics, Project } from "./types";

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

describe("recommended actions", () => {
  it("explain themselves and come from recorded data only", () => {
    const go = { project: () => undefined, page: () => undefined };
    const base = { tasks: [], milestones: [], execs: [], jobs: [], git: {}, lastActivity: {}, today: "2026-11-10" };
    expect(recommend({ ...base, projects: [project({})] }, go)).toEqual([]);
    const late = recommend({ ...base, projects: [project({ name: "Late", targetDate: "2026-11-01" })] }, go);
    expect(late[0]).toMatchObject({ severity: "high", title: "Late is past its target date" });
    expect(late[0].why).toContain("2026-11-01");
    const conflicts = recommend({ ...base, projects: [project({})], git: { p: { branch: "main", upstream: null, ahead: 0, behind: 0, remotes: [], lastCommit: null, merging: true, files: [{ path: "a", origPath: null, index: "U", worktree: "U", conflict: true }] } } }, go);
    expect(conflicts[0].title).toContain("conflicts");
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

describe("analytics CSV", () => {
  it("has a header and one row per day", () => {
    const a = { days: [{ day: "2026-11-10", tasksCompleted: 1, tasksCreated: 2, personalCompleted: 0, commits: 3, claudeSessions: 0, terminalSessions: 1, manualMinutes: 0, measuredMinutes: 30, jobsCompleted: 0, jobsFailed: 0 }] } as Analytics;
    expect(toCsv(a).trim().split("\n")).toEqual(["day,tasks_completed,tasks_created,personal_completed,commits,claude_sessions,terminal_sessions,measured_minutes,manual_minutes,jobs_completed,jobs_failed", "2026-11-10,1,2,0,3,0,1,30,0,0,0"]);
  });
});

describe("gateway ring", () => {
  it("places neighbours symmetrically, including across the wrap-around", () => {
    expect([8, 0, 1].map(i => ringOffset(i, 0, 9))).toEqual([-1, 0, 1]);
    expect(ringOffset(4, 0, 9)).toBe(4);
    expect(ringOffset(5, 0, 9)).toBe(-4);
    expect(ringOffset(0, 8, 9)).toBe(1);
  });
});
