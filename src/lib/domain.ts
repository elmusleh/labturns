/** Normalises an email address and checks its domain against the allow-list. */
export function normaliseEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function emailDomain(email: string): string {
  const at = email.lastIndexOf("@");
  return at === -1 ? "" : email.slice(at + 1).toLowerCase();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_RE.test(email);
}

/** True when the local part (before @) uses a '+' subaddress alias (e.g. alice+1@uni.edu). */
export function hasPlusAlias(email: string): boolean {
  const e = normaliseEmail(email);
  const at = e.lastIndexOf("@");
  return at > 0 && e.slice(0, at).includes("+");
}

export function isAllowedEmail(email: string, allowedDomains: string[], adminEmails: string[] = []): boolean {
  const e = normaliseEmail(email);
  if (!isValidEmail(e)) return false;
  if (adminEmails.map(normaliseEmail).includes(e)) return true;
  return allowedDomains.map((d) => d.toLowerCase()).includes(emailDomain(e));
}

/**
 * Checks whether an email can participate in a specific lab.
 * An empty `allowedDomains` list means the lab is open to any valid email address.
 */
export function isAllowedForProject(email: string, allowedDomains: string[], isAdmin = false): boolean {
  const e = normaliseEmail(email);
  if (!isValidEmail(e)) return false;
  if (isAdmin) return true;
  if (hasPlusAlias(e)) return false;
  if (allowedDomains.length === 0) return true;
  return allowedDomains.map((d) => d.toLowerCase()).includes(emailDomain(e));
}

/** Formats domains as "@a.edu" or "@a.edu or @b.edu" for UI hints. */
export function formatDomainList(domains: string[]): string {
  const clean = domains.map((d) => `@${d.replace(/^@/, "").toLowerCase()}`);
  if (clean.length === 0) return "";
  if (clean.length === 1) return clean[0]!;
  if (clean.length === 2) return `${clean[0]} or ${clean[1]}`;
  return `${clean.slice(0, -1).join(", ")}, or ${clean[clean.length - 1]}`;
}
