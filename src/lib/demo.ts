import "server-only";
import { env } from "@/lib/env";
import { topUpProjectSeries } from "@/lib/series";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Keeps the optional public sandbox lab (/demo) fresh during the daily cron run:
 * clears stale demo bookings/waitlists older than 24 hours so visitors always find
 * open spots, and tops up rolling recurring sessions. Never touches any other lab.
 */
export async function refreshDemoLab(): Promise<{ found: boolean; projectId: string | null; clearedBookings: number; sessionsAdded: number }> {
  const slug = env.demoLabSlug();
  if (!slug) return { found: false, projectId: null, clearedBookings: 0, sessionsAdded: 0 };

  const admin = createAdminClient();
  const { data: demo } = await admin
    .from("projects")
    .select("id, status, allowed_domains")
    .eq("project_slug", slug)
    .maybeSingle();

  // Safety guard: only auto-reset if the project exists, is open, and is genuinely open-access.
  if (!demo || demo.status !== "open" || (demo.allowed_domains?.length ?? 0) > 0) {
    return { found: false, projectId: null, clearedBookings: 0, sessionsAdded: 0 };
  }

  const cutoff = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { data: deletedBookings } = await admin
    .from("bookings")
    .delete()
    .eq("project_id", demo.id)
    .lt("created_at", cutoff)
    .select("id");

  await admin
    .from("waitlist")
    .delete()
    .eq("project_id", demo.id)
    .lt("created_at", cutoff);

  const sessionsAdded = await topUpProjectSeries(demo.id);
  return {
    found: true,
    projectId: demo.id,
    clearedBookings: deletedBookings?.length ?? 0,
    sessionsAdded,
  };
}
