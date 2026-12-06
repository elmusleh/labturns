import { NextResponse } from "next/server";
import { getMyUpcoming } from "@/app/[project]/book/data";
import { getUser } from "@/lib/auth";
import { PLATFORM_SLUG, projectShortName } from "@/lib/brand";
import { getPublicSettings } from "@/lib/public";
import { env } from "@/lib/env";
import { icsCalendar } from "@/lib/ics";
import { projectForSegment, projectPath } from "@/lib/project";

/** Downloads all of the signed-in student's upcoming bookings as a single .ics calendar bundle. */
export async function GET(_req: Request, ctx: RouteContext<"/[project]/me/ics">) {
  const { project } = await ctx.params;
  if (!(await projectForSegment(project))) return new NextResponse("Not found", { status: 404 });
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "not_authenticated" }, { status: 401 });
  const [bookings, settings, base] = await Promise.all([getMyUpcoming(), getPublicSettings(), projectPath()]);
  const events = bookings.map((b) => ({
    uid: `${b.id}@${PLATFORM_SLUG}`,
    start: b.starts_at,
    end: b.ends_at,
    summary: `${projectShortName(settings)} lab · Group ${b.letter ?? "?"} (${b.hardware})`,
    location: b.room ?? undefined,
    description: `${b.hardware} (${b.kit}) · ${b.seats === 1 ? "1 seat" : `${b.seats} seats`}`,
    url: `${env.siteUrl()}${base}/book/turn/${b.turnId}`,
  }));
  const body = icsCalendar(events);
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${PLATFORM_SLUG}-bookings.ics"`,
      "Cache-Control": "no-store",
    },
  });
}
