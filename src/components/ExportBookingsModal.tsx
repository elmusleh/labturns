"use client";

import { useId, useRef, useState } from "react";

type Scope = "upcoming" | "all" | "session";
type Format = "xlsx" | "csv";

/**
 * "Download" on Admin → Bookings: one dialog that says what each file contains, instead of two
 * bare Excel / CSV buttons. Pick which sessions and which format, then download.
 */
export function ExportBookingsModal({
  base,
  session,
}: {
  base: string;
  /** The session currently picked on the page, offered as "Only this session". */
  session?: { id: string; label: string };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [scope, setScope] = useState<Scope>(session ? "session" : "upcoming");
  const [format, setFormat] = useState<Format>("xlsx");
  const [includeNames, setIncludeNames] = useState(true);

  const open = () => {
    setScope(session ? "session" : "upcoming");
    setFormat("xlsx");
    setIncludeNames(true);
    dialog.current?.showModal();
  };

  const qs = new URLSearchParams({ format, scope: scope === "session" ? "all" : scope });
  if (scope === "session" && session) qs.set("session", session.id);
  if (!includeNames) qs.set("names", "0");
  const href = `${base}/admin/export?${qs.toString()}`;

  const card = (on: boolean) =>
    `flex cursor-pointer flex-col gap-0.5 rounded-xl border px-4 py-3 text-left transition-colors ${
      on ? "border-accent bg-accent-soft" : "border-line-strong hover:border-accent hover:bg-surface-muted"
    }`;

  const scopes: { value: Scope; label: string; hint: string }[] = [
    ...(session ? [{ value: "session" as const, label: "Only this session", hint: session.label }] : []),
    { value: "upcoming", label: "All upcoming sessions", hint: "Bookings from today on." },
    { value: "all", label: "All sessions, including past", hint: "Everything still stored for this lab." },
  ];
  const formats: { value: Format; label: string; hint: string }[] = [
    {
      value: "xlsx",
      label: "Excel (.xlsx)",
      hint: "A Bookings sheet, a printable sheet per lab day with blank rows for walk-ins, and an anonymous Utilization sheet.",
    },
    { value: "csv", label: "CSV (.csv)", hint: "Just the bookings list, one row per booking. Opens in any spreadsheet or script." },
  ];

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
        </svg>
        Download
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(32rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Download bookings</h2>
              <p className="muted mt-0.5 text-xs">Choose what to include and the file type.</p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-8 !w-8 !px-0 shrink-0">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="label mb-2 text-xs">1. Which sessions?</legend>
              {scopes.map((o) => (
                <label key={o.value} className={card(scope === o.value)}>
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <input type="radio" name={`${uid}-scope`} checked={scope === o.value} onChange={() => setScope(o.value)} />
                    {o.label}
                  </span>
                  <span className="muted pl-6 text-xs">{o.hint}</span>
                </label>
              ))}
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="label mb-2 text-xs">2. Which file?</legend>
              {formats.map((o) => (
                <label key={o.value} className={card(format === o.value)}>
                  <span className="flex items-center gap-2 text-sm font-semibold">
                    <input type="radio" name={`${uid}-format`} checked={format === o.value} onChange={() => setFormat(o.value)} />
                    {o.label}
                  </span>
                  <span className="muted pl-6 text-xs">{o.hint}</span>
                </label>
              ))}
            </fieldset>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface-muted/40 px-3.5 py-2.5 text-sm">
              <input
                type="checkbox"
                checked={includeNames}
                onChange={(e) => setIncludeNames(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">Include readable names (from email)</span>
                <span className="muted text-xs">
                  Formats addresses like <code>first.last@…</code> into Title Case on the fly for faster roll-call. Never stored in the database; ID-style emails stay blank.
                </span>
              </span>
            </label>

            <p className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
              The bookings list includes student emails. Keep the file private and delete it when the lab is over.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <a href={href} className="btn btn-sm" onClick={() => dialog.current?.close()}>
              Download
            </a>
          </div>
        </div>
      </dialog>
    </>
  );
}
