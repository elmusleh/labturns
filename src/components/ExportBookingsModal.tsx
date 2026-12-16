"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import {
  defaultExportColumns,
  defaultTeamMode,
  EXPORT_COLUMNS,
  type ExportColumnKey,
  type TeamMode,
} from "@/lib/export-columns";

export type ExportSessionOption = {
  id: string;
  label: string;
  upcoming: boolean;
};

export type ExportHardwareOption = {
  id: string;
  name: string;
};

type OutputKind = "sheet" | "cards" | "xlsx" | "csv" | "bcc";
type Scope = "session" | "upcoming" | "all";

type RecipientState = {
  loading: boolean;
  count: number;
  emails: string[];
  subjectHint: string;
  error: boolean;
};

/**
 * Unified "Export & print" hub on Admin → Bookings:
 * Combines Paperless Lab-day sheet (Phone + A4 print), Printable Table Cards (A4),
 * Excel (.xlsx), CSV (.csv), and Zero-quota BCC student email helper in one dialog.
 */
export function ExportBookingsModal({
  base,
  sessions,
  hardware = [],
  defaultSessionId,
  hasTeamUnitHardware = false,
}: {
  base: string;
  /** All non-cancelled sessions for this lab (chronological). */
  sessions: ExportSessionOption[];
  /** Hardware groups for filtering BCC recipients. */
  hardware?: ExportHardwareOption[];
  /** Currently filtered session on Bookings, or next upcoming session. */
  defaultSessionId?: string;
  /** True when any hardware is booked per team: Team then defaults to its own column in Excel/CSV. */
  hasTeamUnitHardware?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;

  const fallbackSessionId = useMemo(() => {
    if (defaultSessionId && sessions.some((s) => s.id === defaultSessionId)) return defaultSessionId;
    return sessions.find((s) => s.upcoming)?.id ?? sessions[sessions.length - 1]?.id ?? "";
  }, [defaultSessionId, sessions]);

  const [isOpen, setIsOpen] = useState(false);
  const [output, setOutput] = useState<OutputKind>("sheet");
  const [scope, setScope] = useState<Scope>("session");
  const [pickedSessionId, setPickedSessionId] = useState<string>(fallbackSessionId);
  const [pickedHardwareId, setPickedHardwareId] = useState<string>("");
  const [includeNames, setIncludeNames] = useState(true);
  const [columns, setColumns] = useState<ExportColumnKey[]>(defaultExportColumns(hasTeamUnitHardware));
  const [teamMode, setTeamMode] = useState<TeamMode>(defaultTeamMode(hasTeamUnitHardware));
  const [copiedBcc, setCopiedBcc] = useState(false);
  const [recipients, setRecipients] = useState<RecipientState>({
    loading: false,
    count: 0,
    emails: [],
    subjectHint: "",
    error: false,
  });

  const isVisual = output === "sheet" || output === "cards";
  const isBcc = output === "bcc";
  const hasSessions = sessions.length > 0;
  const activeSessionId = sessions.some((s) => s.id === pickedSessionId) ? pickedSessionId : fallbackSessionId;

  const open = () => {
    setOutput("sheet");
    setScope("session");
    setPickedSessionId(fallbackSessionId);
    setPickedHardwareId("");
    setIncludeNames(true);
    setColumns(defaultExportColumns(hasTeamUnitHardware));
    setTeamMode(defaultTeamMode(hasTeamUnitHardware));
    setCopiedBcc(false);
    setIsOpen(true);
    dialog.current?.showModal();
  };

  const close = () => {
    setIsOpen(false);
    dialog.current?.close();
  };

  // Load deduplicated student emails on demand when the admin chooses "Email students (BCC)".
  useEffect(() => {
    if (!isOpen || !isBcc) return;
    const ctrl = new AbortController();
    const qs = new URLSearchParams({ scope: scope === "session" ? "all" : scope });
    if (scope === "session" && activeSessionId) qs.set("session", activeSessionId);
    if (pickedHardwareId) qs.set("hardware", pickedHardwareId);

    const load = async () => {
      setRecipients((prev) => ({ ...prev, loading: true, error: false }));
      setCopiedBcc(false);
      try {
        const res = await fetch(`${base}/admin/recipients?${qs.toString()}`, {
          credentials: "same-origin",
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error("failed");
        const data = (await res.json()) as { count?: number; emails?: string[]; subjectHint?: string };
        setRecipients({
          loading: false,
          count: data.count ?? 0,
          emails: Array.isArray(data.emails) ? data.emails : [],
          subjectHint: data.subjectHint ?? "Lab update",
          error: false,
        });
      } catch {
        if (ctrl.signal.aborted) return;
        setRecipients({ loading: false, count: 0, emails: [], subjectHint: "", error: true });
      }
    };
    void load();
    return () => ctrl.abort();
  }, [isOpen, isBcc, base, scope, activeSessionId, pickedHardwareId]);

  const exportHref = useMemo(() => {
    const format = output === "csv" ? "csv" : "xlsx";
    const qs = new URLSearchParams({ format, scope: scope === "session" ? "all" : scope });
    if (scope === "session" && activeSessionId) qs.set("session", activeSessionId);
    if (!includeNames) qs.set("names", "0");
    qs.set("cols", EXPORT_COLUMNS.filter((c) => columns.includes(c.key)).map((c) => c.key).join(","));
    qs.set("team", teamMode);
    return `${base}/admin/export?${qs.toString()}`;
  }, [base, output, scope, activeSessionId, includeNames, columns, teamMode]);

  const visualHref = useMemo(() => {
    const qs = new URLSearchParams();
    if (activeSessionId) qs.set("session", activeSessionId);
    qs.set("view", output === "sheet" ? "sheet" : "flat");
    return `${base}/admin/cards?${qs.toString()}`;
  }, [base, activeSessionId, output]);

  const bccString = recipients.emails.join(", ");
  const mailtoHref = useMemo(() => {
    if (recipients.emails.length === 0) return null;
    const href = `mailto:?bcc=${encodeURIComponent(recipients.emails.join(","))}&subject=${encodeURIComponent(recipients.subjectHint)}`;
    return href.length <= 1850 ? href : null;
  }, [recipients.emails, recipients.subjectHint]);

  const copyBcc = async () => {
    if (!bccString) return;
    try {
      await navigator.clipboard.writeText(bccString);
      setCopiedBcc(true);
      window.setTimeout(() => setCopiedBcc(false), 2500);
    } catch {
      // Clipboard blocked; textarea remains selectable below.
    }
  };

  const cardCls = (on: boolean) =>
    `flex cursor-pointer flex-col gap-0.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
      on ? "border-accent bg-accent-soft" : "border-line-strong hover:border-accent hover:bg-surface-muted"
    }`;

  const segBtn = (active: boolean) =>
    `min-h-10 sm:min-h-8 flex-1 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  const outputs: { value: OutputKind; label: string; badge?: string; hint: string; wide?: boolean }[] = [
    {
      value: "sheet",
      label: "Lab-day sheet",
      badge: "Phone & Print",
      hint: "Paperless mobile view with instant search + clean 1-page A4 lab-day sheet.",
    },
    {
      value: "cards",
      label: "Table cards",
      badge: "A4 Print",
      hint: "Cut-out (2×2) or foldable tent signs with Group A, B, C… for benches.",
    },
    {
      value: "xlsx",
      label: "Excel (.xlsx)",
      hint: "Bookings list, printable day sheets with walk-in rows, and Utilization.",
    },
    {
      value: "csv",
      label: "CSV (.csv)",
      hint: "Flat list (one row per booking) for spreadsheets or custom scripts.",
    },
    {
      value: "bcc",
      label: "Email students (BCC)",
      badge: "Zero quota",
      hint: "Copy deduplicated student emails (bookers + teammates) or open your own email app with BCC filled — never exposes addresses to others.",
      wide: true,
    },
  ];

  const upcomingSessions = sessions.filter((s) => s.upcoming);
  const pastSessions = sessions.filter((s) => !s.upcoming);

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="print" className="h-3.5 w-3.5" />
        Export &amp; print
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClose={() => setIsOpen(false)}
        onClick={(e) => {
          if (e.target === dialog.current) close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(38rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Export &amp; print</h2>
              <p className="muted mt-0.5 text-xs">
                Run a session on your phone, print A4 cards, download Excel/CSV, or email booked students privately via BCC.
              </p>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            {/* Step 1: Output type */}
            <fieldset className="flex flex-col gap-2">
              <legend className="label mb-1.5 text-xs">1. What do you need?</legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {outputs.map((o) => (
                  <label key={o.value} className={`${cardCls(output === o.value)} ${o.wide ? "sm:col-span-2" : ""}`}>
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                      <input
                        type="radio"
                        name={`${uid}-output`}
                        checked={output === o.value}
                        onChange={() => {
                          setOutput(o.value);
                          if ((o.value === "sheet" || o.value === "cards") && scope !== "session") {
                            setScope("session");
                          }
                        }}
                      />
                      <span>{o.label}</span>
                      {o.badge && (
                        <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                          {o.badge}
                        </span>
                      )}
                    </span>
                    <span className="muted pl-5 text-xs leading-snug">{o.hint}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {/* Step 2: Session scope */}
            <div className="flex flex-col gap-2.5 border-t border-line pt-4">
              <span className="label !mb-0 text-xs">
                {isVisual ? "2. Pick a session" : "2. Which sessions?"}
              </span>

              {!isVisual && (
                <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Session scope">
                  <button
                    type="button"
                    aria-pressed={scope === "session"}
                    disabled={!hasSessions}
                    onClick={() => setScope("session")}
                    className={segBtn(scope === "session")}
                  >
                    One session
                  </button>
                  <button
                    type="button"
                    aria-pressed={scope === "upcoming"}
                    onClick={() => setScope("upcoming")}
                    className={segBtn(scope === "upcoming")}
                  >
                    All upcoming
                  </button>
                  <button
                    type="button"
                    aria-pressed={scope === "all"}
                    onClick={() => setScope("all")}
                    className={segBtn(scope === "all")}
                  >
                    All (incl. past)
                  </button>
                </div>
              )}

              {(isVisual || scope === "session") && (
                hasSessions ? (
                  <div className="flex flex-col gap-1">
                    <label className="sr-only" htmlFor={`${uid}-session`}>Select session</label>
                    <select
                      id={`${uid}-session`}
                      value={activeSessionId}
                      onChange={(e) => setPickedSessionId(e.target.value)}
                      className="field !min-h-10 !py-1.5 text-sm"
                    >
                      {upcomingSessions.length > 0 && (
                        <optgroup label="Upcoming sessions">
                          {upcomingSessions.map((s) => (
                            <option key={s.id} value={s.id}>{s.label}</option>
                          ))}
                        </optgroup>
                      )}
                      {pastSessions.length > 0 && (
                        <optgroup label="Past sessions">
                          {pastSessions.map((s) => (
                            <option key={s.id} value={s.id}>{s.label}</option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>
                ) : (
                  <p className="muted rounded-xl border border-dashed border-line px-3.5 py-2.5 text-xs">
                    No active sessions yet. Create one in <b>Sessions</b> first.
                  </p>
                )
              )}

              {isBcc && hardware.length > 1 && (
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-hw`}>Filter by hardware (optional)</label>
                  <select
                    id={`${uid}-hw`}
                    value={pickedHardwareId}
                    onChange={(e) => setPickedHardwareId(e.target.value)}
                    className="field !min-h-10 !py-1.5 text-sm"
                  >
                    <option value="">All hardware</option>
                    {hardware.map((h) => (
                      <option key={h.id} value={h.id}>{h.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Step 3: BCC preview OR Spreadsheet options */}
            {isBcc ? (
              <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface-muted/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-fg">
                    {recipients.loading
                      ? "Loading recipients…"
                      : recipients.error
                        ? "Could not load recipients"
                        : `${recipients.count} unique ${recipients.count === 1 ? "student" : "students"} (bookers + teammates)`}
                  </span>
                  {recipients.count > 0 && (
                    <span className="muted text-[11px]">Paste into your email app&apos;s BCC field</span>
                  )}
                </div>

                {!recipients.loading && recipients.count > 0 && (
                  <textarea
                    readOnly
                    rows={3}
                    value={bccString}
                    aria-label="BCC student email addresses"
                    onFocus={(e) => e.currentTarget.select()}
                    className="field !min-h-[4.5rem] !py-1.5 font-mono text-xs"
                  />
                )}
                {!recipients.loading && recipients.count === 0 && !recipients.error && (
                  <p className="muted text-xs">No active student bookings match this selection.</p>
                )}
                {!recipients.loading && recipients.count > 0 && !mailtoHref && (
                  <p className="muted text-[11px]">
                    Large list ({recipients.count} recipients) — use <b>Copy BCC emails</b> below and paste into your email client&apos;s BCC box.
                  </p>
                )}
              </div>
            ) : !isVisual ? (
              <>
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

                <details className="rounded-xl border border-line bg-surface-muted/40 px-3.5 py-2.5 text-sm">
                  <summary className="cursor-pointer font-semibold">
                    Columns{" "}
                    <span className="muted text-xs font-normal">
                      ({columns.length} selected · Team: {teamMode === "column" ? "own column" : teamMode === "inline" ? "next to name" : "hidden"})
                    </span>
                  </summary>
                  <div className="mt-2.5 flex flex-col gap-3">
                    <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 sm:grid-cols-2">
                      {EXPORT_COLUMNS.map((c) => (
                        <label key={c.key} className="flex cursor-pointer items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={columns.includes(c.key)}
                            onChange={(e) =>
                              setColumns((prev) => (e.target.checked ? [...prev, c.key] : prev.filter((k) => k !== c.key)))
                            }
                            className="h-4 w-4 accent-[var(--accent)]"
                          />
                          {c.label}
                        </label>
                      ))}
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="label !mb-0 text-xs" htmlFor={`${uid}-team`}>
                        Team
                      </label>
                      <select
                        id={`${uid}-team`}
                        value={teamMode}
                        onChange={(e) => setTeamMode(e.target.value as TeamMode)}
                        className="field !min-h-9 !py-1 text-xs"
                      >
                        <option value="column">Own column (before the name)</option>
                        <option value="inline">Next to the name, e.g. Alex Doe (Team 3)</option>
                        <option value="off">Hidden</option>
                      </select>
                      <span className="muted text-[11px]">
                        {hasTeamUnitHardware
                          ? "Some hardware is booked per team, so Team is its own column by default."
                          : "No hardware is booked per team yet, so Team is shown next to the name by default."}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary btn-sm self-start"
                      onClick={() => {
                        setColumns(defaultExportColumns(hasTeamUnitHardware));
                        setTeamMode(defaultTeamMode(hasTeamUnitHardware));
                      }}
                    >
                      Reset to defaults
                    </button>
                  </div>
                </details>
              </>
            ) : null}

            <p className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
              {isBcc
                ? "Always use BCC (never To or CC) so students cannot see each other's email addresses."
                : isVisual
                  ? "Student details include email addresses unless you switch to Names only or Anonymous inside the view."
                  : "The downloaded file includes student emails. Keep it private and delete it when the lab is over."}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={close}>
              {isBcc ? "Done" : "Cancel"}
            </button>
            {isBcc ? (
              <>
                {mailtoHref && (
                  <a href={mailtoHref} className="btn-secondary btn-sm">
                    <Icon name="mail" className="h-3.5 w-3.5" />
                    Open email app
                  </a>
                )}
                <button
                  type="button"
                  disabled={recipients.loading || recipients.count === 0}
                  onClick={copyBcc}
                  className="btn btn-sm"
                >
                  <Icon name={copiedBcc ? "check" : "copy"} className="h-3.5 w-3.5" />
                  {copiedBcc ? "Copied BCC ✓" : "Copy BCC emails"}
                </button>
              </>
            ) : isVisual ? (
              hasSessions ? (
                <Link href={visualHref} className="btn btn-sm" onClick={close}>
                  {output === "sheet" ? "Open lab-day sheet" : "Open table cards"}
                </Link>
              ) : (
                <button type="button" disabled className="btn btn-sm opacity-50">
                  {output === "sheet" ? "Open lab-day sheet" : "Open table cards"}
                </button>
              )
            ) : (
              <a
                href={exportHref}
                className={`btn btn-sm ${scope === "session" && !hasSessions ? "pointer-events-none opacity-50" : ""}`}
                onClick={close}
              >
                {output === "xlsx" ? "Download Excel" : "Download CSV"}
              </a>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
