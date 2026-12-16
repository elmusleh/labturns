"use client";

import { useId, useRef, useSyncExternalStore } from "react";

export type ScheduleMode = "boxes" | "list";
export type BoxSize = "sm" | "md" | "lg";
export type ScheduleViewPrefs = { mode: ScheduleMode; size: BoxSize };

const STORAGE_KEY = "labturns_schedule_view_v2";
const LEGACY_STORAGE_KEY = "mro_schedule_view_v2";
const EVENT = "labturns-schedule-view-v2";
const DEFAULT_PREFS: ScheduleViewPrefs = { mode: "boxes", size: "md" };

let cachedRaw: string | null = null;
let cachedPrefs: ScheduleViewPrefs = DEFAULT_PREFS;

function getSnapshot(): ScheduleViewPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (raw === cachedRaw) return cachedPrefs;
    cachedRaw = raw;
    if (!raw) {
      cachedPrefs = DEFAULT_PREFS;
      return cachedPrefs;
    }
    const p = JSON.parse(raw) as Partial<ScheduleViewPrefs>;
    const mode: ScheduleMode = p.mode === "list" ? "list" : "boxes";
    const size: BoxSize = p.size === "sm" || p.size === "lg" ? p.size : "md";
    cachedPrefs = { mode, size };
    return cachedPrefs;
  } catch {
    return DEFAULT_PREFS;
  }
}

const getServerSnapshot = (): ScheduleViewPrefs => DEFAULT_PREFS;

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function setScheduleViewPrefs(next: ScheduleViewPrefs) {
  try {
    const raw = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, raw);
    cachedRaw = raw;
    cachedPrefs = next;
  } catch {
    cachedPrefs = next;
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useScheduleView(): ScheduleViewPrefs {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Compact "View" button that opens a clean modal to pick Boxes (S/M/L) or List layout. */
export function ScheduleViewSwitch() {
  const prefs = useScheduleView();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="btn-secondary btn-sm no-print"
        aria-label="Change schedule view"
        title="Change schedule view"
      >
        <svg width={14} height={14} viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
          {prefs.mode === "list" ? (
            <>
              <rect x="1" y="2" width="14" height="2.6" rx="1" />
              <rect x="1" y="6.7" width="14" height="2.6" rx="1" />
              <rect x="1" y="11.4" width="14" height="2.6" rx="1" />
            </>
          ) : (
            <>
              <rect x="1" y="1" width="6" height="6" rx="1.2" />
              <rect x="9" y="1" width="6" height="6" rx="1.2" />
              <rect x="1" y="9" width="6" height="6" rx="1.2" />
              <rect x="9" y="9" width="6" height="6" rx="1.2" />
            </>
          )}
        </svg>
        <span>View</span>
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[90dvh] w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/40"
      >
        <div className="flex flex-col gap-5 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={titleId} className="text-xl font-semibold">Schedule view</h2>
              <p className="muted mt-1 text-sm">Saved automatically on this device.</p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-2">
            <span className="label text-xs">Layout</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={prefs.mode === "boxes"}
                onClick={() => setScheduleViewPrefs({ ...prefs, mode: "boxes" })}
                className={prefs.mode === "boxes" ? "btn btn-sm" : "btn-secondary btn-sm"}
              >
                Boxes
              </button>
              <button
                type="button"
                aria-pressed={prefs.mode === "list"}
                onClick={() => setScheduleViewPrefs({ ...prefs, mode: "list" })}
                className={prefs.mode === "list" ? "btn btn-sm" : "btn-secondary btn-sm"}
              >
                List
              </button>
            </div>
          </div>

          {prefs.mode === "boxes" && (
            <div className="flex flex-col gap-2">
              <span className="label text-xs">Box size</span>
              <div className="grid grid-cols-3 gap-2">
                {([
                  ["sm", "Small"],
                  ["md", "Medium"],
                  ["lg", "Large"],
                ] as const).map(([size, label]) => (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={prefs.size === size}
                    onClick={() => setScheduleViewPrefs({ ...prefs, size })}
                    className={prefs.size === size ? "btn btn-sm" : "btn-secondary btn-sm"}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end border-t border-line pt-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()} autoFocus>
              Done
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
