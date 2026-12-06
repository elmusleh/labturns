import { NextResponse, type NextRequest } from "next/server";
import { projectPath } from "@/lib/project";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL(await projectPath("?ok=signedout"), request.url), { status: 303 });
}
