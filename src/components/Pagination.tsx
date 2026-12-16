import Link from "next/link";
import type { ReactNode } from "react";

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
 * Shared list footer for every paginated list. Desktop: one row with "Showing 1–10 of 23" on the left, the
 * page buttons centred, and "Show [10] per page" on the right (the common data-table pattern). Phones: the
 * three stack in reading order: count, pages, per page. The per-page control sits here rather than in the
 * top toolbar because people reach for it only after reaching the end of a page.
 * Renders nothing when there is one page and no per-page control.
 */
export function Pagination({
  page,
  totalPages,
  hrefFor,
  label = "Pagination",
  totalItems,
  pageSize,
  perPageControl,
}: {
  page: number;
  totalPages: number;
  hrefFor: (p: number) => string;
  label?: string;
  totalItems?: number;
  pageSize?: number;
  /** Optional <PageSizeSelect>, shown on the right (below the pages on phones). */
  perPageControl?: ReactNode;
}) {
  if (totalPages <= 1 && !perPageControl) return null;
  const items = pageWindow(page, totalPages);
  const start = totalItems && pageSize ? (page - 1) * pageSize + 1 : null;
  const end = totalItems && pageSize ? Math.min(page * pageSize, totalItems) : null;
  const btnBase =
    "inline-flex min-h-10 min-w-10 sm:min-h-9 sm:min-w-9 items-center justify-center rounded-lg border px-2.5 text-sm font-semibold no-underline transition-all duration-150";
  const btnIdle = "border-line-strong bg-surface text-fg hover:border-accent hover:bg-accent-soft hover:text-accent";
  const btnActive = "border-accent bg-accent text-accent-fg shadow-[var(--shadow-xs)]";
  const btnDisabled = "border-line/60 bg-surface-muted text-muted opacity-55 cursor-not-allowed";

  return (
    <nav
      aria-label={label}
      className="no-print grid grid-cols-1 items-center justify-items-center gap-3 border-t border-line pt-4 sm:grid-cols-[1fr_auto_1fr]"
    >
      <p className="muted order-1 text-xs tabular-nums sm:justify-self-start">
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
      {totalPages > 1 && (
        <ul className="order-2 flex flex-wrap items-center justify-center gap-1">
          <li>
            {page > 1 ? (
              <Link href={hrefFor(page - 1)} prefetch={false} aria-label="Previous page" className={`${btnBase} ${btnIdle} gap-1 px-3`}>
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
                <Link href={hrefFor(item)} prefetch={false} aria-label={`Page ${item}`} className={`${btnBase} ${btnIdle} tabular-nums`}>
                  {item}
                </Link>
              )}
            </li>
          ))}
          <li>
            {page < totalPages ? (
              <Link href={hrefFor(page + 1)} prefetch={false} aria-label="Next page" className={`${btnBase} ${btnIdle} gap-1 px-3`}>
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
      )}
      {totalPages <= 1 && <span className="order-2 hidden sm:block" aria-hidden="true" />}
      {perPageControl && <div className="order-3 sm:justify-self-end">{perPageControl}</div>}
    </nav>
  );
}
