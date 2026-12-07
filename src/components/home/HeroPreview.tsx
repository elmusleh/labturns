/** Example benches for the illustration: seats taken out of 5. */
const BENCHES = [
  { letter: "A", taken: 5 },
  { letter: "B", taken: 3 },
  { letter: "C", taken: 5 },
  { letter: "D", taken: 0 },
] as const;

/**
 * Decorative, non-interactive picture of a schedule day for the landing hero.
 * Hidden from assistive tech (the hero text says the same thing) and not rendered on small screens.
 */
export function HeroPreview() {
  const free = BENCHES.reduce((n, b) => n + (5 - b.taken), 0);
  return (
    <div aria-hidden="true" className="relative select-none">
      <div className="pointer-events-none absolute -inset-8 rounded-full bg-[radial-gradient(closest-side,rgba(129,140,248,0.18),transparent)]" />
      <div className="card relative flex -rotate-1 flex-col gap-3 !p-5 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <p className="font-display text-lg font-extrabold">Wednesday 9 December</p>
          <span className="rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 text-xs font-semibold text-accent">
            Official session
          </span>
        </div>
        <p className="muted -mt-2 text-xs">09:45–13:00 · Lab room B2.14</p>
        <div className="rounded-xl border border-line bg-surface-muted p-3.5">
          <div className="flex items-center justify-between">
            <p className="font-display font-extrabold">09:45–11:15</p>
            <span className="btn btn-sm pointer-events-none">Book</span>
          </div>
          <p className="muted mb-3 mt-1 text-xs">
            <span className="text-good">●</span> {free} places free · of 20
          </p>
          <div className="grid grid-cols-4 gap-2">
            {BENCHES.map((b) => (
              <div key={b.letter} className="rounded-lg border border-line-strong bg-surface px-2.5 py-2">
                <p className="font-display text-lg font-extrabold leading-none">{b.letter}</p>
                <div className="my-1.5 flex gap-[3px]">
                  {Array.from({ length: 5 }, (_, i) => (
                    <span
                      key={i}
                      className={`h-2.5 w-2.5 rounded-[3px] border ${i < b.taken ? "border-accent bg-accent" : "border-line-strong"}`}
                    />
                  ))}
                </div>
                <p className="flex items-center gap-1 text-[11px] font-semibold">
                  <span className={`h-1.5 w-1.5 rounded-full ${b.taken === 5 ? "bg-bad" : "bg-good"}`} />
                  {b.taken === 5 ? "Full" : `${5 - b.taken} free`}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
