import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy, createNonce, cspMode } from "@/lib/csp";
import { mayNeedProjectRedirect, projectRedirectTarget, projectSegment, type ProjectCodes } from "@/lib/paths";
import { createAdminClient } from "@/lib/supabase/admin";

let cached: { at: number; projects: ProjectCodes[]; defaultSlug: string | null } | null = null;

/** Every project and course's current and former codes, re-read at most once a minute per server instance. */
async function projectCodes(): Promise<{ projects: ProjectCodes[]; defaultSlug: string | null }> {
  if (cached && Date.now() - cached.at < 60_000) return cached;
  const admin = createAdminClient();
  const [{ data, error }, { data: courseRows, error: courseErr }] = await Promise.all([
    admin.from("projects").select("project_slug, previous_project_slugs, is_default"),
    admin.from("courses").select("slug, previous_slugs"),
  ]);
  const projects: ProjectCodes[] = [
    ...(data ?? []).map((p) => ({ slug: p.project_slug, previous: p.previous_project_slugs ?? [] })),
    ...(courseRows ?? []).map((c) => ({ slug: c.slug, previous: c.previous_slugs ?? [] })),
  ];
  const codes = {
    at: Date.now(),
    projects,
    defaultSlug: data?.find((p) => p.is_default)?.project_slug ?? null,
  };
  // Don't remember an empty list from a failed read for a whole minute; retry on the next request.
  if (!error && !courseErr && data) cached = codes;
  return codes;
}

/** Old and misspelt project URLs → the current code (rules and examples in `projectRedirectTarget`). */
async function projectRedirect(request: NextRequest): Promise<NextResponse | null> {
  const { pathname } = request.nextUrl;
  if (!mayNeedProjectRedirect(pathname)) return null;
  const { projects, defaultSlug } = await projectCodes();
  const target = projectRedirectTarget(pathname, projects, defaultSlug);
  if (!target) return null;
  const url = request.nextUrl.clone();
  url.pathname = target;
  // Temporary (307), never 308: the target depends on the current code, and a
  // browser-cached permanent redirect would loop after a rename and rename back.
  return NextResponse.redirect(url, 307);
}

/**
 * Refreshes the Supabase session cookie on each request so Server Components
 * see a valid session, and sets the page's Content-Security-Policy. Authorisation itself happens in the pages and in the
 * database (RLS), never only here.
 */
export async function proxy(request: NextRequest) {
  // Optional legacy hostname redirect configured via LEGACY_REDIRECT_HOSTS (comma-separated) -> SITE_URL.
  const host = (request.headers.get("host") ?? "").toLowerCase();
  const legacyHosts = (process.env.LEGACY_REDIRECT_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const canonicalSiteUrl = process.env.SITE_URL?.trim();
  if (canonicalSiteUrl && legacyHosts.includes(host)) {
    const dest = new URL(request.nextUrl.pathname + request.nextUrl.search, canonicalSiteUrl);
    if (dest.host.toLowerCase() !== host) {
      return NextResponse.redirect(dest, 308);
    }
  }

  // A broken %-escape in the URL makes Next.js fail on the [project] segment with a 500; it's just "not found".
  try {
    decodeURIComponent(request.nextUrl.pathname);
  } catch {
    return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  const moved = await projectRedirect(request);
  if (moved) return moved;

  // Which project this page is for, and the page itself, for server code (never trust these from the client).
  request.headers.delete("x-project-slug");
  request.headers.delete("x-pathname");
  const segment = projectSegment(request.nextUrl.pathname);
  if (segment) request.headers.set("x-project-slug", segment);
  request.headers.set("x-pathname", request.nextUrl.pathname + request.nextUrl.search);

  // Per-request nonce: Next.js reads it from the request's CSP header and adds it to its scripts.
  const mode = cspMode(process.env.CSP_MODE);
  const csp = contentSecurityPolicy(createNonce(), process.env.NODE_ENV === "development", request.nextUrl.protocol === "https:");
  if (mode !== "off") request.headers.set("content-security-policy", csp);

  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        },
      },
    },
  );
  await supabase.auth.getClaims();
  if (mode !== "off") response.headers.set(mode === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", csp);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|llms.txt|api/cron|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
