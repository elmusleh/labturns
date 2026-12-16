import { NextResponse } from "next/server";
import { projectShortName } from "@/lib/brand";
import { env } from "@/lib/env";
import { icsCalendar } from "@/lib/ics";
import { projectHref } from "@/lib/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashKey, verifyCalendarFeedToken } from "@/lib/tokens";
import { getClientIp } from "@/lib/turnstile";

/**
 * Signed read-only iCalendar subscription feed (`webcal://` or HTTPS) for one student's upcoming
 * bookings in a lab. Calendars re-poll this endpoint automatically whenever a turn is moved or cancelled.
 */
export async function GET(_req: Request, ctx: RouteContext<"/api/cal/[token]">) {
  const rawToken = (await ctx.params).token.replace(/\.ics$/i, "");
  const payload = verifyCalendarFeedToken(rawToken, env.appSecret());
  const admin = createAdminClient();
  if (!payload) {
    const ip = await getClientIp();
    const { data: allowed } = await admin.rpc("rate_limit_hit", {
      p_key: `cal_bad:${hashKey(ip || "anon", env.appSecret())}`,
      p_limit: 60,
      p_window_seconds: 3600,
    });
    if (allowed === false) return new NextResponse("Too many requests", { status: 429 });
    return new NextResponse("Invalid or expired calendar link", { status: 404 });
  }
  const nowIso = new Date().toISOString();
  const [{ data: project }, { data: ownerRows }, { data: userLookup }] = await Promise.all([
    admin.from("projects").select("project_slug, course_code, course_name").eq("id", payload.p).maybeSingle(),
    admin
      .from("bookings")
      .select("id, seats, turn_id, turns!inner(starts_at, ends_at, letter, sessions!inner(room), kits!inner(label, lab_groups!inner(name)))")
      .eq("user_id", payload.u)
      .eq("project_id", payload.p)
      .eq("status", "active")
      .gt("turns.ends_at", nowIso),
    admin.rpc("emails_for_users", { p_ids: [payload.u] }),
  ]);

  if (!project) return new NextResponse("Not found", { status: 404 });

  const userEmail = (userLookup?.[0]?.email ?? "").toLowerCase();
  const memberBookingQuery = admin
    .from("booking_members")
    .select("booking_id")
    .eq("project_id", payload.p);
  const { data: memberLinks } = await (userEmail
    ? memberBookingQuery.or(`user_id.eq.${payload.u},email.eq.${userEmail}`)
    : memberBookingQuery.eq("user_id", payload.u));
  const memberBookingIds = [...new Set((memberLinks ?? []).map((m) => m.booking_id))];
  const { data: teammateRows } = memberBookingIds.length > 0
    ? await admin
        .from("bookings")
        .select("id, seats, turn_id, turns!inner(starts_at, ends_at, letter, sessions!inner(room), kits!inner(label, lab_groups!inner(name)))")
        .in("id", memberBookingIds)
        .eq("project_id", payload.p)
        .eq("status", "active")
        .gt("turns.ends_at", nowIso)
    : { data: [] };

  const dedup = new Map<string, unknown>();
  for (const r of [...(ownerRows ?? []), ...(teammateRows ?? [])]) {
    dedup.set((r as { id: string }).id, r);
  }
  const rows = [...dedup.values()];

  type Row = {
    id: string;
    seats: number;
    turn_id: string;
    turns: {
      starts_at: string;
      ends_at: string;
      letter: string | null;
      sessions: { room: string | null };
      kits: { label: string; lab_groups: { name: string } };
    };
  };

  const short = projectShortName(project) || "Lab";
  const base = projectHref(project.project_slug);
  const siteUrl = env.siteUrl().replace(/\/+$/, "");

  const events = ((rows ?? []) as unknown as Row[])
    .sort((a, b) => a.turns.starts_at.localeCompare(b.turns.starts_at))
    .map((b) => {
      const hw = b.turns.kits.lab_groups.name;
      const hwName = hw.includes(" · ") ? hw.slice(0, hw.indexOf(" · ")) : hw;
      return {
        uid: `${b.id}@labturns`,
        start: b.turns.starts_at,
        end: b.turns.ends_at,
        summary: `${short}: Group ${b.turns.letter ?? ""} · ${hwName} (${b.turns.kits.label})`.trim(),
        location: b.turns.sessions.room,
        description: `Booked for ${b.seats} ${b.seats === 1 ? "person" : "people"}.`,
        url: `${siteUrl}${base}/book/turn/${b.turn_id}`,
      };
    });

  return new NextResponse(icsCalendar(events, undefined, `${short} Lab`), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "private, max-age=300",
    },
  });
}
