"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

const DIALOG_CLS =
  "m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(36rem,calc(100vw-3rem))] dark:ring-white/10";
const FIELD_CLS = "field !min-h-10 !py-1.5 text-sm tabular-nums";

export type BookingSettingsValues = {
  maxUpcomingBookings: number | null;
  maxBookingsPerHardware: number | null;
  bookingWindowDays: number | null;
  expectedStudents: number | null;
  waitlistEnabled: boolean;
  capacityAlertsEnabled: boolean;
  notifyTeammates: boolean;
};

/**
 * Header modal on Admin → Bookings: single source of truth for booking limits,
 * class size (Capacity forecast), and booking notifications.
 * Matches HardwareSettingsModal, SessionSettingsModal, and AdminTeamSettingsModal.
 */
export function BookingSettingsModal({
  values,
  saveAction,
}: {
  values: BookingSettingsValues;
  saveAction: (formData: FormData) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [formKey, setFormKey] = useState(0);

  const open = () => {
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };

  const handleAction = async (fd: FormData) => {
    try {
      await saveAction(fd);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="sliders" className="h-3.5 w-3.5" />
        Booking settings
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className={DIALOG_CLS}
      >
        <form key={formKey} action={handleAction} className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={`${uid}-h`} className="text-lg font-bold">Booking settings</h2>
              <p className="muted mt-0.5 text-xs">
                Control upcoming booking caps, advance booking window, class size forecast, and notifications.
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
            <section className="flex flex-col gap-3">
              <div>
                <h3 className="text-sm font-semibold">Booking limits</h3>
                <p className="muted text-xs">
                  Counts active upcoming turns only — finished or cancelled turns free up automatically. Leave any field empty for no limit.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-max-up`}>Most upcoming bookings</label>
                  <input
                    id={`${uid}-max-up`}
                    name="max_upcoming_bookings"
                    type="number"
                    min={1}
                    max={50}
                    defaultValue={values.maxUpcomingBookings ?? ""}
                    placeholder="No limit"
                    className={FIELD_CLS}
                  />
                  <p className="muted mt-1 text-[11px]">Per student (or per team when Teams are enabled).</p>
                </div>

                <div>
                  <label className="label text-xs" htmlFor={`${uid}-max-hw`}>Most upcoming per hardware</label>
                  <input
                    id={`${uid}-max-hw`}
                    name="max_bookings_per_hardware"
                    type="number"
                    min={1}
                    max={20}
                    defaultValue={values.maxBookingsPerHardware ?? ""}
                    placeholder="No limit"
                    className={FIELD_CLS}
                  />
                  <p className="muted mt-1 text-[11px]">Set to 1 so a group must finish a turn before booking that hardware again.</p>
                </div>

                <div className="sm:col-span-2">
                  <label className="label text-xs" htmlFor={`${uid}-win`}>Booking window (days in advance)</label>
                  <input
                    id={`${uid}-win`}
                    name="booking_window_days"
                    type="number"
                    min={1}
                    max={180}
                    defaultValue={values.bookingWindowDays ?? ""}
                    placeholder="Any future session"
                    className={FIELD_CLS}
                  />
                  <p className="muted mt-1 text-[11px]">Leave empty to let students book any published future session.</p>
                </div>
              </div>
            </section>

            <section className="flex flex-col gap-3 border-t border-line pt-4">
              <div>
                <h3 className="text-sm font-semibold">Class size &amp; notifications</h3>
                <p className="muted text-xs">
                  Expected student count powers the Capacity forecast card on this page.
                </p>
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-exp`}>Expected total students (optional)</label>
                <input
                  id={`${uid}-exp`}
                  name="expected_students"
                  type="number"
                  min={1}
                  max={5000}
                  defaultValue={values.expectedStudents ?? ""}
                  placeholder="e.g. 90"
                  className={FIELD_CLS}
                />
              </div>

              <div className="flex flex-col gap-2.5 pt-1">
                <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold">
                  <input type="checkbox" name="waitlist_enabled" defaultChecked={values.waitlistEnabled} className="mt-0.5" />
                  <span>Enable &ldquo;Notify me&rdquo; waitlist alerts when spots open</span>
                </label>
                <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold">
                  <input type="checkbox" name="capacity_alerts_enabled" defaultChecked={values.capacityAlertsEnabled} className="mt-0.5" />
                  <span>Email staff when remaining capacity falls short of expected students</span>
                </label>
                <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold">
                  <input type="checkbox" name="notify_teammates" defaultChecked={values.notifyTeammates} className="mt-0.5" />
                  <span>Email teammates automatically when added to a team booking</span>
                </label>
              </div>
            </section>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <p className="muted text-xs">Existing bookings are never cancelled.</p>
            <div className="flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>Cancel</button>
              <SubmitButton className="btn btn-sm" pendingLabel="Saving…">Save settings</SubmitButton>
            </div>
          </div>
        </form>
      </dialog>
    </>
  );
}
