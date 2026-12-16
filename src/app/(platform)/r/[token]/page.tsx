import type { Metadata } from "next";
import Link from "next/link";
import { Flash } from "@/components/Flash";
import { SubmitButton } from "@/components/SubmitButton";
import { env } from "@/lib/env";
import { loadBookings } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDay, formatRange } from "@/lib/time";
import { verifyToken } from "@/lib/tokens";
import { freeSeatFromLink, leaveTeamFromLink } from "./actions";
import { bookingProjectPath } from "@/lib/project";

export const metadata: Metadata = { title: "Your turn" };

/** Request time, read once per render outside the component body. */
function requestTime(): number {
  return new Date().getTime();
}

/** Target of reminder & teammate email links. GET only shows details; mutating requires POST. */
export default async function ReminderPage({ params, searchParams }: PageProps<"/r/[token]">) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const payload = verifyToken(token, env.appSecret());
  const base = await bookingProjectPath(payload?.b);
  const admin = createAdminClient();
  const [booking] = payload ? await loadBookings([payload.b]) : [];
  const [{ data: status }, { data: memberRow }] = await Promise.all([
    payload ? admin.from("bookings").select("status").eq("id", payload.b).maybeSingle() : Promise.resolve({ data: null }),
    payload && payload.a === "leave_team" && payload.m
      ? admin.from("booking_members").select("id, email").eq("id", payload.m).eq("booking_id", payload.b).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const validAction = payload?.a === "manage" || payload?.a === "leave_team";
  const ended = booking?.turn ? Date.parse(booking.turn.ends_at) <= requestTime() : true;
  const myBookingsHref = base === "/" ? "/account" : `${base}/me`;

  if (!payload || !validAction || !booking?.turn || ended) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <h1 className="text-3xl font-extrabold">Link expired</h1>
        <p>
          This link is invalid or the turn is over.{" "}
          <Link className="link" href={myBookingsHref}>{base === "/" ? "Open My account" : "Open My bookings"}</Link>.
        </p>
      </div>
    );
  }
  const active = status?.status === "active";
  const tz = booking.turn.session?.project?.timezone;

  if (payload.a === "leave_team") {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-6">
        <h1 className="text-3xl font-extrabold">Team booking</h1>
        <Flash ok={sp.ok} error={sp.error} />
        <div className="card">
          <p className="font-semibold">
            {booking.turn.letter ? `Group ${booking.turn.letter} · ` : ""}
            {booking.turn.kit?.lab_group?.name.split(" · ")[0] ?? booking.lab?.title} · {booking.turn.kit?.label}
          </p>
          <p>{formatDay(booking.turn.starts_at, tz)}, {formatRange(booking.turn.starts_at, booking.turn.ends_at, tz)}</p>
          {booking.turn.session?.room && <p className="muted">{booking.turn.session.room}</p>}
        </div>
        {active && memberRow ? (
          <>
            <p>
              You (<b>{memberRow.email}</b>) were listed as a teammate on this booking. Removing yourself only detaches your email and does <b>not</b> cancel your teammate&apos;s booking.
            </p>
            <form action={leaveTeamFromLink}>
              <input type="hidden" name="token" value={token} />
              <SubmitButton className="btn-danger" pendingLabel="Removing…">Remove me from this team booking</SubmitButton>
            </form>
          </>
        ) : (
          <p>You are no longer listed on this team booking. <Link className="link" href={base}>Open the schedule</Link>.</p>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-md flex-col gap-6">
      <h1 className="text-3xl font-extrabold">Your lab turn</h1>
      <Flash ok={sp.ok} error={sp.error} />
      <div className="card">
        <p className="font-semibold">
          {booking.turn.letter ? `Group ${booking.turn.letter} · ` : ""}
          {booking.turn.kit?.lab_group?.name.split(" · ")[0] ?? booking.lab?.title} · {booking.turn.kit?.label}
        </p>
        <p>{formatDay(booking.turn.starts_at, tz)}, {formatRange(booking.turn.starts_at, booking.turn.ends_at, tz)}</p>
        {booking.turn.session?.room && <p className="muted">{booking.turn.session.room}</p>}
      </div>
      {active ? (
        <>
          <p><b>Still coming?</b> Great, nothing to do. If you&apos;re delayed or can&apos;t make it, please free your seat below so someone else can take the spot.</p>
          <form action={freeSeatFromLink}>
            <input type="hidden" name="token" value={token} />
            <SubmitButton className="btn-danger" pendingLabel="Freeing seat…">I can&apos;t come: free my seat</SubmitButton>
          </form>
        </>
      ) : (
        <p>This booking is no longer active. <Link className="link" href={base}>Book another turn</Link>.</p>
      )}
    </div>
  );
}
