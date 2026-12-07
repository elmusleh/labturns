/** Pure helpers for daily email quota calculations, reset countdowns, and webhook payloads. */

export type EmailUsageCounts = {
  sent: number;
  auth: number;
  failed: number;
};

export type QuotaState = "ok" | "warn" | "critical" | "exceeded";

export type QuotaStatus = EmailUsageCounts & {
  total: number;
  limit: number | null;
  percent: number | null;
  remaining: number | null;
  state: QuotaState;
  day: string;
  resetAtIso: string;
  resetLabel: string;
};

/** Returns YYYY-MM-DD in UTC (matches Resend / most SMTP daily quota windows). */
export function utcDayString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Next daily quota reset (00:00 UTC) and human-readable countdown. */
export function nextUtcReset(now: Date = new Date()): {
  resetAt: Date;
  hoursLeft: number;
  minutesLeft: number;
  label: string;
} {
  const resetAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
  const diffMs = Math.max(0, resetAt.getTime() - now.getTime());
  const totalMinutes = Math.ceil(diffMs / 60_000);
  const hoursLeft = Math.floor(totalMinutes / 60);
  const minutesLeft = totalMinutes % 60;
  const countdown = hoursLeft > 0 ? `${hoursLeft}h ${minutesLeft}m` : `${minutesLeft}m`;
  return {
    resetAt,
    hoursLeft,
    minutesLeft,
    label: `00:00 UTC (in ${countdown})`,
  };
}

export function computeQuotaStatus(
  usage: EmailUsageCounts,
  limit: number | null,
  now: Date = new Date(),
): QuotaStatus {
  const sent = Math.max(0, usage.sent);
  const auth = Math.max(0, usage.auth);
  const failed = Math.max(0, usage.failed);
  const total = sent + auth;
  const reset = nextUtcReset(now);

  if (!limit || limit <= 0) {
    return {
      sent,
      auth,
      failed,
      total,
      limit: null,
      percent: null,
      remaining: null,
      state: failed > 0 ? "warn" : "ok",
      day: utcDayString(now),
      resetAtIso: reset.resetAt.toISOString(),
      resetLabel: reset.label,
    };
  }

  const percent = Math.min(999, Math.round((total / limit) * 100));
  const remaining = Math.max(0, limit - total);
  const state: QuotaState =
    failed > 0 || total >= limit
      ? "exceeded"
      : total * 100 >= limit * 95
        ? "critical"
        : total * 100 >= limit * 80
          ? "warn"
          : "ok";

  return {
    sent,
    auth,
    failed,
    total,
    limit,
    percent,
    remaining,
    state,
    day: utcDayString(now),
    resetAtIso: reset.resetAt.toISOString(),
    resetLabel: reset.label,
  };
}

/**
 * Formats an alert payload compatible with Discord, Slack, ntfy, or generic JSON webhooks.
 */
function isHostOrSubdomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export type WebhookKind = "ntfy" | "discord" | "slack" | "custom" | "none";

export function detectWebhookKind(url: string | undefined): WebhookKind {
  if (!url) return "none";
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "ntfy.sh" || host.startsWith("ntfy.")) return "ntfy";
    if (isHostOrSubdomain(host, "discord.com") || isHostOrSubdomain(host, "discordapp.com")) return "discord";
    if (isHostOrSubdomain(host, "hooks.slack.com")) return "slack";
    return "custom";
  } catch {
    return "custom";
  }
}

export function buildWebhookRequest(
  url: string,
  title: string,
  lines: string[],
  bearerToken?: string,
): { headers: Record<string, string>; body: string } {
  const authHeader: Record<string, string> = bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {};
  const plain = `${title}\n${lines.join("\n")}`;
  const kind = detectWebhookKind(url);
  if (kind === "ntfy") {
    return {
      headers: { "Content-Type": "text/plain; charset=utf-8", Title: title, Priority: "high", ...authHeader },
      body: lines.join("\n"),
    };
  }
  if (kind === "discord") {
    return {
      headers: { "Content-Type": "application/json", ...authHeader },
      body: JSON.stringify({ content: `**${title}**\n${lines.join("\n")}` }),
    };
  }
  if (kind === "slack") {
    return {
      headers: { "Content-Type": "application/json", ...authHeader },
      body: JSON.stringify({ text: `*${title}*\n${lines.join("\n")}` }),
    };
  }
  return {
    headers: { "Content-Type": "application/json", ...authHeader },
    body: JSON.stringify({ title, text: plain, content: plain, lines }),
  };
}
