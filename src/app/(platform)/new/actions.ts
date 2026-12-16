"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { invalidateProjectCache, invalidateUserRoles } from "@/lib/cache";
import { env } from "@/lib/env";
import { ruleCode } from "@/lib/errors";
import { applyLabTemplateToProject, getSandboxTemplate } from "@/lib/lab-import";
import { parseLabTemplate, type LabTemplate } from "@/lib/lab-template";
import { isValidProjectSlug, projectHref } from "@/lib/paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { hashKey } from "@/lib/tokens";
import { getClientIp, hasServerTurnstile, turnstileTokenFrom, verifyTurnstileToken } from "@/lib/turnstile";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Creates a lab (any signed-in user; capped at 3 active labs for non-platform-admins)
 * as a Draft, with the creator as its first admin. Supports:
 * - blank lab
 * - copying from an existing lab they administer
 * - starting from the built-in official Sandbox template
 * - importing an exported `.json` lab template
 * Protected by Cloudflare Turnstile (when TURNSTILE_SECRET_KEY is configured) and per-user rate limits.
 */
export async function createProject(f: FormData) {
  const user = await requireUser();
  const back = (error: string) => {
    const q = new URLSearchParams({ error });
    for (const k of ["course_name", "course_code", "term_label", "institution_name", "project_slug"]) {
      const v = f.get(k);
      if (typeof v === "string" && v) q.set(k, v.slice(0, 200));
    }
    return `/new?${q}`;
  };

  // Cloudflare human check when server-side Turnstile is configured.
  if (hasServerTurnstile()) {
    const ok = await verifyTurnstileToken(turnstileTokenFrom(f), await getClientIp());
    if (!ok) redirect(back("captcha_required"));
  }

  // Per-user creation rate limit (6 per hour) to prevent create/delete spam loops.
  if (!user.isPlatformAdmin) {
    const admin = createAdminClient();
    const { data: allowed } = await admin.rpc("rate_limit_hit", {
      p_key: `create_lab:${hashKey(user.id, env.appSecret())}`,
      p_limit: 6,
      p_window_seconds: 3600,
    });
    if (allowed === false) redirect(back("create_rate_limited"));
  }

  const parsed = z
    .object({
      course_name: z.string().trim().min(1).max(200),
      course_code: z.string().trim().max(24).transform((s) => s.toUpperCase()).default(""),
      term_label: z.string().trim().max(60).default(""),
      institution_name: z.string().trim().max(160).default(""),
      project_slug: z.string().trim().toLowerCase().refine(isValidProjectSlug),
      start_mode: z.string().default("blank"),
      template_json: z.string().default(""),
    })
    .safeParse({
      course_name: f.get("course_name") ?? "",
      course_code: f.get("course_code") ?? "",
      term_label: f.get("term_label") ?? "",
      institution_name: f.get("institution_name") ?? "",
      project_slug: f.get("project_slug") ?? "",
      start_mode: f.get("start_mode") ?? "blank",
      template_json: f.get("template_json") ?? "",
    });

  if (!parsed.success) {
    redirect(back(parsed.error.issues.some((i) => i.path[0] === "project_slug") ? "invalid_project_code" : "invalid_project"));
  }

  const d = parsed.data;
  let copyFrom: string | null = null;
  let importTemplate: LabTemplate | null = null;
  let includeSamples = false;

  if (d.start_mode.startsWith("copy:")) {
    const candidate = d.start_mode.slice(5);
    if (uuid.test(candidate)) copyFrom = candidate;
  } else if (d.start_mode === "sandbox") {
    importTemplate = getSandboxTemplate();
    includeSamples = true;
  } else if (d.start_mode === "import") {
    const res = parseLabTemplate(d.template_json);
    if (!res.ok) redirect(back("invalid_template"));
    importTemplate = res.template;
  }

  const supabase = await createClient();
  const { data: projectId, error } = await supabase.rpc("create_project", {
    p_slug: d.project_slug,
    p_course_name: d.course_name,
    p_course_code: d.course_code,
    p_term_label: d.term_label,
    p_copy_from: copyFrom as unknown as string,
  });
  if (error || !projectId) {
    redirect(back(error?.code === "23505" ? "project_code_taken" : ruleCode(error)));
  }

  if (importTemplate) {
    await applyLabTemplateToProject(supabase, projectId, importTemplate, {
      includeSampleReservations: includeSamples,
    });
    if (d.institution_name) {
      await supabase.from("projects").update({ institution_name: d.institution_name }).eq("id", projectId);
    }
    invalidateProjectCache({ id: projectId, slugs: [d.project_slug], includeSchedule: true });
    invalidateUserRoles(user.email);
    redirect(projectHref(d.project_slug, "/admin/settings?ok=template_imported"));
  }

  if (d.institution_name) {
    await supabase.from("projects").update({ institution_name: d.institution_name }).eq("id", projectId);
  }

  invalidateProjectCache({ id: projectId, slugs: [d.project_slug], includeSchedule: true });
  invalidateUserRoles(user.email);
  redirect(projectHref(d.project_slug, "/admin/settings?ok=project_created"));
}
