import { describe, expect, it } from "vitest";
import { cooldownLeft, loginCopy, RESEND_COOLDOWN_SECONDS } from "@/lib/login";

describe("cooldownLeft", () => {
  const sent = 1_000_000;
  it("is the full cooldown right after sending", () => {
    expect(cooldownLeft(sent, sent)).toBe(RESEND_COOLDOWN_SECONDS);
  });
  it("counts down and rounds up partial seconds", () => {
    expect(cooldownLeft(sent, sent + 15_500)).toBe(45);
  });
  it("is zero after the cooldown and for missing or bad timestamps", () => {
    expect(cooldownLeft(sent, sent + 61_000)).toBe(0);
    expect(cooldownLeft(0, sent)).toBe(0);
    expect(cooldownLeft(Number.NaN, sent)).toBe(0);
  });
  it("never exceeds the cooldown when the clock is behind", () => {
    expect(cooldownLeft(sent + 600_000, sent)).toBe(RESEND_COOLDOWN_SECONDS);
  });
});

describe("loginCopy", () => {
  it("explains the Sandbox when signing in for /demo", () => {
    const c = loginCopy("/demo", null, true);
    expect(c.intro).toMatch(/Sandbox lab/);
    expect(c.placeholder).toBe("you@example.com");
    expect(c.hint).toBe("Any email address works.");
  });
  it("mentions creating a lab for /new, ignoring query strings", () => {
    expect(loginCopy("/new?from=home", null, true).intro).toBe("Sign in to create your lab.");
  });
  it("names the lab and uses its first domain for a restricted lab", () => {
    const c = loginCopy("/mro-m-1-f26/book", { name: "MRO Lab", domains: ["@Uni.de", "student.uni.de"] }, true);
    expect(c.intro).toBe("Sign in to continue to MRO Lab.");
    expect(c.placeholder).toBe("you@uni.de");
    expect(c.hint).toBe("This lab accepts @uni.de or @student.uni.de email addresses.");
  });
  it("says any email works for an open lab", () => {
    const c = loginCopy("/open-lab", { name: "Open Lab", domains: [] }, true);
    expect(c.placeholder).toBe("you@example.com");
    expect(c.hint).toBe("Any email address works.");
  });
  it("shows no hint on a closed-signup deployment without a lab", () => {
    const c = loginCopy("/", null, false);
    expect(c.intro).toMatch(/No password needed/);
    expect(c.hint).toBeNull();
  });
});
