"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { joinWaitlist } from "@/app/[project]/book/actions";
import { notifyScopeStatus, type NotifySessionOption } from "@/lib/waitlist";

/** A hardware type someone can wait for, with its group size. */
export type NotifyHardware = { id: string; name: string; seats?: number };

/**
 * Precision waitlist ("Notify me") modal:
 * lets a student pick hardware, seats needed, and either a specific time slot,
 * a whole day, or newly added sessions — and redirects to Book immediately if
 * the chosen time slot already has enough free seats.
 */
export function NotifyMeButton({
  hardware,
  sessions,
  basePath,
  seatsPerTurn = 5,
  defaultSessionId = "any",
  defaultSlotAt = "",
  triggerLabel = "Notify me",
  returnPath = "/",
  className = "btn-secondary btn-sm",
}: {
  hardware: NotifyHardware[];
  sessions: NotifySessionOption[];
  basePath: string;
  seatsPerTurn?: number;
  defaultSessionId?: string;
  defaultSlotAt?: string;
  triggerLabel?: string;
  returnPath?: string;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const hwId = useId();
  const seatsId = useId();
  const sessId = useId();
  const slotId = useId();

  // Default to the first full session if opening from the top bar without a preselected session.
  const initialSession = (() => {
    if (defaultSessionId !== "any") return defaultSessionId;
    const firstFull = sessions.find((s) => s.slots.some((sl) => sl.totalFree === 0 || Object.values(sl.freeByHardware).some((free) => free === 0)));
    return firstFull?.id ?? "any";
  })();

  const initialHardware = (() => {
    const sess = initialSession !== "any" ? sessions.find((s) => s.id === initialSession) : null;
    if (sess) {
      const targetSlots = defaultSlotAt
        ? sess.slots.filter((sl) => sl.slotAt === defaultSlotAt)
        : sess.slots;
      const fullHw = hardware.find((h) =>
        targetSlots.some((sl) => h.id in sl.freeByHardware && (sl.freeByHardware[h.id] ?? 0) === 0),
      );
      if (fullHw) return fullHw.id;
      const offeredHw = hardware.find((h) => targetSlots.some((sl) => h.id in sl.freeByHardware));
      if (offeredHw) return offeredHw.id;
    }
    return hardware[0]?.id ?? "";
  })();

  const [selectedHw, setSelectedHw] = useState(initialHardware);
  const [selectedSession, setSelectedSession] = useState(initialSession);
  const [selectedSlot, setSelectedSlot] = useState(defaultSlotAt);
  const [minSeats, setMinSeats] = useState(1);

  if (hardware.length === 0) return null;

  const currentSession = selectedSession !== "any" ? sessions.find((s) => s.id === selectedSession) ?? null : null;
  const status = notifyScopeStatus(currentSession, currentSession ? selectedSlot : "", selectedHw, minSeats);
  const canSave = status.kind === "full" || status.kind === "future";
  const hwName = hardware.find((h) => h.id === selectedHw)?.name ?? "This hardware";
  const dayName = currentSession?.label.split(" · ")[0] ?? "";

  const bookDirectHref =
    status.kind === "open"
      ? `${basePath}/book/time?s=${encodeURIComponent(status.slot.sessionId)}&at=${encodeURIComponent(status.slot.slotAt)}`
      : basePath;

  const openModal = () => {
    setSelectedHw(initialHardware);
    setSelectedSession(initialSession);
    setSelectedSlot(defaultSlotAt);
    setMinSeats(1);
    dialog.current?.showModal();
  };

  return (
    <>
      <button type="button" className={className} onClick={openModal} aria-label={triggerLabel} title={triggerLabel}>
        <svg width={16} height={16} viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        <span className="hidden sm:inline">{triggerLabel}</span>
        <span className="sm:hidden">Notify</span>
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/45"
      >
        <form action={joinWaitlist} className="flex flex-col gap-4 p-5">
          <input type="hidden" name="return" value={returnPath} />
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={titleId} className="text-xl font-semibold">Notify me when a spot opens</h2>
              <p className="muted mt-1 text-sm">
                Choose the exact hardware, seats needed, and time slot. We&apos;ll email you a direct booking link as soon as it opens.
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8"
            >
              ×
            </button>
          </div>

          <div className={`grid gap-3 ${Math.max(1, hardware.find((h) => h.id === selectedHw)?.seats ?? seatsPerTurn) > 1 ? "sm:grid-cols-2" : ""}`}>
            <div>
              <label className="label" htmlFor={hwId}>Hardware</label>
              <select
                id={hwId}
                name="hardwareId"
                className="field"
                value={selectedHw}
                onChange={(e) => {
                  setSelectedHw(e.target.value);
                  setSelectedSlot("");
                  const size = hardware.find((h) => h.id === e.target.value)?.seats;
                  if (size && minSeats > size) setMinSeats(size);
                }}
                required
              >
                {hardware.map((h) => (
                  <option key={h.id} value={h.id}>{h.name}</option>
                ))}
              </select>
            </div>
            {Math.max(1, hardware.find((h) => h.id === selectedHw)?.seats ?? seatsPerTurn) > 1 ? (
              <div>
                <label className="label" htmlFor={seatsId}>Seats needed</label>
                <select
                  id={seatsId}
                  name="minSeats"
                  className="field"
                  value={minSeats}
                  onChange={(e) => setMinSeats(Number(e.target.value))}
                  required
                >
                  {Array.from({ length: Math.max(1, hardware.find((h) => h.id === selectedHw)?.seats ?? seatsPerTurn) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? "1 — just me" : `${n} seats together`}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <input type="hidden" name="minSeats" value="1" />
            )}
          </div>

          <div>
            <label className="label" htmlFor={sessId}>Session / day</label>
            <select
              id={sessId}
              name="sessionId"
              value={selectedSession}
              onChange={(e) => {
                setSelectedSession(e.target.value);
                setSelectedSlot("");
              }}
              className="field"
              required
            >
              {sessions.map((s) => {
                const offered = s.slots.filter((sl) => selectedHw in sl.freeByHardware);
                const fullSlots = offered.filter((sl) => (sl.freeByHardware[selectedHw] ?? 0) < minSeats).length;
                const tag =
                  offered.length === 0
                    ? " · Not offered"
                    : fullSlots === offered.length
                      ? " · Full"
                      : fullSlots > 0
                        ? ` · ${fullSlots} full ${fullSlots === 1 ? "slot" : "slots"}`
                        : " · Open";
                return (
                  <option key={s.id} value={s.id}>
                    {s.label}{tag}
                  </option>
                );
              })}
              <option value="any">New sessions or extra hardware added</option>
            </select>
          </div>

          {currentSession && (
            <div>
              <label className="label" htmlFor={slotId}>Time slot</label>
              <select
                id={slotId}
                name="slotAt"
                value={selectedSlot}
                onChange={(e) => setSelectedSlot(e.target.value)}
                className="field"
              >
                <option value="">Any time on this day</option>
                {currentSession.slots.filter((sl) => selectedHw in sl.freeByHardware).map((sl) => {
                  const free = sl.freeByHardware[selectedHw] ?? 0;
                  const status =
                    free === 0
                      ? "Full"
                      : free < minSeats
                        ? `only ${free} free`
                        : `${free} free`;
                  return (
                    <option key={sl.slotAt} value={sl.slotAt}>
                      {sl.timeLabel} · {status}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {status.kind === "open" && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-good/40 bg-good-bg px-3.5 py-2.5 text-sm text-good">
              <span>
                {selectedSlot ? (
                  <><b>{status.free} {status.free === 1 ? "seat is" : "seats are"} already free</b> at {status.slot.timeLabel}. No alert needed.</>
                ) : (
                  <><b>There are already free spots</b> on {dayName} (for example {status.slot.timeLabel}, {status.free} free). No alert needed.</>
                )}
              </span>
              <Link href={bookDirectHref} onClick={() => dialog.current?.close()} className="btn btn-sm">
                Book now →
              </Link>
            </div>
          )}

          {status.kind === "not_offered" && (
            <p role="status" className="rounded-lg border border-line bg-surface-muted/50 px-3.5 py-2.5 text-sm text-muted">
              <b className="text-fg">{hwName}</b> isn&apos;t offered {selectedSlot ? "at this time" : `on ${dayName}`}. Pick another hardware or day.
            </p>
          )}

          {status.kind === "full" && (
            <p className="text-xs text-muted">
              Everything here is full for {minSeats === 1 ? "1 seat" : `${minSeats} seats together`}. We&apos;ll email you once, as soon as a spot opens.
            </p>
          )}

          {selectedSession === "any" && (
            <p className="rounded-lg border border-line bg-surface-muted/50 px-3.5 py-2.5 text-xs text-muted">
              We&apos;ll email you when the coordinator adds a new session, restores hardware, or when a spot frees up with at least{" "}
              <b>{minSeats} {minSeats === 1 ? "seat" : "seats"}</b>.
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary" onClick={() => dialog.current?.close()}>Cancel</button>
            {canSave && (
              <SubmitButton pendingLabel="Saving…">Notify me</SubmitButton>
            )}
          </div>
        </form>
      </dialog>
    </>
  );
}
