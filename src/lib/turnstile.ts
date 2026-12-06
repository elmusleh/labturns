import "server-only";
import { headers } from "next/headers";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashKey } from "@/lib/tokens";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const OPEN_LAB_CHALLENGE_THRESHOLD = 10;
export const OPEN_LAB_WINDOW_SECONDS = 900; // 15 minutes
export const OPEN_LAB_HARD_LIMIT = 40;

/** Returns how many failed lab-code lookups this IP currently has in the active 15-minute window. */
export async function getOpenLabMissCount(ip: string): Promise<{ key: string; hits: number }> {
  const key = `open_miss:${hashKey(ip, env.appSecret())}`;
  const admin = createAdminClient();
  const { data } = await admin
    .from("rate_limits")
    .select("hits, window_start")
    .eq("key", key)
    .maybeSingle();
  const hits =
    data && Date.now() - Date.parse(data.window_start) < OPEN_LAB_WINDOW_SECONDS * 1000 ? data.hits : 0;
  return { key, hits };
}

/** Best-effort client IP from reverse-proxy headers (used only as a salted hash key for rate limits and Turnstile). */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

/** True when both the public Turnstile site key and server secret key are configured for Next.js actions. */
export function hasServerTurnstile(): boolean {
  return Boolean(env.turnstileSiteKey() && env.turnstileSecretKey());
}

/** Extracts the hidden Turnstile token submitted by `<HumanCheckButton>`. */
export function turnstileTokenFrom(formData: FormData): string | undefined {
  const token = formData.get("cf-turnstile-response");
  return typeof token === "string" && token.trim() ? token.trim() : undefined;
}

/**
 * Verifies a Cloudflare Turnstile token server-side via Siteverify.
 * Returns true when server-side Turnstile is not configured (so dev/unconfigured instances keep working),
 * or when Cloudflare confirms the token is valid.
 */
export async function verifyTurnstileToken(token: string | undefined, remoteIp?: string): Promise<boolean> {
  const secret = env.turnstileSecretKey();
  if (!env.turnstileSiteKey() || !secret) return true;
  if (!token) return false;

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp && remoteIp !== "unknown") body.set("remoteip", remoteIp);

  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error("turnstile: siteverify HTTP", res.status);
      return false;
    }
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) {
      console.warn("turnstile: verification rejected", data["error-codes"] ?? []);
      return false;
    }
    return true;
  } catch (err) {
    console.error("turnstile: siteverify request failed", err);
    return false;
  }
}
