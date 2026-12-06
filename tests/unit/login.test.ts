import { describe, expect, it } from "vitest";
import { cooldownLeft, RESEND_COOLDOWN_SECONDS } from "@/lib/login";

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
