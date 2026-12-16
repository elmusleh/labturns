import { describe, expect, it } from "vitest";
import { messageFor, ruleCode } from "@/lib/errors";

describe("ruleCode", () => {
  it("matches exact rule codes without substring collisions", () => {
    expect(ruleCode({ message: "booking_limit" })).toBe("booking_limit");
    expect(ruleCode({ message: "hardware_booking_limit" })).toBe("hardware_booking_limit");
    expect(ruleCode({ message: "team_booking_limit" })).toBe("team_booking_limit");
    expect(ruleCode({ message: "team_hardware_booking_limit" })).toBe("team_hardware_booking_limit");
    expect(ruleCode({ message: "invalid_project" })).toBe("invalid_project");
    expect(ruleCode({ message: "invalid_project_code" })).toBe("invalid_project_code");
    expect(ruleCode({ message: "open_rate_limited" })).toBe("open_rate_limited");
  });

  it("matches longest code inside wrapped Postgres error messages", () => {
    expect(ruleCode({ message: "ERROR: team_hardware_booking_limit (P0001)" })).toBe("team_hardware_booking_limit");
    expect(ruleCode({ message: "ERROR: hardware_booking_limit" })).toBe("hardware_booking_limit");
    expect(ruleCode({ message: "ERROR: room_full" })).toBe("room_full");
  });

  it("falls back cleanly to unknown", () => {
    expect(ruleCode(null)).toBe("unknown");
    expect(ruleCode({ message: "something unexpected" })).toBe("unknown");
    expect(messageFor("hardware_booking_limit")).toContain("on this hardware");
  });
});
