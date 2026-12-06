import "server-only";
import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { buildWebhookRequest, computeQuotaStatus, nextUtcReset, utcDayString, type QuotaStatus } from "@/lib/quota";
import { quotaAlert } from "./templates";

/**
 * Sends an out-of-band webhook alert (Discord, Slack, ntfy, or generic JSON).
 * Works even when SMTP / Resend is completely exhausted. Never throws.
 */
export async function sendWebhookAlert(title: string, lines: string[]): Promise<boolean> {
  const url = env.alertWebhookUrl();
  if (!url) return false;
  try {
    const req = buildWebhookRequest(url, title, lines, env.alertWebhookToken());
    const res = await fetch(url, {
      method: "POST",
      headers: req.headers,
      body: req.body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error("alert: webhook failed", res.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error("alert: webhook error", err);
    return false;
  }
}

/** Reads today's (UTC) email usage and quota status for the platform admin dashboard. */
export async function getTodayEmailQuota(now: Date = new Date()): Promise<QuotaStatus> {
  const day = utcDayString(now);
  const limit = env.emailDailyLimit();
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("email_usage")
      .select("sent_count, auth_count, failed_count")
      .eq("day", day)
      .maybeSingle();
    return computeQuotaStatus(
      { sent: data?.sent_count ?? 0, auth: data?.auth_count ?? 0, failed: data?.failed_count ?? 0 },
      limit,
      now,
    );
  } catch {
    return computeQuotaStatus({ sent: 0, auth: 0, failed: 0 }, limit, now);
  }
}

type RecordResult = {
  total_count: number;
  sent_count: number;
  auth_count: number;
  failed_count: number;
  new_alert_level: number;
};

/**
 * Increments today's email counter in Postgres and dispatches a deduplicated alert
 * (at 80%, 95%, or 100%/failure) via webhook and—while quota remains—email to platform admins.
 * Never throws so telemetry never interferes with bookings or sign-in.
 */
export async function trackEmailUsage(
  kind: "app" | "auth" | "failed",
  detail?: string,
): Promise<void> {
  try {
    const now = new Date();
    const day = utcDayString(now);
    const limit = env.emailDailyLimit();
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("record_email_usage", {
      p_day: day,
      p_kind: kind,
      p_limit: limit ?? (null as unknown as number),
    });
    if (error) {
      console.error("email: record_email_usage RPC failed", error.message);
      return;
    }
    if (!data) return;
    const row = (Array.isArray(data) ? data[0] : data) as RecordResult | undefined;
    if (!row || !row.new_alert_level) return;

    const level = row.new_alert_level;
    const reset = nextUtcReset(now);
    const limitText = limit ? `${row.total_count} / ${limit} (${Math.round((row.total_count / limit) * 100)}%)` : `${row.total_count} sent today`;
    const title =
      kind === "failed"
        ? "LabTurns: email delivery failed or hit provider limit"
        : level >= 100
          ? "LabTurns: daily email quota reached (100%)"
          : `LabTurns: daily email quota at ${level}%`;

    const lines = [
      `UTC day: ${day}`,
      `Usage: ${limitText} (app: ${row.sent_count}, sign-in OTP: ${row.auth_count}, failed: ${row.failed_count})`,
      `Next daily reset: ${reset.label}`,
      ...(detail ? [`Detail: ${detail}`] : []),
      `Site: ${env.siteUrl()}`,
    ];

    // 1. Out-of-band webhook always fires (critical if SMTP is already at 100%).
    await sendWebhookAlert(title, lines);

    // 2. Email platform admins at 80% / 95% warnings (before quota is completely exhausted).
    if (level < 100 && kind !== "failed") {
      const { data: admins } = await admin.from("platform_admins").select("email");
      const recipients = [...new Set((admins ?? []).map((a) => a.email).filter(Boolean))];
      if (recipients.length > 0) {
        const { sendEmail } = await import("./send");
        const siteUrl = env.siteUrl();
        await Promise.all(
          recipients.map((to) => sendEmail(quotaAlert(to, title, lines, siteUrl), { skipQuotaTracking: true })),
        );
      }
    }
  } catch (err) {
    console.error("email: quota tracking failed", err);
  }
}

/**
 * Schedules `trackEmailUsage` via Next.js `after()` so Vercel serverless functions
 * keep running until the DB counter & ntfy/webhook alert finish after a redirect.
 * Falls back gracefully when called outside a Next.js request scope (e.g. unit tests).
 */
export function scheduleEmailUsage(kind: "app" | "auth" | "failed", detail?: string): void {
  try {
    after(() => trackEmailUsage(kind, detail));
  } catch {
    void trackEmailUsage(kind, detail);
  }
}
