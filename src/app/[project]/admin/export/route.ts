import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { projectLabel } from "@/lib/brand";
import { deriveDisplayName, formatEmailListNames } from "@/lib/display-name";
import { buildAdminExportWorkbook, safeCell, type AdminBookingExportRow } from "@/lib/excel";
import { projectForSegment } from "@/lib/project";
import { getPublicSchedule } from "@/lib/public";
import { groupDays, splitGroupName } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { addDays, berlinDay, berlinMidnight, formatRange, formatShortDay } from "@/lib/time";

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
  let query = supabase
    .from("bookings")
    .select(
      "id, kind, seats, open_to_join, admin_note, user_id, booking_members(email), lab:labs(title), turn:turns!inner(session_id, starts_at, ends_at, letter, kit:kits(label, lab_group:lab_groups(name)))",
    )
    .eq("project_id", p.id)
    .eq("status", "active");

  if (sessionId) {
    // Scoped by project above, so another lab's session id simply returns nothing.
    query = query.eq("turn.session_id", sessionId);
  } else if (scope === "upcoming") {
    query = query.gte("turn.ends_at", new Date().toISOString());
  }

  const { data } = await query;

  type RawRow = {
    kind: string;
    seats: number;
    open_to_join: boolean;
    admin_note: string | null;
    user_id: string | null;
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
      openToJoin: r.open_to_join,
      email,
      studentName: includeNames ? deriveDisplayName(email) : "",
      teammates: teammateList.join(", "),
      teammateNames: includeNames ? formatEmailListNames(teammateList) : "",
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
    const buf = await buildAdminExportWorkbook(projectLabel(p), rows, days, tz, { includeNames, anonymous });
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${p.project_slug}-bookings-${suffix}-${dateStamp}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const lines = [
    (anonymous
      ? ["Day", "Time", "Group", "Hardware", "Kit", "Seats", "Type", "Open to others"]
      : includeNames
        ? ["Day", "Time", "Group", "Hardware", "Kit", "Seats", "Type", "Open to others", "Name (from email)", "Student email", "Teammate names", "Teammates", "Note"]
        : ["Day", "Time", "Group", "Hardware", "Kit", "Seats", "Type", "Open to others", "Student email", "Teammates", "Note"]
    )
      .map(csv)
      .join(","),
    ...rows.map((r) =>
      (anonymous
        ? [
            formatShortDay(r.startsAt, tz),
            formatRange(r.startsAt, r.endsAt, tz),
            r.groupLetter ? `Group ${r.groupLetter}` : "",
            r.hardware,
            r.kit,
            r.seats,
            r.kind,
            r.openToJoin ? "yes" : "no",
          ]
        : includeNames
          ? [
              formatShortDay(r.startsAt, tz),
              formatRange(r.startsAt, r.endsAt, tz),
              r.groupLetter ? `Group ${r.groupLetter}` : "",
              r.hardware,
              r.kit,
              r.seats,
              r.kind,
              r.openToJoin ? "yes" : "no",
              r.studentName ?? "",
              r.email,
              r.teammateNames ?? "",
              r.teammates ?? "",
              r.note,
            ]
          : [
              formatShortDay(r.startsAt, tz),
              formatRange(r.startsAt, r.endsAt, tz),
              r.groupLetter ? `Group ${r.groupLetter}` : "",
              r.hardware,
              r.kit,
              r.seats,
              r.kind,
              r.openToJoin ? "yes" : "no",
              r.email,
              r.teammates ?? "",
              r.note,
            ]
      )
        .map(csv)
        .join(","),
    ),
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
