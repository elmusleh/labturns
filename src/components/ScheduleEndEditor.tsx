"use client";

import { useState } from "react";

type Props = {
  initialEnabled: boolean;
  initialEyebrow: string;
  initialTitle: string;
  initialDeadlineLabel: string;
  initialDeadlineDate: string;
  initialNote: string;
};

const PREVIEW_DAY_FMT = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function formatPreviewDate(isoDate: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  const d = new Date(`${isoDate}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : PREVIEW_DAY_FMT.format(d);
}

/** Admin editor + live student-facing preview for the end-of-schedule callout banner on `/`. */
export function ScheduleEndEditor({
  initialEnabled,
  initialEyebrow,
  initialTitle,
  initialDeadlineLabel,
  initialDeadlineDate,
  initialNote,
}: Props) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [eyebrow, setEyebrow] = useState(initialEyebrow);
  const [title, setTitle] = useState(initialTitle);
  const [deadlineLabel, setDeadlineLabel] = useState(initialDeadlineLabel);
  const [deadlineDate, setDeadlineDate] = useState(initialDeadlineDate);
  const [note, setNote] = useState(initialNote);

  const formattedDate = formatPreviewDate(deadlineDate);

  return (
    <div className="flex flex-col gap-4">
      <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          name="schedule_end_enabled"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Show end-of-schedule banner at the bottom of the schedule page
      </label>

      {!enabled && (
        <>
          <input type="hidden" name="schedule_end_eyebrow" value={eyebrow} />
          <input type="hidden" name="schedule_end_title" value={title} />
          <input type="hidden" name="submission_label" value={deadlineLabel} />
          <input type="hidden" name="submission_date" value={deadlineDate} />
          <input type="hidden" name="schedule_end_note" value={note} />
        </>
      )}

      {enabled && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="schedule_end_eyebrow">Banner label (eyebrow)</label>
              <input
                id="schedule_end_eyebrow"
                name="schedule_end_eyebrow"
                maxLength={120}
                value={eyebrow}
                onChange={(e) => setEyebrow(e.target.value)}
                className="field"
                placeholder="e.g. End of the lab schedule"
              />
            </div>
            <div>
              <label className="label" htmlFor="schedule_end_title">Heading</label>
              <input
                id="schedule_end_title"
                name="schedule_end_title"
                maxLength={200}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="field"
                placeholder="e.g. That was the last lab session. No more are planned."
              />
            </div>
            <div>
              <label className="label" htmlFor="submission_label">Deadline label (optional)</label>
              <input
                id="submission_label"
                name="submission_label"
                maxLength={120}
                value={deadlineLabel}
                onChange={(e) => setDeadlineLabel(e.target.value)}
                className="field"
                placeholder="e.g. Final report submission"
              />
            </div>
            <div>
              <label className="label" htmlFor="submission_date">Deadline date (optional)</label>
              <input
                id="submission_date"
                name="submission_date"
                type="date"
                value={deadlineDate}
                onChange={(e) => setDeadlineDate(e.target.value)}
                className="field"
              />
            </div>
          </div>

          <div>
            <label className="label" htmlFor="schedule_end_note">Message</label>
            <textarea
              id="schedule_end_note"
              name="schedule_end_note"
              maxLength={1000}
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="field"
              placeholder="Guidance for students approaching the end of the lab period…"
            />
          </div>

          {(eyebrow.trim() || title.trim() || formattedDate || note.trim()) && (
            <div className="flex flex-col gap-1.5">
              <p className="muted text-xs font-semibold uppercase tracking-wider">Live preview (as shown to students)</p>
              <aside className="card flex flex-col gap-2 border-accent bg-accent-soft">
                {eyebrow.trim() && <p className="eyebrow">{eyebrow.trim()}</p>}
                {title.trim() && <h3 className="text-xl font-semibold">{title.trim()}</h3>}
                {(formattedDate || note.trim()) && (
                  <p className="whitespace-pre-line">
                    {formattedDate && (
                      <>
                        <b>
                          {deadlineLabel.trim() ? `${deadlineLabel.trim()}: ` : ""}
                          {formattedDate}.
                        </b>
                        {note.trim() ? " " : ""}
                      </>
                    )}
                    {note.trim()}
                  </p>
                )}
              </aside>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
