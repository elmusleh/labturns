import { describe, expect, it } from "vitest";
import { cooldownLeft, domainWarning, loginCopy, RESEND_COOLDOWN_SECONDS, signInHref } from "@/lib/login";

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
  it("asks teammates to claim their seat on a join link", () => {
    expect(loginCopy("/claim/abc.def", null, true).intro).toBe("Sign in to claim your seat.");
  });
  it("shows no hint on a closed-signup deployment without a lab", () => {
    const c = loginCopy("/", null, false);
    expect(c.intro).toMatch(/No password needed/);
    expect(c.hint).toBeNull();
  });
});

describe("domainWarning", () => {
  const domains = ["stud.th-deg.de", "@TH-DEG.de"];
  it("stays quiet for allowed addresses, any case", () => {
    expect(domainWarning("Max@Stud.TH-DEG.de ", domains)).toBeNull();
    expect(domainWarning("prof@th-deg.de", domains)).toBeNull();
  });
  it("stays quiet for open labs and incomplete addresses", () => {
    expect(domainWarning("me@gmail.com", [])).toBeNull();
    expect(domainWarning("me@", domains)).toBeNull();
  });
  it("warns, without blocking, for another domain", () => {
    expect(domainWarning("Me@Gmail.com", domains)).toBe(
      "@gmail.com addresses can't book in this lab. You can still sign in, but use one of the addresses above to book.",
    );
  });
  it("warns immediately when a '+' alias is typed (both restricted and open labs)", () => {
    expect(domainWarning("alice+1@stud.th-deg.de", domains)).toMatch(/without '\+' aliases/);
    expect(domainWarning("alice+2@gmail.com", [])).toMatch(/without '\+' aliases/);
  });
});

describe("signInHref", () => {
  it("returns to the current page after sign-in", () => {
    expect(signInHref("/mro-m-1-f26/guide")).toBe("/login?next=%2Fmro-m-1-f26%2Fguide");
    expect(signInHref("/demo")).toBe("/login?next=%2Fdemo");
  });
  it("uses plain /login from the home page and the sign-in page", () => {
    expect(signInHref("/")).toBe("/login");
    expect(signInHref("/login")).toBe("/login");
  });
});
