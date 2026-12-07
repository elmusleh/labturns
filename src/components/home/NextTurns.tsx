import Link from "next/link";
import { Icon } from "@/components/Icon";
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

/** Upcoming turns are listed this many at a time; the rest are counted. */
const SHOWN = 3;

/**
 * "Your next turns" on the signed-in home page: the soonest upcoming bookings across every lab,
 * each linking to its Manage booking page. Times use each lab's own timezone.
 */
export function NextTurns({ turns }: { turns: NextTurn[] }) {
  const shown = turns.slice(0, SHOWN);
  const more = turns.length - shown.length;

  return (
    <section aria-labelledby="next-title" className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 id="next-title" className="text-2xl font-extrabold">Your next turns</h2>
        {turns.length > 0 && (
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">{turns.length}</span>
        )}
      </div>

      {shown.length === 0 ? (
        <div className="card flex flex-col items-start gap-2 border-dashed bg-surface-muted/40">
          <div className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Icon name="clock" className="h-4 w-4 text-muted" />
            No upcoming turns
          </div>
          <p className="muted text-sm">Open one of your labs to book a time. Your bookings will show up here.</p>
        </div>
      ) : (
        <ul className="card flex flex-col divide-y divide-line !py-1">
          {shown.map((t) => (
            <li key={t.turnId}>
              <Link
                href={`/${t.labSlug}/book/turn/${t.turnId}`}
                className="group flex items-center gap-3 py-3 no-underline"
                aria-label={`Manage booking: ${t.hardware}, ${formatShortDay(t.startsAt, t.timezone)} ${formatRange(t.startsAt, t.endsAt, t.timezone)}`}
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Icon name="calendar" className="h-4 w-4" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-semibold tabular-nums text-fg">
                    {formatShortDay(t.startsAt, t.timezone)} · {formatRange(t.startsAt, t.endsAt, t.timezone)}
                  </span>
                  <span className="muted truncate text-sm">
                    {t.hardware}
                    {t.letter ? ` · Group ${t.letter}` : ""}
                    {t.seats > 1 ? ` · ${t.seats} seats` : ""}
                  </span>
                  <span className="muted truncate text-xs">{t.labLabel}</span>
                </span>
                <span className="text-sm font-semibold text-accent group-hover:underline">Manage →</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {more > 0 && (
        <p className="muted text-sm">
          {more} more upcoming {more === 1 ? "turn" : "turns"}: see <b className="text-fg">My bookings</b> inside each lab.
        </p>
      )}
    </section>
  );
}
