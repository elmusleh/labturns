"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { HardwarePickerField } from "@/components/HardwarePicker";
import { Icon } from "@/components/Icon";
import type { HardwareOption } from "@/lib/hardware-selection";
import { estimateTurnCount } from "@/lib/recurrence";

type Props = {
  action: (formData: FormData) => Promise<void>;
  sessionId: string;
  /** e.g. "Wed 9 Dec · 09:45–13:00", shown in the dialog header. */
  when: string;
  types: string[];
  knownRooms: string[];
  /** Staff suggested for the contact field ("Lab assistant · email"); any text still works. */
  contactSuggestions?: string[];
  /** Hardware types for this lab, shown inline when not a past session. */
  hardwareGroups?: HardwareOption[];
  /** Active booking counts per hardware group id (groups with >0 stay locked/checked). */
  bookedCounts?: Record<string, number>;
  /** Total active bookings in this session; date/time is editable only when 0 and not past. */
  bookedTotal?: number;
  past?: boolean;
  defaultTurnMinutes?: number | null;
  defaultGapMinutes?: number | null;
  initial: {
    title: string;
    kind: string;
    day: string;
    start: string;
    end: string;
    turnMinutes: number | null;
    gapMinutes: number;
    room: string;
    maxPeople: string;
    contact: string;
    note: string;
    includedGroupIds: string[] | null;
  };
  /** Cancel / Restore / Delete confirm buttons, shown bottom-left away from Save. */
  dangerActions?: ReactNode;
};

/**
 * Unified edit dialog for a session: title, type, date/time & turns (when unbooked),
 * hardware selection (preserving booked hardware), room, room limit, contact, and note.
 * Destructive actions live in the footer, bottom-left, apart from Save.
 */
export function EditSessionModal({
  action,
  sessionId,
  when,
  types,
  knownRooms,
  contactSuggestions = [],
  hardwareGroups = [],
  bookedCounts = {},
  bookedTotal = 0,
  past = false,
  defaultTurnMinutes = null,
  defaultGapMinutes = null,
  initial,
  dangerActions,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const formId = `${uid}-form`;
  const headingId = `${uid}-heading`;
  const roomList = `${uid}-rooms`;
  const field = "field !min-h-10 !py-1.5 text-sm";
  const canEditSchedule = !past && bookedTotal === 0;

  const initTurnMode = (): "default" | "whole" | "custom" => {
    if (initial.turnMinutes === null) return "default";
    const dur = Math.max(0, (Date.parse(`2000-01-01T${initial.end}:00Z`) - Date.parse(`2000-01-01T${initial.start}:00Z`)) / 60_000);
    if (defaultTurnMinutes && initial.turnMinutes === Math.max(15, Math.min(240, Math.round(dur) || 60)) && initial.turnMinutes !== defaultTurnMinutes) {
      return "whole";
    }
    return "custom";
  };
  const initGapMode = (): "default" | "none" | "custom" => {
    const defGap = Math.max(0, defaultGapMinutes ?? 0);
    if (initial.gapMinutes === defGap) return "default";
    return initial.gapMinutes === 0 ? "none" : "custom";
  };

  const [formKey, setFormKey] = useState(0);
  const [day, setDay] = useState(initial.day);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [turnMode, setTurnMode] = useState<"default" | "whole" | "custom">(initTurnMode);
  const [turnVal, setTurnVal] = useState(String(initial.turnMinutes ?? defaultTurnMinutes ?? 60));
  const [gapMode, setGapMode] = useState<"default" | "none" | "custom">(initGapMode);
  const [gapVal, setGapVal] = useState(
    String(initial.gapMinutes > 0 ? initial.gapMinutes : defaultGapMinutes && defaultGapMinutes > 0 ? defaultGapMinutes : 15),
  );
  const [includedGroupIds, setIncludedGroupIds] = useState<string[] | null>(initial.includedGroupIds);

  const sessionMinutes = Math.max(0, (Date.parse(`2000-01-01T${end}:00Z`) - Date.parse(`2000-01-01T${start}:00Z`)) / 60_000) || 0;
  const wholeSessionMin = Math.max(15, Math.min(240, Math.round(sessionMinutes) || 60));
  const effectiveTurnMin =
    turnMode === "whole"
      ? Math.max(15, sessionMinutes)
      : turnMode === "custom"
        ? Number(turnVal) >= 15
          ? Number(turnVal)
          : defaultTurnMinutes ?? Math.max(15, sessionMinutes)
        : defaultTurnMinutes ?? Math.max(15, sessionMinutes);
  const effectiveGapMin =
    gapMode === "none"
      ? 0
      : gapMode === "custom"
        ? Math.max(0, Number(gapVal) || 0)
        : Math.max(0, defaultGapMinutes ?? 0);
  const submittedTurnMinutes =
    turnMode === "default"
      ? ""
      : turnMode === "whole"
        ? defaultTurnMinutes
          ? String(wholeSessionMin)
          : ""
        : turnVal;
  const submittedGapMinutes = String(effectiveGapMin);
  const timeInvalid = canEditSchedule && end <= start;
  const turnCount = useMemo(
    () => (canEditSchedule && !timeInvalid ? estimateTurnCount(start, end, effectiveTurnMin, effectiveGapMin) : 0),
    [canEditSchedule, timeInvalid, start, end, effectiveTurnMin, effectiveGapMin],
  );

  const segBtn = (active: boolean) =>
    `flex-1 cursor-pointer rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
      active ? "bg-surface text-fg shadow-[var(--shadow-xs)]" : "muted hover:text-fg"
    }`;

  const open = () => {
    setFormKey((k) => k + 1);
    setDay(initial.day);
    setStart(initial.start);
    setEnd(initial.end);
    setTurnMode(initTurnMode());
    setTurnVal(String(initial.turnMinutes ?? defaultTurnMinutes ?? 60));
    setGapMode(initGapMode());
    setGapVal(
      String(initial.gapMinutes > 0 ? initial.gapMinutes : defaultGapMinutes && defaultGapMinutes > 0 ? defaultGapMinutes : 15),
    );
    setIncludedGroupIds(initial.includedGroupIds);
    dialog.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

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
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(42rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Edit session</h2>
              <p className="muted mt-0.5 text-xs tabular-nums">
                {canEditSchedule
                  ? `${when} · no bookings yet, so you can edit date, time, turns, and hardware.`
                  : `${when} · date & time are locked${bookedTotal > 0 ? ` (${bookedTotal} active ${bookedTotal === 1 ? "booking" : "bookings"})` : ""}; use Duplicate to create a new slot.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-8 !w-8 !px-0 shrink-0"
            >
              ×
            </button>
          </div>

          <form key={formKey} id={formId} action={handleAction} className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <input type="hidden" name="sessionId" value={sessionId} />

            {/* Title & Type */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-title`}>Title (optional)</label>
                <input id={`${uid}-title`} name="title" defaultValue={initial.title} maxLength={80} placeholder="e.g. Lab 3 · Controller tuning" className={field} />
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-kind`}>Type</label>
                <select id={`${uid}-kind`} name="kind" defaultValue={initial.kind} className={field}>
                  {types.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                  <option value="">No label</option>
                </select>
              </div>
            </div>

            {/* Date, Time & Turns (editable only when 0 bookings and not past) */}
            {canEditSchedule && (
              <div className="flex flex-col gap-3 border-t border-line pt-3.5">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-day`}>Date</label>
                    <input id={`${uid}-day`} name="day" type="date" required value={day} onChange={(e) => setDay(e.target.value)} className={`${field} tabular-nums`} />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-start`}>Start</label>
                    <input id={`${uid}-start`} name="start" type="time" required value={start} onChange={(e) => setStart(e.target.value)} className={`${field} tabular-nums`} />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-end`}>End</label>
                    <input id={`${uid}-end`} name="end" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} className={`${field} tabular-nums`} />
                  </div>
                </div>
                {timeInvalid && <p className="text-xs font-medium text-bad">End time must be after start time.</p>}

                <input type="hidden" name="turn_minutes" value={submittedTurnMinutes} />
                <input type="hidden" name="gap_minutes" value={submittedGapMinutes} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <span className="label text-xs">Turn length</span>
                    <div className="inline-flex rounded-lg border border-line bg-surface-muted p-0.5" role="group" aria-label="Turn length">
                      <button type="button" aria-pressed={turnMode === "default"} onClick={() => setTurnMode("default")} className={segBtn(turnMode === "default")}>
                        {defaultTurnMinutes ? `Default (${defaultTurnMinutes}m)` : "Whole session"}
                      </button>
                      {defaultTurnMinutes && (
                        <button type="button" aria-pressed={turnMode === "whole"} onClick={() => setTurnMode("whole")} className={segBtn(turnMode === "whole")}>
                          Whole
                        </button>
                      )}
                      <button type="button" aria-pressed={turnMode === "custom"} onClick={() => setTurnMode("custom")} className={segBtn(turnMode === "custom")}>
                        Custom
                      </button>
                    </div>
                    {turnMode === "custom" && (
                      <div className="flex items-center gap-2">
                        <label className="sr-only" htmlFor={`${uid}-tm`}>Custom turn length in minutes</label>
                        <input id={`${uid}-tm`} type="number" min={15} max={240} step={5} required value={turnVal} onChange={(e) => setTurnVal(e.target.value)} className={`${field} tabular-nums`} />
                        <span className="muted shrink-0 text-xs">min</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="label text-xs">Break between turns</span>
                    <div className="inline-flex rounded-lg border border-line bg-surface-muted p-0.5" role="group" aria-label="Break between turns">
                      <button type="button" aria-pressed={gapMode === "default"} onClick={() => setGapMode("default")} className={segBtn(gapMode === "default")}>
                        {defaultGapMinutes && defaultGapMinutes > 0 ? `Default (${defaultGapMinutes}m)` : "None"}
                      </button>
                      {defaultGapMinutes && defaultGapMinutes > 0 && (
                        <button type="button" aria-pressed={gapMode === "none"} onClick={() => setGapMode("none")} className={segBtn(gapMode === "none")}>
                          None
                        </button>
                      )}
                      <button type="button" aria-pressed={gapMode === "custom"} onClick={() => setGapMode("custom")} className={segBtn(gapMode === "custom")}>
                        Custom
                      </button>
                    </div>
                    {gapMode === "custom" && (
                      <div className="flex items-center gap-2">
                        <label className="sr-only" htmlFor={`${uid}-gap`}>Custom break in minutes</label>
                        <input id={`${uid}-gap`} type="number" min={5} max={120} step={5} required value={gapVal} onChange={(e) => setGapVal(e.target.value)} className={`${field} tabular-nums`} />
                        <span className="muted shrink-0 text-xs">min</span>
                      </div>
                    )}
                  </div>
                </div>
                {!timeInvalid && turnCount > 0 && (
                  <p className="muted text-xs tabular-nums">
                    Creates <b className="text-fg">{turnCount} {turnCount === 1 ? "turn" : "turns"}</b> per unit · {Math.round(effectiveTurnMin)} min {turnCount === 1 ? "turn" : "turns"}
                    {effectiveGapMin > 0 ? ` · ${effectiveGapMin} min break` : " · no break"}
                  </p>
                )}
              </div>
            )}

            {/* Hardware selection (merged into Edit) */}
            {!past && hardwareGroups.length > 0 && (
              <div className="border-t border-line pt-3.5">
                <HardwarePickerField
                  groups={hardwareGroups}
                  value={includedGroupIds}
                  onChange={setIncludedGroupIds}
                  lockedCounts={bookedCounts}
                  subtitle="Choose which hardware options students can book in this session."
                />
              </div>
            )}

            {/* Room, Room limit, Contact & Note */}
            <div className="grid grid-cols-1 gap-3 border-t border-line pt-3.5 sm:grid-cols-2">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-room`}>Room (optional)</label>
                <input
                  id={`${uid}-room`}
                  name="room"
                  defaultValue={initial.room}
                  maxLength={80}
                  list={knownRooms.length > 0 ? roomList : undefined}
                  placeholder="e.g. B 1.23"
                  className={field}
                />
                {knownRooms.length > 0 && (
                  <datalist id={roomList}>
                    {knownRooms.map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>
                )}
              </div>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-max`}>Room limit (people at once)</label>
                <input id={`${uid}-max`} name="max_people" type="number" min={1} max={500} defaultValue={initial.maxPeople} placeholder="No limit" className={`${field} tabular-nums`} />
              </div>
              <div className="sm:col-span-2">
                <label className="label text-xs" htmlFor={`${uid}-contact`}>Contact on the day (optional)</label>
                <input
                  id={`${uid}-contact`}
                  name="contact"
                  defaultValue={initial.contact}
                  maxLength={160}
                  list={contactSuggestions.length > 0 ? `${uid}-contacts` : undefined}
                  placeholder="Pick a staff member or type an email"
                  className={field}
                />
                {contactSuggestions.length > 0 && (
                  <datalist id={`${uid}-contacts`}>
                    {contactSuggestions.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="label text-xs" htmlFor={`${uid}-note`}>Note for students (optional)</label>
                <textarea id={`${uid}-note`} name="note" defaultValue={initial.note} maxLength={500} rows={2} placeholder="Shown on the schedule for this session" className="field !min-h-[4.25rem] !py-2 text-sm" />
              </div>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">{dangerActions}</div>
            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
                Close
              </button>
              <button type="submit" form={formId} disabled={timeInvalid} className="btn btn-sm">
                Save changes
              </button>
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
