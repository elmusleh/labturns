import type { Metadata } from "next";
import Link from "next/link";
import { AddSessionModal } from "@/components/AddSessionModal";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { Icon } from "@/components/Icon";
import { describeRecurrence } from "@/lib/recurrence";
import { DEFAULT_OPEN_SESSIONS_LIMIT, isSeriesExhausted, seriesToRule, type SeriesRow } from "@/lib/series";
import { createClient } from "@/lib/supabase/server";
import { berlinDay, formatRange, formatShortDay } from "@/lib/time";
import {
  addSession,
  deleteSeries,
  deleteSession,
  regenerateTurns,
  setSeriesActive,
  setSessionCancelled,
  updateSessionRoom,
} from "../actions";
import { projectPath, requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Sessions" };

/** "09:45:00" → "09:45" */
const shortTime = (t: string) => t.slice(0, 5);

export default async function SessionsPage({ searchParams }: PageProps<"/[project]/admin/sessions">) {
  const sp = await searchParams;
  const base = await projectPath();
  const supabase = await createClient();
  const project = await requireProject();

  const [{ data: sessions }, { data: seriesRows }, { count: availableUnits }] = await Promise.all([
    supabase.from("sessions").select("*").eq("project_id", project.id).order("starts_at"),
    supabase.from("session_series").select("*").eq("project_id", project.id).order("created_at", { ascending: false }),
    supabase.from("kits").select("id", { count: "exact", head: true }).eq("project_id", project.id).eq("available", true),
  ]);

  const now = new Date();
  const today = berlinDay(now);
  const seriesList = (seriesRows ?? []) as SeriesRow[];
  const upcomingBySeries = new Map<string, number>();
  for (const s of sessions ?? []) {
    if (s.series_id && !s.cancelled && new Date(s.ends_at) > now) {
      upcomingBySeries.set(s.series_id, (upcomingBySeries.get(s.series_id) ?? 0) + 1);
    }
  }
  const rollingTarget = project.schedule_open_sessions_limit ?? DEFAULT_OPEN_SESSIONS_LIMIT;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-3xl font-extrabold">Sessions</h1>
          <p className="muted mt-1 text-sm sm:text-base">
            Each session splits into turns for every unit of hardware. Cancelling a session cancels its bookings and emails those students.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AddSessionModal
            action={addSession}
            defaultDate={today}
            defaultTurnMinutes={project.turn_minutes}
            defaultSeatsPerTurn={project.seats_per_turn}
            availableUnits={availableUnits ?? 0}
            rollingLimit={project.schedule_open_sessions_limit}
            settingsHref={`${base}/admin/settings#schedule_open_sessions_limit`}
          />
          <form action={regenerateTurns}>
            <button className="btn-secondary btn-sm" type="submit">Rebuild future turns</button>
          </form>
        </div>
      </div>

      <Flash ok={sp.ok} error={sp.error} />

      {seriesList.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="recurring">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="recurring" className="text-xl font-semibold">Recurring schedules</h2>
            <p className="muted text-xs">
              Rolling queue keeps up to <b className="text-fg">{rollingTarget} open sessions</b> ahead ·{" "}
              <Link className="link" href={`${base}/admin/settings#schedule_open_sessions_limit`}>Change in Settings</Link>
            </p>
          </div>
          <ul className="flex flex-col gap-3">
            {seriesList.map((sr) => {
              const completed = isSeriesExhausted(sr, today);
              const upcomingCount = upcomingBySeries.get(sr.id) ?? 0;
              return (
                <li key={sr.id} className="card flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          <Icon name="repeat" className="h-3.5 w-3.5 text-accent" />
                          {sr.title || (sr.kind === "official" ? "Official recurring session" : "Optional recurring slot")}
                        </span>
                        <span className={`rounded px-2 py-0.5 text-xs font-semibold ${sr.kind === "official" ? "bg-accent-soft text-accent" : "bg-warn-bg text-warn"}`}>
                          {sr.kind}
                        </span>
                        {completed ? (
                          <span className="rounded bg-surface-muted px-2 py-0.5 text-xs font-semibold text-muted">completed</span>
                        ) : sr.active ? (
                          <span className="rounded bg-good-bg px-2 py-0.5 text-xs font-semibold text-good">active</span>
                        ) : (
                          <span className="rounded bg-warn-bg px-2 py-0.5 text-xs font-semibold text-warn">paused</span>
                        )}
                      </div>
                      <p className="text-sm">
                        <span className="tabular-nums font-medium">{shortTime(sr.start_time)}–{shortTime(sr.end_time)}</span>
                        {" · "}
                        {describeRecurrence(seriesToRule(sr))}
                        {sr.room ? ` · ${sr.room}` : ""}
                      </p>
                      <p className="muted text-xs tabular-nums">
                        {upcomingCount} upcoming {upcomingCount === 1 ? "session" : "sessions"} currently scheduled
                        {sr.turn_minutes ? ` · ${sr.turn_minutes}′ turns` : ""}
                        {sr.gap_minutes ? ` · ${sr.gap_minutes}′ break` : ""}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!completed && (
                        <form action={setSeriesActive}>
                          <input type="hidden" name="seriesId" value={sr.id} />
                          <input type="hidden" name="active" value={sr.active ? "no" : "yes"} />
                          <button className="btn-secondary btn-sm" type="submit">
                            {sr.active ? "Pause" : "Resume"}
                          </button>
                        </form>
                      )}
                      <Confirm label="Stop…" title="Stop this recurring schedule?">
                        <p>
                          Choose whether to simply stop generating new dates (keeping existing sessions on the schedule) or also delete all{" "}
                          <b>{upcomingCount} upcoming {upcomingCount === 1 ? "session" : "sessions"}</b> from this schedule.
                        </p>
                        <p className="muted text-xs">
                          If you delete upcoming sessions, any students with active bookings in them are notified by email first. Past sessions are never deleted.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <form action={deleteSeries}>
                            <input type="hidden" name="seriesId" value={sr.id} />
                            <input type="hidden" name="delete_future" value="no" />
                            <button className="btn-secondary btn-sm" type="submit">Stop repeating only</button>
                          </form>
                          {upcomingCount > 0 && (
                            <form action={deleteSeries}>
                              <input type="hidden" name="seriesId" value={sr.id} />
                              <input type="hidden" name="delete_future" value="yes" />
                              <button className="btn-danger btn-sm" type="submit">
                                Stop &amp; delete {upcomingCount} future {upcomingCount === 1 ? "session" : "sessions"}
                              </button>
                            </form>
                          )}
                        </div>
                      </Confirm>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="list">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="list" className="text-xl font-semibold">All sessions</h2>
          <p className="muted text-xs tabular-nums">
            {(sessions ?? []).length} total · {(sessions ?? []).filter((s) => !s.cancelled && new Date(s.ends_at) > now).length} upcoming
          </p>
        </div>

        {(sessions ?? []).length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">
              <Icon name="calendar" className="h-5 w-5" />
            </span>
            <div className="max-w-md">
              <p className="font-semibold">No sessions scheduled yet</p>
              <p className="muted mt-1 text-sm">
                Click <b>Add session</b> above to schedule a single lab day or set up a recurring weekly schedule.
              </p>
            </div>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {(sessions ?? []).map((s) => {
              const past = new Date(s.ends_at) < now;
              return (
                <li key={s.id} className={`card flex flex-col gap-3 ${past ? "opacity-60" : ""}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="font-bold">{formatShortDay(s.starts_at)}</span>
                      <span className="tabular-nums text-sm">{formatRange(s.starts_at, s.ends_at)}</span>
                      {s.title && <span className="font-semibold text-sm text-fg">· {s.title}</span>}
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${s.kind === "official" ? "bg-accent-soft text-accent" : "bg-warn-bg text-warn"}`}>
                        {s.kind}
                      </span>
                      {s.series_id && (
                        <span className="inline-flex items-center gap-1 rounded bg-surface-muted px-2 py-0.5 text-xs font-medium text-muted">
                          <Icon name="repeat" className="h-3 w-3" />
                          recurring
                        </span>
                      )}
                      {s.cancelled && <span className="rounded bg-bad-bg px-2 py-0.5 text-xs font-semibold text-bad">cancelled</span>}
                    </div>
                    <span className="muted text-xs tabular-nums">
                      {s.turn_minutes ? `${s.turn_minutes}′ turns` : "default turns"}
                      {s.gap_minutes ? ` · ${s.gap_minutes}′ break` : ""}
                    </span>
                  </div>

                  <form action={updateSessionRoom} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_6.5rem_1fr_1.2fr_auto]">
                    <input type="hidden" name="sessionId" value={s.id} />
                    <div>
                      <label className="label text-xs" htmlFor={`title-${s.id}`}>Title (optional)</label>
                      <input id={`title-${s.id}`} name="title" defaultValue={s.title ?? ""} maxLength={80} placeholder="Session title…" className="field !min-h-9 !py-1 text-sm" />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`room-${s.id}`}>Room</label>
                      <input id={`room-${s.id}`} name="room" defaultValue={s.room ?? ""} maxLength={80} className="field !min-h-9 !py-1 text-sm" />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`mp-${s.id}`}>Room limit</label>
                      <input id={`mp-${s.id}`} name="max_people" type="number" min={1} max={500} defaultValue={s.max_people ?? ""} placeholder="no limit" className="field !min-h-9 !py-1 text-sm" />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`contact-${s.id}`}>Room contact</label>
                      <input id={`contact-${s.id}`} name="contact" defaultValue={s.contact ?? ""} maxLength={160} placeholder="Assistant / email…" className="field !min-h-9 !py-1 text-sm" />
                    </div>
                    <div>
                      <label className="label text-xs" htmlFor={`note-${s.id}`}>Note (optional)</label>
                      <input id={`note-${s.id}`} name="note" defaultValue={s.note ?? ""} maxLength={500} placeholder="Optional day note…" className="field !min-h-9 !py-1 text-sm" />
                    </div>
                    <button className="btn-secondary btn-sm w-full lg:w-auto" type="submit">Save</button>
                  </form>

                  <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                    <Link className="btn-secondary btn-sm" href={`${base}/admin/bookings?session=${s.id}`}>Bookings</Link>
                    {!past && (
                      <Confirm label={s.cancelled ? "Restore" : "Cancel…"} className={s.cancelled ? "btn-secondary btn-sm" : "btn-danger btn-sm"}>
                        {!s.cancelled && <p>All bookings in this session are cancelled and those students get an email.</p>}
                        <form action={setSessionCancelled}>
                          <input type="hidden" name="sessionId" value={s.id} />
                          <input type="hidden" name="cancelled" value={s.cancelled ? "no" : "yes"} />
                          <button className={s.cancelled ? "btn-secondary" : "btn-danger"} type="submit">{s.cancelled ? "Restore session" : "Cancel session"}</button>
                        </form>
                      </Confirm>
                    )}
                    <Confirm label="Delete…" title="Delete this session?">
                      <p>This permanently deletes the session. Any students with active bookings in this session will be notified by email first.</p>
                      <form action={deleteSession}>
                        <input type="hidden" name="sessionId" value={s.id} />
                        <button className="btn-danger" type="submit">Delete session</button>
                      </form>
                    </Confirm>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
