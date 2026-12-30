import Link from "next/link";
import type { ReactNode } from "react";
import { GroupBlock } from "@/components/GroupBlock";
import { ScheduleGroupList } from "@/components/ScheduleGroupList";
import { groupState } from "@/lib/group-state";
import { sessionKindBadgeClass, sessionKindLabel, type Group, type ScheduleDay, type TimeSlot } from "@/lib/schedule";
import { formatDay, formatRange, formatShortDay, formatTime } from "@/lib/time";

type Props = {
  d: ScheduleDay;
  /** Booking link for a time, optionally preselecting a group. Omit for read-only views. */
  bookHref?: (t: TimeSlot, g?: Group) => string;
  /** Label for the primary action button on each open slot (e.g. "Book" or "Sign in to book"). */
  bookLabel?: string;
  /** Turn ids you are booked on → manage link. */
  mine?: Map<string, string>;
  /** Optional "Notify me" action shown in the day header when all places on this day are full. */
  notifyAction?: ReactNode;
  /** Optional "Notify me" action shown inline on an individual full time slot row. */
  slotNotifyAction?: (t: TimeSlot) => ReactNode;
  /** If set, slots starting after this timestamp (ms) aren't open for booking yet. */
  bookingWindowUntilMs?: number;
  /** Booking window length in days (used to compute when a future slot opens). */
  bookingWindowDays?: number | null;
  /** Lab's configured session type labels (for consistent badge colors). */
  sessionTypes?: string[];
  /** IANA timezone for displaying session & slot times (defaults to Europe/Berlin). */
  tz?: string | null;
};

/**
 * One session day as a list of times. Each time shows its groups A, B, C… (one per unit
 * in service). A group shows its hardware once someone has booked it.
 */
export function ScheduleDayView({ d, bookHref, bookLabel = "Book", mine, notifyAction, slotNotifyAction, bookingWindowUntilMs, bookingWindowDays, sessionTypes, tz }: Props) {
  const kindLabel = sessionKindLabel(d.kind);
  return (
    // content-visibility lets the browser skip drawing days far below the screen until you scroll near them;
    // contain-intrinsic-size keeps the scroll position stable (and remembers each day's real height once drawn).
    <section id={`day-${d.day}`} className={`flex scroll-mt-44 flex-col gap-3 [content-visibility:auto] [contain-intrinsic-size:auto_480px] lg:scroll-mt-20 ${d.past ? "opacity-60" : ""}`} aria-labelledby={`h-${d.day}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id={`h-${d.day}`} className="text-xl font-semibold">{formatDay(d.first, tz)}</h2>
          {d.title && <span className="text-base font-semibold text-fg">{d.title}</span>}
          {kindLabel && (
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${sessionKindBadgeClass(d.kind, sessionTypes)}`}>
              {kindLabel}
            </span>
          )}
          {d.isSharedSession && (
            <span className="rounded-full border border-accent/35 bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent">
              Shared session
            </span>
          )}
          <span className="muted text-sm">
            {formatRange(d.sessionStart, d.sessionEnd, tz)}
            {d.room ? ` · ${d.room}` : ""}
            {d.contact ? ` · Contact: ${d.contact}` : ""}
            {d.note ? ` · ${d.note}` : ""}
          </span>
        </div>
        {d.free === 0 && !d.past && notifyAction}
      </div>

      <ul className="flex flex-col gap-2">
        {d.slots.map((t) => {
          const myGroup = t.groups.find((g) => g.turnId && mine?.has(g.turnId));
          const live = t.started && !t.ended;
          const tooEarly = Boolean(bookingWindowUntilMs && bookingWindowDays && Date.parse(t.at) > bookingWindowUntilMs);
          const opensAt = tooEarly && bookingWindowDays ? new Date(Date.parse(t.at) - bookingWindowDays * 86_400_000) : null;
          const canBook = Boolean(bookHref) && !myGroup && !t.ended && !tooEarly && t.free > 0;
          const actionBtn = myGroup ? (
            <Link className="btn-secondary btn-sm shrink-0" href={mine!.get(myGroup.turnId!)!}>Manage</Link>
          ) : tooEarly && opensAt ? (
            <span className="muted inline-flex min-h-9 items-center rounded-md border border-line bg-bg px-2.5 text-xs font-medium whitespace-nowrap">
              Opens {formatShortDay(opensAt, tz)}
            </span>
          ) : canBook ? (
            <Link className="btn btn-sm shrink-0" href={bookHref!(t)}>{bookLabel}</Link>
          ) : !t.ended && !tooEarly && t.free === 0 && slotNotifyAction ? (
            slotNotifyAction(t)
          ) : null;
          const allTeamUnit = t.hardware.length > 0 && t.hardware.every((h) => h.bookingMode === "team_unit");
          const allSolo = t.hardware.length > 0 && t.hardware.every((h) => h.bookingMode === "solo");
          const unitWord = (n: number) =>
            allTeamUnit ? (n === 1 ? "team" : "teams") : allSolo ? (n === 1 ? "unit" : "units") : n === 1 ? "seat" : "seats";
          const releaseDates = t.hardware
            .filter((h) => h.quotaRemaining === 0 && h.quotaReleaseAt)
            .map((h) => h.quotaReleaseAt!)
            .sort();
          const nextRelease = releaseDates[0] ?? null;
          const statusTitle = myGroup
            ? `Your group: ${myGroup.letter}`
            : t.ended ? "Ended" : t.free === 0 ? "Full" : `${t.free} ${unitWord(t.free)} free`;
          const statusSub = myGroup || t.ended || t.free === 0
            ? nextRelease && !t.ended
              ? `Quota full · extras open ${formatShortDay(nextRelease, tz)} ${formatTime(nextRelease, tz)}`
              : `${t.free} of ${t.capacity} free`
            : `of ${t.capacity} ${unitWord(t.capacity)}`;
          return (
            <li
              key={t.at}
              className={`flex flex-col gap-3 rounded-xl border p-3.5 shadow-[var(--shadow-xs)] transition-shadow duration-150 sm:grid sm:grid-cols-[7.5rem_1fr_auto] sm:items-center sm:gap-x-5 ${
                myGroup ? "border-2 border-accent bg-surface ring-1 ring-accent/20" : t.ended ? "border-line bg-surface-muted" : "border-line bg-surface"
              }`}
            >
              {/* Mobile header: time + summary on left, Book/Manage button on right. Desktop: time column only. */}
              <div className="flex items-start justify-between gap-3 sm:block">
                <span className="flex flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-bold tabular-nums whitespace-nowrap">{formatRange(t.at, t.end, tz)}</span>
                    {live && <span className="inline-flex w-fit rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-accent">In progress</span>}
                    {t.ended && <span className="muted text-xs">ended</span>}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-xs sm:hidden">
                    {!t.ended && t.free > 0 && !myGroup && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-good-dot" />}
                    <span className={`font-semibold ${myGroup ? "text-accent" : "text-fg"}`}>{statusTitle}</span>
                    <span className="muted"> · {statusSub}</span>
                  </span>
                </span>
                <span className="sm:hidden">{actionBtn}</span>
              </div>

              <ScheduleGroupList>
                {t.groups.map((g) => {
                  const isMine = Boolean(g.turnId && mine?.has(g.turnId));
                  const state = groupState(g, t.ended, isMine);
                  const href = isMine
                    ? mine!.get(g.turnId!)
                    : canBook && (state === "empty" || state === "open") ? bookHref!(t, g) : undefined;
                  return <GroupBlock key={g.letter} g={g} state={state} href={href} />;
                })}
              </ScheduleGroupList>

              {/* Desktop right column: status + Book/Manage button */}
              <span className="hidden sm:flex sm:flex-col sm:items-end sm:gap-1">
                <span className="text-right">
                  <span className={`inline-flex items-center justify-end gap-1.5 font-bold leading-tight ${myGroup ? "text-accent" : "text-fg"}`}>
                    {!t.ended && t.free > 0 && !myGroup && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-good-dot" />}
                    {statusTitle}
                  </span>
                  <span className="muted block text-xs">{statusSub}</span>
                </span>
                {actionBtn}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
