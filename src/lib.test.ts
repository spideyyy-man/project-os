import { describe, expect, it } from "vitest";
import { emptyProjectInput, emptyTaskInput, formatMinutes, formatPercent, initials, monthGrid, parseTags, validateProject, validateTask, weekStart, timeAgo } from "./lib";

describe("validateProject", () => {
  it("requires a name", () => {
    expect(validateProject(emptyProjectInput(null)).name).toBeTruthy();
    expect(validateProject({ ...emptyProjectInput(null), name: "A" })).toEqual({});
  });
  it("rejects target before start and non-http URLs", () => {
    const i = { ...emptyProjectInput(null), name: "A", startDate: "2026-02-01", targetDate: "2026-01-01", githubUrl: "javascript:x", liveUrl: "https://ok.dev" };
    const e = validateProject(i);
    expect(e.targetDate).toBeTruthy();
    expect(e.githubUrl).toBeTruthy();
    expect(e.liveUrl).toBeUndefined();
  });
});

describe("helpers", () => {
  it("validates tasks", () => {
    expect(validateTask(emptyTaskInput("p")).title).toBeTruthy();
    expect(validateTask({ ...emptyTaskInput("p"), title: "x", estimateMinutes: -5 }).estimate).toBeTruthy();
  });
  it("parses tags with dedupe", () => expect(parseTags(" a, b,a ,, ")).toEqual(["a", "b"]));
  it("formats unknown progress honestly", () => {
    expect(formatPercent(null)).toBe("No data");
    expect(formatPercent(49.6)).toBe("50%");
  });
  it("builds initials", () => expect(initials("project os")).toBe("PO"));
});

describe("calendar helpers", () => {
  it("finds the Monday of a week", () => {
    expect(weekStart("2026-11-10")).toBe("2026-11-09");
    expect(weekStart("2026-11-09")).toBe("2026-11-09");
    expect(weekStart("2026-11-15")).toBe("2026-11-09");
  });
  it("builds a 6-week month grid starting on Monday", () => {
    const g = monthGrid(2026, 10); // November 2026 starts on a Sunday
    expect(g).toHaveLength(42);
    expect(g[0]).toBe("2026-10-26");
    expect(g).toContain("2026-11-30");
  });
  it("formats minutes", () => {
    expect(formatMinutes(45)).toBe("45m");
    expect(formatMinutes(90)).toBe("1h 30m");
    expect(formatMinutes(120)).toBe("2h");
  });
});

describe("timeAgo", () => {
  it("formats relative times", () => {
    expect(timeAgo(1000, 1030)).toBe("just now");
    expect(timeAgo(1000, 1000 + 5 * 60)).toBe("5 min ago");
    expect(timeAgo(0, 3 * 86400)).toBe("3 d ago");
  });
});
