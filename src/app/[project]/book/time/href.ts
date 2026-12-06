import type { TimeSlot } from "@/lib/schedule";

/** Link to the booking page for one time inside the project at `base`, optionally preselecting a group letter, hardware, seat count, or moving a booking. */
export function timeHref(
  base: string,
  t: Pick<TimeSlot, "sessionId" | "at">,
  letter?: string,
  moveId?: string,
  preselect?: { hw?: string; seats?: number | null },
): string {
  const q = new URLSearchParams({ s: t.sessionId, at: new Date(t.at).toISOString() });
  if (letter) q.set("u", letter);
  if (moveId) q.set("move", moveId);
  if (preselect?.hw) q.set("hw", preselect.hw);
  if (preselect?.seats && !moveId) q.set("seats", String(preselect.seats));
  return `${base}/book/time?${q}`;
}
