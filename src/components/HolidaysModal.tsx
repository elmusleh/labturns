"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

export type HolidayItem = {
  id: string;
  label: string;
  start_date: string;
  end_date: string;
};

type Props = {
  holidays: HolidayItem[];
  today: string;
  addAction: (formData: FormData) => Promise<void>;
  deleteAction: (formData: FormData) => Promise<void>;
};

function formatIsoRange(start: string, end: string): string {
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  };
  return start === end ? fmt(start) : `${fmt(start)} – ${fmt(end)}`;
}

/**
 * Compact header button + modal for managing lab-wide holidays and multi-day closures.
 * Recurring schedules automatically skip every date listed here.
 */
export function HolidaysModal({ holidays, today, addAction, deleteAction }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;

  const [label, setLabel] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState("");
  const [removeUnbooked, setRemoveUnbooked] = useState(true);

  const upcomingHolidays = holidays.filter((h) => h.end_date >= today);
  const pastHolidays = holidays.filter((h) => h.end_date < today);
  const rangeInvalid = Boolean(endDate && endDate < startDate);

  const open = () => {
    setLabel("");
    setStartDate(today);
    setEndDate("");
    setRemoveUnbooked(true);
    dialog.current?.showModal();
    window.requestAnimationFrame(() => labelInput.current?.focus());
  };

  const handleAdd = async (formData: FormData) => {
    try {
      await addAction(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const handleDelete = async (formData: FormData) => {
    try {
      await deleteAction(formData);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="calendar" className="h-3.5 w-3.5 shrink-0" />
        <span>Holidays{upcomingHolidays.length > 0 ? ` (${upcomingHolidays.length})` : ""}</span>
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(38rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[94dvh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/35 px-5 py-4">
            <div className="min-w-0">
              <p className="eyebrow">Schedule exclusions</p>
              <h2 id={headingId} className="text-xl font-extrabold">Holidays &amp; closed days</h2>
              <p className="muted mt-0.5 text-xs">
                Single days or multi-day breaks skipped automatically by every recurring schedule in this lab.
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

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            <form action={handleAdd} className="flex flex-col gap-3 rounded-xl border border-line bg-surface-muted/30 p-4">
              <input type="hidden" name="remove_unbooked" value={removeUnbooked ? "yes" : "no"} />
              <p className="text-sm font-semibold">Add holiday or break</p>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-label`}>Name / reason</label>
                <input
                  ref={labelInput}
                  id={`${uid}-label`}
                  name="label"
                  required
                  maxLength={80}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Winter break, Easter Monday, Public holiday"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-start`}>Start date</label>
                  <input
                    id={`${uid}-start`}
                    name="start_date"
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value);
                      if (endDate && endDate < e.target.value) setEndDate(e.target.value);
                    }}
                    className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-end`}>End date <span className="muted font-normal">(optional, for multi-day)</span></label>
                  <input
                    id={`${uid}-end`}
                    name="end_date"
                    type="date"
                    min={startDate}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                  />
                </div>
              </div>
              {rangeInvalid && (
                <p className="text-xs font-medium text-bad">End date must be on or after the start date.</p>
              )}
              <label className="flex cursor-pointer items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={removeUnbooked}
                  onChange={(e) => setRemoveUnbooked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span className="muted">
                  Also remove already-scheduled <b className="text-fg">unbooked</b> recurring sessions on these dates and top up the queue after the break. Sessions with active bookings are never deleted.
                </span>
              </label>
              <div className="flex justify-end">
                <SubmitButton
                  className="btn btn-sm"
                  disabled={!label.trim() || !startDate || rangeInvalid}
                  pendingLabel="Adding…"
                >
                  Add holiday
                </SubmitButton>
              </div>
            </form>

            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Upcoming holidays ({upcomingHolidays.length})
              </h3>
              {upcomingHolidays.length === 0 ? (
                <p className="muted rounded-lg border border-line bg-surface-muted/25 px-3.5 py-3 text-sm">
                  No upcoming holidays set. Recurring schedules will run on every matching day.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
                  {upcomingHolidays.map((h) => (
                    <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold">{h.label}</p>
                        <p className="muted text-xs tabular-nums">{formatIsoRange(h.start_date, h.end_date)}</p>
                      </div>
                      <form action={handleDelete} className="flex items-center gap-2">
                        <input type="hidden" name="holidayId" value={h.id} />
                        <button type="submit" className="btn-secondary btn-sm">Remove</button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {pastHolidays.length > 0 && (
              <details className="text-sm">
                <summary className="muted cursor-pointer text-xs font-semibold uppercase tracking-wider select-none">
                  Past holidays ({pastHolidays.length})
                </summary>
                <ul className="mt-2 flex flex-col divide-y divide-line rounded-xl border border-line opacity-75">
                  {pastHolidays.map((h) => (
                    <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium">{h.label}</p>
                        <p className="muted text-xs tabular-nums">{formatIsoRange(h.start_date, h.end_date)}</p>
                      </div>
                      <form action={handleDelete}>
                        <input type="hidden" name="holidayId" value={h.id} />
                        <button type="submit" className="btn-secondary btn-sm">Remove</button>
                      </form>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>

          <div className="flex justify-end border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
