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
    admin.from("project_staff").select("project_id").eq("email", email),
    admin.from("project_members").select("project_id").eq("user_id", user.id),
    admin.from("bookings").select("project_id").eq("user_id", user.id).eq("status", "active"),
    admin.from("booking_members").select("project_id, bookings!inner(status)").eq("user_id", user.id).eq("bookings.status", "active"),
    admin.from("booking_members").select("project_id, bookings!inner(status)").eq("email", email).eq("bookings.status", "active"),
    admin.from("project_team_members").select("project_id").eq("user_id", user.id),
    admin.from("project_team_members").select("project_id").eq("email", email),
  ]);
  const staffOf = new Set((staffRows ?? []).map((r) => r.project_id));
  const memberOf = new Set([
    ...(memberRows ?? []).map((r) => r.project_id),
    ...(teamByUid ?? []).map((r) => r.project_id),
    ...(teamByEmail ?? []).map((r) => r.project_id),
  ]);
  const bookedIn = new Set([
    ...(bookingRows ?? []).map((r) => r.project_id),
    ...(teammateByUid ?? []).map((r) => r.project_id),
    ...(teammateByEmail ?? []).map((r) => r.project_id),
  ]);

  // Keep the top-left switcher personal even for platform admins: show labs you are staff/member/booked in,
  // plus whichever lab is currently open in the URL (never clutter with every student sandbox-* demo).
  const labs: SwitcherLab[] = allProjects
    .filter((p) => p.status !== "archived")
    .filter(
      (p) =>
        (currentSlug !== null && p.project_slug === currentSlug) ||
        memberOf.has(p.id) ||
        bookedIn.has(p.id) ||
        staffOf.has(p.id),
    )
    .filter((p) => p.status !== "draft" || staffOf.has(p.id) || (user.isPlatformAdmin && currentSlug === p.project_slug))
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
