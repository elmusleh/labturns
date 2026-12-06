import { describe, expect, it } from "vitest";
import { emailDomain, formatDomainList, isAllowedEmail, isAllowedForProject, isValidEmail, normaliseEmail } from "@/lib/domain";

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
  it("treats empty allowed_domains as open to any valid email for a project", () => {
    expect(isAllowedForProject("hobby@gmail.com", [])).toBe(true);
    expect(isAllowedForProject("not-an-email", [])).toBe(false);
    expect(isAllowedForProject("hobby@gmail.com", allowed)).toBe(false);
    expect(isAllowedForProject("hobby@gmail.com", allowed, true)).toBe(true);
    expect(isAllowedForProject("Max@STUD.th-deg.de", allowed)).toBe(true);
  });
  it("formats domain lists cleanly", () => {
    expect(formatDomainList([])).toBe("");
    expect(formatDomainList(["uni.edu"])).toBe("@uni.edu");
    expect(formatDomainList(["uni.edu", "stud.uni.edu"])).toBe("@uni.edu or @stud.uni.edu");
    expect(formatDomainList(["a.edu", "b.edu", "c.edu"])).toBe("@a.edu, @b.edu, or @c.edu");
  });
  it("validates and normalises", () => {
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(normaliseEmail("  A@B.de ")).toBe("a@b.de");
    expect(emailDomain("a@B.De")).toBe("b.de");
  });
});
