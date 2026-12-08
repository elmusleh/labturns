"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

type Unit = { id: string; label: string; note: string | null };

export function ChangeUnit({
  bookingId,
  currentKitId,
  currentLabel,
  units,
  returnTo,
  action,
}: {
  bookingId: string;
  currentKitId: string;
  currentLabel: string;
  units: Unit[];
  returnTo: string;
  action: (formData: FormData) => Promise<void>;
}) {
  const [kitId, setKitId] = useState(currentKitId);
  const changed = kitId !== currentKitId;
  const selectedUnit = units.find((unit) => unit.id === kitId);

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="bookingId" value={bookingId} />
      <input type="hidden" name="return" value={returnTo} />
      <div>
        <p className="text-sm"><span className="muted">Currently: </span><b>{currentLabel}</b></p>
        <label className="label" htmlFor="change-unit">Specific unit</label>
        <select id="change-unit" name="kitId" className="field w-64" value={kitId} onChange={(event) => setKitId(event.target.value)}>
          <option value="">Any available unit</option>
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.label}{unit.note ? ` — ${unit.note}` : ""}
            </option>
          ))}
        </select>
      </div>
      {changed && (
        <>
          <p className="rounded-md bg-accent-soft px-3 py-2 text-sm">
            {selectedUnit
              ? <>Your group stays at the same time and group, switching to <b>{selectedUnit.label}</b>.</>
              : <>Your group stays at the same time and group. Any available unit will be assigned automatically.</>}
          </p>
          <div>
            <SubmitButton className="btn-secondary" pendingLabel="Saving…">Save unit</SubmitButton>
          </div>
        </>
      )}
    </form>
  );
}
