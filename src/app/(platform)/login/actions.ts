"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { hasPlusAlias, isAllowedEmail, isValidEmail, normaliseEmail } from "@/lib/domain";
import { scheduleEmailUsage } from "@/lib/email/quota-server";
import { CODE_LIFETIME_MINUTES, cooldownLeft, safeNext } from "@/lib/login";
import { hashKey } from "@/lib/tokens";

const PENDING_COOKIE = "labturns_login_email";
const SENT_COOKIE = "labturns_login_sent";
const NEXT_COOKIE = "labturns_login_next";

const loginCookie = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  maxAge: CODE_LIFETIME_MINUTES * 60,
  path: "/login",
};

const nextCookie = {
  ...loginCookie,
  path: "/",
};

async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

function captchaFrom(formData: FormData): string | undefined {
  const token = formData.get("cf-turnstile-response");
  return typeof token === "string" && token ? token : undefined;
}

/**
 * Asks Supabase to email a sign-in code. Returns an error code, or null on success.
 *
 * Supabase stores a one-time "code verifier" cookie before it even tries to send.
 * If the send is refused (rate limit, captcha), we put the previous verifier back,
 * so the email that is already on its way still works.
 */
async function sendSignInEmail(email: string, captchaToken: string | undefined): Promise<string | null> {
  // 5 emails per address and 30 per network per hour. Keys are hashed.
  const admin = createAdminClient();
  const secret = env.appSecret();
  const [byEmail, byIp] = await Promise.all([
    admin.rpc("rate_limit_hit", { p_key: `email:${hashKey(email, secret)}`, p_limit: 5, p_window_seconds: 3600 }),
    admin.rpc("rate_limit_hit", { p_key: `ip:${hashKey(await clientIp(), secret)}`, p_limit: 30, p_window_seconds: 3600 }),
  ]);
  if (byEmail.data === false || byIp.data === false) return "rate_limited";

  const jar = await cookies();
  const previous = jar.getAll().filter((c) => c.name.endsWith("-code-verifier"));

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: `${env.siteUrl()}/auth/confirm`, captchaToken },
  });
  if (!error) {
    scheduleEmailUsage("auth");
    return null;
  }

  for (const c of previous) {
    jar.set(c.name, c.value, { path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 3600 });
  }
  console.error("login: signInWithOtp failed", error.status, error.code, error.message);
  // A wrong secret in Supabase is a setup problem, not the student's fault.
  if (/invalid-input-secret|missing-input-secret/i.test(error.message)) return "captcha_setup";
  if (/captcha/i.test(error.message)) return "captcha_required";
  if (error.status === 429) {
    scheduleEmailUsage("failed", "Supabase Auth OTP rate limit (429)");
    return "email_limit";
  }
  scheduleEmailUsage("failed", `Supabase Auth OTP error (${error.status ?? "unknown"})`);
  return "unknown";
}

async function inCooldown(email: string): Promise<boolean> {
  const jar = await cookies();
  if (jar.get(PENDING_COOKIE)?.value !== email) return false;
  return cooldownLeft(Number(jar.get(SENT_COOKIE)?.value), Date.now()) > 0;
}

async function rememberSent(email: string) {
  const jar = await cookies();
  jar.set(PENDING_COOKIE, email, loginCookie);
  jar.set(SENT_COOKIE, String(Date.now()), loginCookie);
}

/** Step 1: the user enters their email address. */
export async function requestCode(formData: FormData) {
  const email = normaliseEmail(String(formData.get("email") ?? ""));
  const next = safeNext(formData.get("next"));
  const backWithError = (err: string) =>
    next !== "/" ? `/login?next=${encodeURIComponent(next)}&error=${err}` : `/login?error=${err}`;
  if (!isValidEmail(email)) redirect(backWithError("invalid_email"));
  if (hasPlusAlias(email)) redirect(backWithError("email_alias_not_allowed"));

  // Institutional self-hosted mode (OPEN_SIGNUP=false): gate sign-in globally by active labs' domains.
  if (!env.openSignup()) {
    const admin = createAdminClient();
    const [{ data: projects }, { data: platformAdmins }, { data: staff }, { data: invited }] = await Promise.all([
      admin.from("projects").select("allowed_domains").neq("status", "archived"),
      admin.from("platform_admins").select("email").eq("email", email),
      admin.from("project_staff").select("email").eq("email", email),
      // Invited participants may sign in even when their address is outside every lab's domains.
      admin.from("project_allowlist").select("email").eq("email", email).limit(1),
    ]);
    const domains = [...new Set((projects ?? []).flatMap((p) => p.allowed_domains))];
    const listed = [...(platformAdmins ?? []), ...(staff ?? []), ...(invited ?? [])].map((a) => a.email);
    if (!isAllowedEmail(email, domains, listed)) {
      redirect(backWithError("domain_not_allowed"));
    }
  }
  if (next !== "/") (await cookies()).set(NEXT_COOKIE, next, nextCookie);

  // Same address again within the cooldown: an email is already on its way.
  if (await inCooldown(email)) redirect("/login?step=code&error=wait_cooldown");

  const captchaToken = captchaFrom(formData);
  if (env.turnstileSiteKey() && !captchaToken) {
    console.warn("login: request without human-check token");
    redirect(backWithError("captcha_required"));
  }

  const failure = await sendSignInEmail(email, captchaToken);
  if (failure) redirect(backWithError(failure));

  await rememberSent(email);
  redirect("/login?step=code");
}

/** "Send a new code": same address, only after the cooldown. Stays on the code step. */
export async function resendCode(formData: FormData) {
  const email = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!email) redirect("/login");
  if (await inCooldown(email)) redirect("/login?step=code&error=wait_cooldown");

  const captchaToken = captchaFrom(formData);
  if (env.turnstileSiteKey() && !captchaToken) {
    console.warn("login: resend without human-check token");
    redirect("/login?step=code&error=captcha_required");
  }

  const failure = await sendSignInEmail(email, captchaToken);
  if (failure) redirect(`/login?step=code&error=${failure}`);

  await rememberSent(email);
  redirect("/login?step=code&ok=code_sent");
}

/** Step 2: the student types the 6-digit code from the email. */
export async function verifyCode(formData: FormData) {
  const jar = await cookies();
  const email = jar.get(PENDING_COOKIE)?.value;
  const token = String(formData.get("code") ?? "").replace(/\s/g, "");
  if (!email) redirect("/login?error=invalid_code");
  if (!/^\d{6}$/.test(token)) redirect("/login?step=code&error=invalid_code");

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) redirect("/login?step=code&error=invalid_code");
  const next = safeNext(jar.get(NEXT_COOKIE)?.value);
  jar.delete({ name: PENDING_COOKIE, path: "/login" });
  jar.delete({ name: SENT_COOKIE, path: "/login" });
  jar.delete({ name: NEXT_COOKIE, path: "/" });
  jar.delete({ name: NEXT_COOKIE, path: "/login" });
  redirect(next);
}

/** "Use a different email": forget the pending address, keeping `next` so the student returns to the right lab. */
export async function startOver() {
  const jar = await cookies();
  const next = safeNext(jar.get(NEXT_COOKIE)?.value);
  jar.delete({ name: PENDING_COOKIE, path: "/login" });
  jar.delete({ name: SENT_COOKIE, path: "/login" });
  redirect(next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login");
}
