import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildAdminExportWorkbook, safeCell } from "@/lib/excel";
import type { ScheduleDay } from "@/lib/schedule";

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
          openToJoin: true,
          email: "student@stud.th-deg.de",
          studentName: "Student",
          teammates: "teammate@stud.th-deg.de",
          teammateNames: "Teammate",
          note: "=EVIL()",
        },
      ],
      [sampleDay],
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)[0]).toBe("Bookings");
    expect(wb.worksheets.map((w) => w.name)[1]).toBe("Utilization (anonymous)");
    expect(wb.worksheets.length).toBe(3);
    const bookingsSheet = wb.getWorksheet("Bookings")!;
    expect(bookingsSheet.getRow(2).getCell(9).value).toBe("Student");
    expect(bookingsSheet.getRow(2).getCell(10).value).toBe("student@stud.th-deg.de");
    expect(bookingsSheet.getRow(2).getCell(11).value).toBe("Teammate");
    expect(bookingsSheet.getRow(2).getCell(12).value).toBe("teammate@stud.th-deg.de");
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
      { includeNames: false },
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
});
