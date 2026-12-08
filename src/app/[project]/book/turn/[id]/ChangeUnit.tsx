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
  return (
    <form action={action} className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <input type="hidden" name="bookingId" value={bookingId} />
      <input type="hidden" name="return" value={returnTo} />
      <div className="min-w-0 flex-1 sm:max-w-sm">
        <label className="label text-xs" htmlFor="change-unit">Specific unit</label>
        <select id="change-unit" name="kitId" defaultValue={currentKitId} className="field text-sm">
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.label}{unit.note ? ` — ${unit.note}` : ""}
            </option>
          ))}
        </select>
        <p className="muted mt-1 text-xs">Currently assigned: {currentLabel}. Only unused units are offered.</p>
      </div>
      <SubmitButton className="btn-secondary btn-sm" pendingLabel="Updating…">Change unit</SubmitButton>
    </form>
  );
}
