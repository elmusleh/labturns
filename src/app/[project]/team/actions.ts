"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { extractEmails, hasPlusAlias, isValidEmail, normaliseEmail } from "@/lib/domain";
import { ruleCode } from "@/lib/errors";
import { projectHref } from "@/lib/paths";
import { requireProject } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";

const uuid = z.uuid();

function back(slug: string, key: "ok" | "error", code: string): never {
  redirect(`${projectHref(slug, "/team")}?${key}=${code}`);
}

/** Student creates a new lab team (optionally naming it and adding initial teammate emails). */
export async function createMyTeam(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const name = String(f.get("name") ?? "").trim().slice(0, 60) || null;
  const rawMembers = String(f.get("members") ?? "").trim();

  const supabase = await createClient();
  const { data: teamId, error } = await supabase.rpc("create_my_team", {
    p_project_id: project.id,
    p_name: name ?? undefined,
  });
  if (error || !teamId) back(project.project_slug, "error", ruleCode(error));

  if (rawMembers) {
    const { valid } = extractEmails(rawMembers);
    for (const addr of valid) {
      await supabase.rpc("add_project_team_member", { p_team_id: teamId, p_email: addr });
    }
  }

  revalidatePath(projectHref(project.project_slug, "/team"));
  revalidatePath(projectHref(project.project_slug, "/me"));
  back(project.project_slug, "ok", "team_created");
}

/** Student joins an existing unlocked team using its 6-character join code. */
export async function joinProjectTeam(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const code = String(f.get("code") ?? "").trim().toUpperCase();
  if (!code || code.length < 4 || code.length > 12) back(project.project_slug, "error", "team_code_not_found");

  const supabase = await createClient();
  const { error } = await supabase.rpc("join_project_team", {
    p_project_id: project.id,
    p_code: code,
  });
  if (error) back(project.project_slug, "error", ruleCode(error));

  revalidatePath(projectHref(project.project_slug, "/team"));
  revalidatePath(projectHref(project.project_slug, "/me"));
  back(project.project_slug, "ok", "team_joined_project");
}

/** Student adds a teammate email to their unlocked team. */
export async function addMyTeamMember(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const teamId = uuid.safeParse(f.get("teamId"));
  const email = normaliseEmail(String(f.get("email") ?? ""));
  if (!teamId.success) back(project.project_slug, "error", "team_not_found");
  if (!email || !isValidEmail(email)) back(project.project_slug, "error", "invalid_email");
  if (hasPlusAlias(email)) back(project.project_slug, "error", "email_alias_not_allowed");

  const supabase = await createClient();
  const { error } = await supabase.rpc("add_project_team_member", {
    p_team_id: teamId.data!,
    p_email: email,
  });
  if (error) back(project.project_slug, "error", ruleCode(error));

  revalidatePath(projectHref(project.project_slug, "/team"));
  back(project.project_slug, "ok", "team_member_added");
}

/** Student removes a member or leaves their unlocked team. */
export async function removeMyTeamMember(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const teamId = uuid.safeParse(f.get("teamId"));
  const memberId = uuid.safeParse(f.get("memberId"));
  if (!teamId.success || !memberId.success) back(project.project_slug, "error", "team_not_found");

  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_project_team_member", {
    p_team_id: teamId.data!,
    p_member_id: memberId.data!,
  });
  if (error) back(project.project_slug, "error", ruleCode(error));

  revalidatePath(projectHref(project.project_slug, "/team"));
  revalidatePath(projectHref(project.project_slug, "/me"));
  back(project.project_slug, "ok", "team_member_removed");
}

/** Student renames their unlocked team. */
export async function renameMyTeam(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const teamId = uuid.safeParse(f.get("teamId"));
  const name = String(f.get("name") ?? "").trim().slice(0, 60);
  if (!teamId.success) back(project.project_slug, "error", "team_not_found");
  if (!name) back(project.project_slug, "error", "invalid_team_name");

  const supabase = await createClient();
  const { error } = await supabase.rpc("rename_project_team", {
    p_team_id: teamId.data!,
    p_name: name,
  });
  if (error) back(project.project_slug, "error", ruleCode(error));

  revalidatePath(projectHref(project.project_slug, "/team"));
  back(project.project_slug, "ok", "team_renamed");
}
