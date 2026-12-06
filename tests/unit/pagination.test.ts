import { describe, expect, it } from "vitest";
import { pageWindow } from "@/components/Pagination";

describe("pageWindow", () => {
  it("shows all pages when total <= 7", () => {
    expect(pageWindow(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("truncates cleanly for large page counts at start, middle, and end", () => {
    expect(pageWindow(1, 1000)).toEqual([1, 2, "…", 1000]);
    expect(pageWindow(2, 1000)).toEqual([1, 2, 3, "…", 1000]);
    expect(pageWindow(500, 1000)).toEqual([1, "…", 499, 500, 501, "…", 1000]);
    expect(pageWindow(999, 1000)).toEqual([1, "…", 998, 999, 1000]);
    expect(pageWindow(1000, 1000)).toEqual([1, "…", 999, 1000]);
  });
});
