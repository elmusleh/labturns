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

  let staffOf = new Set<string>();
  let memberOf = new Set<string>();
  let bookedIn = new Set<string>();

  if (!user.isPlatformAdmin) {
    const admin = createAdminClient();
    const email = user.email.toLowerCase();
    const [{ data: staffRows }, { data: memberRows }, { data: bookingRows }] = await Promise.all([
      admin.from("project_staff").select("project_id").eq("email", email),
      admin.from("project_members").select("project_id").eq("user_id", user.id),
      admin.from("bookings").select("project_id").eq("user_id", user.id).eq("status", "active"),
    ]);
    staffOf = new Set((staffRows ?? []).map((r) => r.project_id));
    memberOf = new Set((memberRows ?? []).map((r) => r.project_id));
    bookedIn = new Set((bookingRows ?? []).map((r) => r.project_id));
  }

  const canManage = (id: string) => user.isPlatformAdmin || staffOf.has(id);

  const labs: SwitcherLab[] = allProjects
    .filter((p) => p.status !== "archived")
    .filter(
      (p) =>
        (currentSlug !== null && p.project_slug === currentSlug) ||
        memberOf.has(p.id) ||
        bookedIn.has(p.id) ||
        canManage(p.id),
    )
    .filter((p) => p.status !== "draft" || canManage(p.id))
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
