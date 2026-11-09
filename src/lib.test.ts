import { describe, expect, it } from "vitest";
import { emptyProjectInput, emptyTaskInput, formatPercent, initials, parseTags, validateProject, validateTask } from "./lib";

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
