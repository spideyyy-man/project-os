import { describe, expect, it } from "vitest";
import { arrangeWidgets } from "./Overview";

describe("arrangeWidgets", () => {
  const w = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("keeps default order without a saved layout", () => expect(arrangeWidgets(w, { order: [], hidden: [] }).map(x => x.id)).toEqual(["a", "b", "c"]));
  it("applies saved order, drops unknown ids, appends new widgets", () =>
    expect(arrangeWidgets(w, { order: ["c", "gone", "a"], hidden: [] }).map(x => x.id)).toEqual(["c", "a", "b"]));
});
