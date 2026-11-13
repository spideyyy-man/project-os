import { describe, expect, it } from "vitest";
import { autoPlace, categoryClass, clampToDesk, noteSize } from "./deskLayout";

describe("notes desk layout", () => {
  it("auto-places notes in a loose grid that wraps to the desk width", () => {
    const a = autoPlace(0, 800), b = autoPlace(1, 800), c = autoPlace(3, 800);
    expect(b.x).toBeGreaterThan(a.x);
    expect(c.y).toBeGreaterThan(a.y); // 3 columns fit in 800px, so the 4th note starts a new row
    expect(autoPlace(0, 100).x).toBeGreaterThanOrEqual(16); // never off-desk even when narrow
  });
  it("keeps dragged notes on the desk", () => {
    expect(clampToDesk(-40, -10, 200, 900)).toEqual({ x: 0, y: 0 });
    expect(clampToDesk(880, 50.4, 200, 900)).toEqual({ x: 700, y: 50 });
  });
  it("sizes sheets by content and maps categories", () => {
    expect(noteSize("short")).toBe("sm");
    expect(noteSize("x".repeat(300))).toBe("md");
    expect(noteSize("x".repeat(900))).toBe("lg");
    expect(categoryClass("Learning")).toBe("cat-learning");
    expect(categoryClass("Recipes")).toBe("cat-custom");
  });
});
