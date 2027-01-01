"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

const SENSITIVE_QUERY_KEYS = ["token", "email", "q", "code", "token_hash"];

/**
 * Redacts signed tokens and personal query parameters before any page-view
 * beacon is sent to Vercel Web Analytics.
 */
export function redactAnalyticsUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.pathname = parsed.pathname
      .replace(/^\/r\/[^/]+/, "/r/[token]")
      .replace(/^\/claim\/[^/]+/, "/claim/[token]")
      .replace(/^\/api\/cal\/[^/]+/, "/api/cal/[token]");
    for (const key of SENSITIVE_QUERY_KEYS) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

/** Sample 20% of views so Speed Insights stays well within Vercel Hobby's 10K/30d team cap. */
export const SPEED_INSIGHTS_SAMPLE_RATE = 0.2;

export function VercelAnalytics() {
  return (
    <>
      <Analytics
        beforeSend={(event: BeforeSendEvent) => ({
          ...event,
          url: redactAnalyticsUrl(event.url),
        })}
      />
      <SpeedInsights
        sampleRate={SPEED_INSIGHTS_SAMPLE_RATE}
        beforeSend={(event) => ({
          ...event,
          url: redactAnalyticsUrl(event.url),
        })}
      />
    </>
  );
}
