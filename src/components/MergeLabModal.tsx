"use client";

import { useId, useRef, useState } from "react";
import type { MergePreviewResult } from "@/app/[project]/admin/actions";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";
import { messageFor } from "@/lib/errors";
import { formatRange, formatShortDay } from "@/lib/time";

export type MergeableLabOption = {
  id: string;
  slug: string;
  name: string;
  code: string;
  groups: { id: string; name: string; units: number }[];
};

type Props = {
  targetSlug: string;
  targetName: string;
  targetNeedsConversion: boolean;
  targetTimezone: string;
  targetGroups: { id: string; name: string; units: number }[];
  mergeableLabs: MergeableLabOption[];
  previewAction: (sourceProjectId: string, groupMap: Record<string, string | null>) => Promise<MergePreviewResult>;
  mergeAction: (formData: FormData) => Promise<void>;
};

/**
 * Option 5 In-App 3-Step Merge Lab Wizard (Admin → Advanced).
 * Calls the exact same transactional Postgres RPCs (`preview_merge_projects` + `merge_projects_into_courses`)
 * as `scripts/merge-labs.mjs` — zero cancelled bookings, both original top-level URLs preserved.
 */
export function MergeLabModal({
  targetSlug,
  targetName,
  targetNeedsConversion,
  targetTimezone,
  targetGroups,
  mergeableLabs,
  previewAction,
  mergeAction,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();

  const [sourceId, setSourceId] = useState(mergeableLabs[0]?.id ?? "");
  const [workspaceSlug, setWorkspaceSlug] = useState(`${targetSlug.slice(0, 32)}-lab`);
  const [workspaceName, setWorkspaceName] = useState(targetName);
  const [groupMap, setGroupMap] = useState<Record<string, string | null>>({});
  const [preview, setPreview] = useState<Extract<MergePreviewResult, { ok: true }>["preview"] | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [typedSlug, setTypedSlug] = useState("");

  const selectedSource = mergeableLabs.find((l) => l.id === sourceId) ?? null;

  const autoMapFor = (src: MergeableLabOption | null) => {
    const next: Record<string, string | null> = {};
    if (!src) return next;
    for (const sg of src.groups) {
      const exact = targetGroups.find((tg) => tg.name.toLowerCase() === sg.name.toLowerCase());
      next[sg.id] = exact?.id ?? null;
    }
    return next;
  };

  const open = () => {
    const first = mergeableLabs[0] ?? null;
    setSourceId(first?.id ?? "");
    setWorkspaceSlug(`${targetSlug.slice(0, 32)}-lab`);
    setWorkspaceName(targetName);
    setGroupMap(autoMapFor(first));
    setPreview(null);
    setPreviewErr(null);
    setTypedSlug("");
    dialog.current?.showModal();
  };

  const handleSelectSource = (nextId: string) => {
    setSourceId(nextId);
    const nextSrc = mergeableLabs.find((l) => l.id === nextId) ?? null;
    setGroupMap(autoMapFor(nextSrc));
    setPreview(null);
    setPreviewErr(null);
    setTypedSlug("");
  };

  const runPreview = async () => {
    if (!sourceId) return;
    setPreviewLoading(true);
    setPreviewErr(null);
    try {
      const res = await previewAction(sourceId, groupMap);
      if (res.ok) {
        setPreview(res.preview);
      } else {
        setPreview(null);
        setPreviewErr(messageFor(res.error));
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleMerge = async (formData: FormData) => {
    try {
      await mergeAction(formData);
    } finally {
      dialog.current?.close();
    }
  };

  const confirmMatches = Boolean(selectedSource && typedSlug.trim().toLowerCase() === selectedSource.slug.toLowerCase());
  const canExecute = Boolean(preview && confirmMatches && (!targetNeedsConversion || workspaceSlug.trim().length >= 3));

  return (
    <>
      <button type="button" className="btn-secondary btn-sm shrink-0" onClick={open}>
        <Icon name="grid" className="h-3.5 w-3.5" />
        Merge another lab…
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-title`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(44rem,calc(100vw-3rem))]"
      >
        <form action={handleMerge} className="flex max-h-[92vh] flex-col">
          <input type="hidden" name="source_project_id" value={sourceId} />
          <input type="hidden" name="group_map" value={JSON.stringify(groupMap)} />
          {targetNeedsConversion && (
            <>
              <input type="hidden" name="workspace_slug" value={workspaceSlug} />
              <input type="hidden" name="workspace_name" value={workspaceName} />
            </>
          )}

          <div className="flex items-start justify-between gap-3 border-b border-line bg-surface-muted/35 px-5 py-3.5">
            <div className="min-w-0">
              <p className="eyebrow">Multi-course workspace</p>
              <h2 id={`${uid}-title`} className="text-lg font-extrabold">
                Merge another lab into this workspace
              </h2>
              <p className="muted mt-0.5 text-xs">
                Combines two labs onto one shared physical hardware inventory. Both student URLs, QR codes, and active bookings stay intact.
              </p>
            </div>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-9 !w-9 !px-0 shrink-0"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4 text-sm">
            {/* Step 1: Source lab & workspace slug */}
            <div className="flex flex-col gap-3">
              <p className="text-xs font-bold uppercase tracking-wide text-accent">Step 1 · Choose lab to merge in</p>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-src`}>Source lab (will become a course inside this workspace)</label>
                <select
                  id={`${uid}-src`}
                  value={sourceId}
                  onChange={(e) => handleSelectSource(e.target.value)}
                  className="field !min-h-10 !py-1.5 text-sm"
                >
                  {mergeableLabs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.code ? `${l.code} · ` : ""}{l.name} (/{l.slug})
                    </option>
                  ))}
                </select>
              </div>

              {targetNeedsConversion && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-surface-muted/35 p-3 sm:grid-cols-2">
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-ws-name`}>Shared lab workspace name</label>
                    <input
                      id={`${uid}-ws-name`}
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      className="field !min-h-9 !py-1 text-sm"
                    />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-ws-slug`}>Workspace URL code (for staff)</label>
                    <input
                      id={`${uid}-ws-slug`}
                      value={workspaceSlug}
                      onChange={(e) => setWorkspaceSlug(e.target.value.toLowerCase())}
                      className="field !min-h-9 !py-1 font-mono text-sm"
                    />
                    <p className="muted mt-1 text-[11px]">
                      Keeps <code className="font-mono">/{targetSlug}</code> live as Course 1 and{" "}
                      <code className="font-mono">/{selectedSource?.slug}</code> live as Course 2.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Step 2: Hardware mapping + Dry-run preview */}
            {selectedSource && (
              <div className="flex flex-col gap-3 border-t border-line pt-4">
                <p className="text-xs font-bold uppercase tracking-wide text-accent">
                  Step 2 · Map shared physical hardware
                </p>
                {selectedSource.groups.length === 0 ? (
                  <p className="muted text-xs">This source lab has no hardware groups yet.</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {selectedSource.groups.map((sg) => (
                      <div key={sg.id} className="grid grid-cols-1 items-center gap-2 rounded-lg border border-line bg-surface-muted/25 p-2.5 sm:grid-cols-[1fr_auto_1.2fr]">
                        <div className="text-xs">
                          <span className="font-semibold text-fg">{sg.name}</span>{" "}
                          <span className="muted tabular-nums">({sg.units} {sg.units === 1 ? "unit" : "units"})</span>
                        </div>
                        <span className="muted hidden text-xs sm:inline">→</span>
                        <select
                          aria-label={`Map ${sg.name}`}
                          value={groupMap[sg.id] ?? ""}
                          onChange={(e) => {
                            setGroupMap((prev) => ({ ...prev, [sg.id]: e.target.value || null }));
                            setPreview(null);
                          }}
                          className="field !min-h-9 !py-1 text-xs"
                        >
                          <option value="">Keep as separate course-only hardware</option>
                          {targetGroups.map((tg) => (
                            <option key={tg.id} value={tg.id}>
                              Share with: {tg.name} ({tg.units} {tg.units === 1 ? "unit" : "units"})
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={runPreview}
                    disabled={previewLoading}
                    className="btn-secondary btn-sm"
                  >
                    {previewLoading ? "Checking…" : preview ? "Re-run dry-run preview" : "Preview merge (dry run)"}
                  </button>
                  <span className="muted text-xs">Checks counts &amp; any overlapping bookings before touching data.</span>
                </div>

                {previewErr && (
                  <p role="alert" className="rounded-lg border border-bad/40 bg-bad-bg px-3 py-2 text-xs text-bad">
                    {previewErr}
                  </p>
                )}

                {preview && (
                  <div className="flex flex-col gap-2.5 rounded-xl border border-accent/40 bg-accent-soft/35 p-3.5 text-xs">
                    <p className="font-bold text-fg">Dry-run summary</p>
                    <ul className="grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4">
                      <li className="rounded-lg bg-surface px-2.5 py-2">
                        <span className="muted block text-[11px]">Sessions moved</span>
                        <b className="text-sm text-fg">{preview.sessions_count}</b>
                      </li>
                      <li className="rounded-lg bg-surface px-2.5 py-2">
                        <span className="muted block text-[11px]">Upcoming bookings</span>
                        <b className="text-sm text-fg">{preview.active_upcoming_bookings}</b>
                      </li>
                      <li className="rounded-lg bg-surface px-2.5 py-2">
                        <span className="muted block text-[11px]">Invited emails</span>
                        <b className="text-sm text-fg">{preview.invites_count}</b>
                      </li>
                      <li className="rounded-lg bg-surface px-2.5 py-2">
                        <span className="muted block text-[11px]">Teams</span>
                        <b className="text-sm text-fg">{preview.teams_count}</b>
                      </li>
                    </ul>
                    <p className="muted">
                      <b>Zero bookings will be cancelled.</b>{" "}
                      <code className="font-mono text-fg">/{preview.source_slug}</code> becomes a course inside this workspace, and
                      existing staff of <b>{preview.source_name}</b> become GDPR-scoped Course Staff for it unless already Lab Admins here.
                    </p>
                    {preview.overlap_warnings.length > 0 ? (
                      <div className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-warn">
                        <p className="font-semibold">
                          Overlap notice ({preview.overlap_warnings.length} slot{preview.overlap_warnings.length === 1 ? "" : "s"} exceed shared units):
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4">
                          {preview.overlap_warnings.map((w, idx) => (
                            <li key={idx}>
                              {w.hardware}: {formatShortDay(w.starts_at, targetTimezone)} {formatRange(w.starts_at, w.ends_at, targetTimezone)} —{" "}
                              {w.combined_units} booked across {w.available_units} units. Existing bookings are still preserved; future bookings will respect the shared limit.
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className="font-medium text-good">No hardware overlap conflicts detected across upcoming bookings.</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Step 3: Typed confirmation */}
            {preview && selectedSource && (
              <div className="flex flex-col gap-2 border-t border-line pt-4">
                <p className="text-xs font-bold uppercase tracking-wide text-accent">Step 3 · Confirm merge</p>
                <label className="label text-xs" htmlFor={`${uid}-confirm`}>
                  Type <code className="font-mono text-fg">{selectedSource.slug}</code> to confirm merging{" "}
                  <b>{selectedSource.name}</b> into this workspace
                </label>
                <input
                  id={`${uid}-confirm`}
                  value={typedSlug}
                  onChange={(e) => setTypedSlug(e.target.value)}
                  placeholder={selectedSource.slug}
                  className="field !min-h-10 !py-1.5 font-mono text-sm"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <SubmitButton className="btn btn-sm" disabled={!canExecute} pendingLabel="Merging labs…">
              Merge into workspace
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
