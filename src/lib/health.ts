import "server-only";
import { env } from "@/lib/env";

export type HumanCheckStatus = "ok" | "off" | "bad_secret" | "not_enforced" | "unknown";

/**
 * Reads Supabase's answer to a sign-in request carrying a fake human-check token.
 * A correct secret makes Cloudflare reject only the token ("invalid-input-response");
 * a wrong secret is rejected first ("invalid-input-secret").
 */
export function classifyCaptchaAnswer(message: string): Exclude<HumanCheckStatus, "off"> {
  if (/invalid-input-secret|missing-input-secret/i.test(message)) return "bad_secret";
  if (/invalid-input-response|timeout-or-duplicate/i.test(message)) return "ok";
  if (!/captcha/i.test(message)) return "not_enforced";
  return "unknown";
}

/**
 * Health check for sign-in: asks Supabase to send a code with a fake token to an
 * address that can never receive mail (and never becomes an account). No email is sent.
 */
export async function checkHumanCheck(): Promise<{ status: HumanCheckStatus; detail: string }> {
  if (!env.turnstileSiteKey()) return { status: "off", detail: "no site key configured" };
  try {
    const res = await fetch(`${env.supabaseUrl()}/auth/v1/otp`, {
      method: "POST",
      headers: { apikey: env.supabasePublishableKey(), "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "health-check@example.invalid",
        create_user: false,
        gotrue_meta_security: { captcha_token: "health-check-not-a-real-token" },
      }),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as { msg?: string; message?: string; error_code?: string };
    const detail = body.msg ?? body.message ?? body.error_code ?? `HTTP ${res.status}`;
    return { status: classifyCaptchaAnswer(detail), detail };
  } catch (err) {
    return { status: "unknown", detail: String(err) };
  }
}
