"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type SessionPickerGroup = { label: string; options: { value: string; label: string }[] };

/**
 * Admin → Bookings: which session(s) the list shows. Switches as soon as a session is picked
 * (no Show button), keeping the search and filters and going back to page 1.
 */
export function BookingsSessionPicker({ value, groups }: { value: string; groups: SessionPickerGroup[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const change = (next: string) => {
    const qs = new URLSearchParams(searchParams.toString());
    qs.set("session", next);
    qs.delete("page");
    router.push(`${pathname}?${qs.toString()}#all-bookings`, { scroll: false });
  };

  return (
    <div className="no-print flex min-w-0 items-center gap-2">
      <label className="sr-only" htmlFor="bookings-session">Session</label>
      <select
        id="bookings-session"
        value={value}
        onChange={(e) => change(e.target.value)}
        className="field !min-h-9 !w-auto max-w-full !py-1 text-sm font-semibold"
      >
        {groups
          .filter((g) => g.options.length > 0)
          .map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </optgroup>
          ))}
      </select>
    </div>
  );
}
