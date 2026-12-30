"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { HardwareCourseRulesField, type HardwareCourseOverride } from "@/components/HardwareCourseRulesField";
import type { CourseOption } from "@/components/CourseScopeAndQuotasField";
import { SubmitButton } from "@/components/SubmitButton";
import type { TeamsMode } from "@/lib/public";
import type { BookingMode } from "@/lib/schedule";

type Props = {
  action: (formData: FormData) => Promise<void>;
  labGroupId: string;
  seatsPerTurn: number;
  teamsMode?: TeamsMode;
  teamsMaxSize?: number;
  courses?: CourseOption[];
  /** Active upcoming bookings on this hardware (used to warn cleanly on mode switches). */
  upcomingStats?: { bookings: number; multiSeat: number; teammates: number };
  initial: {
    name: string;
    labs: string;
    note: string;
    inService: number;
    allowUnitChoice?: boolean;
    bookingMode?: BookingMode;
    maxTeamSize?: number;
    turnsNeeded?: number;
    courseIds?: string[] | null;
    courseOverrides?: HardwareCourseOverride[];
  };
  /** Delete-hardware confirm button, shown bottom-left away from Save. */
  dangerAction?: ReactNode;
};

/**
 * Unified dialog for a hardware type: name, "used for" label, booking mode (1 person / 1 team / shared bench),
 * units in service, turns needed for capacity forecasting, note, and specific-unit choice.
 */
export function EditHardwareModal({
  action,
  labGroupId,
  seatsPerTurn,
  teamsMode = "off",
  teamsMaxSize = 4,
  courses = [],
  upcomingStats = { bookings: 0, multiSeat: 0, teammates: 0 },
  initial,
  dangerAction,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const formId = `${uid}-form`;
  const headingId = `${uid}-heading`;
  const field = "field !min-h-10 !py-1.5 text-sm";

  const initMode: BookingMode = initial.bookingMode ?? (seatsPerTurn === 1 ? "solo" : "seats");
  const [units, setUnits] = useState(String(initial.inService));
  const [bookingMode, setBookingMode] = useState<BookingMode>(initMode);
  const [seatsText, setSeatsText] = useState(String(seatsPerTurn > 1 ? seatsPerTurn : 5));
  const [maxTeamText, setMaxTeamText] = useState(String(initial.maxTeamSize ?? 5));
  const [turnsNeededText, setTurnsNeededText] = useState(String(initial.turnsNeeded ?? 1));
  const [courseIds, setCourseIds] = useState<string[] | null>(initial.courseIds ?? null);
  const [courseOverrides, setCourseOverrides] = useState<HardwareCourseOverride[]>(initial.courseOverrides ?? []);
  const [formKey, setFormKey] = useState(0);

  const count = Math.max(0, Math.min(50, Math.trunc(Number(units) || 0)));
  const seats = bookingMode === "seats" ? Math.max(2, Math.min(50, Math.trunc(Number(seatsText) || 5))) : 1;
  const usesTeamSettings = bookingMode === "team_unit" && teamsMode !== "off";
  const maxTeam = usesTeamSettings ? teamsMaxSize : Math.max(2, Math.min(50, Math.trunc(Number(maxTeamText) || 5)));
  const step = (d: number) => setUnits(String(Math.max(0, Math.min(50, count + d))));

  const open = () => {
    setUnits(String(initial.inService));
    setBookingMode(initMode);
    setSeatsText(String(seatsPerTurn > 1 ? seatsPerTurn : 5));
    setMaxTeamText(String(initial.maxTeamSize ?? 5));
    setTurnsNeededText(String(initial.turnsNeeded ?? 1));
    setCourseIds(initial.courseIds ?? null);
    setCourseOverrides(initial.courseOverrides ?? []);
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const modeBtn = (active: boolean) =>
    `min-h-10 sm:min-h-8 flex-1 cursor-pointer rounded-md border px-2.5 py-2 text-xs font-semibold transition-colors ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  const capacityNote =
    bookingMode === "team_unit"
      ? `Up to ${count} ${count === 1 ? "team" : "teams"} (of up to ${maxTeam}) per time slot.`
      : bookingMode === "solo"
        ? `Up to ${count} ${count === 1 ? "student" : "students"} per time slot (1 per unit).`
        : `Up to ${count * seats} students per time slot (${count} ${count === 1 ? "bench" : "benches"} of ${seats}).`;

  const consequence =
    count === initial.inService
      ? capacityNote
      : count > initial.inService
        ? `Adds ${count - initial.inService} ${count - initial.inService === 1 ? "unit" : "units"}: ${capacityNote} People waiting for a spot are notified.`
        : count === 0
          ? "Pauses this hardware: students can't book it, its details are kept. To remove it for good, use Delete hardware."
          : `Parks ${initial.inService - count} ${initial.inService - count === 1 ? "unit" : "units"} without upcoming bookings. Existing bookings are never cancelled.`;

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="edit" className="h-3.5 w-3.5" />
        Edit
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(36rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Edit hardware</h2>
              <p className="muted mt-0.5 text-xs">Changes apply safely without cancelling any existing student bookings.</p>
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

          <form key={formKey} id={formId} action={handleAction} className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <input type="hidden" name="lab_group_id" value={labGroupId} />
            <input type="hidden" name="booking_mode" value={bookingMode} />
            {bookingMode !== "seats" && <input type="hidden" name="seats_per_turn" value="1" />}
            {usesTeamSettings && <input type="hidden" name="max_team_size" value={teamsMaxSize} />}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.35fr_1fr]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-name`}>Hardware name</label>
                <input id={`${uid}-name`} name="name" required maxLength={60} defaultValue={initial.name} className={field} />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-labs`}>Used for (optional)</label>
                <input id={`${uid}-labs`} name="labs" maxLength={40} defaultValue={initial.labs} placeholder="e.g. Labs 1–2" className={field} />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="label text-xs">How each unit is booked</span>
              <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Booking mode">
                <button type="button" aria-pressed={bookingMode === "solo"} onClick={() => setBookingMode("solo")} className={modeBtn(bookingMode === "solo")}>
                  1 person / unit
                </button>
                <button type="button" aria-pressed={bookingMode === "team_unit"} onClick={() => setBookingMode("team_unit")} className={modeBtn(bookingMode === "team_unit")}>
                  1 team / unit
                </button>
                <button type="button" aria-pressed={bookingMode === "seats"} onClick={() => setBookingMode("seats")} className={modeBtn(bookingMode === "seats")}>
                  Shared bench
                </button>
              </div>
              <p className="muted text-xs">
                {bookingMode === "solo"
                  ? "One student books one unit alone. No seat-count picker is shown."
                  : bookingMode === "team_unit"
                    ? teamsMode !== "off"
                      ? `Fixed lab teams are active (${teamsMode === "required" ? "Required" : "Optional"}, up to ${teamsMaxSize} members) — teammates are attached automatically when a team books.`
                      : "One person reserves the whole unit for their team and lists teammates (or shares a join link) so teammates get reminders and don't double-book."
                    : "Open bench: multiple students or teams can share one unit up to the seat limit."}
              </p>
              {teamsMode === "required" && bookingMode !== "team_unit" && (
                <p className="rounded-lg border border-accent/35 bg-accent-soft/50 px-3 py-2 text-xs text-fg">
                  Lab teams are set to <b>Required</b>. Switch this hardware to <b>1 team / unit</b> if one fixed team should occupy the entire unit.
                </p>
              )}
              {bookingMode !== initMode && upcomingStats.bookings > 0 && (
                <div className="flex flex-col gap-2.5 rounded-lg border border-warn-border bg-warn-bg px-3.5 py-3 text-xs text-fg">
                  <p className="font-semibold text-warn">
                    Affects {upcomingStats.bookings} active upcoming {upcomingStats.bookings === 1 ? "booking" : "bookings"}
                    {upcomingStats.teammates > 0
                      ? ` (${upcomingStats.teammates} listed ${upcomingStats.teammates === 1 ? "teammate" : "teammates"})`
                      : upcomingStats.multiSeat > 0
                        ? ` (${upcomingStats.multiSeat} with multiple seats)`
                        : ""}
                    {" "}— none will be cancelled.
                  </p>
                  <p className="muted leading-relaxed">
                    {initMode === "seats" && bookingMode !== "seats"
                      ? "Existing multi-seat bookings stay active and full; empty units switch immediately to the new mode."
                      : initMode !== "seats" && bookingMode === "seats"
                        ? "Existing reservations stay active. Empty units immediately become shared benches."
                        : initMode === "team_unit" && bookingMode === "solo"
                          ? upcomingStats.teammates > 0
                            ? "Existing bookings stay active. Already-listed teammates remain attached and visible on Manage booking unless removed."
                            : "Existing bookings stay active as 1 person / unit."
                          : "Existing bookings stay active, and bookers gain the option to list teammates or share a team join link."}
                  </p>
                  {initMode !== "seats" && bookingMode === "seats" && (
                    <label className="flex cursor-pointer items-start gap-2 text-xs text-fg">
                      <input type="checkbox" name="keep_existing_private" defaultChecked className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        <b>Keep existing booked units private</b> (prevent strangers from joining remaining seats on already-booked units; new bookings open as shared benches).
                      </span>
                    </label>
                  )}
                  <label className="flex cursor-pointer items-start gap-2 text-xs text-fg">
                    <input type="checkbox" name="notify_students" className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>Email affected students about this change (unchecked by default so testing doesn&apos;t send emails).</span>
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {bookingMode === "seats" && (
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-seats`}>Students per bench</label>
                  <input
                    id={`${uid}-seats`}
                    name="seats_per_turn"
                    type="number"
                    min={2}
                    max={50}
                    required
                    value={seatsText}
                    onChange={(e) => setSeatsText(e.target.value)}
                    className={`${field} tabular-nums`}
                  />
                </div>
              )}
              {bookingMode === "team_unit" && !usesTeamSettings && (
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-team-size`}>Max people per team</label>
                  <input
                    id={`${uid}-team-size`}
                    name="max_team_size"
                    type="number"
                    min={2}
                    max={50}
                    required
                    value={maxTeamText}
                    onChange={(e) => setMaxTeamText(e.target.value)}
                    className={`${field} tabular-nums`}
                  />
                </div>
              )}
              <div>
                <label className="label text-xs" htmlFor={`${uid}-turns-needed`}>
                  Turns needed per {bookingMode === "team_unit" ? "team" : "student"}
                </label>
                <input
                  id={`${uid}-turns-needed`}
                  name="turns_needed"
                  type="number"
                  min={1}
                  max={20}
                  required
                  value={turnsNeededText}
                  onChange={(e) => setTurnsNeededText(e.target.value)}
                  className={`${field} tabular-nums`}
                />
                <p className="muted mt-1 text-[11px]">Used for the Capacity forecast (e.g. 2 if this hardware covers Labs 1 &amp; 2).</p>
              </div>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-units`}>Units in service</label>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-secondary btn-sm !w-10 !px-0" onClick={() => step(-1)} disabled={count <= 0} aria-label="One unit fewer">
                  −
                </button>
                <input
                  id={`${uid}-units`}
                  name="count"
                  type="number"
                  min={0}
                  max={50}
                  required
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                  className={`${field} !w-20 text-center tabular-nums`}
                />
                <button type="button" className="btn-secondary btn-sm !w-10 !px-0" onClick={() => step(1)} disabled={count >= 50} aria-label="One unit more">
                  +
                </button>
              </div>
              <p className={`mt-1.5 text-xs ${count === 0 && initial.inService > 0 ? "text-warn" : "muted"}`} aria-live="polite">
                {consequence}
              </p>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Note for students (optional, shown on Manage booking and in emails)</label>
              <textarea id={`${uid}-note`} name="note" rows={2} maxLength={300} defaultValue={initial.note} placeholder="e.g. Bring a USB-C cable" className="field !min-h-[4.25rem] !py-2 text-sm" />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5 text-sm">
              <input
                type="checkbox"
                name="allow_unit_choice"
                defaultChecked={Boolean(initial.allowUnitChoice)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span>
                <span className="font-semibold">Let students choose a specific unit</span>
                <span className="muted mt-0.5 block text-xs">
                  Useful when units differ (e.g. 4 GB vs 8 GB Raspberry Pi). Shows each unit&apos;s name &amp; specs on the booking form.
                </span>
              </span>
            </label>

            <HardwareCourseRulesField
              courses={courses}
              defaultMode={bookingMode}
              defaultSeats={seats}
              defaultMaxTeamSize={maxTeam}
              courseIds={courseIds}
              onCourseIdsChange={setCourseIds}
              overrides={courseOverrides}
              onOverridesChange={setCourseOverrides}
            />
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <div className="flex items-center gap-2">{dangerAction}</div>
            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <SubmitButton form={formId} className="btn btn-sm" pendingLabel="Saving…">
                Save changes
              </SubmitButton>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
