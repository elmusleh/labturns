import { NextResponse } from "next/server";
import { z } from "zod";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashKey } from "@/lib/tokens";
import { getClientIp } from "@/lib/turnstile";

const payloadSchema = z.object({
  path: z.string().max(200).default("/"),
  digest: z.string().max(120).optional(),
  message: z.string().max(300).optional(),
});

/**
 * Receives privacy-safe client error boundary reports (no user emails or cookies),
 * logs structured JSON for Vercel Runtime Logs, and optionally forwards a rate-limited
 * alert to ERROR_WEBHOOK_URL (e.g. Discord/Slack/ntfy webhook).
 */
export async function POST(req: Request) {
  // Reject cross-origin reports in production so third-party pages can't spam logs/webhooks.
  const origin = req.headers.get("origin");
  if (process.env.NODE_ENV === "production" && origin) {
    try {
      if (origin !== new URL(env.siteUrl()).origin) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ ok: false }, { status: 403 });
    }
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const parsed = payloadSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ ok: false }, { status: 400 });

  const ip = await getClientIp();
  const admin = createAdminClient();
  const { data: allowed } = await admin.rpc("rate_limit_hit", {
    p_key: `err_report:${hashKey(ip || "anon", env.appSecret())}`,
    p_limit: 10,
    p_window_seconds: 300,
  });
  if (allowed === false) return NextResponse.json({ ok: true }, { status: 202 });

  const { path, digest, message } = parsed.data;
  console.error("[client-error]", JSON.stringify({ path, digest: digest ?? null, message: message ?? null }));

  const webhook = process.env.ERROR_WEBHOOK_URL?.trim();
  if (webhook && /^https:\/\//i.test(webhook)) {
    const text = `LabTurns error on ${path}${digest ? ` (digest: ${digest})` : ""}${message ? `: ${message}` : ""}`;
    try {
      await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, content: text, path, digest, message }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Never fail the error-reporting endpoint itself.
    }
  }

  return NextResponse.json({ ok: true });
}
