"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { isAllowedForProject } from "@/lib/domain";
import { projectHref } from "@/lib/paths";
import { requireProject } from "@/lib/project";
import { getLabAccess } from "@/lib/public";
import { createClient } from "@/lib/supabase/server";
import { berlinDay } from "@/lib/time";

const uuid = z.string().uuid();

function go(path: string, kind: "ok" | "error", code: string): never {
  revalidatePath(path);
  redirect(`${path}?${kind}=${encodeURIComponent(code)}`);
}

/** Student requests to borrow a unit (take home) or reserve it in-lab for a thesis/project. */
export async function requestKitLoan(f: FormData) {
  const project = await requireProject();
  const base = projectHref(project.project_slug);
  const back = `${base}/me`;
  const user = await getUser();
  if (!user?.email) redirect(`/login?next=${encodeURIComponent(back)}`);
  if (!project.borrowing_enabled) go(back, "error", "unknown");
  if (project.status !== "open") go(back, "error", "project_closed");
  if (project.access_mode === "invite_only") {
    const access = await getLabAccess(project.id);
    if (!access.staff && !access.invited) go(back, "error", "invite_required");
  } else if (project.access_mode === "domains" && !isAllowedForProject(user.email, project.allowed_domains, user.isAdmin)) {
    go(back, "error", "domain_not_allowed");
  }

  const kitId = uuid.safeParse(f.get("kitId"));
  const kind = f.get("kind") === "take_home" ? "take_home" : "in_lab";
  if (!kitId.success) go(back, "error", "unknown");
  const dueRaw = String(f.get("due_at") ?? "").trim();
  const today = berlinDay(new Date(), project.timezone);
  const dueAt = /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) && dueRaw >= today ? dueRaw : null;
  if (dueRaw && !dueAt) go(back, "error", "loan_due_in_past");
  const location = String(f.get("location") ?? "").trim().slice(0, 80) || null;
  const note = String(f.get("note") ?? "").trim().slice(0, 300) || null;

  const supabase = await createClient();
  const { data: kitRow } = await supabase
    .from("kits")
    .select("id")
    .eq("id", kitId.data!)
    .eq("project_id", project.id)
    .eq("available", true)
    .maybeSingle();
  if (!kitRow) go(back, "error", "kit_unavailable");
  const { error } = await supabase.from("kit_loans").insert({
    project_id: project.id,
    kit_id: kitId.data!,
    user_id: user.id,
    borrower_email: user.email.toLowerCase(),
    kind,
    status: "requested",
    due_at: dueAt,
    location: kind === "in_lab" ? location : null,
    note,
  });
  go(back, error ? "error" : "ok", error ? "unknown" : "loan_requested");
}

/** Student cancels their own pending hardware loan/reservation request. */
export async function cancelKitLoanRequest(f: FormData) {
  const project = await requireProject();
  const base = projectHref(project.project_slug);
  const back = `${base}/me`;
  const user = await getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(back)}`);

  const loanId = uuid.safeParse(f.get("loanId"));
  if (!loanId.success) go(back, "error", "unknown");
  const supabase = await createClient();
  const { error } = await supabase
    .from("kit_loans")
    .delete()
    .eq("id", loanId.data!)
    .eq("project_id", project.id)
    .eq("user_id", user.id)
    .eq("status", "requested");
  go(back, error ? "error" : "ok", error ? "unknown" : "loan_cancelled");
}
