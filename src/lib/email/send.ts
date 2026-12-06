import "server-only";
import nodemailer from "nodemailer";
import { projectLabel, projectShortName } from "@/lib/brand";
import { env } from "@/lib/env";
import { getPublicSettings } from "@/lib/public";
import { scheduleEmailUsage } from "./quota-server";
import { withProject } from "./templates";

export type Email = { to: string; subject: string; text: string; html: string; replyTo?: string };
export type SendEmailOptions = { skipQuotaTracking?: boolean };

/**
 * Sends one transactional email via Resend (RESEND_API_KEY) or SMTP (SMTP_HOST).
 * Never throws: a failed email must not break a booking. Returns false on failure.
 */
export async function sendEmail(original: Email, opts?: SendEmailOptions): Promise<boolean> {
  const track = (kind: "app" | "failed", detail?: string) => {
    if (!opts?.skipQuotaTracking) scheduleEmailUsage(kind, detail);
  };
  try {
    const s = await getPublicSettings();
    const email = s ? withProject(original, projectShortName(s), projectLabel(s), s.coordinator_email) : original;
    const replyTo = email.replyTo?.trim() || env.emailReplyTo();
    if (process.env.RESEND_API_KEY) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: env.emailFrom(),
          to: [email.to],
          ...(replyTo ? { reply_to: replyTo } : {}),
          subject: email.subject,
          text: email.text,
          html: email.html,
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        console.error("email: resend failed", res.status, body);
        track("failed", `Resend HTTP ${res.status}`);
        return false;
      }
      track("app");
      return true;
    }
    if (process.env.SMTP_HOST) {
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: process.env.SMTP_SECURE === "true",
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
      await transport.sendMail({
        from: env.emailFrom(),
        to: email.to,
        replyTo,
        subject: email.subject,
        text: email.text,
        html: email.html,
      });
      track("app");
      return true;
    }
    console.warn(`email: no provider configured; would send "${email.subject}"`);
    return false;
  } catch (err) {
    console.error("email: send failed", err);
    track("failed", err instanceof Error ? err.message.slice(0, 120) : "SMTP error");
    return false;
  }
}

/** Sends many emails with small concurrency to stay under provider limits. */
export async function sendMany(emails: Email[], concurrency = 3): Promise<number> {
  let sent = 0;
  for (let i = 0; i < emails.length; i += concurrency) {
    const results = await Promise.all(emails.slice(i, i + concurrency).map((e) => sendEmail(e)));
    sent += results.filter(Boolean).length;
  }
  return sent;
}
