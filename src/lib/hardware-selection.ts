export type HardwareOption = {
  id: string;
  name: string;
  labs: string | null;
  units: number;
  /** Students per group on this hardware type. */
  seats: number;
};

export type HardwareSummary = {
  isCustom: boolean;
  /** Compact display label safe for pills and narrow form rows. */
  label: string;
  /** Full human-readable list for hover tooltips / aria descriptions. */
  tooltip: string;
  selectedCount: number;
  totalUnits: number;
  /** Students who fit in one time slot: each unit in service holds one group of its hardware's size. */
  totalSeats: number;
};

/**
 * Canonicalizes a session's included hardware group IDs against the lab's current groups.
 * Returns `null` when all groups are included (or when input is null/empty-after-filtering).
 */
export function normalizeIncludedGroupIds(
  raw: string[] | null | undefined,
  allGroups: HardwareOption[],
): string[] | null {
  if (!raw || raw.length === 0) return null;
  if (allGroups.length === 0) return null;
  const validSet = new Set(allGroups.map((g) => g.id));
  const filtered = [...new Set(raw.filter((id) => validSet.has(id)))];
  if (filtered.length === 0 || filtered.length >= allGroups.length) return null;
  return filtered;
}

/**
 * Parses `hardware_mode` ("all" | "custom") and comma-separated `included_group_ids`
 * from a server action FormData payload.
 */
export function parseIncludedGroupIdsField(
  mode: string | undefined,
  rawIds: string | undefined,
  validGroupIds: Set<string>,
): { ok: true; value: string[] | null } | { ok: false; error: "hardware_required" } {
  if (mode !== "custom") return { ok: true, value: null };
  const ids = [
    ...new Set(
      (rawIds ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((id) => id.length > 0 && validGroupIds.has(id)),
    ),
  ];
  if (ids.length === 0) return { ok: false, error: "hardware_required" };
  if (validGroupIds.size > 0 && ids.length >= validGroupIds.size) {
    return { ok: true, value: null };
  }
  return { ok: true, value: ids };
}

/**
 * Builds a compact, layout-safe summary string and unit total for a hardware selection.
 */
export function summarizeHardwareSelection(
  includedIds: string[] | null | undefined,
  allGroups: HardwareOption[],
): HardwareSummary {
  const normalized = normalizeIncludedGroupIds(includedIds, allGroups);
  if (!normalized) {
    const totalUnits = allGroups.reduce((sum, g) => sum + g.units, 0);
    const totalSeats = allGroups.reduce((sum, g) => sum + g.units * g.seats, 0);
    return {
      isCustom: false,
      label: "All hardware",
      tooltip: allGroups.length > 0
        ? `All hardware (${allGroups.map((g) => g.name).join(", ")})`
        : "All hardware",
      selectedCount: allGroups.length,
      totalUnits,
      totalSeats,
    };
  }

  const pickedSet = new Set(normalized);
  const picked = allGroups.filter((g) => pickedSet.has(g.id));
  const totalUnits = picked.reduce((sum, g) => sum + g.units, 0);
  const totalSeats = picked.reduce((sum, g) => sum + g.units * g.seats, 0);
  const fullNames = picked.map((g) => (g.labs ? `${g.name} (${g.labs})` : g.name)).join(", ");

  let label: string;
  if (picked.length === 1) {
    label = picked[0].name;
  } else if (picked.length === 2) {
    label = `${picked[0].name}, ${picked[1].name}`;
  } else {
    label = `${picked.length} of ${allGroups.length} hardware`;
  }

  return {
    isCustom: true,
    label,
    tooltip: fullNames,
    selectedCount: picked.length,
    totalUnits,
    totalSeats,
  };
}
