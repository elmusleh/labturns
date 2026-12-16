"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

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

type CardStyle = "flat" | "tent";
type PrivacyMode = "names_and_emails" | "names_only" | "anonymous";

/**
 * Interactive print preview & toolbar for cut-out / foldable bench cards (Group A, B, C, D…).
 * Everything inside `.no-print` disappears automatically when printing or saving to PDF.
 */
export function TableCardsView({
  base,
  courseLabel,
  sessions,
  selectedSessionId,
  cards,
}: {
  base: string;
  courseLabel: string;
  sessions: SessionOption[];
  selectedSessionId: string;
  cards: TableCardItem[];
}) {
  const router = useRouter();
  const hasBooked = cards.some((c) => !c.isEmpty);

  const [slotFilter, setSlotFilter] = useState<string>("all");
  const [hwFilter, setHwFilter] = useState<string>("all");
  const [cardStyle, setCardStyle] = useState<CardStyle>("flat");
  const [privacy, setPrivacy] = useState<PrivacyMode>("names_and_emails");
  const [includeEmpty, setIncludeEmpty] = useState<boolean>(!hasBooked);

  const timeSlots = useMemo(() => [...new Set(cards.map((c) => c.timeRange))], [cards]);
  const hardwareList = useMemo(() => [...new Set(cards.map((c) => c.hardware))].sort(), [cards]);

  const visibleCards = useMemo(
    () =>
      cards.filter((c) => {
        if (!includeEmpty && c.isEmpty) return false;
        if (slotFilter !== "all" && c.timeRange !== slotFilter) return false;
        if (hwFilter !== "all" && c.hardware !== hwFilter) return false;
        return true;
      }),
    [cards, includeEmpty, slotFilter, hwFilter],
  );

  const renderParticipants = (c: TableCardItem) => {
    if (privacy === "anonymous") {
      return (
        <p className="mt-3 text-xs italic text-muted">
          Reusable table sign · Check the schedule or QR code for your assigned group letter.
        </p>
      );
    }
    if (c.isEmpty || c.participants.length === 0) {
      return (
        <p className="mt-3 rounded-lg border border-dashed border-line-strong px-3 py-2 text-sm font-medium text-muted">
          Open / Walk-in bench
        </p>
      );
    }
    return (
      <ul className="mt-3 flex flex-col gap-1.5 border-t border-line pt-2.5 text-left">
        {c.participants.map((p, i) => (
          <li key={`${p.email}-${i}`} className="flex flex-col leading-snug">
            {p.role === "reserved" ? (
              <span className="text-sm font-semibold text-fg">
                Reserved by staff{p.note ? ` · ${p.note}` : ""}
              </span>
            ) : privacy === "names_only" ? (
              <span className="text-sm font-semibold text-fg">
                {p.name || p.email}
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

  return (
    <div className="flex flex-col gap-6">
      {/* Toolbar — hidden on print */}
      <section className="card no-print flex flex-col gap-4" aria-label="Table card options">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="label text-xs" htmlFor="cards-session">Session</label>
            <select
              id="cards-session"
              value={selectedSessionId}
              onChange={(e) => router.push(`${base}/admin/cards?session=${encodeURIComponent(e.target.value)}`)}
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
              <option value="anonymous">Anonymous (reusable cards)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-4">
            <div className="inline-flex rounded-lg border border-line bg-surface-muted p-0.5 text-xs font-semibold" role="group" aria-label="Card layout">
              <button
                type="button"
                aria-pressed={cardStyle === "flat"}
                onClick={() => setCardStyle("flat")}
                className={`cursor-pointer rounded-md px-3 py-1.5 transition-colors ${
                  cardStyle === "flat" ? "bg-surface text-fg shadow-[var(--shadow-xs)]" : "muted hover:text-fg"
                }`}
              >
                Cut-out cards (2×2)
              </button>
              <button
                type="button"
                aria-pressed={cardStyle === "tent"}
                onClick={() => setCardStyle("tent")}
                className={`cursor-pointer rounded-md px-3 py-1.5 transition-colors ${
                  cardStyle === "tent" ? "bg-surface text-fg shadow-[var(--shadow-xs)]" : "muted hover:text-fg"
                }`}
              >
                Foldable tent cards
              </button>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={includeEmpty}
                onChange={(e) => setIncludeEmpty(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Include empty / walk-in benches
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span className="muted text-xs tabular-nums">
              {visibleCards.length} {visibleCards.length === 1 ? "card" : "cards"}
            </span>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={visibleCards.length === 0}
              className="btn btn-sm"
            >
              Print / Save PDF
            </button>
          </div>
        </div>
      </section>

      {/* Printable cards grid */}
      {visibleCards.length === 0 ? (
        <div className="card no-print py-10 text-center">
          <p className="font-semibold">No table cards match these filters</p>
          <p className="muted mt-1 text-sm">
            Try enabling &ldquo;Include empty / walk-in benches&rdquo; or picking another session.
          </p>
        </div>
      ) : cardStyle === "flat" ? (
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
