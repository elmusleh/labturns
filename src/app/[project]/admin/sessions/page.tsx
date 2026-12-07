import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { AddSessionModal } from "@/components/AddSessionModal";
import { Confirm } from "@/components/Confirm";
import { CopyLinkButton } from "@/components/CopyLinkButton";
import { EditSeriesModal } from "@/components/EditSeriesModal";
import { Flash } from "@/components/Flash";
import { SessionHardwareModal } from "@/components/HardwarePicker";
import { Icon } from "@/components/Icon";
import { PageSizeSelect } from "@/components/PageSizeSelect";
import { Pagination } from "@/components/Pagination";
import { SessionsControls } from "@/components/SessionsControls";
import { env } from "@/lib/env";
import {
  ADMIN_PREFS_COOKIE,
  DEFAULT_ADMIN_PAGE_SIZE,
  paginateSlice,
  parseAdminPrefs,
  parsePageSize,
  parseSessionFilter,
  parseSessionSort,
  shouldShowPageSize,
} from "@/lib/admin-prefs";
import { describeRecurrence } from "@/lib/recurrence";
import { summarizeHardwareSelection, type HardwareOption } from "@/lib/hardware-selection";
import { isSeriesCappedByRetention } from "@/lib/retention";
import { normaliseSessionTypes, sessionKindBadgeClass, sessionKindLabel, splitGroupName } from "@/lib/schedule";
import { DEFAULT_OPEN_SESSIONS_LIMIT, isSeriesExhausted, seriesToRule, type SeriesRow } from "@/lib/series";
import { createClient } from "@/lib/supabase/server";
import { addDays, berlinDay, formatRange, formatShortDay, formatTime } from "@/lib/time";
import {
  addSession,
  addSessionType,
  deleteSeries,
  deleteSession,
  removeSessionType,
  setSeriesActive,
  setSessionCancelled,
  updateSeriesFuture,
  updateSessionHardware,
  updateSessionRoom,
} from "../actions";
import { projectPath, requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Sessions" };

/** "09:45:00" → "09:45" */
const shortTime = (t: string) => t.slice(0, 5);

export default async function SessionsPage({ searchParams }: PageProps<"/[project]/admin/sessions">) {
  const [sp, cookieStore, base, supabase, project] = await Promise.all([
    searchParams,
    cookies(),
    projectPath(),
    createClient(),
    requireProject(),
  ]);

  const prefs = parseAdminPrefs(cookieStore.get(ADMIN_PREFS_COOKIE)?.value);
  const filter = parseSessionFilter(sp.filter, prefs.sessionsFilter ?? "upcoming");
  const sort = parseSessionSort(sp.sort, prefs.sessionsSort ?? "soonest");
  const perPage = parsePageSize(sp.perPage, prefs.sessionsPerPage ?? DEFAULT_ADMIN_PAGE_SIZE);

  const [{ data: sessions }, { data: seriesRows }, { data: groupRows }, { data: kitRows }] = await Promise.all([
    supabase.from("sessions").select("*").eq("project_id", project.id).order("starts_at"),
    supabase.from("session_series").select("*").eq("project_id", project.id).order("created_at", { ascending: false }),
    supabase.from("lab_groups").select("id, name, sort").eq("project_id", project.id).order("sort"),
    supabase.from("kits").select("id, lab_group_id, available").eq("project_id", project.id).eq("available", true),
  ]);

  const unitsByGroup = new Map<string, number>();
  for (const k of kitRows ?? []) {
    unitsByGroup.set(k.lab_group_id, (unitsByGroup.get(k.lab_group_id) ?? 0) + 1);
  }
  const hardwareGroups: HardwareOption[] = (groupRows ?? []).map((g) => {
    const { name, labs } = splitGroupName(g.name);
    return { id: g.id, name, labs, units: unitsByGroup.get(g.id) ?? 0 };
  });
  const availableUnits = (kitRows ?? []).length;

  const tz = project.timezone;
  const now = new Date();
  const today = berlinDay(now, tz);
  const allSessions = sessions ?? [];
  const seriesList = (seriesRows ?? []) as SeriesRow[];
  const savedTypes = normaliseSessionTypes(project.session_types ?? []);

  const upcomingBySeries = new Map<string, number>();
  const upcomingByType = new Map<string, number>();
  const roomSet = new Set<string>();
  let upcomingTotal = 0;
  let pastTotal = 0;

  for (const s of allSessions) {
    if (s.room?.trim()) roomSet.add(s.room.trim());
    const isPast = new Date(s.ends_at) <= now;
    if (isPast) {
      pastTotal += 1;
    } else {
      upcomingTotal += 1;
      if (!s.cancelled) {
        if (s.series_id) {
          upcomingBySeries.set(s.series_id, (upcomingBySeries.get(s.series_id) ?? 0) + 1);
        }
        const label = sessionKindLabel(s.kind).toLowerCase();
        if (label) {
          upcomingByType.set(label, (upcomingByType.get(label) ?? 0) + 1);
        }
      }
    }
  }

  const knownRooms = [...roomSet];
  const rollingTarget = project.schedule_open_sessions_limit ?? DEFAULT_OPEN_SESSIONS_LIMIT;

  const filteredSessions = allSessions
    .filter((s) => {
      const isPast = new Date(s.ends_at) <= now;
      if (filter === "upcoming") return !isPast;
      if (filter === "past") return isPast;
      return true;
    })
    .sort((a, b) =>
      sort === "latest" ? b.starts_at.localeCompare(a.starts_at) : a.starts_at.localeCompare(b.starts_at),
    );

  const paged = paginateSlice(filteredSessions, sp.page, perPage);
  const showPerPage = shouldShowPageSize(filteredSessions.length, perPage);

  // Active booking counts per (session_id, lab_group_id) for the currently visible page so the
  // SessionHardwareModal can protect groups that already have student reservations.
  const bookedCountsBySession = new Map<string, Record<string, number>>();
  const pagedIds = paged.items.map((s) => s.id);
  if (pagedIds.length > 0 && hardwareGroups.length > 0) {
    const { data: activeBookings } = await supabase
      .from("bookings")
      .select("turns!inner(session_id, kits!inner(lab_group_id))")
      .eq("project_id", project.id)
      .eq("status", "active")
      .in("turns.session_id", pagedIds);
    for (const row of activeBookings ?? []) {
      const turn = row.turns as unknown as { session_id?: string; kits?: { lab_group_id?: string } } | null;
      const sid = turn?.session_id;
      const gid = turn?.kits?.lab_group_id;
      if (!sid || !gid) continue;
      const rec = bookedCountsBySession.get(sid) ?? {};
      rec[gid] = (rec[gid] ?? 0) + 1;
      bookedCountsBySession.set(sid, rec);
    }
  }

  const sessionsHref = (p: number) => {
    const qs = new URLSearchParams();
    if (filter !== "upcoming" || sp.filter) qs.set("filter", filter);
    if (sort !== "soonest" || sp.sort) qs.set("sort", sort);
    if (perPage !== DEFAULT_ADMIN_PAGE_SIZE || sp.perPage) qs.set("perPage", String(perPage));
    if (p > 1) qs.set("page", String(p));
    const s = qs.toString();
    return s ? `${base}/admin/sessions?${s}#list` : `${base}/admin/sessions#list`;
  };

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
            availableUnits={availableUnits}
            hardwareGroups={hardwareGroups}
            rollingLimit={project.schedule_open_sessions_limit}
            sessionTypes={savedTypes}
            knownRooms={knownRooms}
            settingsHref={`${base}/admin/settings#schedule_open_sessions_limit`}
            retentionMode={project.retention_mode}
            deleteAfter={project.delete_after}
            timezone={tz}
          />
        </div>
      </div>

      <Flash ok={sp.ok} error={sp.error} />

      {/* Session type labels manager */}
      <details className="card">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-semibold select-none">
          <span className="flex flex-wrap items-center gap-2">
            <span>Session types</span>
            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {savedTypes.length}
            </span>
          </span>
          <span className="muted text-xs font-normal">Manage dropdown labels</span>
        </summary>
        <div className="mt-3.5 flex flex-col gap-3 border-t border-line pt-3.5">
          <p className="muted text-xs">
            Types appear in the <b>Add session</b> dropdown (and new ones entered there are saved automatically). Removing a type only hides it from future sessions — existing sessions keep their label.
          </p>

          {savedTypes.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {savedTypes.map((label) => {
                const inUse = upcomingByType.get(label.toLowerCase()) ?? 0;
                const badgeClass = sessionKindBadgeClass(label, savedTypes);
                return (
                  <li
                    key={label}
                    className={`inline-flex items-center gap-1.5 rounded-full border py-1 pr-1.5 pl-3 text-xs font-semibold ${badgeClass}`}
                  >
                    <span>{label}</span>
                    {inUse > 0 ? (
                      <Confirm
                        label={`Remove ${label}`}
                        trigger="×"
                        ariaLabel={`Remove ${label} from session types`}
                        title={`Remove “${label}” from dropdown?`}
                        className="grid h-5 w-5 place-items-center rounded-full text-xs leading-none opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
                      >
                        <p>
                          <b>{inUse} upcoming {inUse === 1 ? "session uses" : "sessions use"}</b> this type right now.
                        </p>
                        <p className="muted">
                          Removing it only takes it out of the dropdown for future sessions — those {inUse} {inUse === 1 ? "session" : "sessions"} will keep their label and can be edited individually anytime.
                        </p>
                        <form action={removeSessionType}>
                          <input type="hidden" name="label" value={label} />
                          <button className="btn-danger btn-sm" type="submit">Remove from dropdown</button>
                        </form>
                      </Confirm>
                    ) : (
                      <form action={removeSessionType} className="inline-flex">
                        <input type="hidden" name="label" value={label} />
                        <button
                          type="submit"
                          aria-label={`Remove ${label} from session types`}
                          title="Remove from dropdown"
                          className="grid h-5 w-5 cursor-pointer place-items-center rounded-full text-xs leading-none opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/15"
                        >
                          ×
                        </button>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted text-xs">No saved session types yet — add one below or directly inside the Add Session modal.</p>
          )}

          {savedTypes.length < 20 && (
            <form action={addSessionType} className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="new-session-type">Add session type</label>
              <input
                id="new-session-type"
                name="label"
                type="text"
                required
                maxLength={40}
                placeholder="Add a type (e.g. Workshop, Open practice, Exam prep)…"
                className="field !min-h-9 !py-1 text-sm sm:max-w-xs"
              />
              <button className="btn-secondary btn-sm" type="submit">Add type</button>
            </form>
          )}
        </div>
      </details>

      {seriesList.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="recurring">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="recurring" className="text-xl font-semibold">Recurring schedules</h2>
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
                {seriesList.length}
              </span>
            </div>
            <p className="muted text-xs">
              Rolling queue keeps up to <b className="text-fg">{rollingTarget} open sessions</b> ahead ·{" "}
              <Link className="link" href={`${base}/admin/settings#schedule_open_sessions_limit`}>Change in Settings</Link>
            </p>
          </div>
          <ul className="flex flex-col gap-3">
            {seriesList.map((sr) => {
              const completed = isSeriesExhausted(sr, today);
              const upcomingCount = upcomingBySeries.get(sr.id) ?? 0;
              const kindLabel = sessionKindLabel(sr.kind);
              const srHw = summarizeHardwareSelection(sr.included_group_ids, hardwareGroups);
              return (
                <li key={sr.id} className="card flex flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 font-bold">
                          <Icon name="repeat" className="h-3.5 w-3.5 text-accent" />
                          {sr.title || kindLabel || "Recurring session"}
                        </span>
                        {kindLabel && (
                          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(sr.kind, savedTypes)}`}>
                            {kindLabel}
                          </span>
                        )}
                        {srHw.isCustom && (
                          <span
                            title={srHw.tooltip}
                            className="max-w-[14rem] truncate rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                          >
                            {srHw.label}
                          </span>
                        )}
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
                      {isSeriesCappedByRetention(sr, project.retention_mode, project.delete_after) && (
                        <p className="muted text-xs">
                          Stops at data deletion date (<b className="text-fg">{project.delete_after}</b>) ·{" "}
                          <Link className="link" href={`${base}/admin/settings#s-schedule`}>Extend or switch to Rolling in Settings</Link>
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <EditSeriesModal
                        action={updateSeriesFuture}
                        series={{
                          id: sr.id,
                          title: sr.title,
                          kind: sr.kind,
                          room: sr.room,
                          max_people: sr.max_people,
                          contact: sr.contact,
                          note: sr.note,
                          included_group_ids: sr.included_group_ids,
                          scheduleLabel: `${shortTime(sr.start_time)}–${shortTime(sr.end_time)} · ${describeRecurrence(seriesToRule(sr))}`,
                        }}
                        upcomingCount={upcomingCount}
                        sessionTypes={savedTypes}
                        knownRooms={knownRooms}
                        hardwareGroups={hardwareGroups}
                        defaultSeatsPerTurn={project.seats_per_turn}
                      />
                      {!completed && (
                        <form action={setSeriesActive}>
                          <input type="hidden" name="seriesId" value={sr.id} />
                          <input type="hidden" name="active" value={sr.active ? "no" : "yes"} />
                          <button className="btn-secondary btn-sm" type="submit">
                            {sr.active ? "Pause" : "Resume"}
                          </button>
                        </form>
                      )}
                      <Confirm label="Stop" title="Stop this recurring schedule?">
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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="list" className="text-xl font-semibold">All sessions</h2>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">
              {filteredSessions.length}
            </span>
          </div>
          <p className="muted text-xs tabular-nums">
            {upcomingTotal} upcoming · {allSessions.length} total
          </p>
        </div>

        {allSessions.length > 0 && (
          <SessionsControls
            filter={filter}
            sort={sort}
            counts={{ upcoming: upcomingTotal, all: allSessions.length, past: pastTotal }}
          />
        )}

        {allSessions.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-soft text-accent">
              <Icon name="calendar" className="h-5 w-5" />
            </span>
            <div className="max-w-md">
              <p className="font-semibold">No sessions scheduled yet</p>
              <p className="muted mt-1 text-sm">
                Click <b>Add session</b> above to schedule a single lab day or set up a recurring schedule.
              </p>
            </div>
          </div>
        ) : paged.items.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-10 text-center">
            <p className="font-semibold">
              {filter === "upcoming" ? "No upcoming sessions" : "No past sessions"}
            </p>
            <p className="muted text-sm">
              {filter === "upcoming"
                ? "Switch to All or Past above, or click Add session to schedule new dates."
                : "Past sessions will appear here after they finish."}
            </p>
          </div>
        ) : (
          <>
            <ul className="flex flex-col gap-3">
              {paged.items.map((s) => {
                const past = new Date(s.ends_at) <= now;
                const kindLabel = sessionKindLabel(s.kind);
                const rowTypes = normaliseSessionTypes([...savedTypes, kindLabel]);
                const sessionDay = berlinDay(s.starts_at, tz);
                const duplicateDay = addDays(sessionDay, 7) >= today ? addDays(sessionDay, 7) : today;
                const sessHw = summarizeHardwareSelection(s.included_group_ids, hardwareGroups);
                return (
                  <li key={s.id} className={`card flex flex-col gap-3 ${past ? "opacity-60" : ""}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span className="font-bold">{formatShortDay(s.starts_at, tz)}</span>
                        <span className="tabular-nums text-sm">{formatRange(s.starts_at, s.ends_at, tz)}</span>
                        {s.title && <span className="font-semibold text-sm text-fg">· {s.title}</span>}
                        {kindLabel && (
                          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(s.kind, savedTypes)}`}>
                            {kindLabel}
                          </span>
                        )}
                        {sessHw.isCustom && (
                          <span
                            title={sessHw.tooltip}
                            className="max-w-[14rem] truncate rounded-full border border-accent/35 bg-accent-soft/75 px-2 py-0.5 text-xs font-semibold text-accent"
                          >
                            {sessHw.label}
                          </span>
                        )}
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

                    <form action={updateSessionRoom} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_6.5rem_1fr_1.2fr_auto]">
                      <input type="hidden" name="sessionId" value={s.id} />
                      <div>
                        <label className="label text-xs" htmlFor={`title-${s.id}`}>Title</label>
                        <input id={`title-${s.id}`} name="title" defaultValue={s.title ?? ""} maxLength={80} placeholder="Optional title…" className="field !min-h-9 !py-1 text-sm" />
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`kind-${s.id}`}>Type</label>
                        <select id={`kind-${s.id}`} name="kind" defaultValue={kindLabel} className="field !min-h-9 !py-1 text-sm">
                          {rowTypes.map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                          <option value="">No label</option>
                        </select>
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`room-${s.id}`}>Room</label>
                        <input id={`room-${s.id}`} name="room" defaultValue={s.room ?? ""} maxLength={80} placeholder="Optional room…" className="field !min-h-9 !py-1 text-sm" />
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`mp-${s.id}`}>Room limit</label>
                        <input id={`mp-${s.id}`} name="max_people" type="number" min={1} max={500} defaultValue={s.max_people ?? ""} placeholder="no limit" className="field !min-h-9 !py-1 text-sm" />
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`contact-${s.id}`}>Contact</label>
                        <input id={`contact-${s.id}`} name="contact" defaultValue={s.contact ?? ""} maxLength={160} placeholder="Tutor / email…" className="field !min-h-9 !py-1 text-sm" />
                      </div>
                      <div>
                        <label className="label text-xs" htmlFor={`note-${s.id}`}>Note</label>
                        <input id={`note-${s.id}`} name="note" defaultValue={s.note ?? ""} maxLength={500} placeholder="Optional note…" className="field !min-h-9 !py-1 text-sm" />
                      </div>
                      <button className="btn-secondary btn-sm w-full lg:w-auto" type="submit">Save</button>
                    </form>

                    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                      <Link className="btn-secondary btn-sm" href={`${base}/admin/bookings?session=${s.id}`}>Bookings</Link>
                      {!past && hardwareGroups.length > 0 && (
                        <SessionHardwareModal
                          action={updateSessionHardware}
                          sessionId={s.id}
                          sessionLabel={`${formatShortDay(s.starts_at, tz)} · ${formatRange(s.starts_at, s.ends_at, tz)}`}
                          groups={hardwareGroups}
                          seatsPerTurn={project.seats_per_turn}
                          includedGroupIds={s.included_group_ids}
                          bookedCounts={bookedCountsBySession.get(s.id) ?? {}}
                        />
                      )}
                      {!past && !s.cancelled && (
                        <CopyLinkButton
                          url={`${env.siteUrl()}${base}#day-${sessionDay}`}
                          label="Copy day link"
                          copiedLabel="Link copied"
                        />
                      )}
                      <AddSessionModal
                        action={addSession}
                        defaultDate={duplicateDay}
                        defaultTurnMinutes={project.turn_minutes}
                        defaultSeatsPerTurn={project.seats_per_turn}
                        availableUnits={availableUnits ?? 0}
                        rollingLimit={project.schedule_open_sessions_limit}
                        sessionTypes={savedTypes}
                        knownRooms={knownRooms}
                        settingsHref={`${base}/admin/settings#schedule_open_sessions_limit`}
                        retentionMode={project.retention_mode}
                        deleteAfter={project.delete_after}
                        timezone={tz}
                        triggerLabel="Duplicate"
                        triggerClassName="btn-secondary btn-sm"
                        triggerIcon="copy"
                        dialogTitle="Duplicate session"
                        initial={{
                          title: s.title ?? "",
                          kind: kindLabel,
                          day: duplicateDay,
                          start: formatTime(s.starts_at, tz),
                          end: formatTime(s.ends_at, tz),
                          room: s.room ?? "",
                          note: s.note ?? "",
                          turnMinutes: s.turn_minutes ? String(s.turn_minutes) : "",
                          gapMinutes: String(s.gap_minutes ?? 0),
                          maxPeople: s.max_people ? String(s.max_people) : "",
                          contact: s.contact ?? "",
                          includedGroupIds: s.included_group_ids,
                        }}
                      />
                      {!past && (
                        <Confirm label={s.cancelled ? "Restore" : "Cancel"} title={s.cancelled ? "Restore this session?" : "Cancel this session?"} className={s.cancelled ? "btn-secondary btn-sm" : "btn-danger btn-sm"}>
                          {!s.cancelled && <p>All bookings in this session are cancelled and those students get an email.</p>}
                          <form action={setSessionCancelled}>
                            <input type="hidden" name="sessionId" value={s.id} />
                            <input type="hidden" name="cancelled" value={s.cancelled ? "no" : "yes"} />
                            <button className={s.cancelled ? "btn-secondary" : "btn-danger"} type="submit">{s.cancelled ? "Restore session" : "Cancel session"}</button>
                          </form>
                        </Confirm>
                      )}
                      <Confirm label="Delete" title="Delete this session?">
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

            <Pagination
              page={paged.page}
              totalPages={paged.totalPages}
              totalItems={paged.totalItems}
              pageSize={paged.pageSize}
              hrefFor={sessionsHref}
              label="Sessions pagination"
              perPageControl={showPerPage ? <PageSizeSelect value={perPage} prefKey="sessionsPerPage" id="sessions-per-page" /> : undefined}
            />
          </>
        )}
      </section>
    </div>
  );
}
