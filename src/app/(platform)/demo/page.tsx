import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { provisionOrResumeSandbox } from "@/lib/lab-import";
import { projectHref } from "@/lib/paths";

export const dynamic = "force-dynamic";

/**
 * `/demo` — resumes the signed-in user's real private Sandbox lab (`sandbox-*`),
 * or creates one automatically from the official sandbox template (7-day auto-expiry,
 * editable in Admin → Settings). Visitors who aren't signed in yet are routed through
 * `/login?next=%2Fdemo` first (protected by Cloudflare Turnstile + email OTP).
 */
export default async function DemoPage() {
  const user = await getUser();
  if (!user) redirect("/login?next=%2Fdemo");

  const result = await provisionOrResumeSandbox(user);
  if (!result.ok) {
    redirect(`/?error=${result.error}#open-project`);
  }
  redirect(
    result.created
      ? projectHref(result.slug, "?ok=sandbox_created")
      : projectHref(result.slug),
  );
}
