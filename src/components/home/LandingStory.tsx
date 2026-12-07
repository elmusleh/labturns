import Link from "next/link";
import { getRepoUrl } from "@/lib/legal";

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
  { title: "Create the lab", text: "Course name, optional institution, and which email domains may book." },
  { title: "Add hardware and sessions", text: "Robots, carts, or a no-hardware “Lab visit” — each with its own group size. Weekly sessions repeat on their own." },
  { title: "Share the link or door QR", text: "Students sign in with a 6-digit email code, book in seconds, and add turns to Google, Outlook, or Apple Calendar in 1 click." },
  { title: "Let it run", text: "Waitlists, reminders, and semester or rolling GDPR data cleanup run automatically." },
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
  { feature: "Teams & solo students on one bench", marks: ["yes", "part", "part", "part", "part"] },
  { feature: "Claim-a-seat QR / link for teammates", marks: ["yes", "no", "no", "no", "no"] },
  { feature: "Per-hardware group sizes & visit-only days", marks: ["yes", "part", "no", "no", "part"] },
  { feature: "1-click Google, Outlook & Apple calendar", marks: ["yes", "no", "part", "yes", "part"] },
  { feature: "Automatic reminders & waitlist alerts", marks: ["yes", "no", "part", "yes", "part"] },
  { feature: "Fair per-hardware & total booking caps", marks: ["yes", "no", "part", "no", "part"] },
  { feature: "Printable Plan-B sheet & Excel export", marks: ["yes", "yes", "part", "no", "part"] },
  { feature: "Zero student tracking & GDPR auto-delete", marks: ["yes", "no", "no", "no", "no"] },
  { feature: "Passwordless email code (no passwords)", marks: ["yes", "no", "no", "part", "no"] },
  { feature: "Free, open-source (MIT) & self-hostable", marks: ["yes", "yes", "yes", "no", "yes"] },
];
const MARK: Record<Mark, { symbol: string; label: string }> = {
  yes: { symbol: "✅", label: "Yes" },
  part: { symbol: "⚠️", label: "Partly" },
  no: { symbol: "❌", label: "No" },
};

function MarkBadge({ mark }: { mark: Mark }) {
  const m = MARK[mark];
  return (
    <span role="img" aria-label={m.label} className="inline-block text-base leading-none">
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
          <table className="w-full min-w-[44rem] border-separate border-spacing-0 text-sm">
            <caption className="sr-only">Feature comparison between LabTurns and common alternatives</caption>
            <thead>
              <tr className="bg-surface-muted/60">
                <th
                  scope="col"
                  className="sticky left-0 z-20 w-[10.5rem] min-w-[10.5rem] max-w-[10.5rem] border-b border-line bg-surface-muted p-3 text-left text-xs font-semibold uppercase tracking-wider text-muted sm:w-auto sm:min-w-[14rem] sm:max-w-none"
                >
                  Feature
                </th>
                {TOOLS.map((t, i) => (
                  <th
                    key={t}
                    scope="col"
                    className={`border-b border-line p-3 text-center align-bottom text-xs font-semibold ${
                      i === 0
                        ? "sticky left-[10.5rem] z-20 w-[6rem] min-w-[6rem] border-r-2 border-r-line bg-accent-soft text-accent shadow-[4px_0_8px_-4px_rgba(0,0,0,0.12)] sm:static sm:w-auto sm:min-w-0 sm:border-r-0 sm:shadow-none"
                        : "bg-surface-muted text-fg"
                    }`}
                  >
                    {t}
                    {TOOL_HINTS[t] && <span className="muted block text-[11px] font-normal">{TOOL_HINTS[t]}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((r, rowIdx) => {
                const borderBottom = rowIdx < ROWS.length - 1 ? "border-b border-line" : "";
                return (
                  <tr key={r.feature}>
                    <th
                      scope="row"
                      className={`sticky left-0 z-10 w-[10.5rem] min-w-[10.5rem] max-w-[10.5rem] bg-surface p-3 text-left font-semibold sm:w-auto sm:min-w-[14rem] sm:max-w-none ${borderBottom}`}
                    >
                      {r.feature}
                    </th>
                    {r.marks.map((m, i) => (
                      <td
                        key={TOOLS[i]}
                        className={`p-3 text-center text-base ${borderBottom} ${
                          i === 0
                            ? "sticky left-[10.5rem] z-10 w-[6rem] min-w-[6rem] border-r-2 border-r-line bg-accent-soft shadow-[4px_0_8px_-4px_rgba(0,0,0,0.12)] sm:static sm:w-auto sm:min-w-0 sm:border-r-0 sm:shadow-none"
                            : "bg-surface"
                        }`}
                      >
                        <MarkBadge mark={m} />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1"><MarkBadge mark="yes" /> Yes</span>
          <span className="inline-flex items-center gap-1"><MarkBadge mark="part" /> Partly</span>
          <span className="inline-flex items-center gap-1"><MarkBadge mark="no" /> No</span>
          <span className="sm:hidden">· Swipe left to compare alternatives</span>
          {getRepoUrl() && (
            <span>
              · Summary of the{" "}
              <Link href={`${getRepoUrl()}/blob/main/docs/WHY_LABTURNS.md`} className="link">
                full comparison of 12 options
              </Link>
              .
            </span>
          )}
        </p>
      </section>
    </div>
  );
}
