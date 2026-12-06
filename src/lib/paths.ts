/**
 * Project URLs. Every project page lives under one path segment, the project
 * code: /mro-m-1-f26, /mro-m-1-f26/book, /mro-m-1-f26/admin/settings.
 * Platform pages (sign-in, auth callbacks, signed email links, cron) stay at
 * the top level. Pure functions: safe in client components and tests.
 */

/** Top-level names the platform uses or may use; a project code can never be one of them. Keep in sync with the DB check. */
export const RESERVED_SLUGS = [
  "account", "admin", "api", "app", "auth", "book", "claim", "contact", "demo", "guide", "help", "impressum", "login", "logout",
  "me", "new", "now", "privacy", "project", "projects", "sandbox", "schedule", "settings", "signout",
  "static", "terms", "www", "favicon.ico", "robots.txt", "sitemap.xml",
] as const;

/** First path segments that used to be project pages before project URLs; they redirect to the current project. */
export const LEGACY_PROJECT_PATHS = ["admin", "book", "contact", "guide", "help", "me", "now", "privacy", "schedule", "terms"] as const;

/** Fallback when the settings row can't be read (fresh DB); matches the migration's first value. */
export const DEFAULT_PROJECT_SLUG = "mro-m-1-f26";

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function isValidProjectSlug(s: string): boolean {
  return s.length >= 3 && s.length <= 40 && SLUG_RE.test(s) && !(RESERVED_SLUGS as readonly string[]).includes(s);
}

/** "/mro-m-1-f26" + "/book" → "/mro-m-1-f26/book"; "/" → the project home. */
export function projectHref(slug: string, path = "/"): string {
  const base = `/${slug}`;
  if (path === "/" || path === "") return base;
  return path.startsWith("/") || path.startsWith("?") || path.startsWith("#") ? `${base}${path}` : `${base}/${path}`;
}

/** Suggests a code from the short code and the term: ("MRO-M-1", "Fall 2026/2027") → "mro-m-1-f26". */
export function suggestProjectSlug(code: string, term: string): string {
  const base = code.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const m = term.match(/([A-Za-z])[A-Za-z]*\s*(?:\d{2})?(\d{2})\b/);
  const termPart = m ? `${m[1].toLowerCase()}${m[2]}` : "";
  return [base, termPart].filter(Boolean).join("-").slice(0, 40);
}

/** The path inside the project: ("/mro-m-1-f26/book/time", "mro-m-1-f26") → "/book/time". */
export function pathInProject(pathname: string, slug: string): string {
  const base = `/${slug}`;
  if (pathname === base) return "/";
  return pathname.startsWith(`${base}/`) ? pathname.slice(base.length) : pathname;
}

/** Top-level segments that are platform pages, never a project code; the proxy leaves them alone. */
export const PLATFORM_PATHS = ["account", "api", "auth", "claim", "demo", "impressum", "login", "new", "r"] as const;

const LEGACY = new Set<string>(LEGACY_PROJECT_PATHS);
const PLATFORM = new Set<string>(PLATFORM_PATHS);

function firstSegment(pathname: string): string {
  return pathname.split("/")[1] ?? "";
}

/** Cheap pre-check (no database): could this path need a project redirect? */
export function mayNeedProjectRedirect(pathname: string): boolean {
  const first = firstSegment(pathname);
  return first !== "" && !PLATFORM.has(first);
}

export type ProjectCodes = { slug: string; previous: readonly string[] };

/**
 * Where an old or misspelt project URL should go, with the rest of the path kept;
 * null when the path is fine as it is (or is simply unknown, which the layout 404s):
 *   /book/time            → /<default code>/book/time   (paths from before project URLs)
 *   /help                 → /<default code>/guide
 *   /MRO-M-1-F26/me       → /mro-m-1-f26/me             (letter case)
 *   /<former code>/guide  → /<its current code>/guide   (after an admin renamed it)
 * Query and hash are not part of `pathname`; the caller keeps them.
 */
export function projectRedirectTarget(pathname: string, projects: readonly ProjectCodes[], defaultSlug: string | null): string | null {
  if (!mayNeedProjectRedirect(pathname)) return null;
  const first = firstSegment(pathname);
  if (projects.some((p) => p.slug === first)) return null;
  let slug: string;
  let rest: string;
  if (LEGACY.has(first)) {
    if (!defaultSlug) return null;
    slug = defaultSlug;
    rest = first === "help" ? "/guide" : pathname;
  } else {
    let lower: string;
    try {
      lower = decodeURIComponent(first).toLowerCase();
    } catch {
      return null; // malformed escape like %E0: not a project code
    }
    const match = projects.find((p) => p.slug === lower) ?? projects.find((p) => p.previous.includes(lower));
    if (!match) return null;
    slug = match.slug;
    rest = pathname.slice(first.length + 1);
  }
  return `/${slug}${rest === "/" ? "" : rest}`;
}

/** The project code a path is for (its first segment), or null for platform pages and the home page. */
export function projectSegment(pathname: string): string | null {
  if (!mayNeedProjectRedirect(pathname)) return null;
  const first = firstSegment(pathname);
  return SLUG_RE.test(first) ? first : null;
}

/** Normalises a typed or pasted code/URL into its first lowercase hyphenated segment (without checking reserved words). */
function normalizeCodeSegment(input: string): string {
  let s = input.trim();
  if (!s) return "";
  if (s.includes("/")) {
    let path = s;
    try {
      // "labturns.com/code" (a link without https://) starts with a host; "/code/…" is just a path.
      const withHost = s.includes("://") ? s : /^[^/\s]+\.[^/\s]+\//.test(s) ? `https://${s}` : `https://x/${s.replace(/^\/+/, "")}`;
      path = new URL(withHost).pathname;
    } catch {
      return "";
    }
    s = path.split("/").filter(Boolean)[0] ?? "";
  }
  return s.toLowerCase().replace(/[\s_.]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

/** True when the user typed or pasted the built-in sandbox code ("demo", "sandbox", "/demo", "https://…/demo"). */
export function isDemoCode(input: string): boolean {
  const seg = normalizeCodeSegment(input);
  return seg === "demo" || seg === "sandbox";
}

/**
 * What a student typed or pasted into "Open your project" → a project code, or null:
 *   "rob-101-f26", " ROB 101 F26 ", "rob_101_f26"               → "rob-101-f26"
 *   "https://labturns.com/rob-101-f26/book?x=1", "/rob-101-f26" → "rob-101-f26"
 */
export function parseProjectCode(input: string): string | null {
  const s = normalizeCodeSegment(input);
  return isValidProjectSlug(s) ? s : null;
}
