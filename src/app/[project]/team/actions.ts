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

/** Student creates a new auto-numbered lab team (Team 1, Team 2, …) and optionally adds validated teammates. */
export async function createMyTeam(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const openToJoin = f.get("open_to_join") === "yes";
  const rawMembers = String(f.get("members") ?? "").trim();

  const supabase = await createClient();
  const { data: teamId, error } = await supabase.rpc("create_my_team", {
    p_project_id: project.id,
    p_name: undefined,
    p_open_to_join: openToJoin,
  });
  if (error || !teamId) back(project.project_slug, "error", ruleCode(error));

  let skipped = 0;
  if (rawMembers) {
    const { valid } = extractEmails(rawMembers);
    for (const addr of valid) {
      const { error: addErr } = await supabase.rpc("add_project_team_member", { p_team_id: teamId, p_email: addr });
      if (addErr) skipped++;
    }
  }

  revalidatePath(projectHref(project.project_slug, "/team"));
  revalidatePath(projectHref(project.project_slug, "/me"));
  back(project.project_slug, "ok", skipped > 0 ? "team_created_some_skipped" : "team_created");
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

/** Student joins an open, unlocked team directly from the anonymous open-teams directory. */
export async function joinOpenProjectTeam(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const teamId = uuid.safeParse(f.get("teamId"));
  if (!teamId.success) back(project.project_slug, "error", "team_not_open");

  const supabase = await createClient();
  const { error } = await supabase.rpc("join_open_project_team", {
    p_project_id: project.id,
    p_team_id: teamId.data!,
  });
  if (error) back(project.project_slug, "error", ruleCode(error));

  revalidatePath(projectHref(project.project_slug, "/team"));
  revalidatePath(projectHref(project.project_slug, "/me"));
  back(project.project_slug, "ok", "team_joined_project");
}

/** Student toggles whether their unlocked team appears in the anonymous open-teams directory. */
export async function toggleMyTeamOpen(f: FormData) {
  await requireUser();
  const project = await requireProject();
  const teamId = uuid.safeParse(f.get("teamId"));
  if (!teamId.success) back(project.project_slug, "error", "team_not_found");
  const open = f.get("open") === "yes";

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_project_team_open", {
    p_team_id: teamId.data!,
    p_open: open,
  });
  if (error) back(project.project_slug, "error", ruleCode(error));

  revalidatePath(projectHref(project.project_slug, "/team"));
  back(project.project_slug, "ok", open ? "team_open_on" : "team_open_off");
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
    p_delete_if_empty: true,
  });
  if (error) back(project.project_slug, "error", ruleCode(error));

  revalidatePath(projectHref(project.project_slug, "/team"));
  revalidatePath(projectHref(project.project_slug, "/me"));
  back(project.project_slug, "ok", "team_member_removed");
}
