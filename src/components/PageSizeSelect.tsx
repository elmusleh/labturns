"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ADMIN_PAGE_SIZES,
  ADMIN_PREFS_COOKIE,
  parseAdminPrefs,
  serializeAdminPrefs,
  type AdminPageSizeKey,
  type AdminPrefs,
} from "@/lib/admin-prefs";

/** Read the current admin preferences cookie in the browser and merge an update. */
export function writeAdminPrefsCookie(patch: Partial<AdminPrefs>): void {
  if (typeof document === "undefined") return;
  const raw = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${ADMIN_PREFS_COOKIE}=`))
    ?.slice(ADMIN_PREFS_COOKIE.length + 1);
  const next: AdminPrefs = { ...parseAdminPrefs(raw), ...patch };
  document.cookie = `${ADMIN_PREFS_COOKIE}=${serializeAdminPrefs(next)}; path=/; max-age=31536000; SameSite=Lax`;
}

/**
 * Compact "Show [10] per page" selector (shown on the Pagination summary line) that persists the choice in a cookie (SSR-safe)
 * and updates URL search params while resetting pagination to page 1.
 */
export function PageSizeSelect({
  value,
  prefKey,
  options = ADMIN_PAGE_SIZES,
  id = "per-page",
  paramName = "perPage",
  pageParamName = "page",
}: {
  value: number;
  prefKey: AdminPageSizeKey;
  options?: readonly number[];
  id?: string;
  paramName?: string;
  pageParamName?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const onChange = (nextSize: number) => {
    if (!Number.isFinite(nextSize) || nextSize === value) return;
    writeAdminPrefsCookie({ [prefKey]: nextSize });
    const params = new URLSearchParams(searchParams.toString());
    params.set(paramName, String(nextSize));
    params.delete(pageParamName);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="no-print inline-flex items-center gap-1.5 text-xs">
      <label className="muted whitespace-nowrap font-medium" htmlFor={id}>
        Show
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="field !min-h-10 !w-auto !px-2 !py-0.5 text-xs font-semibold tabular-nums sm:!min-h-8"
      >
        {options.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </select>
      <span className="muted whitespace-nowrap font-medium" aria-hidden="true">per page</span>
    </div>
  );
}
