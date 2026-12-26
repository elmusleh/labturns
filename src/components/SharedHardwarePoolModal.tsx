"use client";

import { useId, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

export type PartnerHardwareChoice = {
  groupId: string;
  groupName: string;
  units: number;
  labLabel: string;
  poolName: string | null;
};

export type ActiveHardwarePool = {
  id: string;
  name: string;
  totalUnits: number;
  peers: string[];
};

type Props = {
  groupId: string;
  groupName: string;
  ownUnits: number;
  activePool: ActiveHardwarePool | null;
  partnerChoices: PartnerHardwareChoice[];
  linkAction: (formData: FormData) => Promise<void>;
  updateAction: (formData: FormData) => Promise<void>;
  unlinkAction: (formData: FormData) => Promise<void>;
};

/**
 * Dialog for linking a hardware type to a cross-lab shared physical hardware pool
 * so overlapping sessions in two courses never double-book the same physical robots/kits.
 */
export function SharedHardwarePoolModal({
  groupId,
  groupName,
  ownUnits,
  activePool,
  partnerChoices,
  linkAction,
  updateAction,
  unlinkAction,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [selectedPartner, setSelectedPartner] = useState(partnerChoices[0]?.groupId ?? "");
  const [poolName, setPoolName] = useState(activePool?.name ?? groupName);
  const [totalUnits, setTotalUnits] = useState(String(activePool?.totalUnits ?? Math.max(1, ownUnits)));

  const open = () => {
    setSelectedPartner(partnerChoices[0]?.groupId ?? "");
    setPoolName(activePool?.name ?? groupName);
    setTotalUnits(String(activePool?.totalUnits ?? Math.max(1, ownUnits)));
    ref.current?.showModal();
  };

  const runAndClose = (fn: (fd: FormData) => Promise<void>) => async (fd: FormData) => {
    try {
      await fn(fd);
    } finally {
      ref.current?.close();
    }
  };

  const field = "field !min-h-10 !py-1.5 text-sm";

  return (
    <>
      <button type="button" onClick={open} className="btn-secondary btn-sm">
        {activePool ? `Shared pool (${activePool.totalUnits})` : "Share hardware"}
      </button>

      <dialog
        ref={ref}
        aria-labelledby={`${uid}-title`}
        onClick={(e) => {
          if (e.target === ref.current) ref.current?.close();
        }}
        className="m-auto max-h-[94dvh] w-[min(92vw,32rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-[2px]"
      >
        <div className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={`${uid}-title`} className="text-lg font-bold">
                {activePool ? "Shared physical hardware pool" : `Share ${groupName} across labs`}
              </h2>
              <p className="muted mt-0.5 text-xs">
                Prevent double-booking when two courses use the same physical units during overlapping sessions.
              </p>
            </div>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label="Close"
              className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8"
            >
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            {activePool ? (
              <>
                <div className="rounded-lg border border-accent/35 bg-accent-soft/50 px-3.5 py-2.5 text-xs">
                  <p className="font-semibold text-fg">
                    Linked pool: {activePool.name} ({activePool.totalUnits} physical{" "}
                    {activePool.totalUnits === 1 ? "unit" : "units"})
                  </p>
                  <p className="muted mt-1">
                    Shared with: {activePool.peers.length > 0 ? activePool.peers.join(", ") : "no other labs"}
                  </p>
                </div>

                <form id={`${uid}-update`} action={runAndClose(updateAction)} className="flex flex-col gap-3">
                  <input type="hidden" name="poolId" value={activePool.id} />
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-pool-name`}>Pool name</label>
                    <input
                      id={`${uid}-pool-name`}
                      name="pool_name"
                      required
                      maxLength={80}
                      value={poolName}
                      onChange={(e) => setPoolName(e.target.value)}
                      className={field}
                    />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`${uid}-pool-units`}>Total physical units shared across labs</label>
                    <input
                      id={`${uid}-pool-units`}
                      name="total_units"
                      type="number"
                      min={1}
                      max={200}
                      required
                      value={totalUnits}
                      onChange={(e) => setTotalUnits(e.target.value)}
                      className={`${field} !w-28 tabular-nums`}
                    />
                    <p className="muted mt-1 text-xs">
                      Combined active bookings at any overlapping time across all linked labs cannot exceed this number.
                    </p>
                  </div>
                </form>

                {partnerChoices.length > 0 && (
                  <form action={runAndClose(linkAction)} className="flex flex-col gap-2.5 border-t border-line pt-3.5">
                    <input type="hidden" name="groupId" value={groupId} />
                    <input type="hidden" name="total_units" value={totalUnits} />
                    <input type="hidden" name="pool_name" value={poolName} />
                    <label className="label text-xs" htmlFor={`${uid}-add-partner`}>Also link another lab&apos;s hardware to this pool</label>
                    <div className="flex flex-wrap gap-2">
                      <select
                        id={`${uid}-add-partner`}
                        name="partnerGroupId"
                        value={selectedPartner}
                        onChange={(e) => setSelectedPartner(e.target.value)}
                        className={`${field} min-w-0 flex-1`}
                      >
                        {partnerChoices.map((c) => (
                          <option key={c.groupId} value={c.groupId}>
                            {c.labLabel} — {c.groupName} ({c.units} {c.units === 1 ? "unit" : "units"})
                          </option>
                        ))}
                      </select>
                      <SubmitButton className="btn-secondary btn-sm shrink-0" pendingLabel="Linking…">
                        Link
                      </SubmitButton>
                    </div>
                  </form>
                )}
              </>
            ) : partnerChoices.length === 0 ? (
              <p className="muted text-sm">
                No hardware types found in other labs you administer yet. Add hardware in your other lab first, then link them here.
              </p>
            ) : (
              <form id={`${uid}-link`} action={runAndClose(linkAction)} className="flex flex-col gap-3.5">
                <input type="hidden" name="groupId" value={groupId} />
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-partner`}>Partner lab hardware sharing the same physical units</label>
                  <select
                    id={`${uid}-partner`}
                    name="partnerGroupId"
                    required
                    value={selectedPartner}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedPartner(nextId);
                      const chosen = partnerChoices.find((c) => c.groupId === nextId);
                      if (chosen) {
                        setTotalUnits(String(Math.max(1, Math.min(ownUnits || chosen.units, chosen.units || ownUnits))));
                      }
                    }}
                    className={field}
                  >
                    {partnerChoices.map((c) => (
                      <option key={c.groupId} value={c.groupId}>
                        {c.labLabel} — {c.groupName} ({c.units} {c.units === 1 ? "unit" : "units"})
                        {c.poolName ? ` · in pool "${c.poolName}"` : ""}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-new-name`}>Pool name</label>
                  <input
                    id={`${uid}-new-name`}
                    name="pool_name"
                    required
                    maxLength={80}
                    value={poolName}
                    onChange={(e) => setPoolName(e.target.value)}
                    className={field}
                  />
                </div>
                <div>
                  <label className="label text-xs" htmlFor={`${uid}-new-units`}>Total physical units available across both labs</label>
                  <input
                    id={`${uid}-new-units`}
                    name="total_units"
                    type="number"
                    min={1}
                    max={200}
                    required
                    value={totalUnits}
                    onChange={(e) => setTotalUnits(e.target.value)}
                    className={`${field} !w-28 tabular-nums`}
                  />
                  <p className="muted mt-1 text-xs">
                    For example, enter <b>6</b> if both courses share the same 6 physical robots. Overlapping bookings across both labs will be capped at 6 in total.
                  </p>
                </div>
              </form>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            {activePool && (
              <form action={runAndClose(unlinkAction)}>
                <input type="hidden" name="groupId" value={groupId} />
                <SubmitButton className="btn-danger btn-sm" pendingLabel="Unlinking…">
                  Unlink this lab
                </SubmitButton>
              </form>
            )}
            <div className="ml-auto flex items-center gap-2">
              <button type="button" className="btn-secondary btn-sm" onClick={() => ref.current?.close()}>
                Close
              </button>
              {activePool ? (
                <SubmitButton form={`${uid}-update`} className="btn btn-sm" pendingLabel="Saving…">
                  Save pool
                </SubmitButton>
              ) : partnerChoices.length > 0 ? (
                <SubmitButton form={`${uid}-link`} className="btn btn-sm" pendingLabel="Linking…">
                  Link shared pool
                </SubmitButton>
              ) : null}
            </div>
          </div>
        </div>
      </dialog>
    </>
  );
}
