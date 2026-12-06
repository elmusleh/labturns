import Link from "next/link";

/**
 * Computes a compact page sequence with ellipsis for any page count (2 to 1000+):
 * e.g. current=1, total=20  -> [1, 2, 3, "…", 20]
 *      current=10, total=20 -> [1, "…", 9, 10, 11, "…", 20]
 *      current=19, total=20 -> [1, "…", 18, 19, 20]
 */
export function pageWindow(current: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "…")[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) pages.push("…");
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < total - 1) pages.push("…");
  pages.push(total);
  return pages;
}

/**
 * Compact, accessible pagination bar with Previous/Next arrows and truncated page numbers.
 * Renders nothing when totalPages <= 1.
 */
export function Pagination({
  page,
  totalPages,
  hrefFor,
  label = "Pagination",
  totalItems,
  pageSize,
}: {
  page: number;
  totalPages: number;
  hrefFor: (p: number) => string;
  label?: string;
  totalItems?: number;
  pageSize?: number;
}) {
  if (totalPages <= 1) return null;
  const items = pageWindow(page, totalPages);
  const start = totalItems && pageSize ? (page - 1) * pageSize + 1 : null;
  const end = totalItems && pageSize ? Math.min(page * pageSize, totalItems) : null;
  const btnBase =
    "inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border px-2.5 text-sm font-semibold no-underline transition-all duration-150";
  const btnIdle = "border-line bg-surface text-fg hover:border-accent hover:bg-accent-soft hover:text-accent";
  const btnActive = "border-accent bg-accent text-accent-fg shadow-[var(--shadow-xs)]";
  const btnDisabled = "border-line/60 bg-surface-muted text-muted opacity-55 cursor-not-allowed";

  return (
    <nav aria-label={label} className="no-print flex flex-wrap items-center justify-between gap-3 pt-2">
      <p className="muted text-xs tabular-nums">
        {start !== null && end !== null && totalItems !== undefined ? (
          <>
            Showing <b className="text-fg">{start}–{end}</b> of <b className="text-fg">{totalItems}</b>
          </>
        ) : (
          <>
            Page <b className="text-fg">{page}</b> of <b className="text-fg">{totalPages}</b>
          </>
        )}
      </p>
      <ul className="flex flex-wrap items-center gap-1">
        <li>
          {page > 1 ? (
            <Link href={hrefFor(page - 1)} aria-label="Previous page" className={`${btnBase} ${btnIdle} gap-1 px-3`}>
              <span aria-hidden="true">←</span>
              <span className="hidden sm:inline">Prev</span>
            </Link>
          ) : (
            <span aria-disabled="true" className={`${btnBase} ${btnDisabled} gap-1 px-3`}>
              <span aria-hidden="true">←</span>
              <span className="hidden sm:inline">Prev</span>
            </span>
          )}
        </li>
        {items.map((item, idx) => (
          <li key={item === "…" ? `ellipsis-${idx}` : item}>
            {item === "…" ? (
              <span aria-hidden="true" className="muted inline-flex min-h-9 min-w-7 items-center justify-center text-sm select-none">
                …
              </span>
            ) : item === page ? (
              <span aria-current="page" className={`${btnBase} ${btnActive} tabular-nums`}>
                {item}
              </span>
            ) : (
              <Link href={hrefFor(item)} className={`${btnBase} ${btnIdle} tabular-nums`}>
                {item}
              </Link>
            )}
          </li>
        ))}
        <li>
          {page < totalPages ? (
            <Link href={hrefFor(page + 1)} aria-label="Next page" className={`${btnBase} ${btnIdle} gap-1 px-3`}>
              <span className="hidden sm:inline">Next</span>
              <span aria-hidden="true">→</span>
            </Link>
          ) : (
            <span aria-disabled="true" className={`${btnBase} ${btnDisabled} gap-1 px-3`}>
              <span className="hidden sm:inline">Next</span>
              <span aria-hidden="true">→</span>
            </span>
          )}
        </li>
      </ul>
    </nav>
  );
}
