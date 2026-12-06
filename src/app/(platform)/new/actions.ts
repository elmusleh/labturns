"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { ruleCode } from "@/lib/errors";
import { isValidProjectSlug, projectHref } from "@/lib/paths";
import { createClient } from "@/lib/supabase/server";

/**
 * Creates a lab (any signed-in user; capped at 3 active labs for non-platform-admins)
 * as a Draft, with the creator as its first admin, optionally copying hardware/rules
 * from another lab they administer.
 */
export async function createProject(f: FormData) {
  await requireUser();
  const parsed = z
    .object({
      course_name: z.string().trim().min(1).max(200),
      course_code: z.string().trim().max(24).default(""),
      term_label: z.string().trim().max(60).default(""),
      project_slug: z.string().trim().toLowerCase().refine(isValidProjectSlug),
      copy_from: z.uuid().or(z.literal("")).default(""),
    })
    .safeParse(Object.fromEntries(f));
  const back = (error: string) => {
    const q = new URLSearchParams({ error });
    for (const k of ["course_name", "course_code", "term_label", "project_slug", "copy_from"]) {
      const v = f.get(k);
      if (typeof v === "string" && v) q.set(k, v.slice(0, 200));
    }
    return `/new?${q}`;
  };
  if (!parsed.success) {
    redirect(back(parsed.error.issues.some((i) => i.path[0] === "project_slug") ? "invalid_project_code" : "invalid_project"));
  }
  const d = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_project", {
    p_slug: d.project_slug,
    p_course_name: d.course_name,
    p_course_code: d.course_code,
    p_term_label: d.term_label,
    p_copy_from: (d.copy_from || null) as unknown as string,
  });
  if (error) redirect(back(error.code === "23505" ? "project_code_taken" : ruleCode(error)));
  redirect(projectHref(d.project_slug, "/admin/settings?ok=project_created"));
}
