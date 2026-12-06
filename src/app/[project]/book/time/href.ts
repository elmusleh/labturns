import type { TimeSlot } from "@/lib/schedule";

/** Link to the booking page for one time inside the project at `base`, optionally preselecting a group letter or moving a booking. */
export function timeHref(base: string, t: Pick<TimeSlot, "sessionId" | "at">, letter?: string, moveId?: string): string {
  const q = new URLSearchParams({ s: t.sessionId, at: new Date(t.at).toISOString() });
  if (letter) q.set("u", letter);
  if (moveId) q.set("move", moveId);
  return `${base}/book/time?${q}`;
}
