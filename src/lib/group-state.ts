import type { Group } from "@/lib/schedule";

/** How a group looks to the current student. Shared by server (schedule) and client (blocks). */
export type GroupState = "mine" | "empty" | "open" | "full" | "closed" | "unavailable" | "ended";

export function groupState(g: Group, ended: boolean, mine: boolean): GroupState {
  if (mine) return "mine";
  if (ended) return "ended";
  if (!g.turnId) return g.free > 0 ? "empty" : "unavailable";
  if (g.closed) return "closed";
  return g.free > 0 ? "open" : "full";
}
