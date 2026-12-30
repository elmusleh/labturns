"use client";

import Link, { useLinkStatus } from "next/link";
import { useScheduleView, type BoxSize, type ScheduleMode } from "@/components/ScheduleViewSwitch";
import type { GroupState } from "@/lib/group-state";
import type { Group } from "@/lib/schedule";

const CAPTION: Record<GroupState, string> = {
  mine: "your group",
  empty: "empty",
  open: "open",
  full: "full",
  closed: "closed",
  other_course: "other course",
  unavailable: "no unit left",
  ended: "ended",
};

function Boxes({ total, taken, size }: { total: number; taken: number; size: BoxSize }) {
  const boxCls = size === "lg" ? "h-3.5 w-3.5" : size === "sm" ? "h-2.5 w-2.5" : "h-3 w-3";
  return (
    <span aria-hidden="true" className="flex flex-wrap gap-[3px]">
      {Array.from({ length: total }, (_, i) => {
        const filled = i < taken;
        return (
          <span
            key={i}
            className={`inline-block ${boxCls} rounded-sm border-[1.5px]`}
            style={{
              borderColor: filled ? "var(--accent)" : "var(--line-strong)",
              background: filled ? "var(--accent)" : "var(--seat-empty)",
            }}
          />
        );
      })}
    </span>
  );
}

function Inner({ g, state, mode, size, pending }: { g: Group; state: GroupState; mode: ScheduleMode; size: BoxSize; pending: boolean }) {
  const bookable = state === "empty" || state === "open";
  const isOther = state === "other_course";

  if (mode === "list") {
    return (
      <>
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="font-display text-base font-extrabold">{g.letter}</span>
          <span className="muted truncate text-xs">{isOther ? "in use" : (g.short ?? "empty")}</span>
        </span>
        <span className="flex shrink-0 items-center gap-3">
          {!isOther && <Boxes total={g.total} taken={g.taken} size="md" />}
          <span className={`inline-flex min-w-14 items-center justify-end gap-1.5 text-xs ${bookable ? "font-semibold text-fg" : state === "mine" ? "font-semibold text-accent" : "muted"}`}>
            {bookable && !pending && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-good-dot" />}
            {pending ? "Opening…" : bookable ? `${g.free} free` : CAPTION[state]}
          </span>
        </span>
      </>
    );
  }

  const letterCls = size === "lg" ? "text-2xl" : size === "sm" ? "text-base" : "text-lg";
  const metaCls = size === "lg" ? "text-xs" : "text-[11px]";

  return (
    <>
      <span className="flex items-baseline justify-between gap-1">
        <span className={`font-display ${letterCls} font-extrabold leading-none ${isOther ? "muted" : ""}`}>{g.letter}</span>
        {isOther ? (
          <span className={`muted truncate ${metaCls} leading-none`}>in use</span>
        ) : (
          g.short && <span className={`muted truncate ${metaCls} leading-none`}>{g.short}</span>
        )}
      </span>
      {isOther ? (
        <span aria-hidden="true" className="h-1.5 w-8 rounded-full bg-line-strong/60" />
      ) : (
        <Boxes total={g.total} taken={g.taken} size={size} />
      )}
      <span className={`inline-flex items-center gap-1.5 ${metaCls} leading-none ${bookable ? "font-semibold text-fg" : state === "mine" ? "font-semibold text-accent" : "muted"}`}>
        {bookable && !pending && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-good-dot" />}
        {pending ? "Opening…" : bookable ? `${g.free} free` : CAPTION[state]}
      </span>
    </>
  );
}

function LinkBody({ g, state, mode, size }: { g: Group; state: GroupState; mode: ScheduleMode; size: BoxSize }) {
  const { pending } = useLinkStatus();
  return <Inner g={g} state={state} mode={mode} size={size} pending={pending} />;
}

/**
 * One group (A, B, C…) at one time. Clean minimal display across Boxes (S / M / L) and List mode.
 */
export function GroupBlock({ g, state, href }: { g: Group; state: GroupState; href?: string }) {
  const { mode, size } = useScheduleView();
  const label =
    state === "other_course"
      ? `Group ${g.letter}: in use by another course`
      : `Group ${g.letter}${g.hardware ? `, ${g.hardware}` : ""}: ${g.taken} of ${g.total} booked, ${CAPTION[state]}`;
  const tone =
    state === "mine" ? "border-accent bg-accent-soft shadow-[var(--shadow-xs)] ring-1 ring-accent/25"
    : state === "empty" || state === "open" ? "border-line-strong bg-surface shadow-[var(--shadow-xs)]"
    : "border-dashed border-line-strong/80 bg-surface-muted";

  const layout =
    mode === "list"
      ? "flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border-2 px-3 py-1.5 no-underline transition-all duration-150 ease-out"
      : size === "sm"
        ? "flex min-h-14 w-full flex-col justify-between gap-1 rounded-lg border-2 p-1.5 no-underline transition-all duration-150 ease-out sm:w-[4.75rem]"
        : size === "lg"
          ? "flex min-h-20 w-full flex-col justify-between gap-2 rounded-xl border-2 p-3 no-underline transition-all duration-150 ease-out sm:w-[7.25rem]"
          : "flex min-h-16 w-full flex-col justify-between gap-1.5 rounded-lg border-2 p-2 no-underline transition-all duration-150 ease-out sm:w-[5.75rem]";

  if (!href) {
    return (
      <span className={`${layout} ${tone}`} role="img" aria-label={label} title={label}>
        <Inner g={g} state={state} mode={mode} size={size} pending={false} />
      </span>
    );
  }
  return (
    <Link
      href={href}
      prefetch={false}
      aria-label={state === "mine" ? `${label}. Manage your booking` : `${label}. Book group ${g.letter}`}
      title={state === "mine" ? "Manage your booking" : `Book group ${g.letter}`}
      className={`${layout} ${tone} cursor-pointer hover:-translate-y-0.5 hover:border-accent hover:shadow-[var(--shadow-md)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent active:translate-y-0`}
    >
      <LinkBody g={g} state={state} mode={mode} size={size} />
    </Link>
  );
}
