import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, createNonce, cspMode } from "@/lib/csp";

const parse = (csp: string) => Object.fromEntries(csp.split("; ").map((d) => { const [k, ...v] = d.split(" "); return [k, v]; }));

describe("content security policy", () => {
  it("allows only nonced scripts plus Turnstile, and blocks framing, plugins and foreign forms", () => {
    const p = parse(contentSecurityPolicy("abc123"));
    expect(p["script-src"]).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'", "https://challenges.cloudflare.com"]);
    expect(p["script-src"]).not.toContain("'unsafe-inline'");
    expect(p["script-src"]).not.toContain("'unsafe-eval'");
    expect(p["frame-src"]).toEqual(["https://challenges.cloudflare.com"]);
    expect(p["frame-ancestors"]).toEqual(["'none'"]);
    expect(p["object-src"]).toEqual(["'none'"]);
    expect(p["form-action"]).toEqual(["'self'"]);
    expect(p["connect-src"]).toEqual(["'self'"]);
    expect(p["upgrade-insecure-requests"]).toEqual([]);
  });

  it("relaxes only what the dev server needs", () => {
    const p = parse(contentSecurityPolicy("n", true));
    expect(p["script-src"]).toContain("'unsafe-eval'");
    expect(p["connect-src"]).toContain("ws:");
    expect(p["upgrade-insecure-requests"]).toBeUndefined();
  });

  it("upgrades insecure requests only over https", () => {
    expect(contentSecurityPolicy("n", false, false)).not.toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy("n", false, true)).toContain("upgrade-insecure-requests");
  });

  it("enforces unless CSP_MODE says otherwise", () => {
    expect(cspMode(undefined)).toBe("enforce");
    expect(cspMode("")).toBe("enforce");
    expect(cspMode("typo")).toBe("enforce");
    expect(cspMode("report-only")).toBe("report-only");
    expect(cspMode("off")).toBe("off");
  });

  it("makes a different 128-bit nonce each time", () => {
    const a = createNonce();
    expect(a).not.toBe(createNonce());
    expect(atob(a)).toHaveLength(16);
  });
});
