export const ADMIN_PAGE_SIZES = [5, 10, 20, 50] as const;
export const DEFAULT_ADMIN_PAGE_SIZE = 10;
export const ADMIN_PREFS_COOKIE = "lt_admin_prefs";

export type SessionFilter = "upcoming" | "all" | "past";
export type AdminPageSizeKey = "sessionsPerPage" | "seriesPerPage" | "hardwarePerPage" | "bookingsPerPage" | "teamsPerPage";
/** List layouts: Sessions, Hardware, and Teams show "cards" or a "compact" list; Bookings group "slots" or show a flat "table". */
export type AdminView = "cards" | "compact" | "slots" | "table";
export type AdminViewKey = "sessionsView" | "seriesView" | "hardwareView" | "bookingsView" | "teamsView";
const VALID_VIEWS: Record<AdminViewKey, readonly AdminView[]> = {
  sessionsView: ["cards", "compact"],
  seriesView: ["cards", "compact"],
  hardwareView: ["cards", "compact"],
  bookingsView: ["slots", "table"],
  teamsView: ["cards", "compact"],
};

export type AdminPrefs = {
  sessionsFilter?: SessionFilter;
  sessionsPerPage?: number;
  seriesPerPage?: number;
  hardwarePerPage?: number;
  bookingsPerPage?: number;
  teamsPerPage?: number;
  sessionsView?: AdminView;
  seriesView?: AdminView;
  hardwareView?: AdminView;
  bookingsView?: AdminView;
  teamsView?: AdminView;
};

const VALID_FILTERS = new Set<SessionFilter>(["upcoming", "all", "past"]);
const VALID_SIZES = new Set<number>(ADMIN_PAGE_SIZES);

function firstParam(raw: string | string[] | undefined): string | undefined {
  return Array.isArray(raw) ? raw[0] : raw;
}

export function parsePageSize(
  raw: string | string[] | number | null | undefined,
  fallback = DEFAULT_ADMIN_PAGE_SIZE,
): number {
  const value = typeof raw === "number" ? raw : Number(firstParam(raw ?? undefined));
  if (Number.isInteger(value) && VALID_SIZES.has(value)) return value;
  return VALID_SIZES.has(fallback) ? fallback : DEFAULT_ADMIN_PAGE_SIZE;
}

export function parseSessionFilter(
  raw: string | string[] | null | undefined,
  fallback: SessionFilter = "upcoming",
): SessionFilter {
  const value = firstParam(raw ?? undefined) as SessionFilter | undefined;
  return value && VALID_FILTERS.has(value) ? value : fallback;
}

export function parseAdminPrefs(cookieValue: string | undefined): AdminPrefs {
  if (!cookieValue) return {};
  try {
    const parsed = JSON.parse(decodeURIComponent(cookieValue)) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: AdminPrefs = {};
    if (typeof parsed.sessionsFilter === "string" && VALID_FILTERS.has(parsed.sessionsFilter as SessionFilter)) {
      out.sessionsFilter = parsed.sessionsFilter as SessionFilter;
    }
    for (const key of ["sessionsView", "seriesView", "hardwareView", "bookingsView", "teamsView"] as const) {
      const v = parsed[key];
      if (typeof v === "string" && (VALID_VIEWS[key] as readonly string[]).includes(v)) out[key] = v as AdminView;
    }
    for (const key of ["sessionsPerPage", "seriesPerPage", "hardwarePerPage", "bookingsPerPage", "teamsPerPage"] as const) {
      const n = Number(parsed[key]);
      if (Number.isInteger(n) && VALID_SIZES.has(n)) out[key] = n;
    }
    return out;
  } catch {
    return {};
  }
}

/** The saved layout for a list, or its first (default) layout. */
export function adminView(prefs: AdminPrefs, key: AdminViewKey): AdminView {
  return prefs[key] ?? VALID_VIEWS[key][0];
}

/** A multi-value URL filter ("?type=a,b") as a de-duplicated list; unknown values are kept out by `allowed`. */
export function parseMultiParam(raw: string | string[] | undefined, allowed?: readonly string[]): string[] {
  const value = firstParam(raw);
  if (!value) return [];
  const list = [...new Set(value.split(",").map((v) => v.trim()).filter(Boolean))];
  return allowed ? list.filter((v) => allowed.includes(v)) : list;
}

export function serializeAdminPrefs(prefs: AdminPrefs): string {
  return encodeURIComponent(JSON.stringify(prefs));
}

/**
 * Show the Per-page selector only when items exceed the default page size (10),
 * or when the user chose a smaller page size (e.g. 5) that actually splits the list.
 * Once totalItems > 10, keeps the selector visible even if the user picks 20 or 50
 * so they can always switch back.
 */
export function shouldShowPageSize(
  totalItems: number,
  pageSize: number,
  defaultSize = DEFAULT_ADMIN_PAGE_SIZE,
): boolean {
  return totalItems > defaultSize || (pageSize < defaultSize && totalItems > pageSize);
}

export type PaginatedResult<T> = {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
};

export function paginateSlice<T>(
  allItems: T[],
  rawPage: string | string[] | undefined,
  pageSize: number,
): PaginatedResult<T> {
  const totalItems = allItems.length;
  const safeSize = parsePageSize(pageSize);
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const parsed = Number(firstParam(rawPage));
  const page = Number.isInteger(parsed) && parsed >= 1 ? Math.min(parsed, totalPages) : 1;
  const offset = (page - 1) * safeSize;
  const items = allItems.slice(offset, offset + safeSize);
  return {
    items,
    page,
    pageSize: safeSize,
    totalItems,
    totalPages,
    startIndex: totalItems === 0 ? 0 : offset + 1,
    endIndex: offset + items.length,
  };
}
