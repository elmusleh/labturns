import { describe, expect, it } from "vitest";
import { summariseCapacity, type CapacityRow } from "@/lib/capacity";

const row = (p: Partial<CapacityRow>): CapacityRow => ({
  lab_id: "l", lab_code: "L1", lab_title: "Lab 1", lab_group_id: "g1", lab_group: "Labs 1–2",
  students_registered: 100, students_covered: 0, students_left: 100, group_seats_left: 0, group_kits: 3, ...p,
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
});
