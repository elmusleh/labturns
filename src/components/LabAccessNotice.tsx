import Link from "next/link";

/** Signed in, but this invite-only lab has no invitation for this email. */
export function InviteRequiredBanner({ email, returnTo }: { email: string; returnTo: string }) {
  const loginNext = `/login?next=${encodeURIComponent(returnTo)}`;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm"
    >
      <span className="text-fg">
        Signed in as <b>{email}</b>, but this lab is limited to invited participants. If you were invited with another
        address, switch to it; otherwise ask the lab coordinator for access.
      </span>
      <form action="/auth/signout" method="post" className="shrink-0">
        <input type="hidden" name="next" value={loginNext} />
        <button type="submit" className="btn-secondary btn-sm">Switch account</button>
      </form>
    </div>
  );
}

/**
 * Shown instead of the schedule on a private invite-only lab to anyone who is not staff or invited.
 * Reveals nothing about sessions, rooms or who is on the list.
 */
export function PrivateLabCard({ courseName, email, returnTo }: { courseName: string; email: string | null; returnTo: string }) {
  const loginNext = `/login?next=${encodeURIComponent(returnTo)}`;
  return (
    <section className="card mx-auto flex max-w-xl flex-col items-center gap-4 px-6 py-12 text-center" aria-labelledby="private-lab-heading">
      <span className="grid h-12 w-12 place-items-center rounded-xl bg-accent-soft text-accent">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      </span>
      <div className="flex flex-col gap-1.5">
        <h1 id="private-lab-heading" className="text-2xl font-extrabold">{courseName} is a private lab</h1>
        {email ? (
          <p className="muted">
            You are signed in as <b className="text-fg">{email}</b>, which is not on this lab&apos;s invite list. Only invited
            participants and lab staff can see the schedule and book turns.
          </p>
        ) : (
          <p className="muted">Only invited participants and lab staff can see the schedule and book turns. Sign in with the email address you were invited with.</p>
        )}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {email ? (
          <form action="/auth/signout" method="post">
            <input type="hidden" name="next" value={loginNext} />
            <button type="submit" className="btn btn-sm">Switch account</button>
          </form>
        ) : (
          <Link className="btn btn-sm" href={loginNext}>Sign in to continue</Link>
        )}
        <Link className="btn-secondary btn-sm" href="/">Back to labs</Link>
      </div>
    </section>
  );
}
