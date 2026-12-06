import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { sendMany } from "@/lib/email/send";
import { getTodayEmailQuota, sendWebhookAlert } from "@/lib/email/quota-server";
import { capacityWarning, prePurgeWarning, setupAlert, withProject } from "@/lib/email/templates";
import { invalidateScheduleCache } from "@/lib/cache";
import { refreshDemoLab } from "@/lib/demo";
import { checkHumanCheck } from "@/lib/health";
import { summariseCapacity, type CapacityRow } from "@/lib/capacity";
import { formatRetentionDate } from "@/lib/legal";
import { sendReminders } from "@/lib/notify";
import { shouldSendPrePurgeWarning } from "@/lib/retention";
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
  const today = berlinDay(new Date());
  const [{ data: allNonArchived }, { data: platformAdmins }, { data: staff }, { data: activeSeries }] = await Promise.all([
    admin
      .from("projects")
      .select("id, status, project_slug, course_code, course_name, term_label, coordinator_email, capacity_alert_sent_at, last_regular_day, retention_mode, delete_after, purge_warning_sent_for")
      .in("status", ["open", "closed"]),
    admin.from("platform_admins").select("email"),
    admin.from("project_staff").select("project_id, email"),
    admin.from("session_series").select("project_id").eq("active", true),
  ]);
  const projects = (allNonArchived ?? []).filter((p) => p.status === "open");
  const activeSeriesCountByProject = new Map<string, number>();
  for (const s of activeSeries ?? []) {
    activeSeriesCountByProject.set(s.project_id, (activeSeriesCountByProject.get(s.project_id) ?? 0) + 1);
  }

  // Rolling recurring sessions: materialize upcoming occurrences as older sessions pass.
  let seriesSessionsAdded = 0;
  for (const p of projects ?? []) {
    const added = await topUpProjectSeries(p.id);
    if (added > 0) {
      seriesSessionsAdded += added;
      invalidateScheduleCache(p.id, { includeDirectory: true, mode: "route" });
    }
  }

  // Optional public sandbox (/demo): clear bookings older than 24h and keep rolling sessions fresh.
  const demo = await refreshDemoLab();
  if (demo.projectId && (demo.clearedBookings > 0 || demo.sessionsAdded > 0)) {
    invalidateScheduleCache(demo.projectId, { includeDirectory: demo.sessionsAdded > 0, mode: "route" });
  }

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

  // Pre-purge warning: notify staff 14 days before a semester-mode lab's delete_after fires.
  let purgeWarningEmails = 0;
  for (const p of allNonArchived ?? []) {
    const check = shouldSendPrePurgeWarning({
      retentionMode: p.retention_mode === "rolling" ? "rolling" : "semester",
      status: p.status,
      deleteAfter: p.delete_after,
      purgeWarningSentFor: p.purge_warning_sent_for,
      today,
    });
    if (!check.due) continue;
    const to = [...new Set([p.coordinator_email, ...(staff ?? []).filter((x) => x.project_id === p.id).map((x) => x.email)].filter((e): e is string => Boolean(e)))];
    if (!to.length) continue;
    const settingsUrl = `${env.siteUrl()}${projectHref(p.project_slug, "/admin/settings#s-schedule")}`;
    const seriesCount = activeSeriesCountByProject.get(p.id) ?? 0;
    const sent = await sendMany(
      to.map((addr) =>
        withProject(
          prePurgeWarning(addr, formatRetentionDate(p.delete_after), check.daysLeft, seriesCount, settingsUrl),
          projectShortName(p),
          projectLabel(p),
          p.coordinator_email,
        ),
      ),
    );
    if (sent > 0) {
      purgeWarningEmails += sent;
      await admin.from("projects").update({ purge_warning_sent_for: p.delete_after }).eq("id", p.id);
    }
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
    purgeWarningEmails,
    shortGroups,
    humanCheck: humanCheck.status,
    setupEmails,
    emailQuota: { total: emailQuota.total, limit: emailQuota.limit, failed: emailQuota.failed, state: emailQuota.state },
  });
}
