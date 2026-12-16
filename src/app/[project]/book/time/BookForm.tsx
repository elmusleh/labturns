"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { fragmentedSeatsInfo, groupBlocker, pickDefaultGroup, type Group, type HardwareAtTime } from "@/lib/schedule";
import { bookGroup, moveBooking } from "../actions";

export { groupBlocker };

function Boxes({ total, taken }: { total: number; taken: number }) {
  return (
    <span aria-hidden="true" className="flex flex-wrap gap-[3px]">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className="inline-block h-3 w-3 rounded-sm border-[1.5px]"
          style={{ borderColor: i < taken ? "var(--accent)" : "var(--line-strong)", background: i < taken ? "var(--accent)" : "var(--seat-empty)" }} />
      ))}
    </span>
  );
}

function formatLetterList(letters: string[]): string {
  if (letters.length <= 1) return letters[0] ?? "";
  if (letters.length === 2) return `${letters[0]} and ${letters[1]}`;
  return `${letters.slice(0, -1).join(", ")}, and ${letters[letters.length - 1]}`;
}

type Props = {
  sessionId: string;
  at: string;
  hardware: HardwareAtTime[];
  groups: Group[];
  preselect?: string;
  preselectHw?: string;
  preselectSeats?: number;
  /** Optional unit specs per hardware group (only for groups with allow_unit_choice enabled). */
  unitSpecsByGroup?: Record<string, { id: string; label: string; note: string | null }[]>;
  /** Optional emails of teammates from the student's most recent team booking in this lab. */
  recentTeammates?: string[];
  /** Optional per-hardware upcoming booking cap and the student's current count per hardware group. */
  maxPerHardware?: number | null;
  bookedCountByHardware?: Record<string, number>;
  ret: string;
  /** When moving an existing booking: its id and how many people it is for. */
  move?: { id: string; seats: number; hardwareId: string };
};

/**
 * 1. Hardware. 2. How many people (only for multi-seat open benches). 3. Group (smart best-fit default).
 * For `team_unit` hardware, includes an optional teammate email list (with 1-click reuse from last booking).
 */
export function BookForm({
  sessionId,
  at,
  hardware,
  groups,
  preselect,
  preselectHw,
  preselectSeats,
  unitSpecsByGroup = {},
  recentTeammates = [],
  maxPerHardware = null,
  bookedCountByHardware = {},
  ret,
  move,
}: Props) {
  const pre = groups.find((g) => g.letter === preselect);
  const validPreHw = preselectHw && hardware.some((h) => h.groupId === preselectHw && h.units > 0) ? preselectHw : undefined;
  // Largest group at this time (before hardware is chosen); afterwards the chosen hardware's own size.
  const anyGroupCap = Math.max(1, ...hardware.filter((h) => h.units > 0).map((h) => h.seats), ...groups.map((g) => g.total));
  const initialSeats = move?.seats ?? (preselectSeats ? Math.min(Math.max(preselectSeats, 1), anyGroupCap) : 1);
  const [hwId, setHwId] = useState(pre?.hardwareId ?? move?.hardwareId ?? validPreHw ?? "");
  const [seats, setSeats] = useState(initialSeats);
  const [picked, setPicked] = useState(preselect ?? "");
  const [kitId, setKitId] = useState("");
  const [teammatesText, setTeammatesText] = useState("");

  const hw = hardware.find((h) => h.groupId === hwId);
  const maxGroupCap = hw ? hw.seats : anyGroupCap;
  const isTeamUnit = hw?.bookingMode === "team_unit";
  const showSeatPicker = !move && maxGroupCap > 1;
  const need = move?.seats ?? (showSeatPicker ? seats : 1);
  const group = hw
    ? kitId
      ? (picked
          ? groups.find((candidate) => candidate.letter === picked && !candidate.turnId && !groupBlocker(candidate, hw, need))
          : undefined) ?? groups.find((candidate) => !candidate.turnId && !groupBlocker(candidate, hw, need))
      : pickDefaultGroup(groups, hw, need, picked)
    : undefined;
  const fragmented = hw && !group ? fragmentedSeatsInfo(groups, hw, need) : null;
  const totalHwFree = hw
    ? groups.reduce((n, g) => n + (g.turnId && g.hardwareId === hw.groupId ? g.free : 0), 0) + hw.unitsFree * maxGroupCap
    : 0;

  const pickGroupStep = showSeatPicker ? 3 : 2;
  const maxExtraTeammates = Math.max(1, (hw?.maxTeamSize ?? 5) - 1);
  const hwCount = hw ? (bookedCountByHardware[hw.groupId] ?? 0) : 0;
  const hwAtLimit = Boolean(hw && maxPerHardware && hwCount >= maxPerHardware);

  return (
    <form action={move ? moveBooking : bookGroup} className="card flex flex-col gap-6">
      <input type="hidden" name="return" value={ret} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="at" value={at} />
      <input type="hidden" name="hardwareId" value={hwId} />
      <input type="hidden" name="kitId" value={kitId} />
      <input type="hidden" name="letter" value={group?.letter ?? ""} />
      {move && <input type="hidden" name="moveId" value={move.id} />}
      {(move || !showSeatPicker) && <input type="hidden" name="seats" value={need} />}

      <div>
        <label className="label" htmlFor="hardware">1. Which hardware will you use?</label>
        {hardware.some((h) => h.units > 0 && h.labs) && (
          <p className="muted mb-2 text-xs">
            {hardware
              .filter((h) => h.units > 0 && h.labs)
              .map((h) => `${h.name}: ${h.labs}`)
              .join(" · ")}
          </p>
        )}
        <select
          id="hardware"
          className="field"
          value={hwId}
          required
          onChange={(e) => {
            setHwId(e.target.value);
            setPicked("");
            setKitId("");
            const size = hardware.find((h) => h.groupId === e.target.value)?.seats;
            if (size && seats > size) setSeats(size);
          }}
        >
          <option value="" disabled>Choose hardware…</option>
          {hardware.filter((h) => h.units > 0).map((h) => {
            const cnt = bookedCountByHardware[h.groupId] ?? 0;
            const atCap = Boolean(maxPerHardware && cnt >= maxPerHardware);
            const label = h.labs ? `${h.name} (${h.labs})` : h.name;
            return (
              <option key={h.groupId} value={h.groupId}>
                {atCap ? `${label} — limit reached (${cnt}/${maxPerHardware})` : label}
              </option>
            );
          })}
        </select>
        {hwAtLimit && hw && maxPerHardware && (
          <p role="status" className="mt-2 rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
            You already have <b>{hwCount}</b> of <b>{maxPerHardware}</b> upcoming {maxPerHardware === 1 ? "booking" : "bookings"} on{" "}
            <b>{hw.name}</b>. Pick different hardware, or wait until your current visit finishes (or free it in My bookings).
          </p>
        )}
        {!move && hw && unitSpecsByGroup[hw.groupId] && (
          <div className="mt-3">
            <label className="label text-xs" htmlFor="specific-unit">Specific unit <span className="muted font-normal">(optional)</span></label>
            <select
              id="specific-unit"
              className="field mt-1.5 text-sm"
              value={kitId}
              onChange={(e) => setKitId(e.target.value)}
            >
              <option value="">Any available unit — assign automatically</option>
              {unitSpecsByGroup[hw.groupId]!.map((unit) => (
                <option key={unit.id} value={unit.id}>{unit.label}{unit.note ? ` — ${unit.note}` : ""}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {showSeatPicker && (
        <div className={hw ? "" : "opacity-60"}>
          <label className="label" htmlFor="seats">2. How many people are you booking for?</label>
          <select
            id="seats"
            name="seats"
            value={seats}
            disabled={!hw}
            onChange={(e) => {
              setSeats(Number(e.target.value));
              setPicked("");
            }}
            className="field"
          >
            {Array.from({ length: maxGroupCap }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{n === 1 ? "1 — just me" : `${n} — me and ${n - 1} teammate${n > 2 ? "s" : ""}`}</option>
            ))}
          </select>
          <p className="muted mt-1 text-xs">
            Bookings for 1–2 people default to joining an existing group so empty benches stay free for full teams — you can still pick any open letter below.
          </p>
        </div>
      )}

      <fieldset disabled={!hw} className={hw ? "" : "opacity-60"}>
        <legend className="label">{pickGroupStep}. Pick a group</legend>
        {!hw ? (
          <p className="muted text-sm">Choose your hardware first. Then you see which groups can take it.</p>
        ) : (
          <>
            <p className="muted mb-2 text-sm">
              {kitId
                ? `Choose an empty group for this specific ${hw.short}. Existing groups already have their own unit.`
                : isTeamUnit
                  ? `Each letter reserves one ${hw.short} exclusively for your team (up to ${hw.maxTeamSize ?? 5} people). Pick an empty group.`
                  : maxGroupCap === 1
                    ? `Each letter reserves one ${hw.short} for this turn. Pick an empty group.`
                    : `Each letter is one ${hw.short} for up to ${maxGroupCap} people. Join one that already uses the ${hw.short} or start an empty one.`}
            </p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {groups.map((g) => {
                const blocker = groupBlocker(g, hw, need);
                const effectiveBlocker = blocker ?? (kitId && g.turnId ? "different unit" : null);
                const selected = group?.letter === g.letter;
                return (
                  <label key={g.letter}
                    className={`flex flex-col gap-1 rounded-lg border-2 p-2 transition-all duration-150 ease-out ${effectiveBlocker ? "border-dashed border-line-strong/75 bg-surface-muted" : selected ? "border-accent bg-accent-soft shadow-[var(--shadow-sm)] ring-1 ring-accent/25" : "cursor-pointer border-line-strong bg-surface shadow-[var(--shadow-xs)] hover:-translate-y-0.5 hover:border-accent hover:shadow-[var(--shadow-sm)]"}`}>
                    <span className="flex items-center justify-between gap-1">
                      <span className="flex items-center gap-1.5">
                        <input
                          type="radio"
                          name="group-choice"
                          checked={selected}
                          disabled={Boolean(effectiveBlocker)}
                          onChange={() => {
                            setPicked(g.letter);
                            if (g.turnId) setKitId("");
                          }}
                        />
                        <span className="font-display text-xl font-extrabold leading-none">{g.letter}</span>
                      </span>
                      {g.short && <span className="muted text-[11px]">{g.short}</span>}
                    </span>
                    <Boxes total={g.total} taken={g.taken} />
                    <span className={`inline-flex items-center gap-1.5 text-xs ${effectiveBlocker ? "muted" : "font-semibold text-fg"}`}>
                      {!effectiveBlocker && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-good-dot" />}
                      {effectiveBlocker ?? (g.total === 1 ? "free" : `${g.free} free`)}
                    </span>
                  </label>
                );
              })}
            </div>
            {group && (
              <p className="muted mt-2 text-xs">
                {isTeamUnit
                  ? `Group ${group.letter} reserves one ${hw.short} exclusively for your team. Add teammates below or share a team link after booking so nobody double-books.`
                  : maxGroupCap === 1
                    ? `Group ${group.letter} reserves one ${hw.short} for this turn.`
                    : `Group ${group.letter} has ${group.free} free ${group.free === 1 ? "place" : "places"}${group.taken > 0 ? ` (${group.taken} already booked)` : " (empty bench)"}. Teammates can also book group ${group.letter} themselves; it is full at ${group.turnId ? group.total : hw.seats}.`}
              </p>
            )}
            {!group && fragmented && (
              <div className="mt-3 rounded-lg border border-warn/50 bg-warn-bg px-4 py-3 text-sm text-fg">
                <p className="font-semibold text-warn">
                  No single group has {need} free seats right now — but {fragmented.totalFree} seats are free across Groups {formatLetterList(fragmented.letters)}.
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-fg/90">
                  <li>
                    <b>Swap in the room:</b> you can book across two groups and ask a classmate to switch benches in person — bookings are just to avoid hardware clashes, not rigid seats.
                  </li>
                  <li>
                    <b>Ask the coordinator:</b> staff can also move a booking between groups in the app to free up one bench.
                  </li>
                  <li>
                    <b>Or pick another time</b> on the schedule if you prefer an empty bench.
                  </li>
                </ul>
              </div>
            )}
            {!group && !fragmented && (
              <p className="mt-2 text-sm text-warn">
                {totalHwFree > 0 && need > 1
                  ? `Only ${totalHwFree} ${totalHwFree === 1 ? "place is" : "places are"} free on the ${hw.name.toLowerCase()} at this time. Choose fewer people or try another time.`
                  : `All ${hw.name.toLowerCase()} groups are taken at this time. Try another time.`}
              </p>
            )}
          </>
        )}
      </fieldset>

      {!move && isTeamUnit && (
        <div className="flex flex-col gap-2 border-t border-line pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label className="label" htmlFor="teammates">
              {pickGroupStep + 1}. Teammates <span className="muted font-normal">(optional, up to {maxExtraTeammates})</span>
            </label>
            {recentTeammates.length > 0 && (
              <button
                type="button"
                onClick={() => setTeammatesText(recentTeammates.slice(0, maxExtraTeammates).join("\n"))}
                className="link inline-flex min-h-10 cursor-pointer items-center text-xs font-semibold sm:min-h-0"
              >
                Use teammates from last booking ({Math.min(recentTeammates.length, maxExtraTeammates)})
              </button>
            )}
          </div>
          <textarea
            id="teammates"
            name="teammates"
            rows={2}
            value={teammatesText}
            onChange={(e) => setTeammatesText(e.target.value)}
            placeholder="teammate1@uni.edu, teammate2@uni.edu (one per line or comma-separated)"
            className="field !min-h-[4.25rem] !py-2 text-sm"
          />
          <p className="muted text-xs">
            Listed teammates see this booking in <b>My bookings</b>, receive reminders, and won&apos;t accidentally book a second slot. You can also add teammates or share a join link afterwards.
          </p>
        </div>
      )}

      {hwAtLimit ? (
        <p className="muted text-sm">Pick a different hardware type above to book this slot.</p>
      ) : group && hw ? (
        <SubmitButton pendingLabel={move ? "Moving…" : "Booking…"}>
          {move
            ? `Move my booking to group ${group.letter}`
            : isTeamUnit
              ? `Book group ${group.letter} for my team · ${hw.name.toLowerCase()}`
              : `Book group ${group.letter} · ${hw.name.toLowerCase()}`}
        </SubmitButton>
      ) : (
        <p className="muted text-sm">{hw ? (showSeatPicker ? "Adjust the number of people above or pick another time." : "All units are taken at this time — pick another time.") : "Choose your hardware to continue."}</p>
      )}
    </form>
  );
}
