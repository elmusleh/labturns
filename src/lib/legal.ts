import { localDay } from "@/lib/time";

/**
 * Platform operator and legal-notice details for the independent,
 * non-commercial student volunteer model. Values are read from environment
 * variables (`OPERATOR_*`) so personal contact details stay out of source control.
 */
export function getOperator() {
  return {
    name: process.env.OPERATOR_NAME?.trim() || "LabTurns Operator",
    street: process.env.OPERATOR_STREET?.trim() || "",
    postalCity: process.env.OPERATOR_POSTAL_CITY?.trim() || "",
    country: process.env.OPERATOR_COUNTRY?.trim() || "",
    phone: process.env.OPERATOR_PHONE?.trim() || "",
    fallbackEmail: process.env.OPERATOR_EMAIL?.trim() || "",
    supervisoryAuthorityName:
      process.env.OPERATOR_SUPERVISORY_AUTHORITY_NAME?.trim() || "Bavarian Data Protection Authority (BayLDA)",
    supervisoryAuthorityUrl:
      process.env.OPERATOR_SUPERVISORY_AUTHORITY_URL?.trim() || "https://www.lda.bayern.de",
  };
}

/** Public source repository URL shown in the footer (set GITHUB_REPO_URL to override or empty to hide). */
export function getRepoUrl(): string | null {
  const v = process.env.GITHUB_REPO_URL;
  if (v === undefined) return "https://github.com/elmusleh/labturns";
  const trimmed = v.trim();
  return trimmed ? trimmed : null;
}

/** Bump whenever legal copy or operator details change (shown below the header of Privacy, Terms, and Impressum). */
export const LEGAL_LAST_UPDATED = "16 December 2026";

/** Formats a YYYY-MM-DD retention date cleanly, e.g. "22 January 2027". */
export function formatRetentionDate(ymd: string | null | undefined): string {
  if (!ymd) return "the configured cleanup date";
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Human-readable countdown until a YYYY-MM-DD cleanup date in the lab's timezone. */
export function deletionCountdown(
  ymd: string | null | undefined,
  nowMs: number,
  tz?: string | null,
): { days: number; label: string } | null {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const todayStr = localDay(new Date(nowMs), tz);
  const todayUtc = Date.parse(`${todayStr}T00:00:00Z`);
  const targetUtc = Date.parse(`${ymd}T00:00:00Z`);
  const days = Math.round((targetUtc - todayUtc) / 86_400_000);
  if (days < 0) return { days, label: "scheduled for the next automatic cleanup" };
  if (days === 0) return { days: 0, label: "after today (automatic cleanup runs overnight)" };
  if (days === 1) return { days: 1, label: "in 1 day (tomorrow)" };
  return { days, label: `in ${days} days` };
}
