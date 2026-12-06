import { describe, expect, it } from "vitest";
import { PLATFORM_NAME, projectLabel, projectShortName } from "@/lib/brand";

describe("brand", () => {
  it("is generic", () => {
    expect(PLATFORM_NAME).toBe("LabTurns");
  });
  it("prefers the course code, then the course name", () => {
    expect(projectShortName({ course_code: "MRO-M-1", course_name: "Advanced Methods" })).toBe("MRO-M-1");
    expect(projectShortName({ course_code: "  ", course_name: "Advanced Methods" })).toBe("Advanced Methods");
    expect(projectShortName(null)).toBe("Lab");
  });
  it("adds the term when set", () => {
    expect(projectLabel({ course_code: "MRO-M-1", term_label: "Fall 2026/2027" })).toBe("MRO-M-1 · Fall 2026/2027");
    expect(projectLabel({ course_code: "MRO-M-1", term_label: "" })).toBe("MRO-M-1");
  });
});
