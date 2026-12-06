"use server";

import { redirect } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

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
  redirect("/");
}
