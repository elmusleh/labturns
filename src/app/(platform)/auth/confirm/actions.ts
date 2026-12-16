"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { safeNext } from "@/lib/login";
import { createClient } from "@/lib/supabase/server";

const NEXT_COOKIE = "labturns_login_next";

export async function confirmLink(formData: FormData) {
  const tokenHash = String(formData.get("token_hash") ?? "");
  const type = String(formData.get("type") ?? "email") as EmailOtpType;
  const code = String(formData.get("code") ?? "");
  if (!tokenHash && !code) redirect("/login?step=code&error=link_invalid");
  const supabase = await createClient();
  const { error } = tokenHash
    ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
    : await supabase.auth.exchangeCodeForSession(code);
  if (error) redirect("/login?step=code&error=link_invalid");
  const jar = await cookies();
  const next = safeNext(jar.get(NEXT_COOKIE)?.value);
  jar.delete({ name: NEXT_COOKIE, path: "/" });
  jar.delete({ name: NEXT_COOKIE, path: "/login" });
  redirect(next);
}
