import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { classifyCaptchaAnswer } = await import("@/lib/health");

describe("classifyCaptchaAnswer", () => {
  it("spots a wrong secret", () => {
    expect(classifyCaptchaAnswer("captcha protection: request disallowed (invalid-input-secret)")).toBe("bad_secret");
  });
  it("treats a rejected fake token as healthy", () => {
    expect(classifyCaptchaAnswer("captcha protection: request disallowed (invalid-input-response)")).toBe("ok");
  });
  it("notices when Supabase no longer asks for the check", () => {
    expect(classifyCaptchaAnswer("Signups not allowed for otp")).toBe("not_enforced");
  });
  it("leaves other captcha answers as unknown", () => {
    expect(classifyCaptchaAnswer("captcha protection: request disallowed (internal-error)")).toBe("unknown");
  });
});
