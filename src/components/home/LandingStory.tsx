import Link from "next/link";

const BEFORE = [
  "Students queue for the few kits that exist",
  "Benches sit half-empty while others wait",
  "Tutors spend the session directing traffic",
  "Nobody sees early enough that extra sessions are needed",
];
const AFTER = [
  "Live free seats per bench and time slot",
  "Solo students fill open seats on team benches",
  "Reminders, waitlist alerts and fair limits run themselves",
  "Walk-ins still welcome; a booking just gives priority",
];

const STEPS = [
  { title: "Create the lab", text: "Name, term, and which email domains may book." },
  { title: "Add hardware and sessions", text: "Robots, carts, or a no-hardware “Lab visit”. Weekly sessions repeat on their own." },
  { title: "Share the link or door QR", text: "Students sign in with a one-time email code and book. Print the day sheet if you like." },
  { title: "Let it run", text: "After the term, personal data deletes itself." },
];

type Mark = "yes" | "part" | "no";
const TOOLS = ["LabTurns", "Spreadsheet / paper", "LMS scheduler", "Booking apps", "Resource schedulers"] as const;
const TOOL_HINTS: Partial<Record<(typeof TOOLS)[number], string>> = {
  "LMS scheduler": "e.g. Moodle Scheduler",
  "Booking apps": "e.g. MS Bookings, Calendly",
  "Resource schedulers": "e.g. LibreBooking, MRBS",
};
/** Summarised from docs/WHY_LABTURNS.md (LabTurns first, then the alternatives in TOOLS order). */
const ROWS: { feature: string; marks: [Mark, Mark, Mark, Mark, Mark] }[] = [
  { feature: "Teams and solo students on one bench", marks: ["yes", "part", "part", "part", "part"] },
  { feature: "Reminders and waitlist alerts", marks: ["yes", "no", "part", "yes", "part"] },
  { feature: "Little weekly upkeep", marks: ["yes", "no", "part", "yes", "part"] },
  { feature: "Deletes personal data after the term", marks: ["yes", "no", "no", "no", "no"] },
  { feature: "No server or licence to run", marks: ["yes", "yes", "yes", "no", "no"] },
  { feature: "Free to use", marks: ["yes", "yes", "yes", "no", "yes"] },
];
/** Drawn marks instead of emoji, so they look the same on every OS (❌ has no colour glyph on many Linux systems). */
const MARK: Record<Mark, { symbol: string; label: string; className: string }> = {
  yes: { symbol: "✓", label: "Yes", className: "border-good/50 bg-good-bg text-good" },
  part: { symbol: "–", label: "Partly", className: "border-warn-border bg-warn-bg text-warn" },
  no: { symbol: "✕", label: "No", className: "border-bad/40 bg-bad-bg text-bad" },
};

function MarkBadge({ mark }: { mark: Mark }) {
  const m = MARK[mark];
  return (
    <span
      role="img"
      aria-label={m.label}
      className={`inline-grid h-6 w-6 place-items-center rounded-full border text-[13px] font-extrabold leading-none ${m.className}`}
    >
      <span aria-hidden="true">{m.symbol}</span>
    </span>
  );
}

/** Landing-page story for visitors: before/after, setup steps, and a comparison with common alternatives. */
export function LandingStory() {
  return (
    <div className="flex flex-col gap-16">
      <section aria-labelledby="why-title" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <p className="eyebrow">Why LabTurns</p>
          <h2 id="why-title" className="text-2xl font-extrabold sm:text-3xl">The bottleneck is hardware, not the room.</h2>
        </div>
        <div className="grid overflow-hidden rounded-2xl border border-line md:grid-cols-2">
          <div className="flex flex-col gap-3 bg-surface-muted/60 p-6">
            <p className="eyebrow !text-bad">Without LabTurns</p>
            <h3 className="text-xl font-extrabold">Everyone arrives at 9:00.</h3>
            <ul className="flex flex-col gap-2.5">
              {BEFORE.map((t) => (
                <li key={t} className="flex gap-2.5 text-[15px]">
                  <span aria-hidden="true" className="font-bold text-bad">✕</span>
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-col gap-3 border-t border-line bg-surface p-6 md:border-l md:border-t-0">
            <p className="eyebrow !text-good">With LabTurns</p>
            <h3 className="text-xl font-extrabold">Everyone gets a turn.</h3>
            <ul className="flex flex-col gap-2.5">
              {AFTER.map((t) => (
                <li key={t} className="flex gap-2.5 text-[15px]">
                  <span aria-hidden="true" className="font-bold text-good">✓</span>
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section aria-labelledby="setup-title" className="grid gap-6 md:grid-cols-[15rem_1fr] md:gap-10">
        <div className="flex flex-col gap-1">
          <p className="eyebrow">Set up once</p>
          <h2 id="setup-title" className="text-2xl font-extrabold sm:text-3xl">From zero to a shared link in ten minutes.</h2>
        </div>
        <ol className="ml-4 flex flex-col border-l-2 border-line pl-7">
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative pb-6 last:pb-0">
              <span
                aria-hidden="true"
                className="absolute -left-[2.75rem] top-0 grid h-8 w-8 place-items-center rounded-full border-2 border-accent bg-bg font-display text-sm font-extrabold text-accent"
              >
                {i + 1}
              </span>
              <h3 className="text-lg font-extrabold">{s.title}</h3>
              <p className="muted">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="compare-title" className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <p className="eyebrow">Why not an existing tool?</p>
          <h2 id="compare-title" className="text-2xl font-extrabold sm:text-3xl">Built for lab benches, not meeting rooms.</h2>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <caption className="sr-only">Feature comparison between LabTurns and common alternatives</caption>
            <thead>
              <tr className="border-b border-line bg-surface-muted/60">
                <th scope="col" className="sticky left-0 bg-surface-muted p-3 text-left text-xs font-semibold uppercase tracking-wider text-muted">
                  Feature
                </th>
                {TOOLS.map((t, i) => (
                  <th
                    key={t}
                    scope="col"
                    className={`p-3 text-center align-bottom text-xs font-semibold ${i === 0 ? "bg-accent-soft text-accent" : "text-fg"}`}
                  >
                    {t}
                    {TOOL_HINTS[t] && <span className="muted block text-[11px] font-normal">{TOOL_HINTS[t]}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((r) => (
                <tr key={r.feature} className="border-b border-line last:border-0">
                  <th scope="row" className="sticky left-0 bg-surface p-3 text-left font-semibold">{r.feature}</th>
                  {r.marks.map((m, i) => (
                    <td key={TOOLS[i]} className={`p-3 text-center text-base ${i === 0 ? "bg-accent-soft/60" : "bg-surface"}`}>
                      <MarkBadge mark={m} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5"><MarkBadge mark="yes" /> Yes</span>
          <span className="inline-flex items-center gap-1.5"><MarkBadge mark="part" /> Partly</span>
          <span className="inline-flex items-center gap-1.5"><MarkBadge mark="no" /> No</span>
          <span>· Summary of the{" "}
          <Link href="https://github.com/elmusleh/labturns/blob/main/docs/WHY_LABTURNS.md" className="link">
            full comparison of 12 options
          </Link>
          .</span>
        </p>
      </section>
    </div>
  );
}
