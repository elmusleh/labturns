import type { Metadata } from "next";
import Link from "next/link";
import { DomainMismatchBanner } from "@/components/DomainMismatchBanner";
import { Flash } from "@/components/Flash";
import { InviteRequiredBanner, PrivateLabCard } from "@/components/LabAccessNotice";
import { SubmitButton } from "@/components/SubmitButton";
import { getUser } from "@/lib/auth";
import { isAllowedForProject } from "@/lib/domain";
import { env } from "@/lib/env";
import { splitGroupName } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDay, formatRange } from "@/lib/time";
import { verifyToken } from "@/lib/tokens";
import { claimSeatAction, joinBookingTeamAction } from "./actions";
import { bookingProjectPath } from "@/lib/project";

export const metadata: Metadata = { title: "Team booking" };

type SourceBooking = {
  id: string;
  project_id: string;
  user_id: string | null;
  status: string;
  seats: number;
  turn_id: string;
  project: {
    allowed_domains: string[];
    timezone: string;
    access_mode: string;
    private_schedule: boolean;
    status: string;
    course_name: string;
  } | null;
  turn: {
    starts_at: string;
    ends_at: string;
    letter: string | null;
    kit: { label: string; available: boolean; lab_group: { name: string; booking_mode: string; max_team_size: number } | null } | null;
    session: { room: string | null; cancelled: boolean } | null;
  } | null;
};

/**
 * Signed link page for:
 * - `claim`: claim 1 seat from a teammate's multi-seat booking into an independent booking
 * - `join_team`: attach yourself as a listed co-attendee on a teammate's `team_unit` booking
 */
export default async function ClaimSeatPage({ params, searchParams }: PageProps<"/claim/[token]">) {
  const [{ token }, sp, user] = await Promise.all([params, searchParams, getUser()]);
  const payload = verifyToken(token, env.appSecret());
  const base = await bookingProjectPath(payload?.b);

  if (!payload || (payload.a !== "claim" && payload.a !== "join_team")) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <h1 className="text-3xl font-extrabold">Invalid or expired link</h1>
        <p className="muted">This team link is no longer valid. You can still book directly on the schedule.</p>
        <p><Link className="btn" href={base}>Open the schedule</Link></p>
      </div>
    );
  }

  const admin = createAdminClient();
  const [{ data }, { data: members }] = await Promise.all([
    admin
      .from("bookings")
      .select("id, project_id, user_id, status, seats, turn_id, project:projects(allowed_domains, timezone, access_mode, private_schedule, status, course_name), turn:turns(starts_at, ends_at, letter, kit:kits(label, available, lab_group:lab_groups(name, booking_mode, max_team_size)), session:sessions(room, cancelled))")
      .eq("id", payload.b)
      .maybeSingle(),
    payload.a === "join_team"
      ? admin.from("booking_members").select("id, email, user_id").eq("booking_id", payload.b)
      : Promise.resolve({ data: [] }),
  ]);

  const src = data as unknown as SourceBooking | null;
  if (!src || src.status !== "active" || !src.turn) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <h1 className="text-3xl font-extrabold">Booking no longer active</h1>
        <p className="muted">This team booking was cancelled or has already ended.</p>
        <p><Link className="btn" href={base}>Open the schedule</Link></p>
      </div>
    );
  }

  const allowedDomains = src.project?.allowed_domains ?? [];
  const accessMode = src.project?.access_mode ?? "domains";
  const inviteOnly = accessMode === "invite_only";
  const privateSchedule = Boolean(src.project?.private_schedule);
  const projectOpen = src.project?.status === "open";
  const claimPath = `/claim/${token}`;

  let isStaff = Boolean(user?.isPlatformAdmin);
  let invited = false;
  if (user) {
    const [{ data: staffRow }, { data: allowRow }] = await Promise.all([
      !isStaff
        ? admin.from("project_staff").select("email").eq("project_id", src.project_id).eq("email", user.email.toLowerCase()).maybeSingle()
        : Promise.resolve({ data: null }),
      inviteOnly && !isStaff
        ? admin.from("project_allowlist").select("email").eq("project_id", src.project_id).eq("email", user.email.toLowerCase()).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    if (staffRow) isStaff = true;
    invited = Boolean(allowRow);
  }
  const invitedOk = !inviteOnly || isStaff || invited;
  if (inviteOnly && privateSchedule && !invitedOk) {
    return (
      <PrivateLabCard
        courseName={src.project?.course_name ?? "this lab"}
        email={user?.email ?? null}
        returnTo={claimPath}
      />
    );
  }
  const domainAllowed = !user || accessMode !== "domains" || isAllowedForProject(user.email, allowedDomains, isStaff);

  const tz = src.project?.timezone;
  const hw = splitGroupName(src.turn.kit?.lab_group?.name ?? "Hardware").name;
  const when = `${formatDay(src.turn.starts_at, tz)}, ${formatRange(src.turn.starts_at, src.turn.ends_at, tz)}`;
  const isOwner = Boolean(user && src.user_id === user.id);
  const unavailable = src.turn.session?.cancelled || !src.turn.kit?.available;

  if (payload.a === "join_team") {
    const maxTeam = src.turn.kit?.lab_group?.max_team_size ?? 5;
    const memberList = members ?? [];
    const spotsLeft = Math.max(0, maxTeam - 1 - memberList.length);
    const alreadyInTeam = Boolean(
      user && memberList.some((m) => m.user_id === user.id || m.email === user.email.toLowerCase()),
    );

    return (
      <div className="flex max-w-3xl flex-col gap-6">
        <header className="flex items-start gap-4">
          <span className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl bg-accent text-accent-fg">
            <span className="text-[10px] font-semibold uppercase leading-none tracking-wider">Group</span>
            <span className="font-display text-3xl font-extrabold leading-none">{src.turn.letter ?? "?"}</span>
          </span>
          <div>
            <p className="eyebrow">Team booking</p>
            <h1 className="text-2xl font-extrabold sm:text-3xl">Join your team&apos;s turn</h1>
            <p className="muted">{when} · {hw}{src.turn.session?.room ? ` · ${src.turn.session.room}` : ""}</p>
          </div>
        </header>
        <Flash ok={sp.ok} error={sp.error} />

        {unavailable || (!projectOpen && !isStaff) ? (
          <p className="card">
            {unavailable
              ? "This session or hardware unit is currently unavailable."
              : "Bookings for this lab are currently paused."}{" "}
            <Link className="link" href={base}>Open the schedule</Link>.
          </p>
        ) : isOwner || alreadyInTeam ? (
          <div className="card flex flex-col gap-3">
            <p>{isOwner ? "This is your own team booking." : "You are already listed on this team booking."} No need to book another slot.</p>
            <div><Link className="btn-secondary btn-sm" href={`${base}/book/turn/${src.turn_id}`}>View booking</Link></div>
          </div>
        ) : spotsLeft === 0 ? (
          <div className="card flex flex-col gap-3">
            <p>This team booking already has all {maxTeam} members listed.</p>
            <div><Link className="btn btn-sm" href={base}>Open the schedule</Link></div>
          </div>
        ) : !user ? (
          <div className="card flex flex-col gap-4">
            <p>
              A teammate reserved <b>Group {src.turn.letter}</b> ({hw}) for your team ({memberList.length + 1} of {maxTeam} listed).
            </p>
            <p className="muted text-sm">Sign in first, then you&apos;ll be returned here to join this team booking so it appears in My bookings and you receive reminders.</p>
            <div><Link className="btn" href={`/login?next=${encodeURIComponent(claimPath)}`}>Sign in to join team</Link></div>
          </div>
        ) : !invitedOk ? (
          <InviteRequiredBanner email={user.email} returnTo={claimPath} />
        ) : !domainAllowed ? (
          <DomainMismatchBanner email={user.email} allowedDomains={allowedDomains} returnTo={claimPath} />
        ) : (
          <form action={joinBookingTeamAction} className="card flex flex-col gap-4">
            <input type="hidden" name="token" value={token} />
            <p>
              Join your teammate&apos;s booking in <b>Group {src.turn.letter}</b> ({hw}) on <b>{when}</b>.
            </p>
            <ul className="muted flex flex-col gap-1 text-sm">
              <li>• This turn appears in your <b>My bookings</b> and calendar feed, and you&apos;ll get a day-before reminder.</li>
              <li>• You won&apos;t accidentally double-book another slot for the same hardware.</li>
              <li>• You can leave this team booking anytime without cancelling your teammate&apos;s turn.</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              <SubmitButton pendingLabel="Joining…">Join team booking</SubmitButton>
              <Link className="btn-secondary" href={base}>Cancel</Link>
            </div>
          </form>
        )}
      </div>
    );
  }

  const claimable = Math.max(src.seats - 1, 0);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex items-start gap-4">
        <span className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl bg-accent text-accent-fg">
          <span className="text-[10px] font-semibold uppercase leading-none tracking-wider">Group</span>
          <span className="font-display text-3xl font-extrabold leading-none">{src.turn.letter ?? "?"}</span>
        </span>
        <div>
          <p className="eyebrow">Team booking</p>
          <h1 className="text-2xl font-extrabold sm:text-3xl">Claim your own seat</h1>
          <p className="muted">{when} · {hw}{src.turn.session?.room ? ` · ${src.turn.session.room}` : ""}</p>
        </div>
      </header>
      <Flash ok={sp.ok} error={sp.error} />

      {unavailable || (!projectOpen && !isStaff) ? (
        <p className="card">
          {unavailable
            ? "This session or hardware unit is currently unavailable."
            : "Bookings for this lab are currently paused."}{" "}
          <Link className="link" href={base}>Open the schedule</Link>.
        </p>
      ) : isOwner ? (
        <div className="card flex flex-col gap-3">
          <p>This is your own booking ({src.seats} {src.seats === 1 ? "seat" : "seats"}). Share this link with your teammates so they can claim their own seat.</p>
          <div><Link className="btn-secondary btn-sm" href={`${base}/book/turn/${src.turn_id}`}>Back to Manage booking</Link></div>
        </div>
      ) : claimable === 0 ? (
        <div className="card flex flex-col gap-3">
          <p>All extra seats from this team booking have already been claimed. If there are still open spots in Group {src.turn.letter}, you can join on the schedule.</p>
          <div><Link className="btn btn-sm" href={base}>Open the schedule</Link></div>
        </div>
      ) : !user ? (
        <div className="card flex flex-col gap-4">
          <p>
            A teammate reserved <b>{src.seats} seats</b> in <b>Group {src.turn.letter}</b> ({hw}) — <b>{claimable}</b>{" "}
            {claimable === 1 ? "seat is" : "seats are"} available to claim.
          </p>
          <p className="muted text-sm">Sign in first, then you&apos;ll be returned here to claim 1 seat as your own.</p>
          <div><Link className="btn" href={`/login?next=${encodeURIComponent(claimPath)}`}>Sign in to claim a seat</Link></div>
        </div>
      ) : !invitedOk ? (
        <InviteRequiredBanner email={user.email} returnTo={claimPath} />
      ) : !domainAllowed ? (
        <DomainMismatchBanner email={user.email} allowedDomains={allowedDomains} returnTo={claimPath} />
      ) : (
        <form action={claimSeatAction} className="card flex flex-col gap-4">
          <input type="hidden" name="token" value={token} />
          <p>
            Claim <b>1 seat</b> from your teammate&apos;s booking in <b>Group {src.turn.letter}</b> ({hw}) on <b>{when}</b>.
          </p>
          <ul className="muted flex flex-col gap-1 text-sm">
            <li>• Your seat becomes your own independent booking (you get your own Manage page and reminder).</li>
            <li>• Neither you nor your teammate can cancel or modify each other&apos;s spot afterwards.</li>
            <li>• Your teammate will receive a short email letting them know 1 seat was claimed.</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <SubmitButton pendingLabel="Claiming…">Claim 1 seat</SubmitButton>
            <Link className="btn-secondary" href={base}>Cancel</Link>
          </div>
        </form>
      )}
    </div>
  );
}
