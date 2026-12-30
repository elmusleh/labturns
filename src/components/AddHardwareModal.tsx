"use client";

import { useId, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { HardwareCourseRulesField, type HardwareCourseOverride } from "@/components/HardwareCourseRulesField";
import type { CourseOption } from "@/components/CourseScopeAndQuotasField";
import { SubmitButton } from "@/components/SubmitButton";
import type { TeamsMode } from "@/lib/public";
import type { BookingMode } from "@/lib/schedule";

type Props = {
  action: (formData: FormData) => Promise<void>;
  /** Students per group new hardware starts with (legacy default); null = the admin types it. */
  defaultSeats: number | null;
  teamsMode?: TeamsMode;
  teamsMaxSize?: number;
  courses?: CourseOption[];
};

/**
 * Modal for adding a new hardware type and its initial physical units.
 * Lets staff choose clearly between 1 person per unit, 1 team per unit, or a shared open bench.
 */
export function AddHardwareModal({ action, defaultSeats, teamsMode = "off", teamsMaxSize = 4, courses = [] }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;

  const initMode: BookingMode = teamsMode === "required" ? "team_unit" : defaultSeats === 1 ? "solo" : "seats";
  const defaultTeamStr = String(teamsMaxSize || 4);
  const [name, setName] = useState("");
  const [labs, setLabs] = useState("");
  const [units, setUnits] = useState("1");
  const [note, setNote] = useState("");
  const [bookingMode, setBookingMode] = useState<BookingMode>(initMode);
  const [seats, setSeats] = useState(defaultSeats && defaultSeats > 1 ? String(defaultSeats) : "5");
  const [maxTeamSize, setMaxTeamSize] = useState(defaultTeamStr);
  const [courseIds, setCourseIds] = useState<string[] | null>(null);
  const [courseOverrides, setCourseOverrides] = useState<HardwareCourseOverride[]>([]);

  const unitCount = Math.max(0, Math.min(50, Math.trunc(Number(units) || 0)));
  const seatCount = bookingMode === "seats" ? Math.max(2, Math.min(50, Math.trunc(Number(seats) || 0))) : 1;
  const usesTeamSettings = bookingMode === "team_unit" && teamsMode !== "off";
  const teamCap = usesTeamSettings ? teamsMaxSize : Math.max(2, Math.min(50, Math.trunc(Number(maxTeamSize) || 5)));

  const open = () => {
    setName("");
    setLabs("");
    setUnits("1");
    setNote("");
    setBookingMode(initMode);
    setSeats(defaultSeats && defaultSeats > 1 ? String(defaultSeats) : "5");
    setMaxTeamSize(defaultTeamStr);
    setCourseIds(null);
    setCourseOverrides([]);
    dialog.current?.showModal();
    window.requestAnimationFrame(() => nameInput.current?.focus());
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

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={open}>
        <Icon name="plus" />
        Add hardware
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(36rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form action={handleAction} className="flex max-h-[92vh] flex-col">
          <input type="hidden" name="booking_mode" value={bookingMode} />
          {bookingMode !== "seats" && <input type="hidden" name="seats_per_turn" value="1" />}
          {usesTeamSettings && <input type="hidden" name="max_team_size" value={teamsMaxSize} />}

          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Add hardware</h2>
              <p className="muted mt-0.5 text-xs">
                Each unit in service is one bench per time slot. Choose how students reserve each unit.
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

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1.35fr_1fr]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-name`}>Hardware name</label>
                <input
                  ref={nameInput}
                  id={`${uid}-name`}
                  name="name"
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Inverted pendulum"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-labs`}>Used for (optional)</label>
                <input
                  id={`${uid}-labs`}
                  name="labs"
                  maxLength={40}
                  value={labs}
                  onChange={(e) => setLabs(e.target.value)}
                  placeholder="e.g. Labs 4–5"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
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
                      : "One person books the whole unit exclusively for their team and lists teammates (or shares a join link) so nobody double-books."
                    : "Open bench: teams book multiple seats together and solo students can fill remaining seats."}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-units`}>Units in service</label>
                <input
                  id={`${uid}-units`}
                  name="units"
                  type="number"
                  min={0}
                  max={50}
                  required
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                  className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                />
              </div>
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
                    value={seats}
                    onChange={(e) => setSeats(e.target.value)}
                    placeholder="e.g. 5"
                    className="field !min-h-10 !py-1.5 text-sm tabular-nums"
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
                    value={maxTeamSize}
                    onChange={(e) => setMaxTeamSize(e.target.value)}
                    className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                  />
                </div>
              )}
            </div>

            <p className="muted -mt-2 text-xs tabular-nums">
              {unitCount === 0
                ? "Starts with 0 units — you can add units anytime."
                : bookingMode === "team_unit"
                  ? `Creates ${unitCount} ${unitCount === 1 ? "unit" : "units"} · up to ${unitCount} ${unitCount === 1 ? "team" : "teams"} (of up to ${teamCap}) per time slot.`
                  : bookingMode === "solo"
                    ? `Creates ${unitCount} ${unitCount === 1 ? "unit" : "units"} · up to ${unitCount} ${unitCount === 1 ? "student" : "students"} per time slot.`
                    : `Creates ${unitCount} ${unitCount === 1 ? "unit" : "units"} · up to ${unitCount * seatCount} students per time slot.`}
            </p>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Optional note (Manage booking &amp; emails)</label>
              <textarea
                id={`${uid}-note`}
                name="note"
                rows={2}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional tip for students (e.g. Bring USB-C cable)…"
                className="field !min-h-[4.25rem] !py-2 text-sm"
              />
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-muted/40 px-3 py-2.5 text-sm">
              <input type="checkbox" name="allow_unit_choice" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
              <span>
                <span className="font-semibold">Let students choose a specific unit</span>
                <span className="muted mt-0.5 block text-xs">
                  Useful when units have different specs (e.g. 4 GB vs 8 GB RAM). Leave off for identical units.
                </span>
              </span>
            </label>

            <HardwareCourseRulesField
              courses={courses}
              defaultMode={bookingMode}
              defaultSeats={seatCount}
              defaultMaxTeamSize={teamCap}
              courseIds={courseIds}
              onCourseIdsChange={setCourseIds}
              overrides={courseOverrides}
              onOverridesChange={setCourseOverrides}
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" disabled={!name.trim() || seatCount < 1} pendingLabel="Adding…">
              Add hardware
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
