"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getUser, requirePlatformAdmin, requireUser } from "@/lib/auth";
import { invalidateProjectCache, invalidateScheduleCache, invalidateUserRoles } from "@/lib/cache";
import { isValidEmail, normaliseEmail } from "@/lib/domain";
import { env } from "@/lib/env";
import { isDemoCode, parseProjectCode, projectHref } from "@/lib/paths";
import { notifyTeammatesOfChange, notifyWaitlistForBooking } from "@/lib/notify";
import { rememberProject } from "@/lib/project";
import { getProjectByFormerSlug, getProjectBySlug } from "@/lib/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { hashKey } from "@/lib/tokens";
import {
  getClientIp,
  getOpenLabMissCount,
  hasServerTurnstile,
  OPEN_LAB_CHALLENGE_THRESHOLD,
  OPEN_LAB_HARD_LIMIT,
  OPEN_LAB_WINDOW_SECONDS,
  turnstileTokenFrom,
  verifyTurnstileToken,
} from "@/lib/turnstile";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "Open a lab": the code (or a pasted link) → that lab's page. Signed-in
 * users also keep it under Your labs. Drafts only open for their admins.
 * Server-side IP miss tracking enables Cloudflare Turnstile (or a cooldown)
 * after 10 failed lookups in 15 minutes to prevent lab-code brute forcing.
 */
export async function openProjectByCode(f: FormData) {
  const raw = String(f.get("code") ?? "").slice(0, 300);
  const trimmed = raw.trim().slice(0, 60);
  const back = (err: string) => redirect(`/?error=${err}&code=${encodeURIComponent(trimmed)}#open-project`);

  if (isDemoCode(raw)) redirect("/demo");

  const ip = await getClientIp();
  const { key: missKey, hits: activeMisses } = await getOpenLabMissCount(ip);
  const admin = createAdminClient();

  if (activeMisses >= OPEN_LAB_HARD_LIMIT) back("open_rate_limited");
  if (activeMisses >= OPEN_LAB_CHALLENGE_THRESHOLD) {
    if (!hasServerTurnstile()) back("open_rate_limited");
    const ok = await verifyTurnstileToken(turnstileTokenFrom(f), ip);
    if (!ok) back("captcha_required");
  }

  const recordMiss = async () => {
    await admin.rpc("rate_limit_hit", {
      p_key: missKey,
      p_limit: OPEN_LAB_HARD_LIMIT,
      p_window_seconds: OPEN_LAB_WINDOW_SECONDS,
    });
    back("project_not_found");
  };

  const code = parseProjectCode(raw);
  if (!code) return recordMiss();
  const project = (await getProjectBySlug(code)) ?? (await getProjectByFormerSlug(code));
  if (!project) return recordMiss();
  const user = await getUser();
  if (project.status === "draft") {
    const supabase = await createClient();
    const { data: isAdmin } = user ? await supabase.rpc("is_project_admin", { p_project_id: project.id }) : { data: false };
    if (!isAdmin) return recordMiss();
  }
  if (user) await rememberProject(project.id, user.id);
  redirect(projectHref(project.project_slug));
}

/** Takes a lab off the user's home page list (bookings are untouched). */
export async function removeMyProject(f: FormData) {
  const user = await requireUser();
  const id = String(f.get("projectId") ?? "");
  if (!uuid.test(id)) redirect("/?error=unknown");
  const supabase = await createClient();
  await supabase.from("project_members").delete().eq("project_id", id).eq("user_id", user.id);
  redirect("/?ok=project_removed#your-labs");
}

/**
 * Permanently deletes a lab with everything in it (sessions, hardware, bookings, staff).
 * Any admin of the lab (or platform admin) can delete a non-default lab after typing its exact code.
 */
export async function deleteProject(f: FormData) {
  await requireUser();
  const id = String(f.get("projectId") ?? "");
  const typed = String(f.get("confirm") ?? "").trim().toLowerCase();
  const returnTo = String(f.get("returnTo") ?? "");
  const back = (err: string): never => redirect(returnTo.startsWith("/") && !returnTo.startsWith("//") ? `${returnTo}?error=${err}#danger-zone` : `/?error=${err}`);

  if (!uuid.test(id)) back("unknown");
  const supabase = await createClient();
  const { data: isAdmin } = await supabase.rpc("is_project_admin", { p_project_id: id });
  if (!isAdmin) back("admin_only");

  const { data: p } = await supabase.from("projects").select("project_slug, previous_project_slugs").eq("id", id).single();
  if (!p || typed !== p.project_slug) return back("confirm_code_mismatch");

  const { error } = await supabase.from("projects").delete().eq("id", id);
  if (error) back("unknown");
  invalidateProjectCache({ id, slugs: [p.project_slug, ...(p.previous_project_slugs ?? [])], includeSchedule: true });
  redirect("/?ok=project_deleted");
}

/** Deletes the signed-in user's account from /account (requires typed email; blocked if sole admin). */
export async function deleteMyPlatformAccount(f: FormData) {
  const user = await requireUser();
  const admin = createAdminClient();
  const email = user.email.toLowerCase();
  const { data: allowed } = await admin.rpc("rate_limit_hit", {
    p_key: `del_account:${hashKey(user.id, env.appSecret())}`,
    p_limit: 5,
    p_window_seconds: 900,
  });
  if (allowed === false) redirect("/account?error=rate_limited#del-account");
  const typed = String(f.get("confirm") ?? "").trim().toLowerCase();
  if (typed !== email) redirect("/account?error=confirm_code_mismatch#del-account");

  const [{ data: myStaff }, { data: allStaff }, { data: activeProjects }, { count: paCount }] = await Promise.all([
    admin.from("project_staff").select("project_id").eq("email", email),
    admin.from("project_staff").select("project_id"),
    admin.from("projects").select("id").neq("status", "archived"),
    user.isPlatformAdmin
      ? admin.from("platform_admins").select("email", { count: "exact", head: true })
      : Promise.resolve({ count: 0 }),
  ]);
  const activeIds = new Set((activeProjects ?? []).map((p) => p.id));
  const counts = new Map<string, number>();
  for (const r of allStaff ?? []) counts.set(r.project_id, (counts.get(r.project_id) ?? 0) + 1);
  const soleAdmin = (myStaff ?? []).some((r) => activeIds.has(r.project_id) && (counts.get(r.project_id) ?? 0) <= 1);
  if (soleAdmin || (user.isPlatformAdmin && (paCount ?? 0) <= 1)) {
    redirect("/account?error=last_admin#del-account");
  }

  const { data: userBookings } = await admin
    .from("bookings")
    .select("id, project_id, booking_members(email)")
    .eq("user_id", user.id)
    .eq("status", "active");
  // Notify affected teammates and waitlists before hard-deleting active bookings.
  for (const b of userBookings ?? []) {
    const memberEmails = ((b.booking_members as unknown as { email: string }[] | null) ?? []).map((m) => m.email);
    await Promise.all([
      notifyWaitlistForBooking(b.id, user.id),
      memberEmails.length > 0 ? notifyTeammatesOfChange(b.id, memberEmails, "cancelled") : Promise.resolve(),
    ]);
  }
  await admin.from("bookings").delete().eq("user_id", user.id);
  await admin.from("booking_members").delete().eq("user_id", user.id);
  await admin.from("booking_members").delete().eq("email", email);
  for (const pid of new Set((userBookings ?? []).map((b) => b.project_id))) {
    invalidateScheduleCache(pid);
  }
  // Remove lab team memberships (by user_id and email) and prune any team left empty.
  const [{ data: tmByUid }, { data: tmByEmail }] = await Promise.all([
    admin.from("project_team_members").select("team_id").eq("user_id", user.id),
    admin.from("project_team_members").select("team_id").eq("email", email),
  ]);
  const touchedTeamIds = [...new Set([...(tmByUid ?? []), ...(tmByEmail ?? [])].map((r) => r.team_id))];
  await admin.from("project_team_members").delete().eq("user_id", user.id);
  await admin.from("project_team_members").delete().eq("email", email);
  for (const tid of touchedTeamIds) {
    const { count } = await admin
      .from("project_team_members")
      .select("id", { count: "exact", head: true })
      .eq("team_id", tid);
    if ((count ?? 0) === 0) {
      await admin.from("project_teams").delete().eq("id", tid);
    }
  }
  await admin.from("waitlist").delete().eq("user_id", user.id);
  await admin.from("walkin_done").delete().eq("user_id", user.id);
  await admin.from("project_members").delete().eq("user_id", user.id);
  // Loans: drop requests and finished loans; keep an active loan anonymised so staff still
  // see that the unit is out and can mark it returned.
  for (const [col, val] of [["user_id", user.id], ["borrower_email", email]] as const) {
    await admin.from("kit_loans").delete().eq(col, val).neq("status", "active");
    await admin
      .from("kit_loans")
      .update({ borrower_email: "deleted account", user_id: null, note: null })
      .eq(col, val)
      .eq("status", "active");
  }
  await admin.from("project_allowlist").delete().eq("email", email);
  // Clear coordinator_email / created_by references so deleted user's email never stays public.
  const { data: coordProjects } = await admin
    .from("projects")
    .select("id, project_slug, previous_project_slugs")
    .ilike("coordinator_email", email);
  if ((coordProjects ?? []).length > 0) {
    await admin.from("projects").update({ coordinator_email: null }).ilike("coordinator_email", email);
    for (const cp of coordProjects ?? []) {
      invalidateProjectCache({ id: cp.id, slugs: [cp.project_slug, ...(cp.previous_project_slugs ?? [])] });
    }
  }
  await admin.from("projects").update({ created_by: null }).ilike("created_by", email);
  const { error: staffErr } = await admin.from("project_staff").delete().eq("email", email);
  if (staffErr) redirect("/account?error=last_admin#del-account");
  if (user.isPlatformAdmin && (paCount ?? 0) > 1) {
    const { error: paErr } = await admin.from("platform_admins").delete().eq("email", email);
    if (paErr) redirect("/account?error=last_admin#del-account");
  }
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) redirect("/account?error=unknown#del-account");
  invalidateUserRoles(email);

  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/?ok=account_deleted");
}

/** Adds a platform admin (database policy: platform admins only). */
export async function addPlatformAdmin(f: FormData) {
  const me = await requirePlatformAdmin();
  const email = normaliseEmail(String(f.get("email") ?? ""));
  if (!isValidEmail(email)) redirect("/account?error=invalid_email#platform-admins");
  const supabase = await createClient();
  const { error } = await supabase.from("platform_admins").insert({ email, added_by: me.email });
  if (!error || error.code === "23505") invalidateUserRoles(email);
  redirect(error && error.code !== "23505" ? "/account?error=unknown#platform-admins" : "/account?ok=saved#platform-admins");
}

/** Removes a platform admin; the database keeps at least one. */
export async function removePlatformAdmin(f: FormData) {
  await requirePlatformAdmin();
  const email = normaliseEmail(String(f.get("email") ?? ""));
  const supabase = await createClient();
  const { error } = await supabase.from("platform_admins").delete().eq("email", email);
  if (!error) invalidateUserRoles(email);
  redirect(error ? "/account?error=last_admin#platform-admins" : "/account?ok=saved#platform-admins");
}

/** Removes a visited/joined lab from the user's personal "Your labs" list (only when they have no active bookings there). */
export async function forgetJoinedLab(f: FormData) {
  const user = await requireUser();
  const projectId = String(f.get("projectId") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) redirect("/account?error=unknown");
  const admin = createAdminClient();
  await admin.from("project_members").delete().eq("project_id", projectId).eq("user_id", user.id);
  revalidatePath("/");
  revalidatePath("/account");
  redirect("/account?ok=lab_removed");
}
