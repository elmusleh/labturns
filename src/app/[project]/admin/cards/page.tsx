import type { Metadata } from "next";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { PageHeader } from "@/components/PageHeader";
import { TableCardsView, type LabDayViewMode, type TableCardItem, type TableCardParticipant } from "@/components/TableCardsView";
import { projectShortName } from "@/lib/brand";
import { deriveDisplayName } from "@/lib/display-name";
import { projectPath, requireProject } from "@/lib/project";
import { sessionKindLabel, splitGroupName } from "@/lib/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { formatRange, formatShortDay } from "@/lib/time";

export const metadata: Metadata = { title: "Lab-day sheet & table cards" };

function requestTime(): number {
  return new Date().getTime();
}

type RawTurn = {
  id: string;
  starts_at: string;
  ends_at: string;
  letter: string | null;
  kit: {
    id: string;
    label: string;
    available: boolean;
    lab_group: { name: string; seats_per_turn: number; sort: number } | null;
  } | null;
  bookings: {
    id: string;
    kind: string;
    seats: number;
    status: string;
    user_id: string | null;
    admin_note: string | null;
    booking_members?: { email: string }[];
  }[];
};

/**
 * Printable A4 Table / Bench Cards (Group A, B, C, D…) so staff can cut or fold cards
 * and place them on lab tables before a session starts.
 */
export default async function AdminTableCardsPage({ searchParams }: PageProps<"/[project]/admin/cards">) {
  const [sp, base, project, supabase] = await Promise.all([
    searchParams,
    projectPath(),
    requireProject(),
    createClient(),
  ]);

  const tz = project.timezone;
  const [{ data: sessionsData }, { data: sharedData }] = await Promise.all([
    supabase
      .from("sessions")
      .select("id, starts_at, ends_at, kind, room, cancelled")
      .eq("project_id", project.id)
      .eq("cancelled", false)
      .order("starts_at"),
    createAdminClient()
      .from("session_shares")
      .select("session:sessions!session_shares_session_id_host_project_id_fkey(id, starts_at, ends_at, kind, room, cancelled)")
      .eq("partner_project_id", project.id),
  ]);

  const sharedSessions = ((sharedData ?? []) as unknown as {
    session: { id: string; starts_at: string; ends_at: string; kind: string; room: string | null; cancelled: boolean } | null;
  }[])
    .map((r) => r.session)
    .filter((s): s is NonNullable<typeof s> => s !== null && !s.cancelled);
  const sessions = [...(sessionsData ?? []), ...sharedSessions].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const nowMs = requestTime();
  const upcoming = sessions.filter((s) => Date.parse(s.ends_at) > nowMs);

  const requestedId = typeof sp.session === "string" ? sp.session : "";
  const selectedSession =
    sessions.find((s) => s.id === requestedId) ??
    upcoming[0] ??
    sessions[sessions.length - 1] ??
    null;

  const sessionOptions = sessions.map((s) => ({
    id: s.id,
    label: [
      `${formatShortDay(s.starts_at, tz)} ${formatRange(s.starts_at, s.ends_at, tz)}`,
      sessionKindLabel(s.kind),
      s.room ?? "",
    ]
      .filter(Boolean)
      .join(" · "),
  }));

  const cards: TableCardItem[] = [];

  if (selectedSession) {
    const { data: turnsData } = await supabase
      .from("turns")
      .select(
        "id, starts_at, ends_at, letter, kit:kits(id, label, available, lab_group:lab_groups(name, seats_per_turn, sort)), bookings(id, kind, seats, status, user_id, admin_note, booking_members(email))",
      )
      .eq("session_id", selectedSession.id)
      .order("starts_at");

    const turns = ((turnsData ?? []) as unknown as RawTurn[]).filter((t) => t.kit?.available);
    const userIds = [
      ...new Set(
        turns.flatMap((t) =>
          t.bookings.filter((b) => b.status === "active" && b.user_id).map((b) => b.user_id!),
        ),
      ),
    ];
    const emailOf = new Map<string, string>();
    if (userIds.length > 0) {
      const { data: emails } = await createAdminClient().rpc("emails_for_users", { p_ids: userIds });
      for (const row of emails ?? []) emailOf.set(row.user_id, row.email);
    }

    // Group by time slot so unbooked benches still get deterministic fallback letters after booked ones.
    const bySlot = new Map<string, RawTurn[]>();
    for (const t of turns) {
      bySlot.set(t.starts_at, [...(bySlot.get(t.starts_at) ?? []), t]);
    }

    const fallbackLetter = (index: number): string => {
      const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      if (index < 26) return letters[index]!;
      return `${letters[Math.floor(index / 26) - 1]}${letters[index % 26]}`;
    };

    for (const [, slotTurns] of [...bySlot.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const usedLetters = new Set(slotTurns.map((t) => t.letter).filter((l): l is string => Boolean(l)));
      let nextFallback = 0;
      const nextFreeLetter = () => {
        while (usedLetters.has(fallbackLetter(nextFallback))) nextFallback++;
        const chosen = fallbackLetter(nextFallback++);
        usedLetters.add(chosen);
        return chosen;
      };

      const sortedTurns = slotTurns.slice().sort((a, b) => {
        const aHas = Boolean(a.letter);
        const bHas = Boolean(b.letter);
        if (aHas !== bHas) return aHas ? -1 : 1;
        if (a.letter && b.letter) return a.letter.length - b.letter.length || a.letter.localeCompare(b.letter);
        return (a.kit?.lab_group?.sort ?? 0) - (b.kit?.lab_group?.sort ?? 0) || (a.kit?.label ?? "").localeCompare(b.kit?.label ?? "");
      });

      for (const t of sortedTurns) {
        const active = t.bookings.filter((b) => b.status === "active");
        const participants: TableCardParticipant[] = [];
        for (const b of active) {
          if (b.user_id) {
            const addr = emailOf.get(b.user_id) ?? "";
            if (addr) {
              participants.push({
                name: deriveDisplayName(addr),
                email: addr,
                role: "booker",
              });
            }
          } else if (b.kind === "reserved") {
            participants.push({
              name: "Reserved by staff",
              email: "",
              role: "reserved",
              note: b.admin_note,
            });
          }
          for (const m of b.booking_members ?? []) {
            participants.push({
              name: deriveDisplayName(m.email),
              email: m.email,
              role: "teammate",
            });
          }
        }

        const seatsTaken = active.reduce((sum, b) => sum + b.seats, 0);
        const capacity = t.kit?.lab_group?.seats_per_turn ?? project.seats_per_turn ?? 1;
        cards.push({
          turnId: t.id,
          letter: t.letter ?? nextFreeLetter(),
          hardware: splitGroupName(t.kit?.lab_group?.name ?? "Hardware").name,
          kitLabel: t.kit?.label ?? "Unit",
          timeRange: formatRange(t.starts_at, t.ends_at, tz),
          startsAt: t.starts_at,
          dayLabel: formatShortDay(t.starts_at, tz),
          room: selectedSession.room,
          seatsTaken,
          capacity,
          participants,
          isEmpty: active.length === 0,
        });
      }
    }
  }

  const requestedView = typeof sp.view === "string" ? sp.view : "";
  const initialView: LabDayViewMode =
    requestedView === "sheet" ? "sheet" : requestedView === "tent" ? "tent" : "flat";

  const selectedSessionLabel = selectedSession
    ? sessionOptions.find((o) => o.id === selectedSession.id)?.label ??
      `${formatShortDay(selectedSession.starts_at, tz)} ${formatRange(selectedSession.starts_at, selectedSession.ends_at, tz)}`
    : "";

  return (
    <div className="flex flex-col gap-6">
      <div className="no-print flex flex-col gap-3">
        <BackLink href={`${base}/admin/bookings`} label="Back to Bookings" />
        <PageHeader
          title="Lab-day sheet &amp; table cards"
          description="Run a session paperlessly from your phone with instant search and time-slot tabs, print a 1-page A4 lab-day sheet, or print cut-out / foldable bench cards (Group A, B, C…)."
        />
      </div>

      {!selectedSession ? (
        <div className="card no-print py-10 text-center">
          <p className="font-semibold">No active sessions yet</p>
          <p className="muted mt-1 text-sm">
            Create a session in{" "}
            <Link className="link" href={`${base}/admin/sessions`}>Sessions</Link> first, then come back here for lab-day sheets and table cards.
          </p>
        </div>
      ) : (
        <TableCardsView
          base={base}
          courseLabel={projectShortName(project) || project.course_name}
          sessionTitle={selectedSessionLabel}
          sessions={sessionOptions}
          selectedSessionId={selectedSession.id}
          initialView={initialView}
          cards={cards}
        />
      )}
    </div>
  );
}
