import { describe, expect, it } from "vitest";
import { daySeries, lastDays, promptOutcomes, repoActivity, seriesCsv, sessionsByProject } from "./insights";
import { localDayRange } from "./calendarDays";
import type { HistoryItem } from "./types";

const at = (iso: string, h = 10) => localDayRange(iso)[0] + h * 3600;
const item = (kind: HistoryItem["kind"], iso: string, projectName: string | null, detail = "", h = 10): HistoryItem =>
  ({ at: at(iso, h), end: null, kind, title: `${kind} ${iso}`, detail, projectId: null, projectName, ongoing: false });

describe("analytics insights", () => {
  const days = lastDays(3, new Date(2026, 10, 12));
  const items = [item("commit", "2026-11-11", "Atlas"), item("commit", "2026-11-12", "Atlas", "", 15), item("commit", "2026-11-12", "Beacon"),
    item("claude", "2026-11-12", "Atlas"), item("claude", "2026-11-10", null), item("prompt", "2026-11-12", "Atlas", "Scheduled prompt · completed"),
    item("prompt", "2026-11-11", "Atlas", "Scheduled prompt · failed"), item("task", "2026-11-01", "Atlas")];

  it("covers the last n local days", () => expect(days).toEqual(["2026-11-10", "2026-11-11", "2026-11-12"]));
  it("counts recorded items per local day and ignores days outside the range", () => {
    const s = daySeries(items, days);
    expect(s.commits).toEqual([0, 1, 2]);
    expect(s.sessions).toEqual([1, 0, 1]);
    expect(s.tasks).toEqual([0, 0, 0]); // the task on Nov 1 is outside the range
  });
  it("ranks repositories by commits with their newest commit", () => {
    const r = repoActivity(items, days);
    expect(r.map(x => [x.project, x.commits])).toEqual([["Atlas", 2], ["Beacon", 1]]);
    expect(r[0].last.at).toBe(at("2026-11-12", 15));
    expect(r[0].perDay).toEqual([0, 1, 1]);
  });
  it("groups sessions, prompt outcomes and exports numbers only", () => {
    expect(sessionsByProject(items)).toEqual([{ project: "Atlas", sessions: 1 }, { project: "Not linked to a project", sessions: 1 }]);
    expect(promptOutcomes(items)).toEqual({ completed: 1, failed: 1, other: 0 });
    expect(seriesCsv(daySeries(items, days)).split("\n")[3]).toBe("2026-11-12,2,1,1,0");
  });
});
