import type { Metadata } from "next";
import Link from "next/link";
import { Flash } from "@/components/Flash";
import { env } from "@/lib/env";
import { loadBookings } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDay, formatRange } from "@/lib/time";
import { verifyToken } from "@/lib/tokens";
import { freeSeatFromLink, leaveTeamFromLink } from "./actions";
import { bookingProjectPath } from "@/lib/project";

export const metadata: Metadata = { title: "Your turn" };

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

  if (!payload || !booking?.turn) {
    return (
      <div className="mx-auto flex max-w-md flex-col gap-4">
        <h1 className="text-3xl font-extrabold">Link expired</h1>
        <p>This link is invalid or the turn is over. <Link className="link" href={`${base}/me`}>Open My bookings</Link>.</p>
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
              <button className="btn-danger" type="submit">Remove me from this team booking</button>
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
            <button className="btn-danger" type="submit">I can&apos;t come: free my seat</button>
          </form>
        </>
      ) : (
        <p>This booking is no longer active. <Link className="link" href={base}>Book another turn</Link>.</p>
      )}
    </div>
  );
}
