/**
 * Platform identity. The platform is generic ("LabTurns"); everything course-specific
 * (course name, code, term, institution) is project data from `settings`, edited in
 * Admin → Settings. Never hardcode a course or university name in the UI.
 */
export const PLATFORM_NAME = "LabTurns";
export const PLATFORM_TAGLINE = "Lab session booking for courses and projects";
/** Stable id used in calendar UIDs and the iCalendar PRODID. */
export const PLATFORM_SLUG = "labturns";

type ProjectFields = { course_name?: string | null; course_code?: string | null; term_label?: string | null } | null | undefined;

/** Short project name for tight spaces: the course code, else the course name. */
export function projectShortName(s: ProjectFields): string {
  return s?.course_code?.trim() || s?.course_name?.trim() || "Lab";
}

/** "MRO-M-1 · Fall 2026/2027" — short name plus term when set. */
export function projectLabel(s: ProjectFields): string {
  const term = s?.term_label?.trim();
  return term ? `${projectShortName(s)} · ${term}` : projectShortName(s);
}
