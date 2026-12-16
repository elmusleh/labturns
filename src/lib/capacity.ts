import {
  estimateTurnCount,
  generateOccurrences,
  type EndsType,
  type HolidayRange,
  type MonthlyMode,
  type RecurrenceFreq,
} from "@/lib/recurrence";
import { splitGroupName } from "@/lib/schedule";

export type CapacityRow = {
  lab_id: string;
  lab_code: string;
  lab_title: string;
  lab_group_id: string;
  lab_group: string;
  students_registered: number;
  students_covered: number;
  students_left: number;
  group_seats_left: number;
  group_kits: number;
};

export type GroupCapacity = {
  groupId: string;
  group: string;
  labs: string[];
  /** 'team_unit' when lab_code carries the hardware's booking mode; otherwise individual seats. */
  bookingMode: "solo" | "team_unit" | "seats";
  needed: number;
  covered: number;
  demand: number;
  /** Open seats/units left on materialized turns + optional projected recurring sessions. */
  supply: number;
  /** Portion of `supply` coming from not-yet-materialized recurring schedule occurrences. */
  projectedSupply: number;
  shortfall: number;
  kits: number;
  status: "ok" | "tight" | "short" | "no_hardware";
};

export type SeriesForProjection = {
  start_time: string;
  end_time: string;
  turn_minutes: number | null;
  gap_minutes: number;
  included_group_ids: string[] | null;
  freq: string;
  interval_n: number;
  weekdays: number[] | null;
  monthly_mode: string;
  start_date: string;
  ends_type: string;
  ends_on: string | null;
  ends_count: number | null;
  active: boolean;
  generated_count: number;
  last_generated_date: string | null;
};

export type HardwareForProjection = {
  id: string;
  seats_per_turn: number;
  available_kits: number;
};

/**
 * Projects future seats/slots from active recurring schedules that have not yet been materialized
 * (between `last_generated_date` and `maxDate`), skipping configured lab holidays.
 */
export function projectRecurringSupply(params: {
  series: SeriesForProjection[];
  hardware: HardwareForProjection[];
  defaultTurnMinutes: number | null;
  today: string;
  maxDate: string;
  holidays?: HolidayRange[];
}): Map<string, number> {
  const extra = new Map<string, number>();
  if (params.maxDate < params.today) return extra;

  for (const s of params.series) {
    if (!s.active) continue;
    const dates = generateOccurrences(
      {
        freq: s.freq as RecurrenceFreq,
        interval: s.interval_n,
        weekdays: s.weekdays,
        monthlyMode: (s.monthly_mode as MonthlyMode) || "day_of_month",
        startDate: s.start_date,
        endsType: s.ends_type as EndsType,
        endsOn: s.ends_on,
        endsCount: s.ends_count,
      },
      {
        afterDate: s.last_generated_date,
        minDate: params.today,
        maxDate: params.maxDate,
        maxCount: 200,
        alreadyGenerated: s.generated_count,
        excludedRanges: params.holidays,
      },
    );
    if (dates.length === 0) continue;

    const startMin = s.start_time.slice(0, 5);
    const endMin = s.end_time.slice(0, 5);
    const [sh, sm] = startMin.split(":").map(Number);
    const [eh, em] = endMin.split(":").map(Number);
    const sessionMins = Math.max(0, eh * 60 + em - (sh * 60 + sm));
    const turnMin = s.turn_minutes ?? params.defaultTurnMinutes ?? Math.max(15, sessionMins);
    const turnsPerSession = estimateTurnCount(startMin, endMin, turnMin, s.gap_minutes ?? 0);
    if (turnsPerSession <= 0) continue;

    const included = s.included_group_ids ? new Set(s.included_group_ids) : null;
    for (const hw of params.hardware) {
      if (hw.available_kits <= 0) continue;
      if (included && !included.has(hw.id)) continue;
      const seatsAdded = dates.length * turnsPerSession * hw.available_kits * hw.seats_per_turn;
      extra.set(hw.id, (extra.get(hw.id) ?? 0) + seatsAdded);
    }
  }
  return extra;
}

/**
 * Summarises capacity per hardware group, optionally adding projected supply from
 * unmaterialized recurring schedule occurrences. "tight" = less than 25% spare.
 */
export function summariseCapacity(
  rows: CapacityRow[],
  projectedSupplyByGroup?: Map<string, number>,
): GroupCapacity[] {
  const groups = new Map<string, GroupCapacity>();
  for (const r of rows) {
    const mode = r.lab_code === "team_unit" || r.lab_code === "solo" ? r.lab_code : "seats";
    const projected = projectedSupplyByGroup?.get(r.lab_group_id) ?? 0;
    const g = groups.get(r.lab_group_id) ?? {
      groupId: r.lab_group_id,
      group: splitGroupName(r.lab_group).name,
      labs: [],
      bookingMode: mode,
      needed: 0,
      covered: 0,
      demand: 0,
      supply: r.group_seats_left + projected,
      projectedSupply: projected,
      shortfall: 0,
      kits: r.group_kits,
      status: "ok" as const,
    };
    g.labs.push(r.lab_title);
    g.needed += Math.max(r.students_registered, 0);
    g.covered += Math.max(r.students_covered, 0);
    g.demand += Math.max(r.students_left, 0);
    groups.set(r.lab_group_id, g);
  }
  return [...groups.values()].map((g) => {
    const shortfall = Math.max(g.demand - g.supply, 0);
    const status: GroupCapacity["status"] =
      g.kits === 0 ? "no_hardware" : shortfall > 0 ? "short" : g.supply < g.demand * 1.25 ? "tight" : "ok";
    return { ...g, shortfall, status };
  });
}

/** Formats one plain-English capacity warning line for email / alerts. */
export function formatCapacityLine(g: GroupCapacity): string {
  const unit = g.bookingMode === "team_unit" ? "team turns" : "seats";
  const noun = g.bookingMode === "team_unit" ? "teams" : "students";
  return `${g.group}: ${g.demand} more ${noun} needed (${g.covered} of ${g.needed} covered), ${g.supply} ${unit} remain (short by ${g.shortfall}).`;
}
