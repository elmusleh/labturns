import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { projectShortName } from "@/lib/brand";
import { projectForSegment } from "@/lib/project";
import { getRouteContext, listProjectCourses } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Admin-only recipient lookup for zero-quota BCC emailing from the coordinator's own email app.
 * Query params:
 *   - scope=upcoming (default) | all
 *   - session=<uuid> (optional)
 *   - hardware=<uuid> (optional)
 */
export async function GET(req: Request, ctx: RouteContext<"/[project]/admin/recipients">) {
  const seg = (await ctx.params).project;
  const route = await getRouteContext();
  const p = route && route.slug === seg ? route.effective : await projectForSegment(seg);
  if (!p) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const user = await getUser();
  if (!user?.isAdmin) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") === "all" ? "all" : "upcoming";
  const rawSession = url.searchParams.get("session");
  const sessionId = rawSession && UUID.test(rawSession) ? rawSession : null;
  const rawHw = url.searchParams.get("hardware");
  const hardwareId = rawHw && UUID.test(rawHw) ? rawHw : null;
  const courses = await listProjectCourses(p.id);
  const rawCourseSlug = (url.searchParams.get("course") ?? "").trim().toLowerCase();
  const filterCourseId = courses.find((c) => c.slug === rawCourseSlug)?.id ?? route?.courseId ?? null;

  const supabase = await createClient();
  let query = supabase
    .from("bookings")
    .select("user_id, booking_members(email), turn:turns!inner(session_id, ends_at, kit:kits!inner(lab_group_id))")
    .eq("project_id", p.id)
    .eq("status", "active");
  if (filterCourseId) query = query.eq("course_id", filterCourseId);

  if (sessionId) {
    query = query.eq("turn.session_id", sessionId);
  } else if (scope === "upcoming") {
    query = query.gte("turn.ends_at", new Date().toISOString());
  }
  if (hardwareId) {
    query = query.eq("turn.kit.lab_group_id", hardwareId);
  }

  const { data } = await query;

  type Row = {
    user_id: string | null;
    booking_members?: { email: string }[];
  };
  const rows = (data ?? []) as unknown as Row[];
  const userIds = [...new Set(rows.map((r) => r.user_id).filter((id): id is string => Boolean(id)))];
  const emailSet = new Set<string>();

  if (userIds.length > 0) {
    const { data: userEmails } = await createAdminClient().rpc("emails_for_users", { p_ids: userIds });
    for (const row of userEmails ?? []) {
      const addr = row.email?.trim().toLowerCase();
      if (addr) emailSet.add(addr);
    }
  }
  for (const r of rows) {
    for (const m of r.booking_members ?? []) {
      const addr = m.email?.trim().toLowerCase();
      if (addr) emailSet.add(addr);
    }
  }

  const emails = [...emailSet].sort();
  return NextResponse.json(
    {
      count: emails.length,
      emails,
      subjectHint: `[${projectShortName(p)}] Lab update`,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
