import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { getTodayEmailQuota, sendWebhookAlert } from "@/lib/email/quota-server";
import { checkHumanCheck } from "@/lib/health";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function authorised(request: NextRequest): boolean {
  const secret = env.cronSecret();
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function detectWebhookKind(url: string | undefined): "ntfy" | "discord" | "slack" | "custom" | "none" {
  if (!url) return "none";
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "ntfy.sh" || host.startsWith("ntfy.")) return "ntfy";
    if (host.includes("discord.com") || host.includes("discordapp.com")) return "discord";
    if (host.includes("hooks.slack.com")) return "slack";
    return "custom";
  } catch {
    return "custom";
  }
}

/**
 * Protected platform status endpoint for CLI inspection (`npm run status`).
 * Authenticated with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: NextRequest) {
  if (!authorised(request)) return new NextResponse("Unauthorized", { status: 401 });

  const now = new Date();
  const admin = createAdminClient();
  const [emailQuota, humanCheck, { data: history }, { data: projects }, { count: upcomingBookings }] = await Promise.all([
    getTodayEmailQuota(now),
    checkHumanCheck(),
    admin
      .from("email_usage")
      .select("day, sent_count, auth_count, failed_count, alerted_level")
      .order("day", { ascending: false })
      .limit(7),
    admin.from("projects").select("status"),
    admin
      .from("bookings")
      .select("id, turns!inner(ends_at)", { count: "exact", head: true })
      .eq("status", "active")
      .gt("turns.ends_at", now.toISOString()),
  ]);

  const counts = { open: 0, closed: 0, draft: 0, archived: 0 };
  for (const p of projects ?? []) {
    if (p.status === "open") counts.open += 1;
    else if (p.status === "closed") counts.closed += 1;
    else if (p.status === "draft") counts.draft += 1;
    else if (p.status === "archived") counts.archived += 1;
  }

  const webhookUrl = env.alertWebhookUrl();
  const emailProvider = process.env.RESEND_API_KEY
    ? "resend"
    : process.env.SMTP_HOST
      ? "smtp"
      : "none";

  return NextResponse.json({
    timestamp: now.toISOString(),
    siteUrl: env.siteUrl(),
    emailQuota,
    recentEmailUsage: history ?? [],
    humanCheck,
    config: {
      openSignup: env.openSignup(),
      turnstileConfigured: Boolean(env.turnstileSiteKey()),
      webhookConfigured: Boolean(webhookUrl),
      webhookKind: detectWebhookKind(webhookUrl),
      emailProvider,
      sendBookingConfirmations: env.sendBookingConfirmations(),
    },
    labs: {
      ...counts,
      total: (projects ?? []).length,
      upcomingBookings: upcomingBookings ?? 0,
    },
  });
}

/**
 * Sends a test alert through ALERT_WEBHOOK_URL (e.g. ntfy.sh) so the operator
 * can verify push notifications from the CLI (`npm run status -- --test-alert`).
 */
export async function POST(request: NextRequest) {
  if (!authorised(request)) return new NextResponse("Unauthorized", { status: 401 });

  const webhookUrl = env.alertWebhookUrl();
  if (!webhookUrl) {
    return NextResponse.json({ ok: false, error: "ALERT_WEBHOOK_URL is not configured." }, { status: 400 });
  }

  const quota = await getTodayEmailQuota();
  const usageLine = quota.limit
    ? `${quota.total} / ${quota.limit} (${quota.percent}%)`
    : `${quota.total} sent today`;

  const ok = await sendWebhookAlert("LabTurns: test alert", [
    `Site: ${env.siteUrl()}`,
    `Today's email usage: ${usageLine} (app: ${quota.sent}, auth: ${quota.auth}, failed: ${quota.failed})`,
    `Daily reset: ${quota.resetLabel}`,
  ]);

  return NextResponse.json({ ok, webhookKind: detectWebhookKind(webhookUrl) }, { status: ok ? 200 : 502 });
}
