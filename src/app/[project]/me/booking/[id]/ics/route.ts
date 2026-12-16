import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { buildCalendarEvent, icsEvent } from "@/lib/ics";
import { PLATFORM_SLUG, projectShortName } from "@/lib/brand";
import { getPublicSettings } from "@/lib/public";
import { getMyBookings } from "@/app/[project]/book/data";
import { projectForSegment, projectPath } from "@/lib/project";

/** "Add to calendar": the signed-in student's own booking as an .ics file. */
export async function GET(_req: Request, ctx: RouteContext<"/[project]/me/booking/[id]/ics">) {
  const { id, project } = await ctx.params;
  if (!(await projectForSegment(project))) return new NextResponse("Not found", { status: 404 });
  const user = await getUser();
  if (!user) return NextResponse.redirect(new URL("/login", env.siteUrl()));
  const [mine, settings, base] = await Promise.all([getMyBookings("upcoming"), getPublicSettings(), projectPath()]);
  const b = mine.find((x) => x.id === id);
  if (!b) return new NextResponse("Booking not found", { status: 404 });
  const siteUrl = env.siteUrl().replace(/\/+$/, "");
  const body = icsEvent(
    buildCalendarEvent({
      id: b.id,
      start: b.starts_at,
      end: b.ends_at,
      labShort: projectShortName(settings) || "Lab",
      letter: b.letter,
      hardware: b.hardware,
      kit: b.kit,
      room: b.room,
      seats: b.seats,
      bookingMode: b.bookingMode,
      teammateCount: b.teammates.length,
      manageUrl: `${siteUrl}${base}/book/turn/${b.turnId}`,
      uidDomain: PLATFORM_SLUG,
    }),
  );
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${PLATFORM_SLUG}-${b.starts_at.slice(0, 10)}-group-${b.letter ?? "x"}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
