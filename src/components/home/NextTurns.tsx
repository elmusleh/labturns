import Link from "next/link";
import { Icon } from "@/components/Icon";
import { LabPager } from "@/components/LabPager";
import { formatRange, formatShortDay } from "@/lib/time";

export type NextTurn = {
  turnId: string;
  startsAt: string;
  endsAt: string;
  hardware: string;
  letter: string | null;
  seats: number;
  labSlug: string;
  labLabel: string;
  timezone: string;
};

/**
 * "Your next turns" on the signed-in home page: every upcoming booking across all labs, soonest
 * first, as cards in the same in-place pager as "Your labs" (2×2 on wider screens, stacked on
 * phones, swipe or use the arrows). Times use each lab's own timezone.
 */
export function NextTurns({ turns }: { turns: NextTurn[] }) {
  const cards = turns.map((t) => {
    const day = formatShortDay(t.startsAt, t.timezone);
    const time = formatRange(t.startsAt, t.endsAt, t.timezone);
    return (
      <li key={t.turnId} className="card flex min-w-0 flex-col gap-3">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
            <Icon name="calendar" className="h-4 w-4" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="font-semibold tabular-nums text-fg">{day} · {time}</span>
            <span className="muted truncate text-sm">
              {t.hardware}
              {t.letter ? ` · Group ${t.letter}` : ""}
              {t.seats > 1 ? ` · ${t.seats} seats` : ""}
            </span>
          </div>
        </div>
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-line pt-3">
          <span className="muted truncate font-mono text-xs">{t.labLabel}</span>
          <Link
            href={`/${t.labSlug}/book/turn/${t.turnId}`}
            prefetch={false}
            className="btn-secondary btn-sm shrink-0"
            aria-label={`Manage booking: ${t.hardware}, ${day} ${time}`}
          >
            Manage
          </Link>
        </div>
      </li>
    );
  });

  return (
    <section aria-labelledby="next-title" className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 id="next-title" className="text-2xl font-extrabold">Your next turns</h2>
        {turns.length > 0 && (
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">{turns.length}</span>
        )}
      </div>

      {cards.length === 0 ? (
        <div className="card flex flex-col items-start gap-2 border-dashed bg-surface-muted/40">
          <div className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Icon name="clock" className="h-4 w-4 text-muted" />
            No upcoming turns
          </div>
          <p className="muted text-sm">Open one of your labs to book a time. Your bookings will show up here.</p>
        </div>
      ) : (
        <LabPager label="Your next turns">{cards}</LabPager>
      )}
    </section>
  );
}
