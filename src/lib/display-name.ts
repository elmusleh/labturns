/**
 * Privacy-safe, on-the-fly display name formatter from email addresses.
 *
 * LabTurns NEVER stores personal names in the database. This helper derives a readable
 * Title Case label (e.g. "max.mustermann@uni.de" -> "Max Mustermann") purely at render/export
 * time for staff tables, Excel sheets, and printable table cards, while safely handling
 * international (Asian, Indian, Arabic, German, hyphenated, multi-part) names and refusing
 * to invent names for opaque/numeric matriculation IDs (e.g. "s123456@uni.de" -> "").
 */

const ROLE_LOCAL_PARTS = new Set([
  "admin",
  "administrator",
  "contact",
  "help",
  "info",
  "lab",
  "mail",
  "noreply",
  "no-reply",
  "office",
  "postmaster",
  "root",
  "support",
  "team",
  "test",
  "webmaster",
]);

const LETTERS_ONLY = /^[\p{L}]+$/u;
const LETTERS_WITH_TRAILING_DIGITS = /^([\p{L}]{2,})\d{1,3}$/u;

function titleWord(word: string): string {
  if (!word) return "";
  // Capitalize across hyphens and apostrophes (e.g. "anna-lena" -> "Anna-Lena", "al-mansoor" -> "Al-Mansoor", "o'connor" -> "O'Connor").
  return word
    .split(/([-'])/)
    .map((segment) => {
      if (segment === "-" || segment === "'") return segment;
      if (!segment) return "";
      const lower = segment.toLocaleLowerCase("en");
      return lower.charAt(0).toLocaleUpperCase("en") + lower.slice(1);
    })
    .join("");
}

/**
 * Derives a clean Title Case display name from an email address, or returns ""
 * if the email looks like an opaque ID, matriculation number, or generic role mailbox.
 */
export function deriveDisplayName(email: string | null | undefined): string {
  if (!email) return "";
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0) return "";

  const rawLocal = trimmed.slice(0, at).split("+")[0]?.trim() ?? "";
  if (!rawLocal) return "";

  const lowerLocal = rawLocal.toLowerCase();
  if (ROLE_LOCAL_PARTS.has(lowerLocal)) return "";

  // Split on dots and underscores; preserve internal hyphens/apostrophes inside words.
  const rawTokens = rawLocal.split(/[._]+/).filter(Boolean);
  if (rawTokens.length === 0) return "";

  // Single token containing digits (e.g. "s123456", "u04912", "ab12cd", "123456") is almost always a student ID.
  if (rawTokens.length === 1 && /\d/.test(rawTokens[0]!)) {
    return "";
  }

  // If a single token has hyphens and looks like first-last (e.g. "max-mustermann"), keep hyphenated Title Case
  // unless any segment is numeric/opaque.
  const formatted: string[] = [];
  let hasMultiLetterWord = false;

  for (const token of rawTokens) {
    // Strip trailing disambiguator digits on multi-letter names (e.g. "li2" -> "li", "sharma01" -> "sharma").
    const stripped = token.replace(LETTERS_WITH_TRAILING_DIGITS, "$1");

    // Reject purely numeric or opaque mixed-digit tokens (e.g. "1234", "s12345", "a1b2").
    if (/\d/.test(stripped)) continue;

    // Validate each hyphen/apostrophe sub-part is purely alphabetic letters.
    const subParts = stripped.split(/[-']/).filter(Boolean);
    if (subParts.length === 0 || !subParts.every((p) => LETTERS_ONLY.test(p))) continue;

    if (stripped.length === 1) {
      // Single-letter initial (common in Indian & East Asian university emails like "r.subramanian" or "k.s.prasad").
      formatted.push(`${stripped.toLocaleUpperCase("en")}.`);
    } else {
      hasMultiLetterWord = true;
      formatted.push(titleWord(stripped));
    }
  }

  // Never output initials-only or single 1-2 character fragments without a real word.
  if (!hasMultiLetterWord || formatted.length === 0) return "";
  if (formatted.length === 1 && formatted[0]!.length < 3) return "";

  return formatted.join(" ");
}

/**
 * Formats a list of teammate emails into derived readable names.
 * Falls back to the raw email for any teammate whose address is an opaque ID so nobody disappears.
 */
export function formatEmailListNames(emails: string[]): string {
  return emails
    .map((e) => deriveDisplayName(e) || e.trim())
    .filter(Boolean)
    .join(", ");
}
