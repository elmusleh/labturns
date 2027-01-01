import { describe, expect, it } from "vitest";
import { redactAnalyticsUrl, SPEED_INSIGHTS_SAMPLE_RATE } from "@/components/VercelAnalytics";

describe("redactAnalyticsUrl", () => {
  it("redacts signed reservation, claim, and calendar feed tokens", () => {
    expect(redactAnalyticsUrl("https://labturns.mawqiei.net/r/secret-tok-123")).toBe(
      "https://labturns.mawqiei.net/r/[token]",
    );
    expect(redactAnalyticsUrl("https://labturns.mawqiei.net/claim/abc.def.ghi")).toBe(
      "https://labturns.mawqiei.net/claim/[token]",
    );
    expect(redactAnalyticsUrl("https://labturns.mawqiei.net/api/cal/signed-feed.ics")).toBe(
      "https://labturns.mawqiei.net/api/cal/[token]",
    );
  });

  it("strips sensitive query parameters while preserving safe paths and params", () => {
    expect(
      redactAnalyticsUrl("https://labturns.mawqiei.net/mro-m-1-f26/admin/bookings?when=upcoming&email=alice@example.edu&q=bob"),
    ).toBe("https://labturns.mawqiei.net/mro-m-1-f26/admin/bookings?when=upcoming");
    expect(redactAnalyticsUrl("https://labturns.mawqiei.net/mro-m-1-f26")).toBe(
      "https://labturns.mawqiei.net/mro-m-1-f26",
    );
  });
});

describe("SPEED_INSIGHTS_SAMPLE_RATE", () => {
  it("samples at most 25% of views to stay within Vercel Hobby Speed Insights quota", () => {
    expect(SPEED_INSIGHTS_SAMPLE_RATE).toBeGreaterThan(0);
    expect(SPEED_INSIGHTS_SAMPLE_RATE).toBeLessThanOrEqual(0.25);
  });
});
