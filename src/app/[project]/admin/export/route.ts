import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { projectLabel } from "@/lib/brand";
import { deriveDisplayName } from "@/lib/display-name";
import { parseExportColumns, parseTeamMode } from "@/lib/export-columns";
import { adminBookingsTable, buildAdminExportWorkbook, safeCell, type AdminBookingExportRow } from "@/lib/excel";
import { projectForSegment } from "@/lib/project";
import { getPublicSchedule } from "@/lib/public";
import { groupDays, splitGroupName } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { addDays, berlinDay, berlinMidnight } from "@/lib/time";

const csv = (v: unknown) => `"${safeCell(v).replace(/"/g, '""')}"`;

/**
 * Admin export of active bookings (CSV or formatted Excel .xlsx).
 * Query params:
 *   - scope=upcoming (default) | all
 *   - format=csv (default) | xlsx
 *   - session=<id> (optional): only that session (must belong to this lab)
 */
export async function GET(req: Request, ctx: RouteContext<"/[project]/admin/export">) {
  const p = await projectForSegment((await ctx.params).project);
  if (!p) return new NextResponse("Not found", { status: 404 });
  const user = await getUser();
  if (!user?.isAdmin) return new NextResponse("Forbidden", { status: 403 });

  const url = new URL(req.url);
  const scope = url.searchParams.get("scope") === "all" ? "all" : "upcoming";
  const format = url.searchParams.get("format") === "xlsx" ? "xlsx" : "csv";
  const anonymous = url.searchParams.get("anonymous") === "1";
  const includeNames = !anonymous && url.searchParams.get("names") !== "0";
  const rawSession = url.searchParams.get("session");
  const sessionId = rawSession && /^[0-9a-f-]{36}$/i.test(rawSession) ? rawSession : null;

  const supabase = await createClient();
  // Team defaults to its own column only when some hardware is booked per team; otherwise it rides on the name/email.
  const { count: teamUnitGroups } = await supabase
    .from("lab_groups")
    .select("id", { count: "exact", head: true })
    .eq("project_id", p.id)
    .eq("booking_mode", "team_unit");
  const hasTeamUnit = (teamUnitGroups ?? 0) > 0;
  const columns = parseExportColumns(url.searchParams.get("cols"), hasTeamUnit);
  const teamMode = parseTeamMode(url.searchParams.get("team"), hasTeamUnit);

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
      .select(
        "id, kind, seats, open_to_join, admin_note, user_id, booking_members(email), team:project_teams(name), lab:labs(title), turn:turns!inner(session_id, starts_at, ends_at, letter, kit:kits(label, lab_group:lab_groups(name)))",
      )
      .eq("status", "active");

    if (sessionId) {
      query = query.eq("turn.session_id", sessionId);
    } else {
      query = query.in("turn.session_id", [...allowedSessionIds]);
      if (scope === "upcoming") {
        query = query.gte("turn.ends_at", new Date().toISOString());
      }
    }
    const res = await query;
    data = res.data;
  }

  type RawRow = {
    kind: string;
    seats: number;
    open_to_join: boolean;
    admin_note: string | null;
    user_id: string | null;
    team: { name: string } | null;
    booking_members?: { email: string }[];
    lab: { title: string } | null;
    turn: {
      starts_at: string;
      ends_at: string;
      letter: string | null;
      kit: { label: string; lab_group: { name: string } | null } | null;
    };
  };

  const rawRows = ((data ?? []) as unknown as RawRow[]).sort(
    (a, b) =>
      a.turn.starts_at.localeCompare(b.turn.starts_at) ||
      (a.turn.letter ?? "ZZ").localeCompare(b.turn.letter ?? "ZZ"),
  );
  const ids = anonymous ? [] : [...new Set(rawRows.map((r) => r.user_id).filter((x): x is string => Boolean(x)))];
  const { data: emails } = ids.length ? await createAdminClient().rpc("emails_for_users", { p_ids: ids }) : { data: [] };
  const emailOf = new Map((emails ?? []).map((e) => [e.user_id, e.email]));

  const rows: AdminBookingExportRow[] = rawRows.map((r) => {
    const email = anonymous ? "" : r.user_id ? emailOf.get(r.user_id) ?? "" : "";
    const teammateList = anonymous ? [] : (r.booking_members ?? []).map((m) => m.email);
    return {
      startsAt: r.turn.starts_at,
      endsAt: r.turn.ends_at,
      groupLetter: r.turn.letter ?? "",
      hardware: r.turn.kit?.lab_group?.name ? splitGroupName(r.turn.kit.lab_group.name).name : "",
      kit: r.turn.kit?.label ?? "",
      lab: r.lab?.title ?? "",
      seats: r.seats,
      kind: r.kind,
      team: r.team?.name ?? "",
      openToJoin: r.open_to_join,
      email,
      studentName: includeNames ? deriveDisplayName(email) : "",
      teammates: teammateList.join(", "),
      teammateDetails: includeNames
        ? teammateList.map((e) => (deriveDisplayName(e) ? `${deriveDisplayName(e)} <${e}>` : e)).join(", ")
        : "",
      note: anonymous ? "" : r.admin_note ?? "",
    };
  });

  const tz = p.timezone;
  const dateStamp = berlinDay(new Date(), tz);
  const suffix = sessionId ? "session" : scope === "all" ? "all" : "upcoming";

  if (format === "xlsx") {
    const now = Date.now();
    const today = berlinDay(new Date(now), tz);
    const schedRows = await getPublicSchedule(berlinMidnight(addDays(today, -60), tz), berlinMidnight(addDays(today, 139), tz), p.id, { fresh: true });
    const allDays = groupDays(schedRows, now, tz);
    const days = sessionId ? allDays.filter((d) => d.sessionId === sessionId) : scope === "all" ? allDays : allDays.filter((d) => !d.past);
    const buf = await buildAdminExportWorkbook(projectLabel(p), rows, days, tz, { includeNames, anonymous, columns, teamMode });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${p.project_slug}-bookings-${suffix}-${dateStamp}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const table = adminBookingsTable(rows, tz, { includeNames, anonymous, columns, teamMode });
  const lines = [
    table.headers.map(csv).join(","),
    ...table.body.map((cells) => cells.map(csv).join(",")),
  ];

  // UTF-8 BOM (\uFEFF) ensures Excel on Windows/Mac renders en-dashes and German characters cleanly.
  return new NextResponse(`\uFEFF${lines.join("\r\n")}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${p.project_slug}-bookings-${suffix}-${dateStamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
