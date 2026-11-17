import { describe, expect, it } from "vitest";
import { cameraMoved, frameDue } from "./idleCap";

describe("idle frame cap", () => {
  it("ignores the sub-pixel creep of a settling camera", () => {
    expect(cameraMoved([0, 5, 10], [0, 5.00001, 10])).toBe(false);
    expect(cameraMoved([0, 5, 10], [0, 5.01, 10])).toBe(true);
  });
  it("renders every display frame while busy", () => {
    expect(frameDue(1016.7, 1000, 1500)).toBe(true);
  });
  it("renders every second 60 Hz frame when idle", () => {
    const frames = Array.from({ length: 61 }, (_, i) => i * (1000 / 60) + (i % 2 ? 0.4 : -0.4)); // one second with jitter
    let last = -Infinity, n = 0;
    for (const t of frames) if (frameDue(t, last, 0)) { last = t; n++; }
    expect(n).toBeGreaterThanOrEqual(29);
    expect(n).toBeLessThanOrEqual(31);
  });
});
