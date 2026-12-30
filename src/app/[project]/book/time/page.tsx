import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { InviteRequiredBanner } from "@/components/LabAccessNotice";
import { DomainMismatchBanner } from "@/components/DomainMismatchBanner";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { requireUser } from "@/lib/auth";
import { isAllowedForProject } from "@/lib/domain";
import { getLabAccess, getPublicSchedule, getPublicSettings } from "@/lib/public";
import { groupDays, sessionKindLabel, withoutBooking } from "@/lib/schedule";
import { createClient } from "@/lib/supabase/server";
import { addDays, berlinDay, berlinMidnight, formatDay, formatRange } from "@/lib/time";
import { joinWaitlist } from "../actions";
import { getMyUpcoming, getRecentTeammates, manageHref } from "../data";
import { BookForm } from "./BookForm";
import { timeHref } from "./href";
import { projectHref } from "@/lib/paths";
import { requireRouteContext } from "@/lib/project";

export const metadata: Metadata = { title: "Book" };

const UUID = /^[0-9a-f-]{36}$/i;

/** Request time, read once per render outside the component body. */
function requestTime(): number {
  return new Date().getTime();
}

/** Book one time (or move a booking here): hardware → group → how many people. */
export default async function TimePage({ searchParams }: PageProps<"/[project]/book/time">) {
  const user = await requireUser();
  const sp = await searchParams;
  const ctx = await requireRouteContext();
  const project = ctx.effective;
  const base = projectHref(ctx.slug);
  const sessionId = typeof sp.s === "string" && UUID.test(sp.s) ? sp.s : null;
  const at = typeof sp.at === "string" && !Number.isNaN(Date.parse(sp.at)) ? new Date(sp.at) : null;
  const letter = typeof sp.u === "string" && /^[A-Z]{1,2}$/.test(sp.u) ? sp.u : undefined;
  const moveId = typeof sp.move === "string" && UUID.test(sp.move) ? sp.move : undefined;
  const preselectHw = typeof sp.hw === "string" && UUID.test(sp.hw) ? sp.hw : undefined;
  const rawSeats = typeof sp.seats === "string" ? Number(sp.seats) : NaN;
  const preselectSeats = Number.isInteger(rawSeats) && rawSeats >= 1 && rawSeats <= 50 ? rawSeats : undefined;
  if (!sessionId || !at) notFound();

  const tz = project.timezone;
  const dayStr = berlinDay(at, tz);
  const [rows, mine, recentTeammates] = await Promise.all([
    getPublicSchedule(berlinMidnight(dayStr, tz), berlinMidnight(addDays(dayStr, 1), tz), ctx.project.id, {
      courseId: ctx.courseId,
    }),
    getMyUpcoming(),
    getRecentTeammates(ctx.project.id, user.id),
  ]);
  const day = groupDays(rows.filter((r) => r.session_id === sessionId), requestTime(), tz)[0];
  const found = day?.slots.find((s) => Date.parse(s.at) === at.getTime());
  if (!day || !found) redirect(`${base}?error=turn_not_found`);

  const moving = moveId ? mine.find((b) => b.id === moveId) : undefined;
  // When moving, show this time as if the booking were already freed (as the move does).
  const t = moving ? withoutBooking(found, moving.turnId, moving.seats) : found;
  const others = mine.filter((b) => b.id !== moving?.id);
  const own = others.find((b) => t.groups.some((g) => g.turnId === b.turnId));
  if (own) redirect(manageHref(base, own));

  const clash = others.find((b) => b.starts_at < t.end && b.ends_at > t.at);
  const bookedCountByHardware: Record<string, number> = {};
  for (const b of others) {
    bookedCountByHardware[b.groupId] = (bookedCountByHardware[b.groupId] ?? 0) + 1;
  }
  const picked = letter ? t.groups.find((g) => g.letter === letter) : undefined;
  const ret = timeHref(base, t, letter, moving?.id);
  const anyFree = t.groups.some((g) => g.free > 0);

  const access = project.access_mode === "invite_only" ? await getLabAccess(ctx.project.id, ctx.courseId) : null;
  const invitedOk = !access || access.staff || access.invited;
  const domainAllowed = invitedOk && isAllowedForProject(user.email, project.allowed_domains, user.isAdmin);
  const supabase = await createClient();
  const myEmailLower = user.email.toLowerCase();
  const teamQuery =
    project.teams_mode !== "off"
      ? (() => {
          let q = supabase
            .from("project_team_members")
            .select("team_id, team:project_teams!inner(id, name, project_id, course_id, members:project_team_members(email, user_id))")
            .eq("team.project_id", ctx.project.id)
            .eq("email", myEmailLower);
          q = ctx.courseId ? q.eq("team.course_id", ctx.courseId) : q.is("team.course_id", null);
          return q.maybeSingle();
        })()
      : Promise.resolve({ data: null });

  const [{ data: waiting }, settings, { data: choiceGroups }, { data: currentUnits }, { data: myTeamMembership }] = await Promise.all([
    supabase.from("waitlist").select("lab_group_id").eq("user_id", user.id).eq("project_id", ctx.project.id).or(`session_id.eq.${sessionId},session_id.is.null`),
    getPublicSettings(),
    supabase
      .from("lab_groups")
      .select("id, kits(id, label, note, available)")
      .eq("project_id", ctx.project.id)
      .eq("allow_unit_choice", true),
    supabase
      .from("turns")
      .select("id, kit_id, letter")
      .eq("session_id", sessionId)
      .eq("starts_at", at.toISOString()),
    teamQuery,
  ]);
  const myFixedTeam = (
    myTeamMembership as unknown as { team: { id: string; name: string; members: { email: string; user_id: string | null }[] } | null } | null
  )?.team ?? undefined;
  const bookingPaused = project.status !== "open" && !user.isAdmin;
  const needsTeamFirst = !moving && project.teams_mode === "required" && !myFixedTeam;
  // Also exclude physical kits marked `physically_busy` in overlapping sessions (from public_schedule)!
  const busyTurnIds = new Set(
    rows
      .filter((r) => r.session_id === sessionId && Date.parse(r.starts_at) === at.getTime() && (r.physically_busy || r.is_other_course || r.seats_taken > 0))
      .map((r) => r.turn_id),
  );
  const busyKitIds = new Set(
    (currentUnits ?? []).filter((row) => row.letter || busyTurnIds.has(row.id)).map((row) => row.kit_id),
  );
  const unitSpecsByGroup: Record<string, { id: string; label: string; note: string | null }[]> = {};
  for (const cg of choiceGroups ?? []) {
    const kits = ((cg.kits ?? []) as { id: string; label: string; note: string | null; available: boolean }[])
      .filter((k) => k.available && !busyKitIds.has(k.id))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    if (kits.length > 0) {
      unitSpecsByGroup[cg.id] = kits.map((k) => ({ id: k.id, label: k.label, note: k.note }));
    }
  }
  const waitingHw = new Set((waiting ?? []).map((w) => w.lab_group_id));
  const waitlistOn = settings?.waitlist_enabled ?? true;
  const live = t.started && !t.ended;
  const windowDays = settings?.booking_window_days ?? null;
  const tooEarly = Boolean(windowDays && Date.parse(t.at) > requestTime() + windowDays * 86_400_000);
  const opensOn = tooEarly && windowDays ? formatDay(new Date(Date.parse(t.at) - windowDays * 86_400_000), tz) : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <BackLink href={moving ? `${base}?move=${moving.id}#day-${berlinDay(t.at, tz)}` : `${base}#day-${berlinDay(t.at, tz)}`} label="Back to schedule" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">
          {[sessionKindLabel(day.kind), formatDay(t.at, tz)].filter(Boolean).join(" · ")}
        </p>
        <h1 className="text-3xl font-extrabold">{moving ? "Move to" : "Book"} {formatRange(t.at, t.end, tz)}</h1>
        <p className="muted">
          {live ? "In progress · " : ""}
          {t.free > 0
            ? `${t.free} of ${t.capacity} ${
                t.hardware.length > 0 && t.hardware.every((h) => h.bookingMode === "team_unit")
                  ? t.capacity === 1 ? "team" : "teams"
                  : t.hardware.length > 0 && t.hardware.every((h) => h.bookingMode === "solo")
                    ? t.capacity === 1 ? "unit" : "units"
                    : t.capacity === 1 ? "place" : "places"
              } free`
            : "Full"}
          {day.room ? ` · ${day.room}` : ""}
        </p>
      </header>
      <Flash ok={sp.ok} error={sp.error} />

      {moving && (
        <p className="rounded-lg border-2 border-accent bg-accent-soft px-4 py-3">
          Moving your booking for <b>{moving.seats} {moving.seats === 1 ? "person" : "people"}</b> from group {moving.letter},{" "}
          {formatDay(moving.starts_at, tz)} {formatRange(moving.starts_at, moving.ends_at, tz)}. Your old place is freed only when the move succeeds.
        </p>
      )}
      {live && (
        <p className="rounded-md border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
          <b>This session is already in progress.</b> Booking claims a free spot — walk-ins already using a kit keep priority.
        </p>
      )}
      {!moving && (settings?.max_upcoming_bookings || settings?.max_bookings_per_hardware) && (
        <p className="muted text-sm">
          Note:{" "}
          {settings.max_upcoming_bookings ? (
            <>
              you can hold up to <b>{settings.max_upcoming_bookings}</b> upcoming{" "}
              {settings.max_upcoming_bookings === 1 ? "booking" : "bookings"} at once ({mine.length} currently booked)
              {settings.max_bookings_per_hardware ? ", and " : ". "}
            </>
          ) : null}
          {settings.max_bookings_per_hardware ? (
            <>
              {settings.max_upcoming_bookings ? "at most " : "you can hold at most "}
              <b>{settings.max_bookings_per_hardware}</b> upcoming{" "}
              {settings.max_bookings_per_hardware === 1 ? "booking" : "bookings"} per hardware type.{" "}
            </>
          ) : null}
          Once a visit finishes, you can book again.
        </p>
      )}

      {!moving && picked && !t.ended && (
        <p className="rounded-lg border-2 border-accent bg-accent-soft px-4 py-3">
          You picked <b>group {picked.letter}</b>
          {picked.hardware ? ` (${picked.hardware.toLowerCase()}, ${picked.free} free)` : ` (${picked.free} free)`}. Choose the details below and press{" "}
          <b>Book</b>.
        </p>
      )}

      {!moving && mine.some((b) => b.isTeammate && t.hardware.some((h) => h.groupId === b.groupId)) && (
        <div className="rounded-lg border border-accent/45 bg-accent-soft/60 px-4 py-3 text-sm">
          <p className="font-semibold text-fg">Your team already has an upcoming booking here:</p>
          <ul className="mt-1 flex flex-col gap-1 text-xs">
            {mine
              .filter((b) => b.isTeammate && t.hardware.some((h) => h.groupId === b.groupId))
              .map((b) => (
                <li key={b.id}>
                  <b>{b.hardware}</b> — {formatDay(b.starts_at, tz)}, {formatRange(b.starts_at, b.ends_at, tz)} (Group {b.letter ?? "?"}) ·{" "}
                  <Link className="link font-semibold" href={manageHref(base, b)}>View team booking</Link>
                </li>
              ))}
          </ul>
        </div>
      )}

      {clash && !t.ended && (
        <p className="rounded-md border border-warn bg-warn-bg px-3 py-2 text-sm text-warn">
          You already have a booking at {formatRange(clash.starts_at, clash.ends_at, tz)} that day.{" "}
          <Link className="link" href={manageHref(base, clash)}>Open it</Link> and choose <b>Pick new time or group</b> to switch.
        </p>
      )}

      {myFixedTeam && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/40 bg-accent-soft/60 px-4 py-2.5 text-sm">
          <span>
            Booking as <b>{myFixedTeam.name}</b> ({myFixedTeam.members.length}{" "}
            {myFixedTeam.members.length === 1 ? "member" : "members"}) — teammates see this turn automatically.
          </span>
          <Link href={`${base}/team`} className="link text-xs font-semibold">Manage team</Link>
        </div>
      )}

      {bookingPaused ? (
        <section className="card flex flex-col gap-2">
          <h2 className="text-lg font-bold">Bookings are currently paused</h2>
          <p className="muted text-sm">
            The lab coordinator has temporarily paused bookings for this lab. Check back later or contact lab staff if you have questions.
          </p>
        </section>
      ) : !invitedOk ? (
        <InviteRequiredBanner email={user.email} returnTo={ret} />
      ) : !domainAllowed ? (
        <DomainMismatchBanner email={user.email} allowedDomains={project.allowed_domains} returnTo={ret} />
      ) : needsTeamFirst ? (
        <section className="card flex flex-col gap-3 border-accent/40 bg-accent-soft/40">
          <h2 className="text-lg font-bold">Join or create your lab team first</h2>
          <p className="muted text-sm">
            This lab uses fixed teams so booking caps apply fairly across every group. Create a team (or enter your teammate&apos;s 6-character join code) — it takes 15 seconds.
          </p>
          <div>
            <Link href={`${base}/team`} className="btn btn-sm">Open My team →</Link>
          </div>
        </section>
      ) : t.ended ? (
        <p className="card">This time has ended. Pick a later time from the schedule.</p>
      ) : tooEarly ? (
        <p className="card">
          Bookings for this session aren&apos;t open yet — you can book up to <b>{windowDays} {windowDays === 1 ? "day" : "days"}</b> in advance.
          {opensOn ? <> This slot opens on <b>{opensOn}</b>.</> : null}
        </p>
      ) : anyFree ? (
        <BookForm
          sessionId={sessionId}
          at={new Date(t.at).toISOString()}
          hardware={t.hardware}
          groups={t.groups}
          preselect={letter}
          preselectHw={preselectHw}
          preselectSeats={preselectSeats}
          unitSpecsByGroup={unitSpecsByGroup}
          recentTeammates={recentTeammates}
          maxPerHardware={settings?.max_bookings_per_hardware ?? null}
          bookedCountByHardware={bookedCountByHardware}
          ret={ret}
          move={moving ? { id: moving.id, seats: moving.seats, hardwareId: moving.groupId } : undefined}
        />
      ) : waitlistOn ? (
        <section className="card flex flex-col gap-3" aria-labelledby="wait">
          <h2 id="wait" className="text-xl font-semibold">This time is full</h2>
          <form action={joinWaitlist} className="flex flex-col gap-3">
            <p>Get notified by email with a direct booking link if spots open up at <b>{formatRange(t.at, t.end, tz)}</b>. First to book gets it.</p>
            <input type="hidden" name="sessionId" value={sessionId} />
            <input type="hidden" name="slotAt" value={new Date(t.at).toISOString()} />
            <input type="hidden" name="return" value={ret} />
            <fieldset>
              <legend className="label">Hardware</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {t.hardware.filter((h) => h.units > 0).map((h, i) => (
                  <label key={h.groupId} className="flex min-h-11 items-center gap-2">
                    <input type="radio" name="hardwareId" value={h.groupId} defaultChecked={i === 0} required />
                    {h.name}
                    {waitingHw.has(h.groupId) && <span className="muted text-xs">(notifying you)</span>}
                  </label>
                ))}
              </div>
            </fieldset>
            {Math.max(1, ...t.hardware.filter((h) => h.units > 0).map((h) => h.seats)) > 1 ? (
              <div className="max-w-xs">
                <label className="label" htmlFor="wait-seats">Seats needed</label>
                <select id="wait-seats" name="minSeats" defaultValue={1} className="field">
                  {Array.from({ length: Math.max(1, ...t.hardware.filter((h) => h.units > 0).map((h) => h.seats)) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>{n === 1 ? "1 — just me" : `${n} seats together`}</option>
                  ))}
                </select>
              </div>
            ) : (
              <input type="hidden" name="minSeats" value="1" />
            )}
            <SubmitButton className="btn-secondary" pendingLabel="Saving…">Notify me when a spot opens</SubmitButton>
          </form>
        </section>
      ) : (
        <p className="card">This time is full. Pick another time from the schedule, or walk in.</p>
      )}
    </div>
  );
}
