import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/login";
import { projectPath } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  let requestedNext: string | null = request.nextUrl.searchParams.get("next");
  if (!requestedNext) {
    try {
      const form = await request.formData();
      const raw = form.get("next");
      if (typeof raw === "string" && raw) requestedNext = raw;
    } catch {
      // No form body — use default redirect.
    }
  }
  const supabase = await createClient();
  await supabase.auth.signOut();
  const target = requestedNext ? safeNext(requestedNext) : await projectPath("?ok=signedout");
  return NextResponse.redirect(new URL(target, request.url), { status: 303 });
}
