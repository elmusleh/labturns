"use client";

import { useState } from "react";
import { retentionWarnings, type RetentionMode } from "@/lib/retention";

type Props = {
  initialMode: RetentionMode;
  initialRollingDays: number;
  initialLastRegularDay: string;
  initialDeleteAfter: string;
  initialDeleteProjectAfter: string;
  submissionDate: string | null;
  latestUpcomingSessionDay: string | null;
  activeSeriesCount: number;
};

/**
 * Interactive retention policy editor inside Admin → Settings.
 * Supports Semester mode (fixed purge date + archive) and Rolling mode (year-round lab,
 * automatic cleanup of past records N days after each session ends) with live conflict warnings.
 */
export function RetentionSettingsEditor({
  initialMode,
  initialRollingDays,
  initialLastRegularDay,
  initialDeleteAfter,
  initialDeleteProjectAfter,
  submissionDate,
  latestUpcomingSessionDay,
  activeSeriesCount,
}: Props) {
  const [mode, setMode] = useState<RetentionMode>(initialMode);
  const [rollingDays, setRollingDays] = useState(String(initialRollingDays));
  const [lastRegularDay, setLastRegularDay] = useState(initialLastRegularDay);
  const [deleteAfter, setDeleteAfter] = useState(initialDeleteAfter);
  const [deleteProjectAfter, setDeleteProjectAfter] = useState(initialDeleteProjectAfter);

  const warnings = retentionWarnings({
    retentionMode: mode,
    deleteAfter,
    lastRegularDay: lastRegularDay || null,
    submissionDate,
  });

  const beforeLatestSession =
    mode === "semester" && Boolean(latestUpcomingSessionDay && deleteAfter && deleteAfter < latestUpcomingSessionDay);
  const projectBeforeData = Boolean(deleteProjectAfter && deleteAfter && deleteProjectAfter < deleteAfter);

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="label">Data retention mode</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border-2 p-3 transition ${
              mode === "semester" ? "border-accent bg-accent-soft/60" : "border-line bg-surface hover:border-line-strong"
            }`}
          >
            <input
              type="radio"
              name="retention_mode"
              value="semester"
              checked={mode === "semester"}
              onChange={() => setMode("semester")}
              className="mt-1"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold">Semester / fixed end date</span>
              <span className="muted text-xs">
                Purges all personal data and archives the lab overnight after a fixed date. New sessions and recurring schedules stop at that date.
              </span>
            </span>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-lg border-2 p-3 transition ${
              mode === "rolling" ? "border-accent bg-accent-soft/60" : "border-line bg-surface hover:border-line-strong"
            }`}
          >
            <input
              type="radio"
              name="retention_mode"
              value="rolling"
              checked={mode === "rolling"}
              onChange={() => setMode("rolling")}
              className="mt-1"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold">Rolling / year-round lab</span>
              <span className="muted text-xs">
                Keeps the lab open indefinitely for recurring schedules. Automatically deletes past bookings &amp; waitlist records N days after each session ends.
              </span>
            </span>
          </label>
        </div>
      </fieldset>

      {mode === "semester" ? (
        <>
          <input type="hidden" name="rolling_retention_days" value={rollingDays} />
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="label" htmlFor="last_regular_day">Last regular lab day</label>
              <input
                id="last_regular_day"
                name="last_regular_day"
                type="date"
                value={lastRegularDay}
                onChange={(e) => setLastRegularDay(e.target.value)}
                className="field"
              />
              <p className="muted mt-1 text-sm">Used for the capacity check.</p>
            </div>
            <div>
              <label className="label" htmlFor="delete_after">Delete personal data after</label>
              <input
                id="delete_after"
                name="delete_after"
                type="date"
                required
                min={latestUpcomingSessionDay ?? undefined}
                value={deleteAfter}
                onChange={(e) => setDeleteAfter(e.target.value)}
                className="field"
              />
              <p className="muted mt-1 text-sm">
                Purges all student data and archives this lab overnight. Staff get a warning email 14 days before.
              </p>
            </div>
            <div>
              <label className="label" htmlFor="delete_project_after">Delete lab after (optional)</label>
              <input
                id="delete_project_after"
                name="delete_project_after"
                type="date"
                min={deleteAfter || undefined}
                value={deleteProjectAfter}
                onChange={(e) => setDeleteProjectAfter(e.target.value)}
                className="field"
              />
              <p className="muted mt-1 text-sm">Leave empty to keep archived. Must be on or after the data deletion date.</p>
            </div>
          </div>

          {(latestUpcomingSessionDay || activeSeriesCount > 0) && (
            <p className="muted text-xs">
              {latestUpcomingSessionDay ? (
                <>Latest upcoming session: <b className="text-fg">{latestUpcomingSessionDay}</b></>
              ) : null}
              {latestUpcomingSessionDay && activeSeriesCount > 0 ? " · " : null}
              {activeSeriesCount > 0 ? (
                <>
                  <b className="text-fg">{activeSeriesCount}</b> active recurring {activeSeriesCount === 1 ? "schedule" : "schedules"} (capped at{" "}
                  <b className="text-fg">{deleteAfter}</b>)
                </>
              ) : null}
            </p>
          )}

          {beforeLatestSession && (
            <p className="rounded-md border border-bad/40 bg-bad-bg px-3 py-2 text-xs text-bad" role="alert">
              <b>Conflict:</b> &ldquo;Delete personal data after&rdquo; cannot be earlier than your latest upcoming session ({latestUpcomingSessionDay}). Pick a later date, cancel those sessions, or switch to Rolling mode.
            </p>
          )}
          {projectBeforeData && (
            <p className="rounded-md border border-bad/40 bg-bad-bg px-3 py-2 text-xs text-bad" role="alert">
              <b>Conflict:</b> &ldquo;Delete lab after&rdquo; must be on or after &ldquo;Delete personal data after&rdquo; ({deleteAfter}).
            </p>
          )}
          {warnings.length > 0 && (
            <div className="rounded-md border border-warn/40 bg-warn-bg px-3 py-2 text-xs text-warn">
              {warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <input type="hidden" name="delete_after" value={deleteAfter} />
          <input type="hidden" name="delete_project_after" value="" />
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="rolling_retention_days">Keep past booking data for (days)</label>
              <input
                id="rolling_retention_days"
                name="rolling_retention_days"
                type="number"
                min={1}
                max={365}
                required
                value={rollingDays}
                onChange={(e) => setRollingDays(e.target.value)}
                className="field"
              />
              <p className="muted mt-1 text-sm">
                Default 30. Past bookings, expired waitlists, and inactive memberships older than this are purged overnight automatically.
              </p>
            </div>
            <div>
              <label className="label" htmlFor="last_regular_day">Last regular lab day (optional)</label>
              <input
                id="last_regular_day"
                name="last_regular_day"
                type="date"
                value={lastRegularDay}
                onChange={(e) => setLastRegularDay(e.target.value)}
                className="field"
              />
              <p className="muted mt-1 text-sm">Optional cutoff for the capacity check. Leave empty for continuous labs.</p>
            </div>
          </div>
          <p className="rounded-md border border-accent/30 bg-accent-soft/50 px-3 py-2 text-xs text-fg">
            In rolling mode, this lab will <b>never</b> be archived automatically, and recurring schedules continue generating upcoming sessions without a fixed end cutoff.
          </p>
        </>
      )}
    </div>
  );
}
