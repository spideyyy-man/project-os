import { describe, expect, it } from "vitest";
import { clamp, damp, resolveMotion } from "./motion";

describe("motion primitives", () => {
  it("resolves the motion level; the OS reduced-motion switch always wins", () => {
    expect(resolveMotion("subtle", false)).toBe("subtle");
    expect(resolveMotion("full", true)).toBe("reduced");
    expect(resolveMotion(undefined, false)).toBe("full");
    expect(resolveMotion("bogus", false)).toBe("full");
  });
  it("damps toward the target independent of frame rate", () => {
    const at60 = Array.from({ length: 60 }).reduce<number>(v => damp(v, 10, 5, 1 / 60), 0);
    const at30 = Array.from({ length: 30 }).reduce<number>(v => damp(v, 10, 5, 1 / 30), 0);
    expect(Math.abs(at60 - at30)).toBeLessThan(1e-9);
    expect(at60).toBeGreaterThan(9.9);
    expect(clamp(5, 0, 3)).toBe(3);
  });
});
