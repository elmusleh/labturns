"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import type { Group, HardwareAtTime } from "@/lib/schedule";
import { moveBooking } from "../../actions";
import { groupBlocker } from "../../time/BookForm";

type Props = {
  /** The project base path, e.g. "/mro-m-1-f26". */
  base: string;
  bookingId: string;
  /** The booking's current turn, for coming back here after an error. */
  turnId: string;
  seats: number;
  sessionId: string;
  at: string;
  currentHardwareId: string;
  currentLetter: string | null;
  /** This time as if the booking were already freed (what a move does first). */
  hardware: HardwareAtTime[];
  groups: Group[];
};

/** Where a booking would go with another hardware at the same time: own letter first, then an empty group, then an open one. */
function target(groups: Group[], hw: HardwareAtTime, seats: number, ownLetter: string | null): Group | undefined {
  const ok = (g: Group) => !groupBlocker(g, hw, seats);
  return groups.find((g) => g.letter === ownLetter && ok(g)) ?? groups.find((g) => !g.turnId && ok(g)) ?? groups.find(ok);
}

/**
 * Switch hardware at the same time. Tells the student exactly what will happen
 * (stay in the same group, move to another group, or not possible) before saving.
 */
export function ChangeHardware({ base, bookingId, turnId, seats, sessionId, at, currentHardwareId, currentLetter, hardware, groups }: Props) {
  const others = hardware.filter((h) => h.groupId !== currentHardwareId && h.units > 0);
  const [hwId, setHwId] = useState("");
  const hw = others.find((h) => h.groupId === hwId);
  const dest = hw ? target(groups, hw, seats, currentLetter) : undefined;
  const othersStay = Boolean(groups.find((g) => g.letter === currentLetter)?.turnId);

  if (others.length === 0) return <p className="muted text-sm">There is no other hardware at this time.</p>;

  return (
    <form action={moveBooking} className="flex flex-col gap-3">
      <input type="hidden" name="moveId" value={bookingId} />
      <input type="hidden" name="seats" value={seats} />
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="at" value={at} />
      <input type="hidden" name="hardwareId" value={hwId} />
      <input type="hidden" name="letter" value={dest?.letter ?? ""} />
      <input type="hidden" name="return" value={`${base}/book/turn/${turnId}`} />
      <div>
        <label className="label" htmlFor="new-hardware">Switch to</label>
        <select id="new-hardware" className="field w-64" value={hwId} onChange={(e) => setHwId(e.target.value)}>
          <option value="" disabled>Choose hardware…</option>
          {others.map((h) => <option key={h.groupId} value={h.groupId}>{h.name}</option>)}
        </select>
      </div>
      {hw && (
        dest ? (
          <p className="rounded-md bg-accent-soft px-3 py-2 text-sm">
            {dest.letter === currentLetter
              ? <>You stay in <b>group {dest.letter}</b>, which switches to the {hw.short}.</>
              : <>You move to <b>group {dest.letter}</b> ({dest.turnId ? `${dest.short}, ${dest.taken} already in it` : "empty"}). {othersStay ? `Group ${currentLetter} keeps its hardware for the others in it.` : ""}</>}
          </p>
        ) : (
          <p className="rounded-md border border-warn bg-warn-bg px-3 py-2 text-sm text-warn">
            No {hw.short} has room for {seats === 1 ? "you" : `${seats} people`} at this time. Use <b>Pick new time or group</b> to pick another time.
          </p>
        )
      )}
      {dest && hw && (
        <div>
          <SubmitButton className="btn-secondary" pendingLabel="Switching…">Switch to the {hw.short}</SubmitButton>
        </div>
      )}
    </form>
  );
}
