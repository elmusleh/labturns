"use client";

import { useMemo } from "react";
import type { HardwareOption } from "@/lib/hardware-selection";

export type CourseOption = {
  id: string;
  code: string;
  name: string;
  slug?: string;
};

export type QuotaEntry = {
  labGroupId: string;
  courseId: string | null;
  maxUnits: number;
  releaseBeforeHours: number | null;
};

type Props = {
  courses: CourseOption[];
  hardwareGroups: (HardwareOption & { courseIds?: string[] | null })[];
  includedGroupIds: string[] | null;
  isLabAdmin?: boolean;
  staffCourseIds?: string[] | null;
  courseIds: string[] | null;
  onCourseIdsChange: (next: string[] | null) => void;
  quotas: QuotaEntry[];
  onQuotasChange: (next: QuotaEntry[]) => void;
  /** Course IDs that already have active bookings in this session and cannot be unchecked. */
  lockedCourseIds?: string[];
};

/**
 * Shared Course visibility + Option 4A Hardware allocation / per-course unit quota editor
 * used inside AddSessionModal, EditSessionModal, and EditSeriesModal.
 * Renders nothing for single-course labs (`courses.length === 0`).
 */
export function CourseScopeAndQuotasField({
  courses,
  hardwareGroups,
  includedGroupIds,
  isLabAdmin = true,
  staffCourseIds = null,
  courseIds,
  onCourseIdsChange,
  quotas,
  onQuotasChange,
  lockedCourseIds = [],
}: Props) {
  const lockedSet = useMemo(() => new Set(lockedCourseIds), [lockedCourseIds]);
  const allowedCourses = useMemo(
    () => (isLabAdmin || !staffCourseIds ? courses : courses.filter((c) => staffCourseIds.includes(c.id))),
    [courses, isLabAdmin, staffCourseIds],
  );

  // Selected courses active in this session
  const selectedCourseIds = useMemo(() => {
    if (!isLabAdmin && allowedCourses.length > 0) {
      const allowedIds = new Set(allowedCourses.map((c) => c.id));
      const base = (courseIds ?? allowedCourses.map((c) => c.id)).filter((id) => allowedIds.has(id));
      return base.length > 0 ? base : allowedCourses.map((c) => c.id);
    }
    if (!courseIds || courseIds.length === 0) return courses.map((c) => c.id);
    return courseIds;
  }, [isLabAdmin, allowedCourses, courseIds, courses]);

  const isAllCourses = isLabAdmin && (courseIds === null || courseIds.length === 0 || courseIds.length >= courses.length);
  const activeCourses = useMemo(
    () => courses.filter((c) => selectedCourseIds.includes(c.id)),
    [courses, selectedCourseIds],
  );

  // Hardware groups included in this session & eligible for at least one selected course
  const eligibleGroups = useMemo(() => {
    const pickedHw = includedGroupIds ? new Set(includedGroupIds) : null;
    return hardwareGroups.filter((g) => {
      if (g.units <= 0) return false;
      if (pickedHw && !pickedHw.has(g.id)) return false;
      if (!g.courseIds || g.courseIds.length === 0) return true;
      return activeCourses.some((c) => g.courseIds!.includes(c.id));
    });
  }, [hardwareGroups, includedGroupIds, activeCourses]);

  if (courses.length === 0) return null;

  const toggleCourse = (id: string) => {
    if (lockedSet.has(id) && selectedCourseIds.includes(id)) return;
    const next = selectedCourseIds.includes(id)
      ? selectedCourseIds.filter((c) => c !== id)
      : [...selectedCourseIds, id];
    if (next.length === 0) return;
    if (isLabAdmin && next.length >= courses.length) {
      onCourseIdsChange(null);
    } else {
      onCourseIdsChange(next);
    }
  };

  const getGroupQuotas = (groupId: string) => quotas.filter((q) => q.labGroupId === groupId);

  const setGroupDynamic = (groupId: string) => {
    onQuotasChange(quotas.filter((q) => q.labGroupId !== groupId));
  };

  const enableGroupSplit = (group: HardwareOption & { courseIds?: string[] | null }) => {
    const others = quotas.filter((q) => q.labGroupId !== group.id);
    const eligibleForGroup = activeCourses.filter((c) => !group.courseIds || group.courseIds.includes(c.id));
    if (eligibleForGroup.length <= 1) {
      const cap = Math.max(1, Math.min(group.units, Math.ceil(group.units / 2)));
      onQuotasChange([
        ...others,
        { labGroupId: group.id, courseId: null, maxUnits: cap, releaseBeforeHours: null },
      ]);
      return;
    }
    const baseEach = Math.max(1, Math.floor(group.units / eligibleForGroup.length));
    let rem = Math.max(0, group.units - baseEach * eligibleForGroup.length);
    const fresh: QuotaEntry[] = eligibleForGroup.map((c) => {
      const extra = rem > 0 ? 1 : 0;
      if (rem > 0) rem -= 1;
      return {
        labGroupId: group.id,
        courseId: c.id,
        maxUnits: Math.min(group.units, baseEach + extra),
        releaseBeforeHours: null,
      };
    });
    onQuotasChange([...others, ...fresh]);
  };

  const updateGroupCourseQuota = (groupId: string, targetCourseId: string | null, rawVal: string, maxCap: number) => {
    const others = quotas.filter((q) => !(q.labGroupId === groupId && q.courseId === targetCourseId));
    const currentRelease = quotas.find((q) => q.labGroupId === groupId)?.releaseBeforeHours ?? null;
    const trimmed = rawVal.trim();
    if (!trimmed) {
      onQuotasChange(others);
      return;
    }
    const n = Math.max(1, Math.min(maxCap, Math.trunc(Number(trimmed) || 1)));
    onQuotasChange([
      ...others,
      { labGroupId: groupId, courseId: targetCourseId, maxUnits: n, releaseBeforeHours: currentRelease },
    ]);
  };

  const updateGroupReleaseHours = (groupId: string, enabled: boolean, hours: number) => {
    const cleanHours = enabled ? Math.max(1, Math.min(168, Math.trunc(hours) || 24)) : null;
    onQuotasChange(
      quotas.map((q) => (q.labGroupId === groupId ? { ...q, releaseBeforeHours: cleanHours } : q)),
    );
  };

  // Prune quotas that no longer belong to eligible groups or active courses when serializing.
  const eligibleGroupIdSet = new Set(eligibleGroups.map((g) => g.id));
  const activeCourseIdSet = new Set(activeCourses.map((c) => c.id));
  const cleanQuotas = quotas.filter(
    (q) => eligibleGroupIdSet.has(q.labGroupId) && (q.courseId === null || activeCourseIdSet.has(q.courseId)),
  );

  return (
    <div className="flex flex-col gap-4 border-t border-line pt-4">
      <input type="hidden" name="course_scope" value={isAllCourses ? "all" : "selected"} />
      <input type="hidden" name="course_ids" value={isAllCourses ? "" : selectedCourseIds.join(",")} />
      <input type="hidden" name="hardware_quotas" value={JSON.stringify(cleanQuotas)} />

      {/* Course visibility */}
      <div className="flex flex-col gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">Visible to courses</span>
        {isLabAdmin ? (
          <>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label
                className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                  isAllCourses ? "border-accent bg-accent-soft/50" : "border-line bg-surface hover:border-line-strong"
                }`}
              >
                <input
                  type="radio"
                  checked={isAllCourses}
                  onChange={() => onCourseIdsChange(null)}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span>
                  <b className="text-fg">All courses in this lab</b>
                  <span className="muted block">Shared session across all {courses.length} courses</span>
                </span>
              </label>
              <label
                className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                  !isAllCourses ? "border-accent bg-accent-soft/50" : "border-line bg-surface hover:border-line-strong"
                }`}
              >
                <input
                  type="radio"
                  checked={!isAllCourses}
                  onChange={() => onCourseIdsChange(courses[0] ? [courses[0].id] : null)}
                  className="mt-0.5 accent-[var(--accent)]"
                />
                <span>
                  <b className="text-fg">Selected course(s) only</b>
                  <span className="muted block">Official or course-specific session</span>
                </span>
              </label>
            </div>
            {!isAllCourses && (
              <div className="flex flex-wrap gap-2 pt-1">
                {courses.map((c) => {
                  const checked = selectedCourseIds.includes(c.id);
                  const locked = lockedSet.has(c.id) && checked;
                  return (
                    <label
                      key={c.id}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        locked
                          ? "cursor-not-allowed border-line bg-surface-muted/70 text-fg"
                          : checked
                            ? "cursor-pointer border-accent bg-accent-soft text-accent"
                            : "cursor-pointer border-line bg-surface text-muted hover:border-line-strong"
                      }`}
                      title={locked ? "Has active bookings in this session" : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={locked}
                        onChange={() => toggleCourse(c.id)}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      <span>{c.code || c.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {allowedCourses.map((c) => (
              <span
                key={c.id}
                className="rounded-full border border-accent/40 bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent"
              >
                {c.code || c.name}
              </span>
            ))}
            <span className="muted text-xs">Scoped to your assigned course.</span>
          </div>
        )}
      </div>

      {/* Option 4A: Per-session hardware allocation / quotas */}
      {eligibleGroups.length > 0 && (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">Hardware allocation</span>
            <span className="muted text-[11px]">Optional unit caps per course or per session</span>
          </div>

          <div className="flex flex-col gap-2">
            {eligibleGroups.map((g) => {
              const groupQuotas = getGroupQuotas(g.id);
              const eligibleForGroup = activeCourses.filter((c) => !g.courseIds || g.courseIds.includes(c.id));
              const isMultiCourseForGroup = eligibleForGroup.length > 1;
              const isCapped = groupQuotas.length > 0;
              const releaseHours = groupQuotas.find((q) => q.releaseBeforeHours !== null)?.releaseBeforeHours ?? null;
              const sumAllocated = groupQuotas
                .filter((q) => q.courseId !== null)
                .reduce((acc, q) => acc + q.maxUnits, 0);

              return (
                <div key={g.id} className="rounded-xl border border-line bg-surface-muted/30 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-fg">
                      {g.name} <span className="muted font-normal tabular-nums">({g.units} {g.units === 1 ? "unit" : "units"})</span>
                    </span>
                    <div className="inline-flex rounded-md border border-line-strong bg-surface p-0.5">
                      <button
                        type="button"
                        onClick={() => setGroupDynamic(g.id)}
                        className={`cursor-pointer rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                          !isCapped ? "bg-accent-soft text-accent" : "muted hover:text-fg"
                        }`}
                      >
                        {isMultiCourseForGroup ? "Dynamic shared pool" : "All units"}
                      </button>
                      <button
                        type="button"
                        onClick={() => enableGroupSplit(g)}
                        className={`cursor-pointer rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                          isCapped ? "bg-accent-soft text-accent" : "muted hover:text-fg"
                        }`}
                      >
                        {isMultiCourseForGroup ? "Split / cap per course" : "Cap for this session"}
                      </button>
                    </div>
                  </div>

                  {isCapped && isMultiCourseForGroup && (
                    <div className="mt-2.5 flex flex-col gap-2.5 border-t border-line/70 pt-2.5">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {eligibleForGroup.map((c) => {
                          const row = groupQuotas.find((q) => q.courseId === c.id);
                          return (
                            <label key={c.id} className="flex flex-col gap-1">
                              <span className="font-medium text-fg">{c.code || c.name} max units</span>
                              <input
                                type="number"
                                min={1}
                                max={g.units}
                                value={row ? String(row.maxUnits) : ""}
                                placeholder="No cap"
                                onChange={(e) => updateGroupCourseQuota(g.id, c.id, e.target.value, g.units)}
                                className="field !min-h-9 !py-1 text-xs tabular-nums"
                              />
                            </label>
                          );
                        })}
                      </div>
                      <p className="muted tabular-nums">
                        {sumAllocated === g.units
                          ? `Exact split: ${sumAllocated} of ${g.units} physical units allocated.`
                          : sumAllocated < g.units
                            ? `Allocated ${sumAllocated} of ${g.units} units (${g.units - sumAllocated} left unallocated).`
                            : `Flexible caps (sum ${sumAllocated} across ${g.units} physical units): first come, first served up to each course's cap.`}
                      </p>

                      {/* Option 4A: Optional unchecked timed auto-release */}
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-2">
                        <label className="flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={releaseHours !== null}
                            onChange={(e) => updateGroupReleaseHours(g.id, e.target.checked, releaseHours ?? 24)}
                            className="h-3.5 w-3.5 accent-[var(--accent)]"
                          />
                          <span>Open unclaimed per-course quota to all courses</span>
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={168}
                          disabled={releaseHours === null}
                          aria-label="Hours before session start to release unused quota"
                          value={releaseHours ?? 24}
                          onChange={(e) => updateGroupReleaseHours(g.id, true, Number(e.target.value))}
                          className="field !min-h-8 !w-16 !py-0.5 text-center text-xs tabular-nums"
                        />
                        <span className="muted">hours before start</span>
                      </div>
                    </div>
                  )}

                  {isCapped && !isMultiCourseForGroup && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5">
                      <label className="flex items-center gap-2">
                        <span className="font-medium text-fg">Max units this session can use:</span>
                        <input
                          type="number"
                          min={1}
                          max={g.units}
                          value={String(groupQuotas.find((q) => q.courseId === null)?.maxUnits ?? Math.ceil(g.units / 2))}
                          onChange={(e) => updateGroupCourseQuota(g.id, null, e.target.value, g.units)}
                          className="field !min-h-8 !w-16 !py-0.5 text-center text-xs tabular-nums"
                        />
                      </label>
                      <span className="muted">of {g.units} (leaves remaining units free for overlapping sessions)</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
