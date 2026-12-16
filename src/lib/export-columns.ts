/**
 * Selectable columns for the admin bookings Excel/CSV export (pure module: safe to import from client code).
 * Names are controlled by the separate "readable names" option; Team has its own three-way mode.
 */
export const EXPORT_COLUMNS = [
  { key: "day", label: "Day" },
  { key: "time", label: "Time" },
  { key: "group", label: "Group letter" },
  { key: "hardware", label: "Hardware" },
  { key: "kit", label: "Kit / unit" },
  { key: "seats", label: "Seats" },
  { key: "type", label: "Type (solo / team / reserved)" },
  { key: "open", label: "Open to others" },
  { key: "email", label: "Student email" },
  { key: "teammates", label: "Teammates on the booking (only used for 1 team / unit hardware)" },
  { key: "note", label: "Staff note (only for seats reserved by staff)" },
] as const;

export type ExportColumnKey = (typeof EXPORT_COLUMNS)[number]["key"];

/** The most useful columns; Type, Open-to-others, Teammates and Staff note are opt-in. */
export const DEFAULT_EXPORT_COLUMNS: ExportColumnKey[] = ["day", "time", "group", "hardware", "kit", "seats", "email"];

/** Teammates only carry data on per-team hardware, so they are a default only once such hardware exists. */
export function defaultExportColumns(hasTeamUnitHardware: boolean): ExportColumnKey[] {
  return hasTeamUnitHardware
    ? ["day", "time", "group", "hardware", "kit", "seats", "email", "teammates"]
    : DEFAULT_EXPORT_COLUMNS;
}

/** column = its own column, inline = "Name (Team 3)", off = not shown. */
export type TeamMode = "column" | "inline" | "off";

const KEYS = new Set<string>(EXPORT_COLUMNS.map((c) => c.key));

/** Parse `cols=day,time,…`; unknown keys are dropped and an empty/invalid list falls back to the defaults. */
export function parseExportColumns(raw: string | null | undefined, hasTeamUnitHardware = false): ExportColumnKey[] {
  const fallback = defaultExportColumns(hasTeamUnitHardware);
  if (raw == null) return fallback;
  const picked = raw.split(",").map((s) => s.trim()).filter((s): s is ExportColumnKey => KEYS.has(s));
  return picked.length ? [...new Set(picked)] : fallback;
}

/** Team defaults to its own column once any hardware is booked per team, otherwise it rides on the name/email. */
export function defaultTeamMode(hasTeamUnitHardware: boolean): TeamMode {
  return hasTeamUnitHardware ? "column" : "inline";
}

export function parseTeamMode(raw: string | null | undefined, hasTeamUnitHardware: boolean): TeamMode {
  return raw === "column" || raw === "inline" || raw === "off" ? raw : defaultTeamMode(hasTeamUnitHardware);
}
