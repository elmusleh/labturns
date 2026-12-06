import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { sendMany } from "@/lib/email/send";
import { getTodayEmailQuota, sendWebhookAlert } from "@/lib/email/quota-server";
import { capacityWarning, setupAlert, withProject } from "@/lib/email/templates";
import { refreshDemoLab } from "@/lib/demo";
import { checkHumanCheck } from "@/lib/health";
import { summariseCapacity, type CapacityRow } from "@/lib/capacity";
import { sendReminders } from "@/lib/notify";
import { topUpProjectSeries } from "@/lib/series";
import { addDays, berlinDay, berlinMidnight } from "@/lib/time";
import { projectLabel, projectShortName } from "@/lib/brand";
import { projectHref } from "@/lib/paths";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorised(request: NextRequest): boolean {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${env.cronSecret()}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Daily job (Vercel Cron, see vercel.json):
 * 1. day-before reminders for tomorrow's turns (every project),
 * 2. capacity warning per open project to its coordinator and staff (at most every 3 days),
 * 3. sign-in health: alert the platform admins if the human check is misconfigured.
 * Data retention runs in the database itself (pg_cron).
 */
export async function GET(request: NextRequest) {
  if (!authorised(request)) return new NextResponse("Unauthorized", { status: 401 });

  const tomorrow = addDays(berlinDay(new Date()), 1);
  const reminders = await sendReminders(berlinMidnight(tomorrow), berlinMidnight(addDays(tomorrow, 1)));

  const admin = createAdminClient();
  const [{ data: projects }, { data: platformAdmins }, { data: staff }] = await Promise.all([
    admin.from("projects").select("id, project_slug, course_code, course_name, term_label, coordinator_email, capacity_alert_sent_at, last_regular_day").eq("status", "open"),
    admin.from("platform_admins").select("email"),
    admin.from("project_staff").select("project_id, email"),
  ]);

  // Rolling recurring sessions: materialize upcoming occurrences as older sessions pass.
  let seriesSessionsAdded = 0;
  for (const p of projects ?? []) {
    seriesSessionsAdded += await topUpProjectSeries(p.id);
  }

  // Optional public sandbox (/demo): clear bookings older than 24h and keep rolling sessions fresh.
  const demo = await refreshDemoLab();

  // Capacity warning per open project, to its coordinator and staff (at most every 3 days).
  let capacityEmails = 0;
  const shortGroups: string[] = [];
  for (const p of projects ?? []) {
    const { data: report } = await admin.rpc("capacity_report", { p_project_id: p.id });
    const short = summariseCapacity((report ?? []) as CapacityRow[]).filter((g) => g.status === "short");
    const lastSent = p.capacity_alert_sent_at ? new Date(p.capacity_alert_sent_at).getTime() : 0;
    const beforeEnd = !p.last_regular_day || berlinDay(new Date()) <= p.last_regular_day;
    if (!short.length || !beforeEnd || Date.now() - lastSent <= 3 * 24 * 3600_000) continue;
    shortGroups.push(...short.map((g) => `${p.project_slug}: ${g.group}`));
    const lines = short.map((g) => `${g.group}: about ${g.demand} students still need a turn, ${g.supply} seats remain (short by ${g.shortfall}).`);
    const to = [...new Set([p.coordinator_email, ...(staff ?? []).filter((x) => x.project_id === p.id).map((x) => x.email)].filter((e): e is string => Boolean(e)))];
    const adminUrl = `${env.siteUrl()}${projectHref(p.project_slug, "/admin")}`;
    capacityEmails += await sendMany(to.map((addr) => withProject(capacityWarning(addr, lines, adminUrl), projectShortName(p), projectLabel(p), p.coordinator_email)));
    await admin.from("projects").update({ capacity_alert_sent_at: new Date().toISOString() }).eq("id", p.id);
  }

  // Sign-in health: a wrong Turnstile secret silently blocks every sign-in.
  const humanCheck = await checkHumanCheck();
  let setupEmails = 0;
  if (humanCheck.status === "bad_secret" || humanCheck.status === "not_enforced") {
    console.error("health: human check", humanCheck.status, humanCheck.detail);
    const problem = humanCheck.status === "bad_secret"
      ? "Supabase has a wrong Cloudflare Turnstile secret, so every sign-in is refused."
      : "Supabase no longer asks for the Cloudflare Turnstile check, so bots could request sign-in emails.";
    // Sign-in is platform-wide: tell the platform admins (via both webhook and email).
    await sendWebhookAlert("LabTurns: sign-in bot check needs attention", [problem, `Site: ${env.siteUrl()}/account`]);
    const to = [...new Set((platformAdmins ?? []).map((a) => a.email))];
    setupEmails = await sendMany(to.map((addr) => setupAlert(addr, problem, `${env.siteUrl()}/`)));
  }

  const emailQuota = await getTodayEmailQuota();

  return NextResponse.json({
    reminders,
    seriesSessionsAdded,
    demo,
    capacityEmails,
    shortGroups,
    humanCheck: humanCheck.status,
    setupEmails,
    emailQuota: { total: emailQuota.total, limit: emailQuota.limit, failed: emailQuota.failed, state: emailQuota.state },
  });
}
