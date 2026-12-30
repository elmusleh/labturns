import { NextResponse, type NextRequest } from "next/server";
import type { SwitcherLab } from "@/components/LabSwitcher";
import { getUser } from "@/lib/auth";
import { projectLabel, projectShortName } from "@/lib/brand";
import { listProjectsSummary } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Lazy-loaded list of labs for the top-left LabSwitcher dropdown.
 * Moving this out of SiteFrame removes 3 DB queries from every single page load
 * for signed-in students/staff when the dropdown is never opened.
 */
export async function GET(request: NextRequest) {
  const user = await getUser();
  if (!user) return NextResponse.json({ labs: [] as SwitcherLab[] }, { headers: NO_STORE });

  const currentSlug = request.nextUrl.searchParams.get("current")?.trim().toLowerCase() || null;
  const allProjects = await listProjectsSummary();

  const admin = createAdminClient();
  const email = user.email.toLowerCase();
  const [{ data: staffRows }, { data: memberRows }, { data: bookingRows }, { data: teammateByUid }, { data: teammateByEmail }, { data: teamByUid }, { data: teamByEmail }] = await Promise.all([
    admin.from("project_staff").select("project_id, course_id").eq("email", email),
    admin.from("project_members").select("project_id, course_id").eq("user_id", user.id),
    admin.from("bookings").select("project_id, course_id").eq("user_id", user.id).eq("status", "active"),
    admin.from("booking_members").select("project_id, course_id, bookings!inner(status)").eq("user_id", user.id).eq("bookings.status", "active"),
    admin.from("booking_members").select("project_id, course_id, bookings!inner(status)").eq("email", email).eq("bookings.status", "active"),
    admin.from("project_team_members").select("project_id, course_id").eq("user_id", user.id),
    admin.from("project_team_members").select("project_id, course_id").eq("email", email),
  ]);
  const staffProjectOf = new Set((staffRows ?? []).filter((r) => !r.course_id).map((r) => r.project_id));
  const staffCourseOf = new Set((staffRows ?? []).map((r) => r.course_id).filter((id): id is string => Boolean(id)));
  const memberProjectOf = new Set([
    ...(memberRows ?? []).filter((r) => !r.course_id).map((r) => r.project_id),
    ...(teamByUid ?? []).filter((r) => !r.course_id).map((r) => r.project_id),
    ...(teamByEmail ?? []).filter((r) => !r.course_id).map((r) => r.project_id),
  ]);
  const memberCourseOf = new Set([
    ...(memberRows ?? []).map((r) => r.course_id),
    ...(teamByUid ?? []).map((r) => r.course_id),
    ...(teamByEmail ?? []).map((r) => r.course_id),
  ].filter((id): id is string => Boolean(id)));
  const bookedProjectOf = new Set([
    ...(bookingRows ?? []).filter((r) => !r.course_id).map((r) => r.project_id),
    ...(teammateByUid ?? []).filter((r) => !r.course_id).map((r) => r.project_id),
    ...(teammateByEmail ?? []).filter((r) => !r.course_id).map((r) => r.project_id),
  ]);
  const bookedCourseOf = new Set([
    ...(bookingRows ?? []).map((r) => r.course_id),
    ...(teammateByUid ?? []).map((r) => r.course_id),
    ...(teammateByEmail ?? []).map((r) => r.course_id),
  ].filter((id): id is string => Boolean(id)));

  const isStaff = (p: (typeof allProjects)[number]) =>
    staffProjectOf.has(p.id) || Boolean(p.course_id && staffCourseOf.has(p.course_id));
  const isMember = (p: (typeof allProjects)[number]) =>
    p.course_id ? memberCourseOf.has(p.course_id) : memberProjectOf.has(p.id);
  const isBooked = (p: (typeof allProjects)[number]) =>
    p.course_id ? bookedCourseOf.has(p.course_id) : bookedProjectOf.has(p.id);

  // Keep the top-left switcher personal even for platform admins: show labs/courses you are staff/member/booked in,
  // plus whichever lab/course is currently open in the URL (never clutter with every student sandbox-* demo).
  const labs: SwitcherLab[] = allProjects
    .filter((p) => p.status !== "archived")
    .filter(
      (p) =>
        (currentSlug !== null && p.project_slug === currentSlug) ||
        isMember(p) ||
        isBooked(p) ||
        isStaff(p),
    )
    .filter((p) => p.status !== "draft" || isStaff(p))
    .sort(
      (a, b) =>
        Number(Boolean(currentSlug && b.project_slug === currentSlug)) -
          Number(Boolean(currentSlug && a.project_slug === currentSlug)) ||
        a.course_name.localeCompare(b.course_name),
    )
    .map((p) => ({
      slug: p.project_slug,
      shortLabel: projectShortName(p),
      fullLabel: projectLabel(p),
      courseName: p.course_name,
    }));

  return NextResponse.json({ labs }, { headers: NO_STORE });
}
