import { describe, expect, it } from "vitest";
import {
  DEFAULT_ADMIN_PAGE_SIZE,
  paginateSlice,
  parseAdminPrefs,
  parsePageSize,
  parseSessionFilter,
  parseMultiParam,
  adminView,
  serializeAdminPrefs,
  shouldShowPageSize,
} from "@/lib/admin-prefs";

describe("admin-prefs", () => {
  it("validates page sizes and falls back safely", () => {
    expect(parsePageSize("5")).toBe(5);
    expect(parsePageSize("20")).toBe(20);
    expect(parsePageSize("50")).toBe(50);
    expect(parsePageSize("15")).toBe(DEFAULT_ADMIN_PAGE_SIZE);
    expect(parsePageSize("bad", 20)).toBe(20);
    expect(parsePageSize(undefined)).toBe(10);
  });

  it("validates the session time filter", () => {
    expect(parseSessionFilter("upcoming")).toBe("upcoming");
    expect(parseSessionFilter("all")).toBe("all");
    expect(parseSessionFilter("past")).toBe("past");
    expect(parseSessionFilter("bogus", "all")).toBe("all");
  });

  it("round-trips cookie prefs and ignores invalid or corrupt values", () => {
    const encoded = serializeAdminPrefs({
      sessionsFilter: "all",
      sessionsPerPage: 20,
      hardwarePerPage: 5,
      bookingsPerPage: 50,
      sessionsView: "compact",
      bookingsView: "table",
    });
    expect(parseAdminPrefs(encoded)).toEqual({
      sessionsFilter: "all",
      sessionsView: "compact",
      bookingsView: "table",
      sessionsPerPage: 20,
      hardwarePerPage: 5,
      bookingsPerPage: 50,
    });
    expect(parseAdminPrefs("not-valid-json")).toEqual({});
    // A layout that belongs to another list is rejected.
    expect(parseAdminPrefs(encodeURIComponent(JSON.stringify({ sessionsView: "table", hardwareView: "slots" })))).toEqual({});
    expect(parseAdminPrefs(encodeURIComponent(JSON.stringify({ sessionsPerPage: 999, sessionsFilter: "nope" })))).toEqual({});
  });

  it("falls back to each list's default layout", () => {
    expect(adminView({}, "sessionsView")).toBe("cards");
    expect(adminView({}, "bookingsView")).toBe("slots");
    expect(adminView({ hardwareView: "compact" }, "hardwareView")).toBe("compact");
  });

  it("parses comma-separated filter params, dropping blanks, duplicates and unknown values", () => {
    expect(parseMultiParam(undefined)).toEqual([]);
    expect(parseMultiParam("a, b,,a")).toEqual(["a", "b"]);
    expect(parseMultiParam(["x,y", "z"])).toEqual(["x", "y"]);
    expect(parseMultiParam("active,bogus", ["active", "cancelled"])).toEqual(["active"]);
  });

  it("hides per-page controls when items <= 10 at default size and keeps them visible when > 10", () => {
    expect(shouldShowPageSize(0, 10)).toBe(false);
    expect(shouldShowPageSize(2, 10)).toBe(false);
    expect(shouldShowPageSize(10, 10)).toBe(false);
    expect(shouldShowPageSize(2, 5)).toBe(false);
    expect(shouldShowPageSize(5, 5)).toBe(false);
    // 8 items with saved pageSize=5 splits into 2 pages, so keep selector visible
    expect(shouldShowPageSize(8, 5)).toBe(true);
    // 11+ items always shows selector even when user picks 20 or 50
    expect(shouldShowPageSize(11, 10)).toBe(true);
    expect(shouldShowPageSize(11, 20)).toBe(true);
    expect(shouldShowPageSize(11, 50)).toBe(true);
  });

  it("slices and clamps pagination cleanly", () => {
    const items = Array.from({ length: 23 }, (_, i) => i + 1);

    const p1 = paginateSlice(items, "1", 10);
    expect(p1).toMatchObject({ page: 1, totalPages: 3, totalItems: 23, startIndex: 1, endIndex: 10 });
    expect(p1.items).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const p3 = paginateSlice(items, "99", 10);
    expect(p3).toMatchObject({ page: 3, totalPages: 3, startIndex: 21, endIndex: 23 });
    expect(p3.items).toEqual([21, 22, 23]);

    const empty = paginateSlice([], "2", 10);
    expect(empty).toMatchObject({ page: 1, totalPages: 1, totalItems: 0, startIndex: 0, endIndex: 0, items: [] });
  });
});
