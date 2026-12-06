import type { Metadata } from "next";
import Link from "next/link";
import { AdminMoveBooking, type MoveOption } from "@/components/AdminMoveBooking";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { Seats } from "@/components/Seats";
import { projectShortName } from "@/lib/brand";
import { projectPath, requireProject } from "@/lib/project";
import { splitGroupName } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { formatDay, formatRange, formatShortDay } from "@/lib/time";
import { adminCancelBooking, adminMoveBooking, adminReserve } from "../actions";

export const metadata: Metadata = { title: "Bookings" };

type TurnWithBookings = {
  id: string;
  session_id: string;
  starts_at: string;
  ends_at: string;
  letter: string | null;
  kit: { id: string; label: string; lab_group_id: string; available: boolean; lab_group: { name: string } | null } | null;
  bookings: { id: string; kind: string; seats: number; open_to_join: boolean; status: string; user_id: string | null; admin_note: string | null }[];
};

const ALL_UPCOMING = "all-upcoming";
const ALL_SESSIONS = "all";

export default async function AdminBookingsPage({ searchParams }: PageProps<"/[project]/admin/bookings">) {
  const sp = await searchParams;
  const base = await projectPath();
  const settings = await requireProject();
  const supabase = await createClient();
  const { data: sessionsData } = await supabase
    .from("sessions")
    .select("id, starts_at, ends_at, kind, cancelled")
    .eq("project_id", settings.id)
    .order("starts_at");

  const sessions = sessionsData ?? [];
  const now = new Date();
  const upcomingSessions = sessions.filter((s) => new Date(s.ends_at) > now);
  const pastSessions = sessions.filter((s) => new Date(s.ends_at) <= now);
  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  // Default to "All upcoming sessions" so the coordinator sees every student booking at once.
  const rawSelection = typeof sp.session === "string" ? sp.session : upcomingSessions.length > 0 ? ALL_UPCOMING : ALL_SESSIONS;
  const isAllUpcoming = rawSelection === ALL_UPCOMING;
  const isAll = rawSelection === ALL_SESSIONS;
  const isMultiSession = isAllUpcoming || isAll;
  const singleSession = !isMultiSession ? sessionById.get(rawSelection) : undefined;
  const selectedValue = isMultiSession ? rawSelection : singleSession?.id ?? ALL_UPCOMING;

  const targetSessionIds = isAll
    ? sessions.map((s) => s.id)
    : isAllUpcoming
      ? upcomingSessions.map((s) => s.id)
      : singleSession
        ? [singleSession.id]
        : [];

  const query = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";

  const [{ data: turnsData }, { data: groups }] = await Promise.all([
    targetSessionIds.length > 0
      ? supabase
          .from("turns")
          .select(
            "id, session_id, starts_at, ends_at, letter, kit:kits(id, label, lab_group_id, available, lab_group:lab_groups(name)), bookings(id, kind, seats, open_to_join, status, user_id, admin_note)",
          )
          .eq("project_id", settings.id)
          .in("session_id", targetSessionIds)
          .order("starts_at")
      : Promise.resolve({ data: [] }),
    supabase.from("lab_groups").select("id, name, kits(id, available)").eq("project_id", settings.id).order("sort"),
  ]);

  const turns = (turnsData ?? []) as unknown as TurnWithBookings[];
  const activeHardware = (groups ?? []).filter((g) => ((g.kits as { available: boolean }[] | null) ?? []).some((k) => k.available));

  const userIds = turns.flatMap((t) => t.bookings.filter((b) => b.status === "active" && b.user_id).map((b) => b.user_id!));
  const { data: emails } = userIds.length
    ? await createAdminClient().rpc("emails_for_users", { p_ids: [...new Set(userIds)] })
    : { data: [] };
  const emailOf = new Map((emails ?? []).map((e) => [e.user_id, e.email]));
  const cap = settings.seats_per_turn;
  const ret = `${base}/admin/bookings?session=${selectedValue}${query ? `&q=${encodeURIComponent(query)}` : ""}`;
  const exportScope = isAll || (singleSession && new Date(singleSession.ends_at) <= now) ? "all" : "upcoming";

  // Group turns by (session_id, starts_at) so multi-session view shows every day & time cleanly.
  const bySlot = new Map<string, { sessionId: string; at: string; end: string; turns: TurnWithBookings[] }>();
  for (const t of turns) {
    const key = `${t.session_id}|${t.starts_at}`;
    const slot = bySlot.get(key) ?? { sessionId: t.session_id, at: t.starts_at, end: t.ends_at, turns: [] };
    slot.turns.push(t);
    bySlot.set(key, slot);
  }
  const timeSlots = [...bySlot.values()].sort((a, b) => a.at.localeCompare(b.at));
  const bookableSlots = timeSlots.filter((s) => new Date(s.end) > now);

  const renderedSlots = timeSlots
    .map((slot) => {
      const slotSession = sessionById.get(slot.sessionId);
      const inService = slot.turns.filter((t) => t.kit?.available);
      const totalCap = inService.length * cap;
      const bookedTurns = slot.turns
        .map((t) => ({ t, active: t.bookings.filter((b) => b.status === "active") }))
        .filter((x) => x.active.length > 0)
        .filter((x) => {
          if (!query) return true;
          const letter = (x.t.letter ?? "").toLowerCase();
          const hw = splitGroupName(x.t.kit?.lab_group?.name ?? "").name.toLowerCase();
          const dayStr = formatShortDay(slot.at).toLowerCase();
          const emailsMatch = x.active.some((b) => (b.user_id ? (emailOf.get(b.user_id) ?? "").toLowerCase().includes(query) : false));
          const notesMatch = x.active.some((b) => (b.admin_note ?? "").toLowerCase().includes(query));
          return letter === query || `group ${letter}` === query || hw.includes(query) || dayStr.includes(query) || emailsMatch || notesMatch;
        })
        .sort((a, b) => (a.t.letter ?? "ZZ").localeCompare(b.t.letter ?? "ZZ"));

      const totalTaken = bookedTurns.reduce((n, x) => n + x.active.reduce((m, b) => m + b.seats, 0), 0);
      return { slot, slotSession, totalCap, bookedTurns, totalTaken };
    })
    .filter((x) => x.bookedTurns.length > 0);

  const visibleSessionIds = new Set(renderedSlots.map((x) => x.slot.sessionId));
  const visibleBookings = renderedSlots.reduce((n, x) => n + x.bookedTurns.reduce((m, t) => m + t.active.length, 0), 0);
  const visibleStudents = renderedSlots.reduce((n, x) => n + x.totalTaken, 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-3xl font-extrabold">Bookings</h1>
        <div className="no-print flex flex-wrap items-center gap-2">
          <a className="btn btn-sm" href={`${base}/admin/export?format=xlsx&scope=${exportScope}`}>
            Download Excel (.xlsx)
          </a>
          <a className="btn-secondary btn-sm" href={`${base}/admin/export?format=csv&scope=${exportScope}`}>
            Download CSV
          </a>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <form className="no-print grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]" action={`${base}/admin/bookings`}>
        <div>
          <label className="label" htmlFor="session">Session</label>
          <select id="session" name="session" defaultValue={selectedValue} className="field">
            <optgroup label="Overview">
              <option value={ALL_UPCOMING}>All upcoming sessions ({upcomingSessions.length})</option>
              <option value={ALL_SESSIONS}>All sessions, incl. past ({sessions.length})</option>
            </optgroup>
            {upcomingSessions.length > 0 && (
              <optgroup label="Upcoming sessions">
                {upcomingSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatShortDay(s.starts_at)} {formatRange(s.starts_at, s.ends_at)} · {s.kind}{s.cancelled ? " (cancelled)" : ""}
                  </option>
                ))}
              </optgroup>
            )}
            {pastSessions.length > 0 && (
              <optgroup label="Past sessions">
                {pastSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {formatShortDay(s.starts_at)} {formatRange(s.starts_at, s.ends_at)} · {s.kind}{s.cancelled ? " (cancelled)" : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="q">Filter by email, hardware, group, or day</label>
          <input id="q" name="q" type="search" defaultValue={query} placeholder="e.g. name@stud.th-deg.de, pendulum, or A" className="field" />
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-secondary w-full sm:w-auto" type="submit">Show</button>
          {query && (
            <Link className="btn-secondary btn-sm shrink-0" href={`${base}/admin/bookings?session=${selectedValue}`}>Clear</Link>
          )}
        </div>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="muted">
          {singleSession ? (
            <>
              {formatDay(singleSession.starts_at)} · {singleSession.kind}
              {singleSession.cancelled ? " · cancelled" : ""}
            </>
          ) : isAll ? (
            "Showing active bookings across all sessions (including past)."
          ) : (
            "Showing active bookings across all upcoming sessions."
          )}
        </p>
        <p className="font-semibold tabular-nums">
          {visibleBookings} {visibleBookings === 1 ? "booking" : "bookings"} · {visibleStudents}{" "}
          {visibleStudents === 1 ? "student" : "students"}
          {isMultiSession && visibleSessionIds.size > 0
            ? ` across ${visibleSessionIds.size} ${visibleSessionIds.size === 1 ? "session" : "sessions"}`
            : ""}
        </p>
      </div>

      {singleSession && !singleSession.cancelled && bookableSlots.length > 0 && activeHardware.length > 0 && (
        <section className="card flex flex-col gap-4" aria-labelledby="manual">
          <div>
            <h2 id="manual" className="text-xl font-semibold">Reserve seats manually</h2>
            <p className="muted text-sm">Picks a free unit of the chosen hardware automatically.</p>
          </div>
          <form action={adminReserve} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_6.5rem_1fr_auto]">
            <input type="hidden" name="sessionId" value={singleSession.id} />
            <input type="hidden" name="return" value={ret} />
            <div>
              <label className="label" htmlFor="r-time">Time</label>
              <select id="r-time" name="startsAt" className="field">
                <option value="any">Any available time</option>
                {bookableSlots.map((s) => (
                  <option key={s.at} value={s.at}>{formatRange(s.at, s.end)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="r-hw">Hardware</label>
              <select id="r-hw" name="hardwareId" className="field">
                {activeHardware.map((g) => (
                  <option key={g.id} value={g.id}>{splitGroupName(g.name).name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="r-seats">Students</label>
              <select id="r-seats" name="seats" className="field">
                {Array.from({ length: cap }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="r-email">Student email (optional)</label>
              <input id="r-email" name="email" type="email" maxLength={254} className="field" placeholder="Notify by email…" />
            </div>
            <button className="btn w-full sm:w-auto" type="submit">Reserve</button>
          </form>
        </section>
      )}

      {isMultiSession && upcomingSessions.length > 0 && (
        <p className="no-print muted text-xs">
          Tip: Select an individual session above to manually reserve seats for walk-ins.
        </p>
      )}

      <div className="flex flex-col gap-5">
        {renderedSlots.map(({ slot, slotSession, totalCap, bookedTurns, totalTaken }) => (
          <section key={`${slot.sessionId}|${slot.at}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl font-semibold tabular-nums">
                {isMultiSession ? `${formatShortDay(slot.at)} · ` : ""}
                {formatRange(slot.at, slot.end)}
              </h2>
              <span className="muted text-sm tabular-nums">
                {totalTaken} of {totalCap} places booked · {Math.max(totalCap - totalTaken, 0)} free
              </span>
            </div>

            <ul className="flex flex-col gap-2">
              {bookedTurns.map(({ t, active }) => {
                const taken = active.reduce((n, b) => n + b.seats, 0);
                const hw = splitGroupName(t.kit?.lab_group?.name ?? "Hardware").name;
                return (
                  <li key={t.id} className="card flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-accent px-2 py-0.5 font-display text-sm font-extrabold text-accent-fg">
                          Group {t.letter ?? "?"}
                        </span>
                        <b>{hw}</b>
                        {!t.kit?.available && <span className="text-xs font-semibold text-bad">unit out of service</span>}
                      </div>
                      <Seats total={cap} taken={taken} closed={false} />
                    </div>
                    <ul className="flex flex-col gap-1.5 text-sm">
                      {active.map((b) => {
                        const canMove = new Date(slot.end) > now && !slotSession?.cancelled && Boolean(t.kit?.lab_group_id);
                        const moveOptions: MoveOption[] = [];
                        if (canMove) {
                          const sameHwTurns = slot.turns
                            .filter((other) => other.id !== t.id && other.kit?.available && other.kit.lab_group_id === t.kit?.lab_group_id)
                            .map((other) => {
                              const otherTaken = other.bookings
                                .filter((ob) => ob.status === "active")
                                .reduce((n, ob) => n + ob.seats, 0);
                              return { other, otherTaken, otherFree: Math.max(cap - otherTaken, 0) };
                            })
                            .filter((x) => x.otherFree >= b.seats);
                          const startedTargets = sameHwTurns
                            .filter((x) => x.otherTaken > 0)
                            .sort((a, b2) => b2.otherTaken - a.otherTaken || (a.other.letter ?? "ZZ").localeCompare(b2.other.letter ?? "ZZ"));
                          for (const x of startedTargets) {
                            moveOptions.push({
                              turnId: x.other.id,
                              label: `Group ${x.other.letter ?? "?"} (${x.otherTaken}/${cap} booked · ${x.otherFree} free)`,
                            });
                          }
                          const emptyTarget = sameHwTurns.find((x) => x.otherTaken === 0);
                          if (emptyTarget) {
                            moveOptions.push({
                              turnId: emptyTarget.other.id,
                              label: `Empty bench (0/${cap} booked · starts a new group)`,
                            });
                          }
                        }
                        const studentEmail = b.user_id ? emailOf.get(b.user_id) ?? "" : "";
                        const summary = `${b.seats} ${b.seats === 1 ? "student" : "students"}${studentEmail ? ` · ${studentEmail}` : b.kind === "reserved" ? " · reserved by admin" : ""}`;
                        const mailHref = studentEmail
                          ? `mailto:${studentEmail}?subject=${encodeURIComponent(`${projectShortName(settings)} lab · Group ${t.letter ?? "?"} (${formatShortDay(slot.at)}, ${formatRange(slot.at, slot.end)})`)}`
                          : null;

                        return (
                          <li key={b.id} className="flex items-center justify-between gap-2 border-t border-line/60 pt-2">
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-x-2">
                              <span className="shrink-0">
                                {b.seats} {b.seats === 1 ? "student" : "students"}
                                {b.kind === "reserved" ? ` · reserved by admin${b.admin_note ? ` (${b.admin_note})` : ""}` : ""}
                              </span>
                              {mailHref && (
                                <a className="link truncate text-xs sm:text-sm" href={mailHref} title={`Email ${studentEmail}`}>
                                  {studentEmail}
                                </a>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {moveOptions.length > 0 && (
                                <AdminMoveBooking
                                  action={adminMoveBooking}
                                  bookingId={b.id}
                                  returnTo={ret}
                                  summary={summary}
                                  currentGroup={t.letter ?? "?"}
                                  hardware={hw}
                                  hasEmail={Boolean(studentEmail)}
                                  options={moveOptions}
                                />
                              )}
                              <Confirm
                                label="Cancel booking"
                                ariaLabel="Cancel booking"
                                title="Cancel this booking?"
                                className="btn-danger !min-h-9 !w-9 !p-0"
                                trigger={
                                  <svg
                                    aria-hidden="true"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    className="h-4 w-4"
                                  >
                                    <path d="M3 6h18" />
                                    <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                                    <path d="M10 11v6M14 11v6" />
                                  </svg>
                                }
                              >
                                <p>
                                  {b.user_id
                                    ? "The student will be notified by email and the freed seat will alert anyone on the waitlist."
                                    : "This frees the reserved seats for other students."}
                                </p>
                                <form action={adminCancelBooking}>
                                  <input type="hidden" name="bookingId" value={b.id} />
                                  <input type="hidden" name="return" value={ret} />
                                  <button className="btn-danger" type="submit">Yes, cancel booking</button>
                                </form>
                              </Confirm>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

        {renderedSlots.length === 0 && turns.length > 0 && (
          <p className="card muted text-sm">
            {query ? `No bookings matching “${query}”.` : "No active bookings in the selected scope."}
          </p>
        )}

        {turns.length === 0 && (
          <p className="muted">
            No turns found. <Link className="link" href={`${base}/admin/hardware`}>Add hardware</Link> or{" "}
            <Link className="link" href={`${base}/admin/sessions`}>sessions</Link> first.
          </p>
        )}
      </div>
    </div>
  );
}
