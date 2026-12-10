import { describe, expect, it } from "vitest";
import { reuseUnchanged } from "./stable";

describe("reuseUnchanged", () => {
  it("keeps the same object for unchanged content and swaps only what changed", () => {
    const memo = new Map();
    const first = reuseUnchanged(memo, [{ id: "a", n: 1 }, { id: "b", n: 1 }]);
    const second = reuseUnchanged(memo, [{ id: "a", n: 1 }, { id: "b", n: 2 }]);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
    expect(second[1]).toEqual({ id: "b", n: 2 });
  });
  it("forgets removed items", () => {
    const memo = new Map();
    reuseUnchanged(memo, [{ id: "a" }, { id: "b" }]);
    reuseUnchanged(memo, [{ id: "a" }]);
    expect([...memo.keys()]).toEqual(["a"]);
  });
});
