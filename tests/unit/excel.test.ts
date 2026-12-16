import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { EXPORT_COLUMNS, DEFAULT_EXPORT_COLUMNS, defaultExportColumns, parseExportColumns, parseTeamMode } from "@/lib/export-columns";
import { adminBookingsTable, buildAdminExportWorkbook, safeCell } from "@/lib/excel";
import type { ScheduleDay } from "@/lib/schedule";

const ALL_COLUMNS = EXPORT_COLUMNS.map((c) => c.key);

const sampleDay: ScheduleDay = {
  day: "2026-12-09",
  sessionId: "s-1",
  first: "2026-12-09T08:00:00.000Z",
  last: "2026-12-09T11:00:00.000Z",
  sessionStart: "2026-12-09T08:00:00.000Z",
  sessionEnd: "2026-12-09T11:00:00.000Z",
  kind: "official",
  room: "Lab B104",
  note: null,
  contact: null,
  maxPeople: null,
  past: false,
  free: 7,
  slots: [
    {
      sessionId: "s-1",
      at: "2026-12-09T08:00:00.000Z",
      end: "2026-12-09T09:30:00.000Z",
      capacity: 10,
      taken: 3,
      free: 7,
      started: false,
      ended: false,
      hardware: [],
      groups: [
        { letter: "A", turnId: "t-1", hardwareId: "h-1", hardware: "Pendulum cart", short: "cart", kit: "Cart 1", total: 5, taken: 3, closed: false, free: 2 },
        { letter: "B", turnId: null, hardwareId: null, hardware: null, short: null, kit: null, total: 5, taken: 0, closed: false, free: 5 },
      ],
    },
  ],
};

describe("excel export helpers", () => {
  it("neutralises formula prefixes", () => {
    expect(safeCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(safeCell("+cmd")).toBe("'+cmd");
    expect(safeCell("@foo")).toBe("'@foo");
    expect(safeCell("Normal text")).toBe("Normal text");
  });

  it("builds a valid admin workbook with Bookings + Plan-B schedule sheet", async () => {
    const buf = await buildAdminExportWorkbook(
      "MRO-M-1 · Fall 2026/2027",
      [
        {
          startsAt: "2026-12-09T08:00:00.000Z",
          endsAt: "2026-12-09T09:30:00.000Z",
          groupLetter: "A",
          hardware: "Pendulum cart",
          kit: "Cart 1",
          lab: "Lab 1",
          seats: 3,
          kind: "student",
          team: "Team 3",
          openToJoin: true,
          email: "student@stud.th-deg.de",
          studentName: "Student",
          teammates: "teammate@stud.th-deg.de",
          teammateDetails: "Teammate <teammate@stud.th-deg.de>",
          note: "=EVIL()",
        },
      ],
      [sampleDay],
      undefined,
      { columns: ALL_COLUMNS, teamMode: "column" },
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)[0]).toBe("Bookings");
    expect(wb.worksheets.map((w) => w.name)[1]).toBe("Utilization (anonymous)");
    expect(wb.worksheets.length).toBe(3);
    const bookingsSheet = wb.getWorksheet("Bookings")!;
    expect(bookingsSheet.getRow(2).getCell(9).value).toBe("Team 3");
    expect(bookingsSheet.getRow(2).getCell(10).value).toBe("Student");
    expect(bookingsSheet.getRow(2).getCell(11).value).toBe("student@stud.th-deg.de");
    expect(bookingsSheet.getRow(2).getCell(12).value).toBe("Teammate <teammate@stud.th-deg.de>");
    expect(bookingsSheet.getRow(2).getCell(13).value).toBe("'=EVIL()");

    // Also verify includeNames: false omits derived name columns
    const bufNoNames = await buildAdminExportWorkbook(
      "MRO-M-1 · Fall 2026/2027",
      [
        {
          startsAt: "2026-12-09T08:00:00.000Z",
          endsAt: "2026-12-09T09:30:00.000Z",
          groupLetter: "A",
          hardware: "Pendulum cart",
          kit: "Cart 1",
          lab: "Lab 1",
          seats: 3,
          kind: "student",
          openToJoin: true,
          email: "student@stud.th-deg.de",
          teammates: "teammate@stud.th-deg.de",
          note: "=EVIL()",
        },
      ],
      [sampleDay],
      undefined,
      { includeNames: false, columns: ALL_COLUMNS },
    );
    const wbNoNames = new ExcelJS.Workbook();
    await wbNoNames.xlsx.load(bufNoNames as unknown as ArrayBuffer);
    const b2 = wbNoNames.getWorksheet("Bookings")!;
    expect(b2.getRow(2).getCell(9).value).toBe("student@stud.th-deg.de");
    expect(b2.getRow(2).getCell(10).value).toBe("teammate@stud.th-deg.de");
    expect(b2.getRow(2).getCell(11).value).toBe("'=EVIL()");

    // Anonymous utilization sheet must aggregate counts and contain zero email addresses
    const utilSheet = wb.getWorksheet("Utilization (anonymous)")!;
    const utilValues: string[] = [];
    utilSheet.eachRow((row) => {
      row.eachCell((cell) => utilValues.push(String(cell.value ?? "")));
    });
    expect(utilValues.join(" ")).not.toContain("@");
    expect(utilValues).toContain("Pendulum cart");
    expect(utilValues).toContain("30%");
  });

  it("lets the admin choose columns, with Type / Open-to-others off by default", () => {
    const row = {
      startsAt: "2026-12-09T08:00:00.000Z",
      endsAt: "2026-12-09T09:30:00.000Z",
      groupLetter: "A",
      hardware: "Pendulum cart",
      kit: "Cart 1",
      lab: "Lab 1",
      seats: 1,
      kind: "solo",
      openToJoin: false,
      email: "alex.doe@stud.th-deg.de",
      studentName: "Alex Doe",
      note: "",
      team: "Team 3",
    };
    const def = adminBookingsTable([row], "Europe/Berlin");
    expect(def.headers).toEqual(["Day", "Time", "Group", "Hardware", "Kit", "Seats", "Name (from email)", "Student email"]);

    const reserved = adminBookingsTable([{ ...row, kind: "reserved", email: "", studentName: "", note: "Guest lecturer" }], "Europe/Berlin");
    expect(reserved.body[0][reserved.headers.indexOf("Student email")]).toBe("Reserved by staff (Guest lecturer)");

    const perTeam = adminBookingsTable([row], "Europe/Berlin", { columns: defaultExportColumns(true) });
    expect(perTeam.headers).toContain("Teammates");

    const slim = adminBookingsTable([row], "Europe/Berlin", { columns: ["day", "email"], includeNames: false });
    expect(slim.headers).toEqual(["Day", "Student email"]);

    const withCol = adminBookingsTable([row], "Europe/Berlin", { teamMode: "column" });
    expect(withCol.headers).toContain("Team");
    expect(withCol.headers.indexOf("Team")).toBe(withCol.headers.indexOf("Name (from email)") - 1);
    expect(withCol.body[0][withCol.headers.indexOf("Team")]).toBe("Team 3");
    expect(withCol.body[0][withCol.headers.indexOf("Name (from email)")]).toBe("Alex Doe");

    const inline = adminBookingsTable([row, { ...row, team: "" }], "Europe/Berlin", { teamMode: "inline" });
    expect(inline.headers).not.toContain("Team");
    const nameIdx = inline.headers.indexOf("Name (from email)");
    expect(inline.body[0][nameIdx]).toBe("Alex Doe (Team 3)");
    expect(inline.body[1][nameIdx]).toBe("Alex Doe");

    const noNames = adminBookingsTable([row], "Europe/Berlin", { includeNames: false, teamMode: "inline" });
    expect(noNames.body[0][noNames.headers.indexOf("Student email")]).toBe("alex.doe@stud.th-deg.de (Team 3)");

    const off = adminBookingsTable([row], "Europe/Berlin", { teamMode: "off" });
    expect(off.body[0].join(" ")).not.toContain("Team 3");

    const anon = adminBookingsTable([row], "Europe/Berlin", { anonymous: true, teamMode: "inline" });
    expect(anon.body[0].join(" ")).not.toContain("Team 3");
    expect(anon.body[0].join(" ")).not.toContain("@");
  });

  it("parses export column and team query params safely", () => {
    expect(parseExportColumns(null)).toEqual(DEFAULT_EXPORT_COLUMNS);
    expect(parseExportColumns("")).toEqual(DEFAULT_EXPORT_COLUMNS);
    expect(parseExportColumns("nope,<script>")).toEqual(DEFAULT_EXPORT_COLUMNS);
    expect(parseExportColumns("time,day,day,bogus")).toEqual(["time", "day"]);
    expect(parseExportColumns(null, true)).toContain("teammates");
    expect(parseExportColumns(null, false)).not.toContain("teammates");
    expect(parseTeamMode(null, false)).toBe("inline");
    expect(parseTeamMode(null, true)).toBe("column");
    expect(parseTeamMode("off", true)).toBe("off");
    expect(parseTeamMode("evil", true)).toBe("column");
  });
});
