import { describe, expect, it } from "vitest";
import { bucketByDay, dayKind, dayOfTs, hhmm12, localDayRange, localMonthRange, monthCells } from "./calendarDays";

describe("calendar day helpers", () => {
  it("uses local midnights for day and month ranges", () => {
    const [a, b] = localDayRange("2026-11-12");
    expect(dayOfTs(a)).toBe("2026-11-12");
    expect(dayOfTs(b - 1)).toBe("2026-11-12");
    expect(dayOfTs(b)).toBe("2026-11-13");
    const [ms, me] = localMonthRange("2026-02-17");
    expect(dayOfTs(ms)).toBe("2026-02-01");
    expect(dayOfTs(me)).toBe("2026-03-01");
  });
  it("buckets records by the local day they happened and kind", () => {
    const [d] = localDayRange("2026-11-12");
    const m = bucketByDay([{ at: d + 60, kind: "commit" }, { at: d + 120, kind: "commit" }, { at: d + 90000, kind: "claude" }]);
    expect(m.get("2026-11-12")).toEqual({ commit: 2 });
    expect(m.get("2026-11-13")).toEqual({ claude: 1 });
  });
  it("classifies days and formats 12-hour times", () => {
    expect(dayKind("2026-11-11", "2026-11-12")).toBe("past");
    expect(dayKind("2026-11-12", "2026-11-12")).toBe("today");
    expect(dayKind("2026-12-01", "2026-11-12")).toBe("future");
    expect(hhmm12("00:05")).toBe("12:05 AM");
    expect(hhmm12("13:30")).toBe("01:30 PM");
  });
  it("builds a Monday-first 6-week month grid", () => {
    const cells = monthCells("2026-11-12");
    expect(cells).toHaveLength(42);
    expect(cells[0]).toBe("2026-10-26"); // November 2026 starts on a Sunday
    expect(cells).toContain("2026-11-30");
  });
});
