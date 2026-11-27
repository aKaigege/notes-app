import { describe, expect, it } from "vitest";
import { reorder } from "./reorder";
const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
describe("list reorder", () => {
  it("moves before and after a target without changing the source", () => {
    expect(reorder(items, "c", "a").map(x => x.id)).toEqual(["c", "a", "b"]);
    expect(reorder(items, "a", "c", true).map(x => x.id)).toEqual(["b", "c", "a"]);
    expect(items.map(x => x.id)).toEqual(["a", "b", "c"]);
  });
  it("ignores a stale or self target", () => {
    expect(reorder(items, "a", "a")).toBe(items);
    expect(reorder(items, "gone", "b")).toBe(items);
    expect(reorder(items, "a", "gone")).toBe(items);
  });
});
