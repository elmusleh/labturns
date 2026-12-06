// Creates or updates an open-access public sandbox lab (/demo) so anyone can test
// LabTurns with any email address. Safe to run repeatedly (idempotent).
// Usage: npm run demo:seed
// Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY from the environment.
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY.");
  process.exit(1);
}

const slug = (process.env.DEMO_LAB_SLUG ?? "demo").trim().toLowerCase() || "demo";
const supabase = createClient(url, key, { auth: { persistSession: false } });

const { data: existing } = await supabase
  .from("projects")
  .select("id")
  .eq("project_slug", slug)
  .maybeSingle();

let projectId = existing?.id;

if (!projectId) {
  const { data: created, error } = await supabase
    .from("projects")
    .insert({
      project_slug: slug,
      status: "open",
      is_default: false,
      course_name: "Demo Robotics & Maker Lab",
      course_code: "DEMO",
      term_label: "Public Sandbox",
      description: "Open sandbox lab — sign in with any email to try booking hardware, sharing team QR codes, and testing waitlist alerts.",
      allowed_domains: [],
      seats_per_turn: 5,
      turn_minutes: 60,
      timezone: "Europe/Berlin",
      delete_after: "2099-12-31",
      delete_project_after: null,
      max_upcoming_bookings: 3,
      booking_window_days: 21,
      schedule_open_sessions_limit: 6,
      schedule_intro: "Public sandbox — sign in with any email address to try booking, team claim links, and alerts. Demo bookings reset nightly.",
      guide_intro: "Try LabTurns freely with any email address. Everything here is a sandbox and resets automatically.",
      guide_key_points: [
        "Open to everyone: Sign in with any email address to test the full booking flow.",
        "Team & solo seats: Reserve 1–5 seats and share the claim-a-seat QR link with teammates.",
        "Nightly reset: Demo bookings older than 24 hours are cleared automatically.",
      ].join("\n"),
      waitlist_enabled: true,
    })
    .select("id")
    .single();
  if (error || !created) {
    console.error("Failed to create demo lab:", error?.message);
    process.exit(1);
  }
  projectId = created.id;
  console.log(`Created demo lab /${slug} (${projectId})`);
} else {
  console.log(`Demo lab /${slug} already exists (${projectId}); ensuring hardware & recurring schedule…`);
}

// Add platform admins as staff of the demo lab so they can manage it.
const { data: platformAdmins } = await supabase.from("platform_admins").select("email");
for (const a of platformAdmins ?? []) {
  await supabase
    .from("project_staff")
    .upsert({ project_id: projectId, email: a.email, added_by: "demo-seed" }, { onConflict: "project_id,email" });
}

// Seed sample hardware + no-hardware visit option.
const sampleGroups = [
  { name: "Robotics Kit · Station A", sort: 1, note: null, kits: ["Robot 1", "Robot 2", "Robot 3"] },
  { name: "3D Printer · Prototyping", sort: 2, note: "Bring an STL/3MF file on a USB drive.", kits: ["Printer 1", "Printer 2"] },
  { name: "Lab Visit · No hardware", sort: 3, note: "Observation & Q&A with the supervisor — no hardware kit assigned.", kits: ["Visit 1"] },
];

for (const g of sampleGroups) {
  const { data: grp } = await supabase
    .from("lab_groups")
    .upsert({ project_id: projectId, name: g.name, sort: g.sort, note: g.note }, { onConflict: "project_id,name" })
    .select("id")
    .single();
  if (!grp) continue;
  for (const label of g.kits) {
    await supabase
      .from("kits")
      .upsert({ project_id: projectId, lab_group_id: grp.id, label, available: true }, { onConflict: "lab_group_id,label" });
  }
}

// Ensure a rolling Mon/Wed/Fri recurring series exists so daily cron keeps sessions stocked forever.
const todayIso = new Date().toISOString().slice(0, 10);
const { data: existingSeries } = await supabase
  .from("session_series")
  .select("id")
  .eq("project_id", projectId)
  .limit(1);

let seriesId = existingSeries?.[0]?.id ?? null;
if (!seriesId) {
  const { data: createdSeries, error: seErr } = await supabase
    .from("session_series")
    .insert({
      project_id: projectId,
      title: "Open Lab & Guided Visit",
      kind: "official",
      start_time: "09:00",
      end_time: "12:00",
      room: "Demo Lab · Room 101",
      contact: "Lab supervisor (demo)",
      note: "Try booking hardware or a no-hardware lab visit.",
      turn_minutes: 60,
      gap_minutes: 0,
      freq: "weekly",
      interval_n: 1,
      weekdays: [1, 3, 5],
      start_date: todayIso,
      ends_type: "never",
      active: true,
    })
    .select("id")
    .single();
  if (seErr) {
    console.error("Failed to create demo recurring series:", seErr.message);
  } else {
    seriesId = createdSeries.id;
  }
}

// Populate the next 6 Mon/Wed/Fri sessions immediately if none exist yet.
const { count: upcomingCount } = await supabase
  .from("sessions")
  .select("id", { count: "exact", head: true })
  .eq("project_id", projectId)
  .gt("ends_at", new Date().toISOString());

if (!upcomingCount) {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  let added = 0;
  for (let i = 0; i < 21 && added < 6; i++) {
    const day = new Date(d.getTime() + i * 86_400_000);
    const dow = day.getUTCDay(); // 1=Mon, 3=Wed, 5=Fri
    if (dow !== 1 && dow !== 3 && dow !== 5) continue;
    const dateStr = day.toISOString().slice(0, 10);
    const { error } = await supabase.from("sessions").insert({
      project_id: projectId,
      series_id: seriesId,
      series_occurrence_date: dateStr,
      title: "Open Lab & Guided Visit",
      starts_at: `${dateStr}T08:00:00Z`,
      ends_at: `${dateStr}T11:00:00Z`,
      kind: "official",
      room: "Demo Lab · Room 101",
      contact: "Lab supervisor (demo)",
      note: "Try booking hardware or a no-hardware lab visit.",
      turn_minutes: 60,
      gap_minutes: 0,
    });
    if (!error) added += 1;
  }
  console.log(`Seeded ${added} upcoming demo sessions.`);
}

console.log(`Demo lab ready at /${slug}`);
