import { addDays } from "@/lib/time";

export type RetentionMode = "semester" | "rolling";

export const DEFAULT_ROLLING_RETENTION_DAYS = 30;
/** Days before `delete_after` when staff receive a pre-purge reminder email. */
export const PRE_PURGE_WARNING_DAYS = 14;

/**
 * Upper date bound for generating recurring sessions.
 * - Rolling mode: bounded only by the rolling lookahead horizon.
 * - Semester mode: never generates sessions after `delete_after` so students
 *   can never book a turn that would be silently wiped overnight.
 */
export function effectiveSeriesMaxDate(
  today: string,
  lookaheadDays: number,
  retentionMode: RetentionMode,
  deleteAfter: string | null | undefined,
): string {
  const horizon = addDays(today, lookaheadDays);
  if (retentionMode === "rolling" || !deleteAfter) return horizon;
  return deleteAfter < horizon ? deleteAfter : horizon;
}

/** True when a recurring series in semester mode is bounded by the lab's `delete_after` date. */
export function isSeriesCappedByRetention(
  series: { ends_type: string; ends_on: string | null },
  retentionMode: RetentionMode,
  deleteAfter: string | null | undefined,
): boolean {
  if (retentionMode === "rolling" || !deleteAfter) return false;
  if (series.ends_type === "never") return true;
  if (series.ends_type === "until" && series.ends_on) return series.ends_on > deleteAfter;
  return false;
}

export type RetentionValidationError =
  | "delete_project_before_data"
  | "delete_after_before_sessions"
  | "session_after_delete_date"
  | "recurrence_after_delete_date";

/** Validates Settings retention dates against each other and against existing upcoming sessions. */
export function validateRetentionDates(input: {
  retentionMode: RetentionMode;
  deleteAfter: string;
  deleteProjectAfter: string | null;
  latestUpcomingSessionDay: string | null;
}): RetentionValidationError | null {
  if (input.deleteProjectAfter && input.deleteAfter && input.deleteProjectAfter < input.deleteAfter) {
    return "delete_project_before_data";
  }
  if (input.retentionMode === "semester" && input.latestUpcomingSessionDay && input.deleteAfter < input.latestUpcomingSessionDay) {
    return "delete_after_before_sessions";
  }
  return null;
}

/** Validates a new single session or recurring series against the lab's retention policy. */
export function validateSessionAgainstRetention(input: {
  retentionMode: RetentionMode;
  deleteAfter: string | null | undefined;
  day: string;
  repeatEnabled: boolean;
  endsType?: string;
  endsOn?: string | null;
}): RetentionValidationError | null {
  if (input.retentionMode === "rolling" || !input.deleteAfter) return null;
  if (input.day > input.deleteAfter) return "session_after_delete_date";
  if (input.repeatEnabled && input.endsType === "until" && input.endsOn && input.endsOn > input.deleteAfter) {
    return "recurrence_after_delete_date";
  }
  return null;
}

/** Non-blocking amber warnings surfaced on Admin → Settings for date inconsistencies. */
export function retentionWarnings(input: {
  retentionMode: RetentionMode;
  deleteAfter: string;
  lastRegularDay: string | null;
  submissionDate: string | null;
}): string[] {
  if (input.retentionMode === "rolling") return [];
  const warnings: string[] = [];
  if (input.lastRegularDay && input.lastRegularDay > input.deleteAfter) {
    warnings.push(
      `Last regular lab day (${input.lastRegularDay}) is after the data deletion date (${input.deleteAfter}).`,
    );
  }
  if (input.submissionDate && input.submissionDate > input.deleteAfter) {
    warnings.push(
      `Submission deadline (${input.submissionDate}) is after the data deletion date (${input.deleteAfter}).`,
    );
  }
  return warnings;
}

/** Whole calendar days between two YYYY-MM-DD dates (`target - today`). */
export function daysBetweenYmd(today: string, target: string): number {
  return Math.round((Date.parse(`${target}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/**
 * Determines whether the daily cron should send a pre-purge warning email to lab staff.
 * Fires once per `delete_after` value within `PRE_PURGE_WARNING_DAYS` before purge.
 */
export function shouldSendPrePurgeWarning(input: {
  retentionMode: RetentionMode;
  status: string;
  deleteAfter: string;
  purgeWarningSentFor: string | null;
  today: string;
  warningDays?: number;
}): { due: boolean; daysLeft: number } {
  const warningDays = input.warningDays ?? PRE_PURGE_WARNING_DAYS;
  const daysLeft = daysBetweenYmd(input.today, input.deleteAfter);
  if (input.retentionMode !== "semester") return { due: false, daysLeft };
  if (input.status !== "open" && input.status !== "closed") return { due: false, daysLeft };
  if (daysLeft < 0 || daysLeft > warningDays) return { due: false, daysLeft };
  if (input.purgeWarningSentFor === input.deleteAfter) return { due: false, daysLeft };
  return { due: true, daysLeft };
}
