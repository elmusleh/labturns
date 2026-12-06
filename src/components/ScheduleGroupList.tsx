"use client";

import type { ReactNode } from "react";
import { useScheduleView } from "@/components/ScheduleViewSwitch";

/** Responsive container for GroupBlocks adapting cleanly to Boxes (S/M/L) or List mode. */
export function ScheduleGroupList({ children }: { children: ReactNode }) {
  const { mode, size } = useScheduleView();
  const cls =
    mode === "list"
      ? "flex flex-col gap-1.5"
      : size === "sm"
        ? "grid grid-cols-4 gap-1.5 sm:flex sm:flex-wrap sm:gap-1.5"
        : size === "lg"
          ? "grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:gap-3"
          : "grid grid-cols-3 gap-2.5 sm:flex sm:flex-wrap sm:gap-2";
  return <span className={cls}>{children}</span>;
}
