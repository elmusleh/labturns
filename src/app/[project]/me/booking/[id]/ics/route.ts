import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { icsEvent } from "@/lib/ics";
import { PLATFORM_SLUG, projectShortName } from "@/lib/brand";
import { getPublicSettings } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { getMyBookings } from "@/app/[project]/book/data";
import { projectForSegment, projectPath } from "@/lib/project";

/** "Add to calendar": the signed-in student's own booking as an .ics file. */
export async function GET(_req: Request, ctx: RouteContext<"/[project]/me/booking/[id]/ics">) {
  const { id, project } = await ctx.params;
  if (!(await projectForSegment(project))) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.redirect(new URL("/login", env.siteUrl()));
  const [mine, settings, base] = await Promise.all([getMyBookings("upcoming"), getPublicSettings(), projectPath()]);
  const b = mine.find((x) => x.id === id);
  if (!b) return new NextResponse("Booking not found", { status: 404 });
  const body = icsEvent({
    uid: `${b.id}@${PLATFORM_SLUG}`,
    start: b.starts_at,
    end: b.ends_at,
    summary: `${projectShortName(settings)} lab: group ${b.letter ?? "?"}, ${b.hardware.toLowerCase()}`,
    location: b.room,
    description: `${b.kind === "team" ? `Team of ${b.seats}` : "1 seat"} · unit ${b.kit}. Free your seat if you can't come: ${env.siteUrl()}${base}/me`,
    url: `${env.siteUrl()}${base}/me`,
  });
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${PLATFORM_SLUG}-${b.starts_at.slice(0, 10)}-group-${b.letter ?? "x"}.ics"`,
      "Cache-Control": "private, no-store",
    },
  });
}
