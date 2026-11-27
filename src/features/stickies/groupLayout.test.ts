import { describe, expect, it } from "vitest";
import { stickyGroupHeight } from "./groupLayout";
describe("sticky group hit area", () => {
  it("shrinks empty and collapsed groups to the visible header", () => {
    expect(stickyGroupHeight(0, 0, false)).toBe(44);
    expect(stickyGroupHeight(6, 2, true)).toBe(44);
  });
  it("fits expanded and mini cards without a screen-sized transparent tail", () => {
    expect(stickyGroupHeight(1, 0, false)).toBe(206);
    expect(stickyGroupHeight(0, 1, false)).toBe(106);
    expect(stickyGroupHeight(1, 1, false)).toBe(258);
    expect(stickyGroupHeight(6, 0, false)).toBe(966);
  });
});
