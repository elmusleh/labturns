"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/Icon";

export type TableCardParticipant = {
  name: string;
  email: string;
  role: "booker" | "teammate" | "reserved";
  note?: string | null;
};

export type TableCardItem = {
  turnId: string;
  letter: string;
  hardware: string;
  kitLabel: string;
  timeRange: string;
  startsAt: string;
  dayLabel: string;
  room: string | null;
  seatsTaken: number;
  capacity: number;
  participants: TableCardParticipant[];
  isEmpty: boolean;
};

type SessionOption = {
  id: string;
  label: string;
};

export type LabDayViewMode = "sheet" | "flat" | "tent";
type PrivacyMode = "names_and_emails" | "names_only" | "anonymous";

/**
 * Unified Lab-day sheet (paperless phone view + 1-page A4 print roster) and
 * Printable Table / Tent Cards (Group A, B, C, D…) workspace.
 * Everything inside `.no-print` disappears automatically when printing or saving to PDF.
 */
export function TableCardsView({
  base,
  courseLabel,
  sessionTitle,
  sessions,
  selectedSessionId,
  initialView = "flat",
  cards,
}: {
  base: string;
  courseLabel: string;
  sessionTitle: string;
  sessions: SessionOption[];
  selectedSessionId: string;
  initialView?: LabDayViewMode;
  cards: TableCardItem[];
}) {
  const router = useRouter();
  const hasBooked = cards.some((c) => !c.isEmpty);

  const [viewMode, setViewMode] = useState<LabDayViewMode>(initialView);
  const [slotFilter, setSlotFilter] = useState<string>("all");
  const [hwFilter, setHwFilter] = useState<string>("all");
  const [privacy, setPrivacy] = useState<PrivacyMode>("names_and_emails");
  const [includeEmpty, setIncludeEmpty] = useState<boolean>(!hasBooked);
  const [searchQuery, setSearchQuery] = useState<string>("");

  const timeSlots = useMemo(() => [...new Set(cards.map((c) => c.timeRange))], [cards]);
  const hardwareList = useMemo(() => [...new Set(cards.map((c) => c.hardware))].sort(), [cards]);

  const query = searchQuery.trim().toLowerCase();

  const visibleCards = useMemo(
    () =>
      cards.filter((c) => {
        if (!includeEmpty && c.isEmpty) return false;
        if (slotFilter !== "all" && c.timeRange !== slotFilter) return false;
        if (hwFilter !== "all" && c.hardware !== hwFilter) return false;
        if (query) {
          const matchesGroup =
            c.letter.toLowerCase() === query ||
            `group ${c.letter.toLowerCase()}`.includes(query);
          const matchesHw =
            c.hardware.toLowerCase().includes(query) ||
            c.kitLabel.toLowerCase().includes(query);
          const matchesPerson = c.participants.some(
            (p) =>
              p.name.toLowerCase().includes(query) ||
              p.email.toLowerCase().includes(query) ||
              (p.note ?? "").toLowerCase().includes(query),
          );
          if (!matchesGroup && !matchesHw && !matchesPerson) return false;
        }
        return true;
      }),
    [cards, includeEmpty, slotFilter, hwFilter, query],
  );

  // Group visible benches by time slot for the Lab-day sheet view.
  const groupedBySlot = useMemo(() => {
    const map = new Map<string, TableCardItem[]>();
    for (const c of visibleCards) {
      map.set(c.timeRange, [...(map.get(c.timeRange) ?? []), c]);
    }
    return [...map.entries()];
  }, [visibleCards]);

  // Booked count per time slot for quick thumb-tappable slot chips on mobile.
  const slotBookedCounts = useMemo(() => {
    const counts = new Map<string, { booked: number; total: number }>();
    for (const c of cards) {
      const cur = counts.get(c.timeRange) ?? { booked: 0, total: 0 };
      cur.total += 1;
      if (!c.isEmpty) cur.booked += 1;
      counts.set(c.timeRange, cur);
    }
    return counts;
  }, [cards]);

  const excelHref = `${base}/admin/export?format=xlsx&scope=all&session=${encodeURIComponent(selectedSessionId)}${
    privacy === "anonymous" ? "&anonymous=1" : ""
  }`;

  const renderParticipants = (c: TableCardItem, compact = false) => {
    if (privacy === "anonymous") {
      return (
        <p className={`${compact ? "text-xs" : "mt-3 text-xs"} italic text-muted`}>
          {compact
            ? "Names hidden (anonymous mode)"
            : "Reusable table sign · Check the schedule or QR code for your assigned group letter."}
        </p>
      );
    }
    if (c.isEmpty || c.participants.length === 0) {
      return (
        <p
          className={
            compact
              ? "muted text-xs italic"
              : "mt-3 rounded-lg border border-dashed border-line-strong px-3 py-2 text-sm font-medium text-muted"
          }
        >
          Open / Walk-in bench
        </p>
      );
    }
    return (
      <ul
        className={
          compact
            ? "flex flex-col gap-1 text-left"
            : "mt-3 flex flex-col gap-1.5 border-t border-line pt-2.5 text-left"
        }
      >
        {c.participants.map((p, i) => (
          <li key={`${p.email}-${i}`} className="flex flex-col leading-snug">
            {p.role === "reserved" ? (
              <span className="text-sm font-semibold text-fg">
                Reserved by staff{p.note ? ` · ${p.note}` : ""}
              </span>
            ) : privacy === "names_only" ? (
              <span className="text-sm font-semibold text-fg">
                {p.name || "Booked student"}
                {p.role === "teammate" && <span className="muted ml-1.5 text-[11px] font-normal">(team)</span>}
              </span>
            ) : (
              <>
                <span className="text-sm font-semibold text-fg">
                  {p.name || p.email}
                  {p.role === "teammate" && <span className="muted ml-1.5 text-[11px] font-normal">(team)</span>}
                </span>
                {p.name && <span className="muted break-all text-[11px]">{p.email}</span>}
              </>
            )}
          </li>
        ))}
      </ul>
    );
  };

  const segBtn = (active: boolean) =>
    `min-h-10 sm:min-h-8 cursor-pointer rounded-md border px-3 py-1.5 transition-colors whitespace-nowrap ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  return (
    <div className="flex flex-col gap-6">
      {/* Toolbar — hidden on print */}
      <section className="card no-print flex flex-col gap-4" aria-label="Lab-day view and print options">
        {/* Top bar: 3-way view mode + primary Print / Excel actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border border-line-strong bg-surface-muted p-0.5 text-xs font-semibold" role="group" aria-label="Layout view">
            <button
              type="button"
              aria-pressed={viewMode === "sheet"}
              onClick={() => setViewMode("sheet")}
              className={segBtn(viewMode === "sheet")}
            >
              Lab-day sheet
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "flat"}
              onClick={() => setViewMode("flat")}
              className={segBtn(viewMode === "flat")}
            >
              Cut-out cards (2×2)
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "tent"}
              onClick={() => setViewMode("tent")}
              className={segBtn(viewMode === "tent")}
            >
              Foldable tent cards
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a href={excelHref} className="btn-secondary btn-sm">
              Excel (.xlsx)
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={visibleCards.length === 0}
              className="btn btn-sm"
            >
              <Icon name="print" className="h-3.5 w-3.5" />
              Print / Save PDF
            </button>
          </div>
        </div>

        {/* Filters row */}
        <div className="grid grid-cols-1 gap-3 border-t border-line pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label text-xs" htmlFor="cards-session">Session</label>
            <select
              id="cards-session"
              value={selectedSessionId}
              onChange={(e) =>
                router.push(
                  `${base}/admin/cards?session=${encodeURIComponent(e.target.value)}&view=${encodeURIComponent(viewMode)}`,
                )
              }
              className="field !min-h-10 !py-1.5 text-sm"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="label text-xs" htmlFor="cards-slot">Time slot</label>
            <select
              id="cards-slot"
              value={slotFilter}
              onChange={(e) => setSlotFilter(e.target.value)}
              className="field !min-h-10 !py-1.5 text-sm"
            >
              <option value="all">All time slots ({timeSlots.length})</option>
              {timeSlots.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="label text-xs" htmlFor="cards-hw">Hardware</label>
            <select
              id="cards-hw"
              value={hwFilter}
              onChange={(e) => setHwFilter(e.target.value)}
              className="field !min-h-10 !py-1.5 text-sm"
            >
              <option value="all">All hardware</option>
              {hardwareList.map((h) => (
                <option key={h} value={h}>{h}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="label text-xs" htmlFor="cards-privacy">Student details</label>
            <select
              id="cards-privacy"
              value={privacy}
              onChange={(e) => setPrivacy(e.target.value as PrivacyMode)}
              className="field !min-h-10 !py-1.5 text-sm"
            >
              <option value="names_and_emails">Names + emails</option>
              <option value="names_only">Names only (from email)</option>
              <option value="anonymous">Anonymous (reusable)</option>
            </select>
          </div>
        </div>

        {/* Quick search + include empty toggle (super handy on phone in the lab) */}
        <div className="flex flex-col gap-3 border-t border-line pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <label className="sr-only" htmlFor="cards-search">Search student, group letter, or hardware</label>
            <input
              id="cards-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student, Group A–Z, or hardware…"
              className="field !min-h-9 !py-1 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={includeEmpty}
                onChange={(e) => setIncludeEmpty(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Include empty / walk-in benches
            </label>
            <span className="muted text-xs font-semibold tabular-nums">
              {visibleCards.length} {visibleCards.length === 1 ? "bench" : "benches"}
            </span>
          </div>
        </div>

        {/* Thumb-friendly time-slot tabs in Lab-day sheet mode when a session has multiple turns */}
        {viewMode === "sheet" && timeSlots.length > 1 && (
          <div className="flex flex-wrap gap-1.5 border-t border-line pt-3" role="group" aria-label="Quick time-slot filter">
            <button
              type="button"
              onClick={() => setSlotFilter("all")}
              aria-pressed={slotFilter === "all"}
              className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                slotFilter === "all"
                  ? "border-accent bg-accent text-accent-fg"
                  : "border-line-strong bg-surface text-fg hover:border-accent"
              }`}
            >
              All slots
            </button>
            {timeSlots.map((slot) => {
              const stats = slotBookedCounts.get(slot);
              const active = slotFilter === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setSlotFilter(slot)}
                  aria-pressed={active}
                  className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? "border-accent bg-accent text-accent-fg"
                      : "border-line-strong bg-surface text-fg hover:border-accent"
                  }`}
                >
                  {slot}
                  {stats && (
                    <span className={`ml-1.5 ${active ? "opacity-90" : "text-muted"}`}>
                      {stats.booked}/{stats.total}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Output area */}
      {visibleCards.length === 0 ? (
        <div className="card no-print py-10 text-center">
          <p className="font-semibold">No benches match these filters</p>
          <p className="muted mt-1 text-sm">
            {query
              ? "Try clearing your search or enabling empty benches."
              : "Try enabling “Include empty / walk-in benches” or picking another session."}
          </p>
        </div>
      ) : viewMode === "sheet" ? (
        /* Paperless phone roster + 1-page A4 print sheet */
        <div className="lab-day-sheet flex flex-col gap-5">
          {/* Compact print-only document header */}
          <div className="hidden border-b-2 border-black pb-2 print:block">
            <p className="text-xs font-bold uppercase tracking-widest">{courseLabel}</p>
            <h1 className="text-xl font-black">{sessionTitle}</h1>
          </div>

          {groupedBySlot.map(([slotRange, items]) => {
            const bookedCount = items.filter((i) => !i.isEmpty).length;
            const totalPeople = items.reduce((n, i) => n + i.seatsTaken, 0);
            const first = items[0];
            return (
              <section key={slotRange} className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-1.5 print:border-black/40">
                  <h2 className="text-base font-extrabold tabular-nums">
                    {slotRange}
                    {first?.room && <span className="muted ml-2 text-xs font-medium">· {first.room}</span>}
                  </h2>
                  <span className="muted text-xs font-semibold tabular-nums">
                    {bookedCount}/{items.length} benches · {totalPeople} {totalPeople === 1 ? "seat" : "seats"} booked
                  </span>
                </div>

                {/* Mobile & tablet cards (hidden on desktop/print where crisp table takes over) */}
                <ul className="flex flex-col gap-2.5 sm:hidden print:hidden">
                  {items.map((c) => (
                    <li
                      key={c.turnId}
                      className={`card !p-3.5 flex items-start gap-3 ${c.isEmpty ? "border-dashed opacity-75" : ""}`}
                    >
                      <span
                        className={`flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl font-display text-xl font-black leading-none ${
                          c.isEmpty
                            ? "border border-dashed border-line-strong bg-surface-muted text-muted"
                            : "bg-accent text-accent-fg"
                        }`}
                      >
                        {c.letter}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="font-bold text-fg">
                            {c.hardware} <span className="muted text-xs font-semibold">· {c.kitLabel}</span>
                          </p>
                          <span className="muted text-xs font-semibold tabular-nums">
                            {c.seatsTaken}/{c.capacity}
                          </span>
                        </div>
                        <div className="mt-1.5">{renderParticipants(c, true)}</div>
                      </div>
                    </li>
                  ))}
                </ul>

                {/* Desktop & A4 print table */}
                <div className="hidden overflow-hidden rounded-xl border border-line bg-surface sm:block print:block print:rounded-none print:border-black/60">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/60 text-xs font-semibold uppercase tracking-wider text-muted print:border-black/50 print:bg-transparent print:text-black">
                        <th className="w-20 px-3.5 py-2">Group</th>
                        <th className="w-56 px-3.5 py-2">Hardware &amp; unit</th>
                        <th className="px-3.5 py-2">Participants</th>
                        <th className="w-20 px-3.5 py-2 text-right">Seats</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line print:divide-black/30">
                      {items.map((c) => (
                        <tr key={c.turnId} className={`table-card align-top ${c.isEmpty ? "opacity-75 print:opacity-100" : ""}`}>
                          <td className="px-3.5 py-2.5">
                            <span
                              className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 font-display text-base font-black ${
                                c.isEmpty
                                  ? "border border-dashed border-line-strong text-muted print:border-black/40 print:text-black"
                                  : "bg-accent text-accent-fg print:border print:border-black print:bg-transparent print:text-black"
                              }`}
                            >
                              {c.letter}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <p className="font-semibold text-fg">{c.hardware}</p>
                            <p className="muted text-xs">{c.kitLabel}</p>
                          </td>
                          <td className="px-3.5 py-2.5">{renderParticipants(c, true)}</td>
                          <td className="px-3.5 py-2.5 text-right text-xs font-semibold tabular-nums text-muted print:text-black">
                            {c.seatsTaken}/{c.capacity}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      ) : viewMode === "flat" ? (
        <div className="table-cards-grid grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2 print:gap-3">
          {visibleCards.map((c) => (
            <article
              key={c.turnId}
              className="table-card flex min-h-[15rem] flex-col justify-between rounded-xl border-2 border-dashed border-line-strong bg-surface p-5 print:rounded-none print:border-black/50"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-widest text-muted">{courseLabel}</p>
                    <h2 className="mt-0.5 font-display text-4xl font-black leading-none tracking-tight text-fg">
                      GROUP {c.letter}
                    </h2>
                  </div>
                  <span className="rounded-lg border border-line-strong bg-surface-muted px-2.5 py-1 text-xs font-bold text-fg">
                    {c.kitLabel}
                  </span>
                </div>

                <p className="mt-2.5 text-base font-bold text-fg">{c.hardware}</p>
                <p className="muted mt-0.5 text-xs font-medium tabular-nums">
                  {c.dayLabel} · {c.timeRange}
                  {c.room ? ` · ${c.room}` : ""}
                </p>

                {renderParticipants(c)}
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-line/70 pt-2 text-[10px] uppercase tracking-wider text-muted">
                <span>Cut along dashed border</span>
                <span>{c.seatsTaken}/{c.capacity} booked</span>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="table-cards-tent flex flex-col gap-6 print:gap-4">
          {visibleCards.map((c) => (
            <article
              key={c.turnId}
              className="table-card overflow-hidden rounded-xl border-2 border-dashed border-line-strong bg-surface print:rounded-none print:border-black/50"
            >
              {/* Back half (upside down so when folded in half along the center line, both sides stand right-side up!) */}
              <div className="flex min-h-[10.5rem] rotate-180 flex-col items-center justify-center border-b-2 border-dashed border-line-strong px-6 py-5 text-center print:border-black/40">
                <p className="text-xs font-bold uppercase tracking-widest text-muted">{courseLabel}</p>
                <p className="mt-1 font-display text-6xl font-black leading-none tracking-tight text-fg">
                  GROUP {c.letter}
                </p>
                <p className="mt-2 text-lg font-bold text-fg">
                  {c.hardware} · <span className="muted font-semibold">{c.kitLabel}</span>
                </p>
                <p className="muted mt-1 text-xs font-medium tabular-nums">
                  {c.dayLabel} · {c.timeRange}
                  {c.room ? ` · ${c.room}` : ""}
                </p>
              </div>

              {/* Front half (faces the students sitting at the table) */}
              <div className="flex min-h-[12rem] flex-col justify-between px-6 py-5">
                <div>
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 className="font-display text-4xl font-black leading-none tracking-tight text-fg">
                      GROUP {c.letter}
                    </h2>
                    <span className="rounded-lg border border-line-strong bg-surface-muted px-2.5 py-1 text-xs font-bold">
                      {c.hardware} · {c.kitLabel}
                    </span>
                  </div>
                  <p className="muted mt-1 text-xs font-medium tabular-nums">
                    {c.dayLabel} · {c.timeRange}
                    {c.room ? ` · ${c.room}` : ""}
                  </p>
                  {renderParticipants(c)}
                </div>
                <p className="muted mt-3 text-center text-[10px] uppercase tracking-wider">
                  ▲ Fold along center dashed line to stand on table ▲
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
