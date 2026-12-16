import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { RememberProjectOnDevice } from "@/components/RecentProjects";
import { SiteFrame } from "@/components/SiteFrame";
import { getUser } from "@/lib/auth";
import { projectHref } from "@/lib/paths";
import { getProjectByFormerSlug, getProjectBySlug, getPublicSettings, type ProjectStatus } from "@/lib/public";

const BANNER: Partial<Record<ProjectStatus, string>> = {
  draft: "Draft: only this lab's admins can see it. Switch to Live in Admin → Settings → Lab status when ready.",
  closed: "Bookings are currently paused for this lab. You can still view the schedule and your bookings.",
  archived: "This lab is archived. Personal data has been cleared and booking is no longer possible.",
};

/**
 * Every project page lives under /<project code>/… . Unknown codes are "not
 * found"; a former code or different letter case jumps to the project home
 * (the proxy keeps the rest of the path on full page loads). Drafts are only
 * visible to the project's admins. Header and footer render here, so they
 * follow the project in the URL.
 */
export default async function ProjectLayout({ children, params }: LayoutProps<"/[project]">) {
  const { project: segment } = await params;
  const project = await getPublicSettings();
  if (!project || project.project_slug !== segment) {
    let asked = "";
    try {
      asked = decodeURIComponent(segment).toLowerCase();
    } catch {
      notFound();
    }
    const moved = (await getProjectBySlug(asked)) ?? (await getProjectByFormerSlug(asked));
    if (moved) redirect(projectHref(moved.project_slug));
    notFound();
  }
  const user = project.status !== "open" ? await getUser() : null;
  if (project.status === "draft" && !user?.isAdmin) notFound();

  const banner = BANNER[project.status];
  const base = projectHref(project.project_slug);
  return (
    <SiteFrame slug={project.project_slug}>
      {project.status !== "draft" && (
        <RememberProjectOnDevice
          project={{ slug: project.project_slug, name: project.course_name, label: [project.course_code, project.term_label].filter(Boolean).join(" · ") }}
        />
      )}
      {banner && (
        <div role="status" className="no-print mb-6 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn bg-warn-bg px-4 py-3 text-sm text-warn">
          <span>{banner}</span>
          {user?.isAdmin && (project.status === "draft" || project.status === "closed") && (
            <Link href={`${base}/admin/settings#status`} className="font-semibold underline hover:opacity-80 shrink-0">
              {project.status === "draft" ? "Publish in Settings →" : "Reopen in Settings →"}
            </Link>
          )}
        </div>
      )}
      {children}
    </SiteFrame>
  );
}
