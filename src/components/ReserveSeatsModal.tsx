"use client";

import { useId, useRef, useState } from "react";
import type { CourseOption } from "@/components/CourseScopeAndQuotasField";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";

export type ReserveSessionOption = {
  id: string;
  label: string;
  slots: { at: string; label: string }[];
  courseIds?: string[] | null;
};

export type ReserveHardwareOption = {
  id: string;
  name: string;
  /** Students one group of this hardware holds. */
  seats: number;
};

type Props = {
  action: (formData: FormData) => Promise<void>;
  returnTo: string;
  sessions: ReserveSessionOption[];
  defaultSessionId?: string;
  hardware: ReserveHardwareOption[];
  courses?: CourseOption[];
  defaultCourseId?: string | null;
};

/**
 * Modal for manually reserving seats for walk-ins or students from any view on Admin → Bookings.
 * Matches AddSessionModal and AddHardwareModal for consistent admin UX.
 */
export function ReserveSeatsModal({
  action,
  returnTo,
  sessions,
  defaultSessionId,
  hardware,
  courses = [],
  defaultCourseId = null,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;

  const initialSessionId =
    (defaultSessionId && sessions.some((s) => s.id === defaultSessionId) ? defaultSessionId : sessions[0]?.id) ?? "";
  const initialHardwareId = hardware[0]?.id ?? "";
  const initialCourseId =
    (defaultCourseId && courses.some((c) => c.id === defaultCourseId) ? defaultCourseId : courses[0]?.id) ?? "";

  const [sessionId, setSessionId] = useState(initialSessionId);
  const [startsAt, setStartsAt] = useState("any");
  const [hardwareId, setHardwareId] = useState(initialHardwareId);
  const [courseId, setCourseId] = useState(initialCourseId);
  const [seats, setSeats] = useState("1");
  const [email, setEmail] = useState("");

  const canReserve = sessions.length > 0 && hardware.length > 0;
  const activeSession = sessions.find((s) => s.id === sessionId) ?? sessions[0];
  const eligibleCourses =
    courses.length === 0
      ? []
      : !activeSession?.courseIds || activeSession.courseIds.length === 0
        ? courses
        : courses.filter((c) => activeSession.courseIds!.includes(c.id));
  const effectiveCourseId = eligibleCourses.some((c) => c.id === courseId)
    ? courseId
    : (eligibleCourses[0]?.id ?? "");
  // The choice of students follows the chosen hardware's group size.
  const maxSeats = Math.max(1, hardware.find((h) => h.id === hardwareId)?.seats ?? 1);

  const open = () => {
    setSessionId(initialSessionId);
    setStartsAt("any");
    setHardwareId(initialHardwareId);
    setCourseId(initialCourseId);
    setSeats("1");
    setEmail("");
    dialog.current?.showModal();
  };

  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      dialog.current?.close();
    }
  };

  if (!canReserve) return null;

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={open}>
        <Icon name="plus" />
        Reserve seats
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(34rem,calc(100vw-3rem))] dark:ring-white/10"
      >
        <form action={handleAction} className="flex max-h-[92vh] flex-col">
          <input type="hidden" name="return" value={returnTo} />

          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={headingId} className="text-lg font-bold">Reserve seats manually</h2>
              <p className="muted mt-0.5 text-xs">
                Picks a free unit of the chosen hardware automatically.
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
            {eligibleCourses.length > 1 ? (
              <div>
                <label className="label text-xs" htmlFor={`${uid}-course`}>Course</label>
                <select
                  id={`${uid}-course`}
                  name="courseId"
                  value={effectiveCourseId}
                  onChange={(e) => setCourseId(e.target.value)}
                  className="field !min-h-10 !py-1.5 text-sm"
                >
                  {eligibleCourses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code ? `${c.code} · ${c.name}` : c.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : eligibleCourses.length === 1 ? (
              <input type="hidden" name="courseId" value={eligibleCourses[0]!.id} />
            ) : null}

            <div>
              <label className="label text-xs" htmlFor={`${uid}-session`}>Session</label>
              <select
                id={`${uid}-session`}
                name="sessionId"
                value={sessionId}
                onChange={(e) => {
                  setSessionId(e.target.value);
                  setStartsAt("any");
                }}
                className="field !min-h-10 !py-1.5 text-sm"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-time`}>Time</label>
              <select
                id={`${uid}-time`}
                name="startsAt"
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className="field !min-h-10 !py-1.5 text-sm"
              >
                <option value="any">Any available time</option>
                {(activeSession?.slots ?? []).map((sl) => (
                  <option key={sl.at} value={sl.at}>
                    {sl.label}
                  </option>
                ))}
              </select>
            </div>

            <div className={maxSeats > 1 ? "grid grid-cols-1 gap-3 sm:grid-cols-[1fr_7.5rem]" : ""}>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-hw`}>Hardware</label>
                <select
                  id={`${uid}-hw`}
                  name="hardwareId"
                  value={hardwareId}
                  onChange={(e) => {
                    setHardwareId(e.target.value);
                    const next = hardware.find((h) => h.id === e.target.value)?.seats ?? 1;
                    if (Number(seats) > next) setSeats(String(next));
                  }}
                  className="field !min-h-10 !py-1.5 text-sm"
                >
                  {hardware.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </div>
              {maxSeats > 1 ? (
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-seats`}>Students</label>
                  <select
                    id={`${uid}-seats`}
                    name="seats"
                    value={seats}
                    onChange={(e) => setSeats(e.target.value)}
                    className="field !min-h-10 !py-1.5 text-sm tabular-nums"
                  >
                    {Array.from({ length: maxSeats }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <input type="hidden" name="seats" value="1" />
              )}
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-email`}>Student email (optional)</label>
              <input
                id={`${uid}-email`}
                name="email"
                type="email"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Notify by email…"
                className="field !min-h-10 !py-1.5 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button
              type="button"
              className="btn-secondary btn-sm"
              onClick={() => dialog.current?.close()}
            >
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" pendingLabel="Reserving…">
              Reserve seats
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
