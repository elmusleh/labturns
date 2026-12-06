import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Flash } from "@/components/Flash";
import { ResendButton } from "@/components/ResendButton";
import { HumanCheckButton } from "@/components/HumanCheckButton";
import { PasteButton } from "@/components/PasteButton";
import { SubmitButton } from "@/components/SubmitButton";
import { getUser } from "@/lib/auth";
import { formatDomainList } from "@/lib/domain";
import { env } from "@/lib/env";
import { CODE_LIFETIME_MINUTES, cooldownLeft, safeNext } from "@/lib/login";
import { isValidProjectSlug } from "@/lib/paths";
import { getProjectBySlug } from "@/lib/public";
import { requestCode, resendCode, startOver, verifyCode } from "./actions";
import { projectPath } from "@/lib/project";

export const metadata: Metadata = { title: "Sign in" };

/** Request time, read once per render outside the component body. */
function requestTime(): number {
  return new Date().getTime();
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  if (await getUser()) redirect(next);

  // If the user came from a specific lab URL (e.g. /mro-m-1-f26/...), show its domain hint.
  const firstSeg = next.split("?")[0]!.split("/")[1] ?? "";
  const targetLab = isValidProjectSlug(firstSeg) ? await getProjectBySlug(firstSeg) : null;
  const labDomains = targetLab && targetLab.status !== "draft" ? targetLab.allowed_domains : [];

  const privacyHref = await projectPath("/privacy");
  const jar = await cookies();
  const pending = jar.get("labturns_login_email")?.value;
  const step = sp.step === "code" && pending ? "code" : "email";
  const secondsLeft = cooldownLeft(Number(jar.get("labturns_login_sent")?.value), requestTime());
  const siteKey = env.turnstileSiteKey();
  const hasCode = env.authEmailHasCode();
  const placeholder = labDomains.length > 0 ? `you@${labDomains[0]}` : "you@example.edu";

  return (
    <div className="mx-auto flex max-w-md flex-col gap-6">
      <h1 className="text-3xl font-extrabold">Sign in</h1>
      <Flash ok={sp.ok} error={sp.error} />
      {step === "email" ? (
        <form action={requestCode} className="card flex flex-col gap-4">
          <input type="hidden" name="next" value={next} />
          {next === "/demo" && (
            <p className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
              <b>Launch your private Sandbox lab:</b> sign in with any email to open a full LabTurns lab with User &amp; Admin access
              (auto-deletes after 7 days, adjustable in Settings).
            </p>
          )}
          {targetLab && labDomains.length > 0 && (
            <p className="rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
              Signing in for <b>{targetLab.course_name}</b>: use a{" "}
              <code className="font-mono font-semibold">{formatDomainList(labDomains)}</code> email to book.
            </p>
          )}
          <div>
            <label className="label" htmlFor="email">Email address</label>
            <input
              id="email" name="email" type="email" required autoComplete="email" inputMode="email"
              placeholder={placeholder} className="field" defaultValue={pending}
            />
            {(!targetLab || labDomains.length === 0) && env.openSignup() && (
              <p className="muted mt-1 text-xs">
                Use any email to test or create a lab, or your organisation email if a lab restricts domains.
              </p>
            )}
          </div>
          <HumanCheckButton siteKey={siteKey} pendingLabel="Sending…">Send me a sign-in code</HumanCheckButton>
          <p className="muted text-sm">
            You stay signed in on this device afterwards. We store only your email, your bookings and the labs you open. See{" "}
            <a className="link" href={privacyHref}>Privacy</a>.
          </p>
        </form>
      ) : (
        <div className="flex flex-col gap-4">
          {hasCode ? (
            <form action={verifyCode} className="card flex flex-col gap-4">
              <p>
                We sent an email to <b>{pending}</b>. Type the 6-digit code here, or open the link in the email. Both work
                for {CODE_LIFETIME_MINUTES} minutes, on any device.
              </p>
              <p className="muted text-sm">Don&apos;t see it within 1–2 minutes? Check your <b>Junk / Spam</b> folder.</p>
              <div>
                <label className="label" htmlFor="code">Code</label>
                <div className="flex items-stretch gap-2">
                  <input
                    id="code" name="code" required inputMode="numeric" autoComplete="one-time-code"
                    pattern="[0-9 ]{6,7}" maxLength={7} className="field font-mono text-2xl tracking-[0.4em]"
                  />
                  <PasteButton targetId="code" digitsOnly />
                </div>
              </div>
              <SubmitButton pendingLabel="Checking…">Sign in</SubmitButton>
            </form>
          ) : (
            <div className="card flex flex-col gap-3">
              <p>
                We sent an email to <b>{pending}</b> with a <b>Sign in</b> link.
              </p>
              <p className="muted text-sm">Don&apos;t see it within 1–2 minutes? Check your <b>Junk / Spam</b> folder.</p>
              <p className="rounded-md border border-warn bg-warn-bg px-3 py-2 text-sm text-warn">
                Open the link <b>in this browser</b> (the one you are using now). It works once, for {CODE_LIFETIME_MINUTES} minutes.
              </p>
              <p className="muted text-sm">You can close this page; the link signs you in.</p>
            </div>
          )}

          <section className="card flex flex-col gap-3" aria-labelledby="no-email">
            <h2 id="no-email" className="font-semibold">No email yet?</h2>
            <p className="muted text-sm">
              It can take a minute or two. Check your spam folder. If you ask for a new one, only the newest
              email works.
            </p>
            <form action={resendCode} className="flex flex-col gap-3">
              <ResendButton secondsLeft={secondsLeft} siteKey={siteKey} />
            </form>
            <form action={startOver}>
              <button className="link text-sm" type="submit">Use a different email address</button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
