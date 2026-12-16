import ExcelJS from "exceljs";
import { sessionKindLabel, type ScheduleDay } from "@/lib/schedule";
import { formatDay, formatRange, formatShortDay } from "@/lib/time";
import { summarizeUtilizationFromSchedule } from "@/lib/utilization";

/** Neutralise spreadsheet formula prefixes (Excel/CSV injection). */
export function safeCell(value: unknown): string {
  const s = String(value ?? "");
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

export type AdminBookingExportRow = {
  startsAt: string;
  endsAt: string;
  groupLetter: string;
  hardware: string;
  kit: string;
  lab: string;
  seats: number;
  kind: string;
  openToJoin: boolean;
  email: string;
  /** Optional on-the-fly derived display name (never persisted in DB). */
  studentName?: string;
  teammates?: string;
  teammateNames?: string;
  note: string;
};

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
const SUBHEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
const ZEBRA_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFCBD5E1" } },
  left: { style: "thin", color: { argb: "FFCBD5E1" } },
  bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
  right: { style: "thin", color: { argb: "FFCBD5E1" } },
};

function styleHeaderRow(row: ExcelJS.Row) {
  row.height = 24;
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function styleDataRow(row: ExcelJS.Row, zebra: boolean) {
  row.height = 20;
  row.eachCell({ includeEmpty: true }, (cell) => {
    if (zebra) cell.fill = ZEBRA_FILL;
    cell.font = { size: 10, color: { argb: "FF0F172A" } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function sanitizeSheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[\\/*?:[\]]/g, "-").trim().slice(0, 28) || "Sheet";
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 25)} (${n++})`;
  }
  used.add(candidate);
  return candidate;
}

function addScheduleDaySheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  title: string,
  day: ScheduleDay,
  walkinRows: number,
  tz?: string | null,
) {
  const ws = wb.addWorksheet(sheetName, {
    views: [{ state: "frozen", ySplit: 3 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  // Collect all group letters present across the day's slots in order.
  const letters = [...new Set(day.slots.flatMap((s) => s.groups.map((g) => g.letter)))];
  const totalCols = letters.length + 3; // Time + groups... + Free + Walk-ins / Notes

  // Row 1: Title banner
  ws.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = safeCell(`${title} — ${formatDay(day.first, tz)}`);
  titleCell.font = { bold: true, size: 13, color: { argb: "FF0F172A" } };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  ws.getRow(1).height = 24;

  // Row 2: Subtitle
  ws.mergeCells(2, 1, 2, totalCols);
  const subCell = ws.getCell(2, 1);
  const metaParts = [
    day.title || "",
    sessionKindLabel(day.kind),
    formatRange(day.sessionStart, day.sessionEnd, tz),
    day.room || "",
  ].filter(Boolean);
  subCell.value = safeCell(metaParts.join(" · "));
  subCell.font = { size: 10, color: { argb: "FF475569" } };
  subCell.fill = SUBHEADER_FILL;
  ws.getRow(2).height = 19;

  // Row 3: Column headers
  const headers = ["Time", ...letters.map((l) => `Group ${l}`), "Free / Total", "Walk-ins / Notes"];
  const headerRow = ws.addRow(headers);
  styleHeaderRow(headerRow);

  // Data rows (one per time slot)
  day.slots.forEach((slot, idx) => {
    const byLetter = new Map(slot.groups.map((g) => [g.letter, g]));
    const cells = letters.map((l) => {
      const g = byLetter.get(l);
      if (!g) return "—";
      if (!g.turnId) return "Empty";
      const state = g.free === 0 ? "full" : g.closed ? "closed" : "open";
      return `${g.short ?? g.hardware ?? "Unit"} · ${g.taken}/${g.total} (${state})`;
    });
    const row = ws.addRow([
      formatRange(slot.at, slot.end, tz),
      ...cells.map(safeCell),
      `${slot.free} / ${slot.capacity}`,
      "",
    ]);
    styleDataRow(row, idx % 2 === 1);
  });

  // Optional blank walk-in rows for Plan B / pen notes
  for (let i = 0; i < walkinRows; i++) {
    const row = ws.addRow(["Walk-in", ...letters.map(() => ""), "", ""]);
    styleDataRow(row, false);
    row.height = 22;
  }

  // Column widths
  ws.getColumn(1).width = 16;
  for (let i = 0; i < letters.length; i++) ws.getColumn(i + 2).width = 20;
  ws.getColumn(letters.length + 2).width = 14;
  ws.getColumn(letters.length + 3).width = 28;
}

function addUtilizationSheet(wb: ExcelJS.Workbook, title: string, days: ScheduleDay[], tz?: string | null) {
  const summary = summarizeUtilizationFromSchedule(days, tz);
  const ws = wb.addWorksheet("Utilization (anonymous)", {
    views: [{ state: "frozen", ySplit: 2 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  ws.mergeCells(1, 1, 1, 6);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = safeCell(`${title} — Utilization summary (anonymous)`);
  titleCell.font = { bold: true, size: 13, color: { argb: "FF0F172A" } };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  ws.getRow(1).height = 24;

  ws.mergeCells(2, 1, 2, 6);
  const subCell = ws.getCell(2, 1);
  subCell.value = "Aggregate capacity & seat counts only — contains no personal data, student emails, or individual attendance.";
  subCell.font = { size: 10, color: { argb: "FF475569" } };
  subCell.fill = SUBHEADER_FILL;
  ws.getRow(2).height = 19;

  ws.addRow([]);
  styleHeaderRow(ws.addRow(["Metric", "Value"]));
  const overviewRows: [string, string | number][] = [
    ["Sessions included", summary.totalSessions],
    ["Time slots", summary.totalSlots],
    ["Full time slots", summary.fullSlots],
    ["Seats booked", summary.seatsBooked],
    ["Total seat capacity", summary.seatsCapacity],
    ["Overall fill rate", `${summary.fillRatePct}%`],
  ];
  overviewRows.forEach(([label, val], idx) => {
    styleDataRow(ws.addRow([label, val]), idx % 2 === 1);
  });

  if (summary.byHardware.length > 0) {
    ws.addRow([]);
    styleHeaderRow(ws.addRow(["Hardware", "Turns used", "Turns offered", "Seats booked", "Seat capacity", "Fill rate"]));
    summary.byHardware.forEach((h, idx) => {
      styleDataRow(
        ws.addRow([safeCell(h.hardware), h.turnsBooked, h.turnsOffered, h.seatsBooked, h.seatsCapacity, `${h.fillRatePct}%`]),
        idx % 2 === 1,
      );
    });
  }

  if (summary.byTimeWindow.length > 0) {
    ws.addRow([]);
    styleHeaderRow(ws.addRow(["Time window", "Slots", "Seats booked", "Seat capacity", "Fill rate"]));
    summary.byTimeWindow.forEach((t, idx) => {
      styleDataRow(
        ws.addRow([safeCell(t.timeWindow), t.slotCount, t.seatsBooked, t.seatsCapacity, `${t.fillRatePct}%`]),
        idx % 2 === 1,
      );
    });
  }

  const widths = [26, 14, 15, 14, 15, 12];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });
}

/** Admin Excel workbook: Sheet 1 = bookings with emails; Sheet 2 = anonymous utilization summary; remaining sheets = Plan-B grids per day. */
export async function buildAdminExportWorkbook(
  title: string,
  rows: AdminBookingExportRow[],
  days: ScheduleDay[],
  tz?: string | null,
  opts?: { includeNames?: boolean; anonymous?: boolean },
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "LabTurns";
  wb.created = new Date();
  const used = new Set<string>(["Bookings", "Utilization (anonymous)"]);
  const anonymous = opts?.anonymous === true;
  const includeNames = !anonymous && opts?.includeNames !== false;

  const ws = wb.addWorksheet("Bookings", {
    views: [{ state: "frozen", ySplit: 1 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const headers = anonymous
    ? ["Day", "Time", "Group", "Hardware", "Kit", "Seats", "Type", "Open to others"]
    : includeNames
      ? ["Day", "Time", "Group", "Hardware", "Kit", "Seats", "Type", "Open to others", "Name (from email)", "Student email", "Teammate names", "Teammates", "Note"]
      : ["Day", "Time", "Group", "Hardware", "Kit", "Seats", "Type", "Open to others", "Student email", "Teammates", "Note"];
  const headerRow = ws.addRow(headers);
  styleHeaderRow(headerRow);
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };

  rows.forEach((r, idx) => {
    const values = anonymous
      ? [
          safeCell(formatShortDay(r.startsAt, tz)),
          safeCell(formatRange(r.startsAt, r.endsAt, tz)),
          safeCell(r.groupLetter ? `Group ${r.groupLetter}` : ""),
          safeCell(r.hardware),
          safeCell(r.kit),
          r.seats,
          safeCell(r.kind),
          r.openToJoin ? "Yes" : "No",
        ]
      : includeNames
        ? [
            safeCell(formatShortDay(r.startsAt, tz)),
            safeCell(formatRange(r.startsAt, r.endsAt, tz)),
            safeCell(r.groupLetter ? `Group ${r.groupLetter}` : ""),
            safeCell(r.hardware),
            safeCell(r.kit),
            r.seats,
            safeCell(r.kind),
            r.openToJoin ? "Yes" : "No",
            safeCell(r.studentName ?? ""),
            safeCell(r.email),
            safeCell(r.teammateNames ?? ""),
            safeCell(r.teammates ?? ""),
            safeCell(r.note),
          ]
        : [
            safeCell(formatShortDay(r.startsAt, tz)),
            safeCell(formatRange(r.startsAt, r.endsAt, tz)),
            safeCell(r.groupLetter ? `Group ${r.groupLetter}` : ""),
            safeCell(r.hardware),
            safeCell(r.kit),
            r.seats,
            safeCell(r.kind),
            r.openToJoin ? "Yes" : "No",
            safeCell(r.email),
            safeCell(r.teammates ?? ""),
            safeCell(r.note),
          ];
    const row = ws.addRow(values);
    styleDataRow(row, idx % 2 === 1);
  });

  const widths = anonymous
    ? [16, 15, 11, 22, 16, 8, 11, 14]
    : includeNames
      ? [16, 15, 11, 22, 16, 8, 11, 14, 24, 30, 28, 32, 24]
      : [16, 15, 11, 22, 16, 8, 11, 14, 30, 32, 24];
  widths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  addUtilizationSheet(wb, title, days, tz);

  for (const d of days) {
    const name = sanitizeSheetName(formatShortDay(d.first, tz), used);
    addScheduleDaySheet(wb, name, title, d, 2, tz);
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
