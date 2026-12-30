"use client";

import type { BookingMode } from "@/lib/schedule";
import type { CourseOption } from "@/components/CourseScopeAndQuotasField";

export type HardwareCourseOverride = {
  courseId: string;
  bookingMode: BookingMode;
  seatsPerTurn: number;
  maxTeamSize: number;
};

type Props = {
  courses: CourseOption[];
  defaultMode: BookingMode;
  defaultSeats: number;
  defaultMaxTeamSize: number;
  courseIds: string[] | null;
  onCourseIdsChange: (next: string[] | null) => void;
  overrides: HardwareCourseOverride[];
  onOverridesChange: (next: HardwareCourseOverride[]) => void;
};

/**
 * Hardware Course access + Option 1A Per-course booking mode / group size overrides.
 * Renders nothing for single-course labs (`courses.length === 0`).
 */
export function HardwareCourseRulesField({
  courses,
  defaultMode,
  defaultSeats,
  defaultMaxTeamSize,
  courseIds,
  onCourseIdsChange,
  overrides,
  onOverridesChange,
}: Props) {
  if (courses.length === 0) return null;

  const isAll = !courseIds || courseIds.length === 0 || courseIds.length >= courses.length;
  const selectedIds = isAll ? courses.map((c) => c.id) : courseIds!;
  const eligibleCourses = courses.filter((c) => selectedIds.includes(c.id));

  const toggleCourse = (id: string) => {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((x) => x !== id)
      : [...selectedIds, id];
    if (next.length === 0) return;
    onCourseIdsChange(next.length >= courses.length ? null : next);
  };

  const setOverrideMode = (courseId: string, mode: "inherit" | BookingMode) => {
    const rest = overrides.filter((o) => o.courseId !== courseId);
    if (mode === "inherit") {
      onOverridesChange(rest);
      return;
    }
    const prev = overrides.find((o) => o.courseId === courseId);
    onOverridesChange([
      ...rest,
      {
        courseId,
        bookingMode: mode,
        seatsPerTurn: mode === "seats" ? Math.max(2, prev?.seatsPerTurn ?? (defaultSeats > 1 ? defaultSeats : 5)) : 1,
        maxTeamSize: Math.max(2, prev?.maxTeamSize ?? defaultMaxTeamSize),
      },
    ]);
  };

  const updateOverrideNumber = (courseId: string, field: "seatsPerTurn" | "maxTeamSize", value: number) => {
    const clean = Math.max(2, Math.min(50, Math.trunc(value) || 2));
    onOverridesChange(
      overrides.map((o) => (o.courseId === courseId ? { ...o, [field]: clean } : o)),
    );
  };

  const eligibleSet = new Set(eligibleCourses.map((c) => c.id));
  const cleanOverrides = overrides.filter((o) => eligibleSet.has(o.courseId));

  const defaultSummary =
    defaultMode === "solo"
      ? "1 person / unit"
      : defaultMode === "team_unit"
        ? `1 team / unit (max ${defaultMaxTeamSize})`
        : `Shared bench (${defaultSeats} students)`;

  return (
    <div className="flex flex-col gap-3.5 border-t border-line pt-3.5">
      <input type="hidden" name="course_scope" value={isAll ? "all" : "selected"} />
      <input type="hidden" name="course_ids" value={isAll ? "" : selectedIds.join(",")} />
      <input type="hidden" name="course_overrides" value={JSON.stringify(cleanOverrides)} />

      <div className="flex flex-col gap-2">
        <span className="label text-xs">Courses that can use this hardware</span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              isAll ? "border-accent bg-accent-soft/50" : "border-line bg-surface hover:border-line-strong"
            }`}
          >
            <input type="radio" checked={isAll} onChange={() => onCourseIdsChange(null)} className="accent-[var(--accent)]" />
            <span>
              <b className="text-fg">All courses</b> (shared physical pool)
            </span>
          </label>
          <label
            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
              !isAll ? "border-accent bg-accent-soft/50" : "border-line bg-surface hover:border-line-strong"
            }`}
          >
            <input
              type="radio"
              checked={!isAll}
              onChange={() => onCourseIdsChange(courses[0] ? [courses[0].id] : null)}
              className="accent-[var(--accent)]"
            />
            <span>
              <b className="text-fg">Selected course(s) only</b>
            </span>
          </label>
        </div>

        {!isAll && (
          <div className="flex flex-wrap gap-2 pt-0.5">
            {courses.map((c) => {
              const checked = selectedIds.includes(c.id);
              return (
                <label
                  key={c.id}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
                    checked ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface text-muted"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCourse(c.id)}
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                  <span>{c.code || c.name}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Option 1A: Per-course booking mode / bench size overrides */}
      {eligibleCourses.length > 0 && (
        <details open={cleanOverrides.length > 0} className="rounded-xl border border-line bg-surface-muted/30 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg">
            Per-course group size &amp; mode overrides{" "}
            <span className="muted font-normal">
              ({cleanOverrides.length > 0 ? `${cleanOverrides.length} active` : `all using default: ${defaultSummary}`})
            </span>
          </summary>
          <p className="muted mt-1.5 text-[11px]">
            Optional: override how a specific course books these same physical units (e.g. shared bench of 5 in one course vs 1 person / unit in another).
          </p>
          <div className="mt-2.5 flex flex-col gap-2">
            {eligibleCourses.map((c) => {
              const ov = cleanOverrides.find((o) => o.courseId === c.id);
              const modeVal: "inherit" | BookingMode = ov ? ov.bookingMode : "inherit";
              return (
                <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2 text-xs">
                  <span className="min-w-[6.5rem] font-semibold text-fg">{c.code || c.name}</span>
                  <select
                    aria-label={`Booking mode override for ${c.code || c.name}`}
                    value={modeVal}
                    onChange={(e) => setOverrideMode(c.id, e.target.value as "inherit" | BookingMode)}
                    className="field !min-h-8 !w-auto !py-1 text-xs"
                  >
                    <option value="inherit">Use default ({defaultSummary})</option>
                    <option value="solo">1 person / unit (solo)</option>
                    <option value="team_unit">1 team / unit</option>
                    <option value="seats">Shared bench</option>
                  </select>
                  {ov?.bookingMode === "seats" && (
                    <label className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={2}
                        max={50}
                        value={ov.seatsPerTurn}
                        onChange={(e) => updateOverrideNumber(c.id, "seatsPerTurn", Number(e.target.value))}
                        className="field !min-h-8 !w-16 !py-0.5 text-center text-xs tabular-nums"
                      />
                      <span className="muted">students/bench</span>
                    </label>
                  )}
                  {ov?.bookingMode === "team_unit" && (
                    <label className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={2}
                        max={50}
                        value={ov.maxTeamSize}
                        onChange={(e) => updateOverrideNumber(c.id, "maxTeamSize", Number(e.target.value))}
                        className="field !min-h-8 !w-16 !py-0.5 text-center text-xs tabular-nums"
                      />
                      <span className="muted">max team size</span>
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
