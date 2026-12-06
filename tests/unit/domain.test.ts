import { describe, expect, it } from "vitest";
import { emailDomain, isAllowedEmail, isValidEmail, normaliseEmail } from "@/lib/domain";

describe("email domain checks", () => {
  const allowed = ["stud.th-deg.de"];
  it("accepts university addresses, case-insensitively", () => {
    expect(isAllowedEmail("Max.Muster@STUD.th-deg.de", allowed)).toBe(true);
  });
  it("rejects other domains and look-alikes", () => {
    expect(isAllowedEmail("max@gmail.com", allowed)).toBe(false);
    expect(isAllowedEmail("max@stud.th-deg.de.evil.com", allowed)).toBe(false);
    expect(isAllowedEmail("max@evilstud.th-deg.de", allowed)).toBe(false);
  });
  it("accepts listed admins from other domains", () => {
    expect(isAllowedEmail("prof@th-deg.de", allowed, ["PROF@th-deg.de"])).toBe(true);
  });
  it("validates and normalises", () => {
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(normaliseEmail("  A@B.de ")).toBe("a@b.de");
    expect(emailDomain("a@B.De")).toBe("b.de");
  });
});
