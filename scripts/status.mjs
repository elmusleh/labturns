#!/usr/bin/env node
/**
 * Fetches live LabTurns platform health, email quota, and lab stats from `/api/status`
 * (or directly from Supabase with `--db`).
 *
 * Usage:
 *   npm run status                                 # queries NEXT_PUBLIC_SITE_URL/api/status
 *   npm run status -- --url https://example.com    # override target URL
 *   npm run status -- --test-alert                 # sends a test ntfy.sh / webhook notification
 *   npm run status -- --json                       # print raw JSON
 *   npm run status -- --db                         # query Supabase directly (no server needed)
 */
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const argVal = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : undefined;
};

const jsonOut = flag("--json");
const testAlert = flag("--test-alert");
const dbOnly = flag("--db");
const baseUrl = (argVal("--url") ?? process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const cronSecret = process.env.CRON_SECRET;

function bar(percent, width = 24) {
  const clamped = Math.max(0, Math.min(100, percent ?? 0));
  const filled = Math.round((clamped / 100) * width);
  return `[${"#".repeat(filled)}${"-".repeat(width - filled)}]`;
}

function printReport(data) {
  if (jsonOut) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  const q = data.emailQuota;
  const c = data.config;
  const l = data.labs;

  console.log("");
  console.log(`LabTurns Status — ${data.siteUrl ?? baseUrl}`);
  console.log(`Checked: ${data.timestamp}`);
  console.log("------------------------------------------------------------");

  const quotaSummary = q.limit
    ? `${q.total} / ${q.limit} (${q.percent}%) ${bar(q.percent)} [${q.state.toUpperCase()}]`
    : `${q.total} sent today (no daily limit set) [${q.state.toUpperCase()}]`;
  console.log(`Email quota : ${quotaSummary}`);
  console.log(`  Breakdown : app=${q.sent}  sign-in=${q.auth}  failed=${q.failed}  resets=${q.resetLabel}`);

  if (Array.isArray(data.recentEmailUsage) && data.recentEmailUsage.length > 0) {
    console.log("  Last 7d   :");
    for (const r of data.recentEmailUsage) {
      const tot = (r.sent_count ?? 0) + (r.auth_count ?? 0);
      console.log(`    ${r.day}  total=${String(tot).padStart(3)}  app=${String(r.sent_count).padStart(3)}  auth=${String(r.auth_count).padStart(3)}  failed=${r.failed_count}`);
    }
  }

  console.log("------------------------------------------------------------");
  if (c) {
    console.log(`Email mode  : provider=${c.emailProvider}  confirmations=${c.sendBookingConfirmations ? "on" : "off"}`);
    console.log(`Sign-up     : ${c.openSignup ? "Open (any email)" : "Restricted to active lab domains"}`);
    console.log(`Alerts      : ${c.webhookConfigured ? `Configured (${c.webhookKind})` : "Not set (set ALERT_WEBHOOK_URL)"}`);
  }
  if (data.humanCheck) {
    const hc = data.humanCheck;
    console.log(`Turnstile   : ${hc.status}${hc.detail ? ` (${hc.detail})` : ""}`);
  }
  if (l) {
    console.log(`Labs        : ${l.open} live, ${l.draft} draft, ${l.closed} paused, ${l.archived} archived (${l.total} total)`);
    console.log(`Bookings    : ${l.upcomingBookings} active upcoming`);
  }
  console.log("");
}

async function runDirectDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    console.error("Error: Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY for --db mode.");
    process.exit(1);
  }
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const limitRaw = Number(process.env.EMAIL_DAILY_LIMIT);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : null;
  const supabase = createClient(url, key, { auth: { persistSession: false } });

  const [{ data: history, error: hErr }, { data: projects }, { count: upcomingBookings }] = await Promise.all([
    supabase.from("email_usage").select("day, sent_count, auth_count, failed_count, alerted_level").order("day", { ascending: false }).limit(7),
    supabase.from("projects").select("status"),
    supabase.from("bookings").select("id, turns!inner(ends_at)", { count: "exact", head: true }).eq("status", "active").gt("turns.ends_at", now.toISOString()),
  ]);
  if (hErr) {
    console.error("Error querying email_usage:", hErr.message);
    process.exit(1);
  }
  const today = (history ?? []).find((r) => r.day === day);
  const sent = today?.sent_count ?? 0;
  const auth = today?.auth_count ?? 0;
  const failed = today?.failed_count ?? 0;
  const total = sent + auth;
  const percent = limit ? Math.round((total / limit) * 100) : null;
  const state = failed > 0 || (limit && total >= limit) ? "exceeded" : limit && total * 100 >= limit * 95 ? "critical" : limit && total * 100 >= limit * 80 ? "warn" : "ok";

  const counts = { open: 0, closed: 0, draft: 0, archived: 0 };
  for (const p of projects ?? []) if (p.status in counts) counts[p.status] += 1;

  printReport({
    timestamp: now.toISOString(),
    siteUrl: `${url} (direct DB)`,
    emailQuota: { sent, auth, failed, total, limit, percent, state, resetLabel: "00:00 UTC" },
    recentEmailUsage: history ?? [],
    labs: { ...counts, total: (projects ?? []).length, upcomingBookings: upcomingBookings ?? 0 },
  });
}

async function main() {
  if (dbOnly) {
    if (testAlert) {
      console.error("Error: --test-alert requires the live HTTP endpoint (omit --db).");
      process.exit(1);
    }
    await runDirectDb();
    return;
  }

  if (!cronSecret) {
    console.error("Error: CRON_SECRET is not set. Set CRON_SECRET (e.g. in .env.local) or pass --db for direct Supabase access.");
    process.exit(1);
  }

  const endpoint = `${baseUrl}/api/status`;
  const res = await fetch(endpoint, {
    method: testAlert ? "POST" : "GET",
    headers: { Authorization: `Bearer ${cronSecret}` },
  });

  if (!res.ok) {
    const body = await res.text();
    console.error(`Request failed (${res.status}) at ${endpoint}: ${body || res.statusText}`);
    process.exit(1);
  }

  const data = await res.json();
  if (testAlert) {
    console.log(jsonOut ? JSON.stringify(data, null, 2) : `Test alert sent via ${data.webhookKind ?? "webhook"}: ${data.ok ? "OK" : "FAILED"}`);
    return;
  }

  printReport(data);
}

main().catch((err) => {
  console.error("Status check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
