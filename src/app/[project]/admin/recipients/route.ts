import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { projectShortName } from "@/lib/brand";
import { projectForSegment } from "@/lib/project";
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
  const p = await projectForSegment((await ctx.params).project);
  if (!p) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const user = await getUser();
  if (!user?.isAdmin) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") === "all" ? "all" : "upcoming";
  const rawSession = url.searchParams.get("session");
  const sessionId = rawSession && UUID.test(rawSession) ? rawSession : null;
  const rawHw = url.searchParams.get("hardware");
  const hardwareId = rawHw && UUID.test(rawHw) ? rawHw : null;

  const supabase = await createClient();
  const [{ data: ownSess }, { data: sharedSess }] = await Promise.all([
    supabase.from("sessions").select("id").eq("project_id", p.id),
    createAdminClient().from("session_shares").select("session_id").eq("partner_project_id", p.id),
  ]);
  const allowedSessionIds = new Set<string>([
    ...(ownSess ?? []).map((s) => s.id),
    ...(sharedSess ?? []).map((s) => s.session_id),
  ]);

  let data: unknown[] | null = [];
  if (sessionId ? allowedSessionIds.has(sessionId) : allowedSessionIds.size > 0) {
    let query = supabase
      .from("bookings")
      .select("user_id, booking_members(email), turn:turns!inner(session_id, ends_at, kit:kits!inner(lab_group_id))")
      .eq("status", "active");

    if (sessionId) {
      query = query.eq("turn.session_id", sessionId);
    } else {
      query = query.in("turn.session_id", [...allowedSessionIds]);
      if (scope === "upcoming") {
        query = query.gte("turn.ends_at", new Date().toISOString());
      }
    }
    if (hardwareId) {
      query = query.eq("turn.kit.lab_group_id", hardwareId);
    }
    const res = await query;
    data = res.data;
  }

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
