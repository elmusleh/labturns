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
        beforeSend={(event) => ({
          ...event,
          url: redactAnalyticsUrl(event.url),
        })}
      />
    </>
  );
}
