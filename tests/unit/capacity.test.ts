import { describe, expect, it } from "vitest";
import { formatCapacityLine, projectRecurringSupply, summariseCapacity, type CapacityRow } from "@/lib/capacity";

const row = (p: Partial<CapacityRow>): CapacityRow => ({
  lab_id: "l",
  lab_code: "seats",
  lab_title: "Lab 1",
  lab_group_id: "g1",
  lab_group: "Pendulum cart · Labs 1–2",
  students_registered: 100,
  students_covered: 0,
  students_left: 100,
  group_seats_left: 0,
  group_kits: 3,
  ...p,
});

describe("capacity summary", () => {
  it("sums demand of labs sharing a group", () => {
    const [g] = summariseCapacity([
      row({ lab_id: "a", lab_title: "Lab 1", students_left: 40, group_seats_left: 60 }),
      row({ lab_id: "b", lab_title: "Lab 2", students_left: 30, group_seats_left: 60 }),
    ]);
    expect(g.demand).toBe(70);
    expect(g.shortfall).toBe(10);
    expect(g.status).toBe("short");
  });

  it("marks tight when spare is under 25 %", () => {
    const [g] = summariseCapacity([row({ students_left: 50, group_seats_left: 55 })]);
    expect(g.status).toBe("tight");
  });

  it("marks ok with plenty of seats and no_hardware without kits", () => {
    expect(summariseCapacity([row({ students_left: 10, group_seats_left: 100 })])[0].status).toBe("ok");
    expect(summariseCapacity([row({ group_kits: 0, group_seats_left: 0 })])[0].status).toBe("no_hardware");
  });

  it("adds projected recurring supply and formats team_unit wording", () => {
    const projected = projectRecurringSupply({
      series: [
        {
          start_time: "09:00:00",
          end_time: "11:00:00",
          turn_minutes: 60,
          gap_minutes: 0,
          included_group_ids: null,
          freq: "weekly",
          interval_n: 1,
          weekdays: [3], // Wed
          monthly_mode: "day_of_month",
          start_date: "2026-12-09",
          ends_type: "until",
          ends_on: "2027-01-13",
          ends_count: null,
          active: true,
          generated_count: 1,
          last_generated_date: "2026-12-16",
        },
      ],
      hardware: [{ id: "g1", seats_per_turn: 1, available_kits: 4 }],
      defaultTurnMinutes: 60,
      today: "2026-12-16",
      maxDate: "2027-01-13",
      // Skip Dec 23 and Dec 30 winter break → leaves Jan 6 & Jan 13 (2 dates * 2 turns * 4 kits = 16 team turns)
      holidays: [{ start: "2026-12-23", end: "2027-01-03" }],
    });
    expect(projected.get("g1")).toBe(16);

    const [g] = summariseCapacity(
      [row({ lab_code: "team_unit", students_registered: 25, students_covered: 5, students_left: 20, group_seats_left: 2 })],
      projected,
    );
    expect(g.supply).toBe(18);
    expect(g.projectedSupply).toBe(16);
    expect(g.shortfall).toBe(2);
    expect(formatCapacityLine(g)).toContain("20 more teams needed");
    expect(formatCapacityLine(g)).toContain("18 team turns remain");
  });
});
