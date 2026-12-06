import { describe, expect, it } from "vitest";
import {
  daysBetweenYmd,
  effectiveSeriesMaxDate,
  isSeriesCappedByRetention,
  PRE_PURGE_WARNING_DAYS,
  retentionWarnings,
  shouldSendPrePurgeWarning,
  validateRetentionDates,
  validateSessionAgainstRetention,
} from "@/lib/retention";
import { prePurgeWarning, withProject } from "@/lib/email/templates";

describe("effectiveSeriesMaxDate", () => {
  it("caps semester-mode lookahead at delete_after when delete_after is nearer than lookahead", () => {
    expect(effectiveSeriesMaxDate("2026-12-06", 180, "semester", "2027-02-28")).toBe("2027-02-28");
  });

  it("uses the lookahead horizon when delete_after is further away", () => {
    expect(effectiveSeriesMaxDate("2026-12-06", 30, "semester", "2027-06-30")).toBe("2027-01-05");
  });

  it("ignores delete_after in rolling mode", () => {
    expect(effectiveSeriesMaxDate("2026-12-06", 180, "rolling", "2027-01-01")).toBe("2027-06-04");
  });
});

describe("isSeriesCappedByRetention", () => {
  it("flags never-ending series in semester mode", () => {
    expect(isSeriesCappedByRetention({ ends_type: "never", ends_on: null }, "semester", "2027-02-28")).toBe(true);
  });

  it("does not flag never-ending series in rolling mode", () => {
    expect(isSeriesCappedByRetention({ ends_type: "never", ends_on: null }, "rolling", "2027-02-28")).toBe(false);
  });

  it("flags until-series only when ends_on exceeds delete_after", () => {
    expect(isSeriesCappedByRetention({ ends_type: "until", ends_on: "2027-03-15" }, "semester", "2027-02-28")).toBe(true);
    expect(isSeriesCappedByRetention({ ends_type: "until", ends_on: "2027-02-28" }, "semester", "2027-02-28")).toBe(false);
  });
});

describe("validateRetentionDates", () => {
  it("blocks delete_project_after earlier than delete_after", () => {
    expect(
      validateRetentionDates({
        retentionMode: "semester",
        deleteAfter: "2027-02-28",
        deleteProjectAfter: "2027-02-01",
        latestUpcomingSessionDay: null,
      }),
    ).toBe("delete_project_before_data");
  });

  it("blocks delete_after earlier than latest upcoming session in semester mode", () => {
    expect(
      validateRetentionDates({
        retentionMode: "semester",
        deleteAfter: "2027-01-10",
        deleteProjectAfter: null,
        latestUpcomingSessionDay: "2027-01-20",
      }),
    ).toBe("delete_after_before_sessions");
  });

  it("allows delete_after equal to latest upcoming session in semester mode", () => {
    expect(
      validateRetentionDates({
        retentionMode: "semester",
        deleteAfter: "2027-01-20",
        deleteProjectAfter: "2027-02-28",
        latestUpcomingSessionDay: "2027-01-20",
      }),
    ).toBeNull();
  });

  it("does not block upcoming sessions in rolling mode", () => {
    expect(
      validateRetentionDates({
        retentionMode: "rolling",
        deleteAfter: "2026-12-01",
        deleteProjectAfter: null,
        latestUpcomingSessionDay: "2027-05-01",
      }),
    ).toBeNull();
  });
});

describe("validateSessionAgainstRetention", () => {
  it("blocks single sessions after delete_after in semester mode", () => {
    expect(
      validateSessionAgainstRetention({
        retentionMode: "semester",
        deleteAfter: "2027-02-28",
        day: "2027-03-01",
        repeatEnabled: false,
      }),
    ).toBe("session_after_delete_date");
  });

  it("blocks finite recurring series whose ends_on exceeds delete_after", () => {
    expect(
      validateSessionAgainstRetention({
        retentionMode: "semester",
        deleteAfter: "2027-02-28",
        day: "2027-01-10",
        repeatEnabled: true,
        endsType: "until",
        endsOn: "2027-03-15",
      }),
    ).toBe("recurrence_after_delete_date");
  });

  it("allows never-ending recurring series in semester mode (capped automatically by materializer)", () => {
    expect(
      validateSessionAgainstRetention({
        retentionMode: "semester",
        deleteAfter: "2027-02-28",
        day: "2027-01-10",
        repeatEnabled: true,
        endsType: "never",
      }),
    ).toBeNull();
  });

  it("allows any future date in rolling mode", () => {
    expect(
      validateSessionAgainstRetention({
        retentionMode: "rolling",
        deleteAfter: "2026-12-31",
        day: "2027-06-01",
        repeatEnabled: true,
        endsType: "until",
        endsOn: "2028-01-01",
      }),
    ).toBeNull();
  });
});

describe("retentionWarnings", () => {
  it("warns when last_regular_day or submission_date is after delete_after in semester mode", () => {
    const warnings = retentionWarnings({
      retentionMode: "semester",
      deleteAfter: "2027-01-15",
      lastRegularDay: "2027-01-20",
      submissionDate: "2027-01-22",
    });
    expect(warnings).toHaveLength(2);
  });

  it("returns no warnings in rolling mode", () => {
    expect(
      retentionWarnings({
        retentionMode: "rolling",
        deleteAfter: "2027-01-15",
        lastRegularDay: "2027-06-01",
        submissionDate: "2027-06-15",
      }),
    ).toEqual([]);
  });
});

describe("shouldSendPrePurgeWarning", () => {
  it("fires once inside the 14-day window for open/closed semester labs", () => {
    expect(daysBetweenYmd("2027-02-14", "2027-02-28")).toBe(PRE_PURGE_WARNING_DAYS);
    expect(
      shouldSendPrePurgeWarning({
        retentionMode: "semester",
        status: "open",
        deleteAfter: "2027-02-28",
        purgeWarningSentFor: null,
        today: "2027-02-14",
      }),
    ).toEqual({ due: true, daysLeft: 14 });
  });

  it("does not re-fire if already sent for the same delete_after date", () => {
    expect(
      shouldSendPrePurgeWarning({
        retentionMode: "semester",
        status: "open",
        deleteAfter: "2027-02-28",
        purgeWarningSentFor: "2027-02-28",
        today: "2027-02-20",
      }).due,
    ).toBe(false);
  });

  it("re-arms automatically when delete_after is extended to a later date", () => {
    expect(
      shouldSendPrePurgeWarning({
        retentionMode: "semester",
        status: "open",
        deleteAfter: "2027-06-30",
        purgeWarningSentFor: "2027-02-28",
        today: "2027-06-20",
      }),
    ).toEqual({ due: true, daysLeft: 10 });
  });

  it("never fires for rolling mode, draft, or archived labs", () => {
    for (const cfg of [
      { retentionMode: "rolling" as const, status: "open" },
      { retentionMode: "semester" as const, status: "draft" },
      { retentionMode: "semester" as const, status: "archived" },
    ]) {
      expect(
        shouldSendPrePurgeWarning({
          ...cfg,
          deleteAfter: "2027-02-28",
          purgeWarningSentFor: null,
          today: "2027-02-20",
        }).due,
      ).toBe(false);
    }
  });
});

describe("prePurgeWarning email template", () => {
  it("formats subject, active series count, and project prefix cleanly", () => {
    const mail = withProject(
      prePurgeWarning("staff@example.edu", "28 February 2027", 14, 2, "https://example.edu/lab/admin/settings#s-schedule"),
      "MRO-1",
      "MRO-1 · Fall 2026",
      "coord@example.edu",
    );
    expect(mail.subject).toBe("[MRO-1] Action needed: data cleanup in 14 days (28 February 2027)");
    expect(mail.text).toContain("2 active recurring schedules");
    expect(mail.text).toContain("Rolling retention mode");
    expect(mail.replyTo).toBe("coord@example.edu");
  });
});
