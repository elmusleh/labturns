import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { buildExportTemplate } from "@/lib/lab-template";
import { projectForSegment } from "@/lib/project";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Admin export of a lab's reusable structure & rules as a privacy-safe `.json` template.
 * Contains zero student emails, bookings, waitlists, staff lists, or personal contact details.
 */
export async function GET(_req: Request, ctx: RouteContext<"/[project]/admin/template">) {
  const p = await projectForSegment((await ctx.params).project);
  if (!p) return new NextResponse("Not found", { status: 404 });
  const user = await getUser();
  if (!user?.isAdmin) return new NextResponse("Forbidden", { status: 403 });

  const admin = createAdminClient();
  const [
    { data: project },
    { data: groups },
    { data: kits },
    { data: series },
    { data: sessions },
    { data: holidays },
  ] = await Promise.all([
    admin.from("projects").select("*").eq("id", p.id).single(),
    admin.from("lab_groups").select("id, name, sort, note, seats_per_turn, booking_mode, max_team_size, turns_needed").eq("project_id", p.id).order("sort"),
    admin.from("kits").select("lab_group_id, label, available").eq("project_id", p.id).order("label"),
    admin
      .from("session_series")
      .select("title, kind, start_time, end_time, room, contact, note, turn_minutes, gap_minutes, max_people, freq, interval_n, weekdays, monthly_mode, ends_type, ends_count, active, included_group_ids")
      .eq("project_id", p.id)
      .order("created_at"),
    admin
      .from("sessions")
      .select("starts_at, ends_at, kind, room, title, contact, note, max_people, turn_minutes, gap_minutes, series_id, cancelled, included_group_ids")
      .eq("project_id", p.id)
      .order("starts_at"),
    admin.from("project_holidays").select("label, start_date, end_date").eq("project_id", p.id).order("start_date"),
  ]);

  if (!project) return new NextResponse("Not found", { status: 404 });

  const template = buildExportTemplate(
    project,
    groups ?? [],
    kits ?? [],
    series ?? [],
    sessions ?? [],
    new Date(),
    holidays ?? [],
  );

  return new NextResponse(`${JSON.stringify(template, null, 2)}\n`, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${p.project_slug}-template.json"`,
      "cache-control": "no-store",
    },
  });
}
