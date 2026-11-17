import { describe, expect, it } from "vitest";
import { newRing, ringGoTo, ringIndex, ringStep, ringTick, ringWheel, type Ring } from "./ringMotion";

/** Runs the ring at 60 fps for `ms`, feeding wheel events from `wheel(t)` (delta, or 0 for none). */
function run(r: Ring, ms: number, start = 0, wheel: (t: number) => number = () => 0) {
  let peak = 0;
  for (let t = start; t < start + ms; t += 16) {
    const d = wheel(t - start); if (d) ringWheel(r, d, t);
    ringTick(r, 0.016, t);
    peak = Math.max(peak, Math.abs(r.vel));
  }
  return peak;
}

describe("gateway ring motion", () => {
  it("one mouse notch turns one gate and comes to rest exactly on it", () => {
    const r = newRing(0);
    run(r, 2000, 0, t => (t === 0 ? 100 : 0));
    expect(r.pos).toBeCloseTo(1, 2);
    expect(Math.abs(r.vel)).toBeLessThan(0.01);
  });

  it("a long trackpad flick turns a few gates, never the whole ring, and settles on a gate", () => {
    const r = newRing(0);
    run(r, 4000, 0, t => (t < 2000 ? 120 * 0.97 ** (t / 16) : 0));
    expect(Number.isInteger(Math.round(r.pos))).toBe(true);
    expect(r.pos).toBeCloseTo(Math.round(r.pos), 2);
    expect(Math.round(r.pos)).toBeGreaterThanOrEqual(3);
    expect(Math.round(r.pos)).toBeLessThanOrEqual(6);
  });

  it("keys add up and the spring never overshoots", () => {
    const r = newRing(0);
    ringStep(r, 1); ringStep(r, 1); ringStep(r, 1);
    let max = 0;
    for (let t = 0; t < 3000; t += 16) { ringTick(r, 0.016, t); max = Math.max(max, r.pos); }
    expect(r.pos).toBeCloseTo(3, 2);
    expect(max).toBeLessThan(3.01);
  });

  it("going to a gate takes the short way round and reports the right index", () => {
    const r = newRing(0);
    ringGoTo(r, 6, 7); // 6 of 7 is one step left of 0
    run(r, 2000);
    expect(r.pos).toBeCloseTo(-1, 2);
    expect(ringIndex(r, 7)).toBe(6);
  });
});
