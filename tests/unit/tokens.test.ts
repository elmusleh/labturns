import { describe, expect, it } from "vitest";
import { hashKey, signToken, verifyToken } from "@/lib/tokens";

const secret = "test-secret-0123456789";

describe("signed email-link tokens", () => {
  it("round-trips a valid token", () => {
    const t = signToken({ b: "abc", a: "manage", exp: Date.now() + 60_000 }, secret);
    expect(verifyToken(t, secret)?.b).toBe("abc");
  });
  it("rejects expired tokens", () => {
    const t = signToken({ b: "abc", a: "manage", exp: Date.now() - 1 }, secret);
    expect(verifyToken(t, secret)).toBeNull();
  });
  it("rejects tampered payloads and wrong secrets", () => {
    const t = signToken({ b: "abc", a: "manage", exp: Date.now() + 60_000 }, secret);
    const [, sig] = t.split(".");
    const forged = `${Buffer.from(JSON.stringify({ b: "other", a: "manage", exp: Date.now() + 60_000 })).toString("base64url")}.${sig}`;
    expect(verifyToken(forged, secret)).toBeNull();
    expect(verifyToken(t, "another-secret")).toBeNull();
    expect(verifyToken("garbage", secret)).toBeNull();
  });
  it("hashes rate-limit keys deterministically without exposing input", () => {
    expect(hashKey("a@b.de", secret)).toBe(hashKey("a@b.de", secret));
    expect(hashKey("a@b.de", secret)).not.toContain("a@b");
  });
});
