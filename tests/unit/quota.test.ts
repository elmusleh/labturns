import { describe, expect, it } from "vitest";
import { buildWebhookRequest, computeQuotaStatus, detectWebhookKind, nextUtcReset, utcDayString } from "@/lib/quota";

describe("email quota helpers", () => {
  const fixedNow = new Date("2026-12-06T14:45:00.000Z");

  it("computes UTC day and next reset countdown", () => {
    expect(utcDayString(fixedNow)).toBe("2026-12-06");
    const reset = nextUtcReset(fixedNow);
    expect(reset.resetAt.toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(reset.hoursLeft).toBe(9);
    expect(reset.minutesLeft).toBe(15);
    expect(reset.label).toBe("00:00 UTC (in 9h 15m)");
  });

  it("classifies quota states across thresholds", () => {
    expect(computeQuotaStatus({ sent: 50, auth: 29, failed: 0 }, 100, fixedNow)).toMatchObject({
      total: 79,
      percent: 79,
      remaining: 21,
      state: "ok",
    });
    expect(computeQuotaStatus({ sent: 50, auth: 30, failed: 0 }, 100, fixedNow)).toMatchObject({
      total: 80,
      percent: 80,
      remaining: 20,
      state: "warn",
    });
    expect(computeQuotaStatus({ sent: 60, auth: 35, failed: 0 }, 100, fixedNow)).toMatchObject({
      total: 95,
      percent: 95,
      remaining: 5,
      state: "critical",
    });
    expect(computeQuotaStatus({ sent: 60, auth: 40, failed: 0 }, 100, fixedNow)).toMatchObject({
      total: 100,
      percent: 100,
      remaining: 0,
      state: "exceeded",
    });
    expect(computeQuotaStatus({ sent: 10, auth: 5, failed: 1 }, 100, fixedNow).state).toBe("exceeded");
    expect(computeQuotaStatus({ sent: 10, auth: 5, failed: 0 }, null, fixedNow)).toMatchObject({
      total: 15,
      limit: null,
      percent: null,
      remaining: null,
      state: "ok",
    });
  });

  it("formats webhook payloads for Discord, Slack, ntfy, and generic endpoints", () => {
    const discord = buildWebhookRequest("https://discord.com/api/webhooks/1/abc", "Alert", ["Line 1"]);
    expect(JSON.parse(discord.body)).toEqual({ content: "**Alert**\nLine 1" });

    const slack = buildWebhookRequest("https://hooks.slack.com/services/T/B/X", "Alert", ["Line 1"]);
    expect(JSON.parse(slack.body)).toEqual({ text: "*Alert*\nLine 1" });

    const ntfy = buildWebhookRequest("https://ntfy.sh/labturns-ops", "Alert", ["Line 1", "Line 2"], "tk_secret123");
    expect(ntfy.headers.Title).toBe("Alert");
    expect(ntfy.headers.Authorization).toBe("Bearer tk_secret123");
    expect(ntfy.body).toBe("Line 1\nLine 2");

    const generic = buildWebhookRequest("https://ops.example.org/hook", "Alert", ["Line 1"]);
    expect(JSON.parse(generic.body)).toMatchObject({ title: "Alert", lines: ["Line 1"] });
  });

  it("matches webhook hostnames strictly without substring spoofing", () => {
    expect(detectWebhookKind(undefined)).toBe("none");
    expect(detectWebhookKind("https://discord.com/api/webhooks/1/a")).toBe("discord");
    expect(detectWebhookKind("https://canary.discord.com/api/webhooks/1/a")).toBe("discord");
    expect(detectWebhookKind("https://discordapp.com/api/webhooks/1/a")).toBe("discord");
    expect(detectWebhookKind("https://hooks.slack.com/services/T/B/X")).toBe("slack");
    expect(detectWebhookKind("https://ntfy.sh/topic")).toBe("ntfy");
    expect(detectWebhookKind("https://evil-discord.com.attacker.test/hook")).toBe("custom");
    expect(detectWebhookKind("https://hooks.slack.com.attacker.test/hook")).toBe("custom");
  });
});
