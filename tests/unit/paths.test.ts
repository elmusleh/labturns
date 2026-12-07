import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/login";
import {
  isDemoCode, isValidProjectSlug, LEGACY_PROJECT_PATHS, mayNeedProjectRedirect, pathInProject, PLATFORM_PATHS, parseProjectCode, projectHref, projectRedirectTarget, projectSegment, RESERVED_SLUGS, suggestProjectSlug,
} from "@/lib/paths";

describe("project URLs", () => {
  it("builds paths inside the project", () => {
    expect(projectHref("mro-m-1-f26")).toBe("/mro-m-1-f26");
    expect(projectHref("mro-m-1-f26", "/")).toBe("/mro-m-1-f26");
    expect(projectHref("mro-m-1-f26", "/book/time?s=1")).toBe("/mro-m-1-f26/book/time?s=1");
    expect(projectHref("mro-m-1-f26", "?free=1")).toBe("/mro-m-1-f26?free=1");
    expect(projectHref("mro-m-1-f26", "#day-2026-12-09")).toBe("/mro-m-1-f26#day-2026-12-09");
    expect(projectHref("mro-m-1-f26", "me")).toBe("/mro-m-1-f26/me");
  });

  it("strips the project from a pathname", () => {
    expect(pathInProject("/mro-m-1-f26", "mro-m-1-f26")).toBe("/");
    expect(pathInProject("/mro-m-1-f26/admin/settings", "mro-m-1-f26")).toBe("/admin/settings");
    expect(pathInProject("/login", "mro-m-1-f26")).toBe("/login");
    expect(pathInProject("/mro-m-1-f266/me", "mro-m-1-f26")).toBe("/mro-m-1-f266/me");
  });

  it("accepts lowercase hyphenated codes and rejects everything else", () => {
    for (const ok of ["mro-m-1-f26", "ctrl-lab-s27", "abc"]) expect(isValidProjectSlug(ok)).toBe(true);
    for (const bad of ["MRO-M-1-F26", "mro--m", "-mro", "mro-", "mro_m", "ab", "a".repeat(41), "mro m", "mro/m"]) expect(isValidProjectSlug(bad)).toBe(false);
  });

  it("never lets a code shadow a platform or legacy path", () => {
    for (const r of RESERVED_SLUGS) expect(isValidProjectSlug(r)).toBe(false);
    for (const l of LEGACY_PROJECT_PATHS) expect(RESERVED_SLUGS as readonly string[]).toContain(l);
    // Every platform path is reserved, except the 1-letter "r" which the 3-char minimum already excludes.
    for (const p of PLATFORM_PATHS) if (p.length >= 3) expect(RESERVED_SLUGS as readonly string[]).toContain(p);
  });

  it("suggests course code + term letter + 2-digit year", () => {
    expect(suggestProjectSlug("MRO-M-1", "Fall 2026/2027")).toBe("mro-m-1-f26");
    expect(suggestProjectSlug("MRO-M-1", "WS 2026/27")).toBe("mro-m-1-w26");
    expect(suggestProjectSlug("Ctrl Lab", "Summer 27")).toBe("ctrl-lab-s27");
    expect(suggestProjectSlug("MRO-M-1", "")).toBe("mro-m-1");
  });
});

describe("old and misspelt project URLs", () => {
  const projects = [
    { slug: "mro-m-1-f26", previous: ["mro-m-1-ws26"] },
    { slug: "ctrl-lab-s27", previous: [] },
  ];
  const go = (path: string, defaultSlug: string | null = "mro-m-1-f26") => projectRedirectTarget(path, projects, defaultSlug);

  it("leaves project pages and platform pages alone", () => {
    for (const p of ["/", "/mro-m-1-f26", "/mro-m-1-f26/book/time", "/ctrl-lab-s27/me", "/login", "/auth/confirm", "/claim/abc", "/r/abc", "/api/cron/daily", "/new"]) {
      expect(go(p)).toBeNull();
    }
    expect(mayNeedProjectRedirect("/login")).toBe(false);
    expect(mayNeedProjectRedirect("/new")).toBe(false);
    expect(mayNeedProjectRedirect("/")).toBe(false);
    expect(mayNeedProjectRedirect("/book")).toBe(true);
  });

  it("moves paths from before project URLs into the default project, keeping the rest", () => {
    expect(go("/book")).toBe("/mro-m-1-f26/book");
    expect(go("/book/time")).toBe("/mro-m-1-f26/book/time");
    expect(go("/book/turn/123")).toBe("/mro-m-1-f26/book/turn/123");
    expect(go("/me")).toBe("/mro-m-1-f26/me");
    expect(go("/me/ics")).toBe("/mro-m-1-f26/me/ics");
    expect(go("/admin/settings")).toBe("/mro-m-1-f26/admin/settings");
    expect(go("/now")).toBe("/mro-m-1-f26/now");
    expect(go("/terms")).toBeNull(); // site-wide terms of use, not a lab page
    expect(go("/privacy")).toBeNull(); // site-wide privacy notice, not a lab page
    expect(go("/help")).toBe("/mro-m-1-f26/guide");
    expect(go("/book", null)).toBeNull();
  });

  it("fixes letter case and follows former codes to the right project", () => {
    expect(go("/MRO-M-1-F26")).toBe("/mro-m-1-f26");
    expect(go("/MRO-M-1-F26/me")).toBe("/mro-m-1-f26/me");
    expect(go("/CTRL-LAB-S27/guide")).toBe("/ctrl-lab-s27/guide");
    expect(go("/mro-m-1-ws26/guide")).toBe("/mro-m-1-f26/guide");
    expect(go("/MRO-M-1-WS26")).toBe("/mro-m-1-f26");
  });

  it("leaves unknown or malformed codes for the 404 page", () => {
    expect(go("/xyz/guide")).toBeNull();
    expect(go("/mro-m-1-f62")).toBeNull();
    expect(go("/%E0%A4%A/me")).toBeNull();
  });

  it("names the project a path is for", () => {
    expect(projectSegment("/mro-m-1-f26/book")).toBe("mro-m-1-f26");
    expect(projectSegment("/login")).toBeNull();
    expect(projectSegment("/")).toBeNull();
    expect(projectSegment("/manifest.webmanifest")).toBeNull();
  });
});

describe("after sign-in", () => {
  it("only follows same-site paths", () => {
    expect(safeNext("/mro-m-1-f26/me")).toBe("/mro-m-1-f26/me");
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "/login?next=/x", "", undefined, 42]) expect(safeNext(bad)).toBe("/");
  });
});

describe("open a project by code", () => {
  it("accepts the code however it is typed or pasted", () => {
    for (const v of ["mro-m-1-f26", " MRO-M-1-F26 ", "MRO M 1 F26", "mro_m_1_f26", "mro--m-1-f26", "https://labturns.com/mro-m-1-f26/book?x=1", "labturns.com/mro-m-1-f26", "/mro-m-1-f26/guide"]) {
      expect(parseProjectCode(v)).toBe("mro-m-1-f26");
    }
  });
  it("rejects empty, reserved or impossible codes", () => {
    for (const v of ["", "  ", "ab", "admin", "demo", "sandbox", "https://labturns.com/", "https://labturns.com/login", "https://labturns.com/demo", "a".repeat(41)]) expect(parseProjectCode(v)).toBeNull();
  });
  it("recognizes the built-in sandbox code in any form", () => {
    for (const v of ["demo", " DEMO ", "sandbox", "/demo", "/sandbox", "https://labturns.com/demo", "labturns.com/sandbox"]) {
      expect(isDemoCode(v)).toBe(true);
    }
    for (const v of ["demo-1", "sandbox-a1b2", "rob-101-f26", "", "admin"]) {
      expect(isDemoCode(v)).toBe(false);
    }
  });
});
