import { describe, expect, it } from "vitest";
import { framing } from "./framing";

describe("off-centre framing", () => {
  it("keeps the plain view when nothing covers the scene", () => {
    expect(framing(1000, 600, { left: 0, top: 0, bottom: 0 })).toEqual({ fullW: 1000, fullH: 600, x: 0, y: 0, aspect: 1000 / 600, zoom: 1 });
  });
  it("moves the centre right by half the list and down by half the header/footer difference", () => {
    const f = framing(1000, 600, { left: 300, top: 160, bottom: 60 });
    expect([(f.fullW / 2) - f.x, (f.fullH / 2) - f.y]).toEqual([650, 350]); // free area x 300..1000, y 160..540
    expect(f.aspect).toBeCloseTo(1300 / 700); // aspect of the virtual image keeps perspective undistorted
  });
  it("handles a taller footer and caps huge panels", () => {
    const f = framing(1000, 600, { left: 5000, top: 0, bottom: 100 });
    expect(f.y).toBe(100); expect(f.fullH).toBe(700); expect(f.fullW).toBe(1450);
  });
  it("pulls back when the free band is short, never past half size", () => {
    expect(framing(860, 507, { left: 281, top: 218, bottom: 70 }).zoom).toBeCloseTo(219 / (0.7 * 507));
    expect(framing(860, 400, { left: 0, top: 300, bottom: 80 }).zoom).toBe(0.5);
    expect(framing(1440, 808, { left: 309, top: 158, bottom: 70 }).zoom).toBe(1); // desktop keeps full size
  });
});
