import { describe, expect, it } from "vitest";
import { hashKey, signCalendarFeedToken, signToken, verifyCalendarFeedToken, verifyToken } from "@/lib/tokens";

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
  it("supports join_team and leave_team tokens and requires member id on leave_team", () => {
    const join = signToken({ b: "b-1", a: "join_team", exp: Date.now() + 60_000 }, secret);
    expect(verifyToken(join, secret)?.a).toBe("join_team");
    const leave = signToken({ b: "b-1", a: "leave_team", m: "m-1", exp: Date.now() + 60_000 }, secret);
    expect(verifyToken(leave, secret)).toMatchObject({ b: "b-1", a: "leave_team", m: "m-1" });
    const leaveMissingM = signToken({ b: "b-1", a: "leave_team", exp: Date.now() + 60_000 }, secret);
    expect(verifyToken(leaveMissingM, secret)).toBeNull();
  });
  it("hashes rate-limit keys deterministically without exposing input", () => {
    expect(hashKey("a@b.de", secret)).toBe(hashKey("a@b.de", secret));
    expect(hashKey("a@b.de", secret)).not.toContain("a@b");
  });
  it("signs and verifies calendar subscription feed tokens with separate domain", () => {
    const t = signCalendarFeedToken("user-1", "proj-1", secret, 180, 1_000_000);
    const verified = verifyCalendarFeedToken(t, secret, 1_000_500);
    expect(verified).toEqual({ u: "user-1", p: "proj-1", exp: 1_000_000 + 180 * 86_400_000 });
    expect(verifyCalendarFeedToken(t, "wrong-secret", 1_000_500)).toBeNull();
    expect(verifyCalendarFeedToken(t, secret, 1_000_500, "2")).toBeNull();
    expect(verifyCalendarFeedToken(t, secret, 1_000_000 + 181 * 86_400_000)).toBeNull();
    // Action tokens must not verify as calendar feed tokens.
    const actionTok = signToken({ b: "abc", a: "manage", exp: Date.now() + 60_000 }, secret);
    expect(verifyCalendarFeedToken(actionTok, secret)).toBeNull();
  });
});
