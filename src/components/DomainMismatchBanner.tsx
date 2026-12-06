import { formatDomainList } from "@/lib/domain";

type Props = {
  email: string;
  allowedDomains: string[];
  /** Path to return to after signing in with a matching account (e.g. "/mro-m-1-f26"). */
  returnTo: string;
};

/**
 * Shown on restricted labs when the user is signed in with an email from another domain.
 * Offers a one-click Switch account button that signs out and opens /login for this lab.
 */
export function DomainMismatchBanner({ email, allowedDomains, returnTo }: Props) {
  const loginNext = `/login?next=${encodeURIComponent(returnTo)}`;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/50 bg-warn-bg px-4 py-3 text-sm"
    >
      <span className="text-fg">
        Signed in as <b>{email}</b>, but this lab only accepts{" "}
        <b className="font-mono">{formatDomainList(allowedDomains)}</b> to book. You can browse the schedule, or switch
        to a matching account.
      </span>
      <form action="/auth/signout" method="post" className="shrink-0">
        <input type="hidden" name="next" value={loginNext} />
        <button type="submit" className="btn-secondary btn-sm">Switch account</button>
      </form>
    </div>
  );
}
