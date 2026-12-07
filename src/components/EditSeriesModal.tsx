"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { HardwarePickerField } from "@/components/HardwarePicker";
import { SubmitButton } from "@/components/SubmitButton";
import type { HardwareOption } from "@/lib/hardware-selection";
import { sessionKindLabel } from "@/lib/schedule";

const ADD_NEW_TYPE = "__add_new__";

export type EditableSeries = {
  id: string;
  title: string | null;
  kind: string;
  room: string | null;
  max_people: number | null;
  contact: string | null;
  note: string | null;
  included_group_ids: string[] | null;
  scheduleLabel: string;
};

type Props = {
  action: (formData: FormData) => Promise<void>;
  series: EditableSeries;
  upcomingCount: number;
  sessionTypes: string[];
  knownRooms: string[];
  hardwareGroups?: HardwareOption[];
  /** Staff suggested for the contact field ("Lab assistant · email"); any text still works. */
  contactSuggestions?: string[];
};

/**
 * Framed modal dialog to edit a recurring schedule's shared metadata (title, type, room,
 * room limit, contact, note) and optionally propagate those changes to all upcoming sessions.
 */
export function EditSeriesModal({
  action,
  series,
  upcomingCount,
  sessionTypes,
  knownRooms,
  hardwareGroups = [],
  contactSuggestions = [],
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const customTypeInput = useRef<HTMLInputElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const roomListId = `${uid}-rooms`;

  const initKindLabel = sessionKindLabel(series.kind);
  const availableTypes = useMemo(() => {
    if (!initKindLabel) return sessionTypes;
    if (sessionTypes.some((t) => t.toLowerCase() === initKindLabel.toLowerCase())) return sessionTypes;
    return [initKindLabel, ...sessionTypes];
  }, [sessionTypes, initKindLabel]);

  const [title, setTitle] = useState(series.title ?? "");
  const [selectedType, setSelectedType] = useState(initKindLabel);
  const [customType, setCustomType] = useState("");
  const [room, setRoom] = useState(series.room ?? "");
  const [maxPeople, setMaxPeople] = useState(series.max_people ? String(series.max_people) : "");
  const [contact, setContact] = useState(series.contact ?? "");
  const [note, setNote] = useState(series.note ?? "");
  const [includedGroupIds, setIncludedGroupIds] = useState<string[] | null>(series.included_group_ids ?? null);
  const [applyFuture, setApplyFuture] = useState(upcomingCount > 0);

  const addingCustomType = selectedType === ADD_NEW_TYPE;
  const effectiveKind = addingCustomType ? customType.trim() : selectedType;
  const customTypeInvalid = addingCustomType && customType.trim().length === 0;
  const roomChanged = (room.trim() || null) !== (series.room?.trim() || null);

  const open = () => {
    setTitle(series.title ?? "");
    setSelectedType(initKindLabel);
    setCustomType("");
    setRoom(series.room ?? "");
    setMaxPeople(series.max_people ? String(series.max_people) : "");
    setContact(series.contact ?? "");
    setNote(series.note ?? "");
    setIncludedGroupIds(series.included_group_ids ?? null);
    setApplyFuture(upcomingCount > 0);
    dialog.current?.showModal();
    window.requestAnimationFrame(() => titleInput.current?.focus());
  };

  const handleTypeSelect = (val: string) => {
    setSelectedType(val);
    if (val === ADD_NEW_TYPE) {
      window.requestAnimationFrame(() => customTypeInput.current?.focus());
    }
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
        <Icon name="edit" className="h-3.5 w-3.5 shrink-0" />
        <span>Edit</span>
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(38rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form action={handleAction} className="flex max-h-[94dvh] flex-col">
          <input type="hidden" name="seriesId" value={series.id} />
          <input type="hidden" name="kind" value={effectiveKind} />
          <input type="hidden" name="apply_future" value={applyFuture ? "yes" : "no"} />

          <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/35 px-4 py-3.5 sm:px-6 sm:py-4">
            <div className="min-w-0">
              <p className="eyebrow">Recurring schedule</p>
              <h2 id={headingId} className="text-xl font-extrabold">Edit recurring schedule</h2>
              <p className="muted mt-0.5 text-xs">{series.scheduleLabel}</p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-9 !w-9 !px-0 shrink-0"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1.35fr_1fr]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-title`}>Title (optional)</label>
                <input
                  ref={titleInput}
                  id={`${uid}-title`}
                  name="title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. Lab 3: Balance Control"
                  className="field text-sm"
                />
              </div>

              <div>
                <label className="label text-xs" htmlFor={`${uid}-type`}>Session type</label>
                <select
                  id={`${uid}-type`}
                  value={selectedType}
                  onChange={(e) => handleTypeSelect(e.target.value)}
                  className="field text-sm"
                >
                  {availableTypes.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                  <option value="">No label</option>
                  <option value={ADD_NEW_TYPE}>+ Add new type…</option>
                </select>
              </div>
            </div>

            {addingCustomType && (
              <div className="-mt-1 rounded-xl border border-accent-border bg-accent-soft/40 p-3.5">
                <label className="label text-xs" htmlFor={`${uid}-custom-type`}>New session type name</label>
                <input
                  ref={customTypeInput}
                  id={`${uid}-custom-type`}
                  type="text"
                  maxLength={40}
                  required
                  value={customType}
                  onChange={(e) => setCustomType(e.target.value)}
                  placeholder="e.g. Official, Workshop, Open practice"
                  className="field !min-h-10 !py-1.5 text-sm"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[1.35fr_1fr]">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-room`}>Room / location (optional)</label>
                <input
                  id={`${uid}-room`}
                  name="room"
                  list={knownRooms.length > 0 ? roomListId : undefined}
                  value={room}
                  onChange={(e) => setRoom(e.target.value)}
                  maxLength={80}
                  placeholder="e.g. Room C120, Robotics Lab"
                  className="field text-sm"
                />
                {knownRooms.length > 0 && (
                  <datalist id={roomListId}>
                    {knownRooms.map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>
                )}
              </div>

              <div>
                <label className="label text-xs" htmlFor={`${uid}-mp`}>Room limit (optional)</label>
                <input
                  id={`${uid}-mp`}
                  name="max_people"
                  type="number"
                  min={1}
                  max={500}
                  value={maxPeople}
                  onChange={(e) => setMaxPeople(e.target.value)}
                  placeholder="no limit"
                  className="field text-sm"
                />
              </div>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-contact`}>Room contact (optional)</label>
              <input
                id={`${uid}-contact`}
                name="contact"
                maxLength={160}
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                list={contactSuggestions.length > 0 ? `${uid}-contacts` : undefined}
                placeholder="Pick a staff member or type an email"
                className="field text-sm"
              />
              {contactSuggestions.length > 0 && (
                <datalist id={`${uid}-contacts`}>
                  {contactSuggestions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              )}
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-note`}>Description / note (optional)</label>
              <textarea
                id={`${uid}-note`}
                name="note"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional instructions shown on the schedule…"
                className="field !min-h-[4.5rem] !py-2 text-sm"
              />
            </div>

            {hardwareGroups.length > 0 && (
              <HardwarePickerField
                groups={hardwareGroups}
                value={includedGroupIds}
                onChange={setIncludedGroupIds}
                subtitle="Choose which hardware options are available in this recurring schedule."
              />
            )}

            {upcomingCount > 0 && (
              <div className="rounded-xl border border-line bg-surface-muted/45 p-3.5 text-sm">
                <label className="flex cursor-pointer items-start gap-2.5 font-medium">
                  <input
                    type="checkbox"
                    checked={applyFuture}
                    onChange={(e) => setApplyFuture(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  <span>
                    Also apply to all <b>{upcomingCount} upcoming {upcomingCount === 1 ? "session" : "sessions"}</b> in this schedule
                  </span>
                </label>
                <p className="muted mt-1.5 pl-6 text-xs">
                  {applyFuture && roomChanged
                    ? "Room changed: students with active bookings in those upcoming sessions will be notified by email. Past sessions are untouched."
                    : "Future sessions generated later will automatically inherit these details. Past sessions are never modified."}
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-line bg-surface-muted/25 px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-6">
            <button
              type="button"
              className="btn-secondary btn-sm w-full sm:w-auto"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <SubmitButton
              className="btn btn-sm w-full sm:w-auto"
              disabled={customTypeInvalid}
              pendingLabel="Saving…"
            >
              {applyFuture && upcomingCount > 0
                ? `Save & update ${upcomingCount} upcoming`
                : "Save schedule"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
