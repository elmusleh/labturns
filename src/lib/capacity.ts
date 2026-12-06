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
  demand: number;
  supply: number;
  shortfall: number;
  kits: number;
  status: "ok" | "tight" | "short" | "no_hardware";
};

/**
 * Labs in one group share kits, so demand is summed per group and compared
 * with the seats left before the last regular day. "tight" = less than 25 %
 * spare. Demand is a lower bound: students who never sign in are invisible.
 */
export function summariseCapacity(rows: CapacityRow[]): GroupCapacity[] {
  const groups = new Map<string, GroupCapacity>();
  for (const r of rows) {
    const g = groups.get(r.lab_group_id) ?? {
      groupId: r.lab_group_id,
      group: r.lab_group,
      labs: [],
      demand: 0,
      supply: r.group_seats_left,
      shortfall: 0,
      kits: r.group_kits,
      status: "ok" as const,
    };
    g.labs.push(r.lab_title);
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
