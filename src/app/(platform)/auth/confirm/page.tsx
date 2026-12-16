import type { Metadata } from "next";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { confirmLink } from "./actions";

export const metadata: Metadata = { title: "Confirm sign-in" };

/**
 * Email link target. Shows a button instead of signing in on GET, because
 * university mail scanners open links automatically and would use up the code.
 */
export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const sp = await searchParams;
  const tokenHash = typeof sp.token_hash === "string" ? sp.token_hash : "";
  const type = typeof sp.type === "string" ? sp.type : "email";
  // Supabase's default email (used until custom SMTP is set) sends `?code=`
  // instead of `token_hash`; it only works in the browser that asked for it.
  const code = typeof sp.code === "string" ? sp.code : "";
  return (
    <div className="mx-auto flex max-w-md flex-col gap-6">
      <h1 className="text-3xl font-extrabold">Confirm sign-in</h1>
      <form action={confirmLink} className="card flex flex-col gap-4">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="code" value={code} />
        <p>Press the button to finish signing in on this device.</p>
        <SubmitButton pendingLabel="Signing in…" disabled={!tokenHash && !code}>Sign in</SubmitButton>
        {!tokenHash && !code && (
          <p className="muted text-sm">
            This link has expired or was already used. <Link className="link" href="/login?step=code">Get a new one</Link>.
          </p>
        )}
      </form>
    </div>
  );
}
