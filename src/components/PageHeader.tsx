import type { ReactNode } from "react";

/**
 * Shared page header across /me and Admin pages:
 * - Desktop (`sm:`+): title on the left, action buttons aligned on the right, and a full-width
 *   description row underneath so body text is never squeezed into a narrow left column.
 * - Mobile (`< sm`): natural reading order — Eyebrow + Title → Description → Action buttons.
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  titleId,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  titleId?: string;
}) {
  return (
    <header className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 id={titleId} className="text-3xl font-extrabold">
          {title}
        </h1>
      </div>
      {actions && (
        <div className="no-print order-3 flex flex-wrap items-center gap-2 pt-1 sm:order-2 sm:justify-end sm:pt-0">
          {actions}
        </div>
      )}
      {description && (
        <div className="muted order-2 text-sm sm:order-3 sm:col-span-2 sm:text-base">
          {description}
        </div>
      )}
    </header>
  );
}
