"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import {
  demoAddHardwareGroup,
  demoAddSession,
  demoCancelBooking,
  demoSetUnitCount,
  demoToggleKitAvailable,
  demoToggleSessionCancelled,
  demoUpdateSettings,
  findDemoSlotWindow,
  type DemoActionResult,
  type DemoState,
} from "@/lib/demo-sandbox";
import { splitGroupName } from "@/lib/schedule";
import { addDays, berlinDay, formatRange, formatShortDay } from "@/lib/time";

export type AdminTab = "overview" | "hardware" | "sessions" | "settings";

type Props = {
  state: DemoState;
  tab: AdminTab;
  onTabChange: (tab: AdminTab) => void;
  onApply: (result: DemoActionResult<unknown>) => void;
  onDeleteDemo: () => void;
};

export function DemoAdminPanel({ state, tab, onTabChange, onApply, onDeleteDemo }: Props) {
  const [unitDrafts, setUnitDrafts] = useState<Record<string, string>>({});
  const [newHwName, setNewHwName] = useState("");
  const [newHwLabs, setNewHwLabs] = useState("");
  const [newHwUnits, setNewHwUnits] = useState("1");
  const [newHwNote, setNewHwNote] = useState("");

  const [sessDay, setSessDay] = useState(() => addDays(berlinDay(new Date()), 12));
  const [sessStart, setSessStart] = useState("10:00");
  const [sessEnd, setSessEnd] = useState("12:00");
  const [sessKind, setSessKind] = useState("optional");
  const [sessRoom, setSessRoom] = useState("Lab B2.14");
  const [sessTitle, setSessTitle] = useState("");
  const [sessContact, setSessContact] = useState("Supervisor · supervisor@example.edu");
  const [sessNote, setSessNote] = useState("");
  const [sessMaxPeople, setSessMaxPeople] = useState("");
  const [sessTurnMinutes, setSessTurnMinutes] = useState(String(state.settings.turnMinutes));

  const [courseName, setCourseName] = useState(state.settings.courseName);
  const [status, setStatus] = useState<"open" | "closed">(state.settings.status);
  const [seatsPerTurn, setSeatsPerTurn] = useState(String(state.settings.seatsPerTurn));
  const [maxBookings, setMaxBookings] = useState(state.settings.maxUpcomingBookings ? String(state.settings.maxUpcomingBookings) : "");
  const [windowDays, setWindowDays] = useState(state.settings.bookingWindowDays ? String(state.settings.bookingWindowDays) : "");
  const [allowedDomains, setAllowedDomains] = useState(state.settings.allowedDomains);
  const [waitlistEnabled, setWaitlistEnabled] = useState(state.settings.waitlistEnabled);
  const [deleteAfter, setDeleteAfter] = useState(state.settings.deleteAfter);

  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [confirmText, setConfirmText] = useState("");

  const totalUnits = state.hardware.reduce((n, h) => n + h.kits.filter((k) => k.available).length, 0);
  const activeSessions = state.sessions.filter((s) => !s.cancelled).length;
  const totalSeatsBooked = state.bookings.reduce((n, b) => n + b.seats, 0);

  const hwNameById = new Map(state.hardware.map((h) => [h.id, splitGroupName(h.name).name]));
  const kitLabelById = new Map(state.hardware.flatMap((h) => h.kits.map((k) => [k.id, k.label] as const)));

  const tabClass = (active: boolean) =>
    `min-h-10 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${
      active ? "bg-accent text-accent-fg" : "text-fg hover:bg-surface-muted"
    }`;

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Demo admin sections" className="no-print flex flex-wrap gap-1.5 border-b border-line pb-3">
        <button type="button" className={tabClass(tab === "overview")} onClick={() => onTabChange("overview")}>
          Overview &amp; bookings ({state.bookings.length})
        </button>
        <button type="button" className={tabClass(tab === "hardware")} onClick={() => onTabChange("hardware")}>
          Hardware ({totalUnits})
        </button>
        <button type="button" className={tabClass(tab === "sessions")} onClick={() => onTabChange("sessions")}>
          Sessions ({activeSessions})
        </button>
        <button type="button" className={tabClass(tab === "settings")} onClick={() => onTabChange("settings")}>
          Settings &amp; danger zone
        </button>
      </nav>

      {tab === "overview" && (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="card !p-4">
              <p className="muted text-xs">Units in service</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums">{totalUnits}</p>
            </div>
            <div className="card !p-4">
              <p className="muted text-xs">Active sessions</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums">{activeSessions}</p>
            </div>
            <div className="card !p-4">
              <p className="muted text-xs">Booked seats</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums">{totalSeatsBooked}</p>
            </div>
            <div className="card !p-4">
              <p className="muted text-xs">Waitlist entries</p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums">{state.waitlist.length}</p>
            </div>
          </div>

          <section className="card flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">All demo bookings</h2>
                <p className="muted text-xs">
                  In production, student emails stay private to admins only and export to formatted Excel (<code>.xlsx</code>) or printable door sheets.
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm no-print shrink-0"
                onClick={() => window.print()}
              >
                <Icon name="print" />
                Print Plan-B sheet
              </button>
            </div>

            {state.bookings.length === 0 ? (
              <p className="muted text-sm">No bookings yet. Switch to User view to book a turn.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs text-muted">
                      <th className="py-2 pr-3 font-semibold">When</th>
                      <th className="py-2 pr-3 font-semibold">Group</th>
                      <th className="py-2 pr-3 font-semibold">Hardware</th>
                      <th className="py-2 pr-3 font-semibold">Seats</th>
                      <th className="py-2 pr-3 font-semibold">User</th>
                      <th className="no-print py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {state.bookings
                      .slice()
                      .sort((a, b) => a.slotAt.localeCompare(b.slotAt) || a.letter.localeCompare(b.letter))
                      .map((b) => {
                        const win = findDemoSlotWindow(state, b.sessionId, b.slotAt);
                        return (
                          <tr key={b.id}>
                            <td className="py-2.5 pr-3 whitespace-nowrap tabular-nums">
                              {win ? `${formatShortDay(win.startsAt)} · ${formatRange(win.startsAt, win.endsAt)}` : b.slotAt}
                            </td>
                            <td className="py-2.5 pr-3 font-bold">Group {b.letter}</td>
                            <td className="py-2.5 pr-3">
                              {hwNameById.get(b.hardwareId) ?? b.hardwareId}
                              <span className="muted text-xs"> ({kitLabelById.get(b.kitId) ?? b.kitId})</span>
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums">{b.seats}</td>
                            <td className="py-2.5 pr-3 font-mono text-xs">
                              {b.ownerLabel}
                              {b.owner === "me" && (
                                <span className="ml-1.5 rounded bg-accent-soft px-1.5 py-0.5 font-sans text-[10px] font-semibold text-accent">
                                  you
                                </span>
                              )}
                            </td>
                            <td className="no-print py-2.5 text-right">
                              <button
                                type="button"
                                className="btn-secondary btn-sm !min-h-8 text-xs text-bad"
                                onClick={() => onApply(demoCancelBooking(state, b.id))}
                              >
                                Cancel
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "hardware" && (
        <div className="flex flex-col gap-5">
          {state.hardware.map((h) => {
            const { name, labs } = splitGroupName(h.name);
            const inService = h.kits.filter((k) => k.available).length;
            const draftVal = unitDrafts[h.id] ?? String(inService);
            return (
              <section key={h.id} className="card flex flex-col gap-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h2 className="text-lg font-semibold">{name}</h2>
                    {labs && <span className="rounded bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">{labs}</span>}
                  </div>
                  <span className="muted text-sm">{inService} {inService === 1 ? "unit" : "units"} in service</span>
                </div>

                <form
                  className="flex flex-wrap items-end gap-3 rounded-lg bg-accent-soft p-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    onApply(demoSetUnitCount(state, h.id, Number(draftVal)));
                    setUnitDrafts((prev) => {
                      const next = { ...prev };
                      delete next[h.id];
                      return next;
                    });
                  }}
                >
                  <div>
                    <label className="label text-xs" htmlFor={`demo-count-${h.id}`}>Units in service</label>
                    <input
                      id={`demo-count-${h.id}`}
                      type="number"
                      min={0}
                      max={20}
                      value={draftVal}
                      onChange={(e) => setUnitDrafts((prev) => ({ ...prev, [h.id]: e.target.value }))}
                      className="field !min-h-9 w-24 !py-1 text-sm"
                    />
                  </div>
                  <button type="submit" className="btn btn-sm">Save count</button>
                  <p className="muted text-xs">Lowering parks idle units without cancelling existing bookings.</p>
                </form>

                <ul className="flex flex-col gap-2 text-sm">
                  {h.kits.map((k) => {
                    const activeOnKit = state.bookings.filter((b) => b.kitId === k.id).length;
                    return (
                      <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/70 px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{k.label}</span>
                          <span className={`rounded px-2 py-0.5 text-xs font-semibold ${k.available ? "bg-good-bg text-good" : "bg-bad-bg text-bad"}`}>
                            {k.available ? "In service" : "Out of service"}
                          </span>
                          {activeOnKit > 0 && (
                            <span className="muted text-xs">· {activeOnKit} booking{activeOnKit === 1 ? "" : "s"}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          className={k.available ? "btn-secondary btn-sm text-bad" : "btn-secondary btn-sm"}
                          onClick={() => onApply(demoToggleKitAvailable(state, h.id, k.id))}
                        >
                          {k.available ? "Take out of service" : "Put back in service"}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}

          <section className="card flex flex-col gap-4">
            <h2 className="text-lg font-semibold">Add hardware or visit option</h2>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                const res = demoAddHardwareGroup(state, {
                  name: newHwName,
                  labs: newHwLabs,
                  units: Number(newHwUnits),
                  note: newHwNote,
                });
                onApply(res);
                if (res.ok) {
                  setNewHwName("");
                  setNewHwLabs("");
                  setNewHwUnits("1");
                  setNewHwNote("");
                }
              }}
            >
              <div>
                <label className="label text-xs" htmlFor="demo-hw-name">Name</label>
                <input
                  id="demo-hw-name"
                  required
                  maxLength={60}
                  value={newHwName}
                  onChange={(e) => setNewHwName(e.target.value)}
                  placeholder="e.g. Oscilloscope bench"
                  className="field !min-h-9 !py-1 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor="demo-hw-labs">Used for (optional)</label>
                <input
                  id="demo-hw-labs"
                  maxLength={40}
                  value={newHwLabs}
                  onChange={(e) => setNewHwLabs(e.target.value)}
                  placeholder="e.g. Lab 6 or No hardware"
                  className="field !min-h-9 !py-1 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor="demo-hw-units">Units in service</label>
                <input
                  id="demo-hw-units"
                  type="number"
                  min={1}
                  max={20}
                  value={newHwUnits}
                  onChange={(e) => setNewHwUnits(e.target.value)}
                  className="field !min-h-9 !py-1 text-sm"
                />
              </div>
              <div>
                <label className="label text-xs" htmlFor="demo-hw-note">Optional student note</label>
                <input
                  id="demo-hw-note"
                  maxLength={200}
                  value={newHwNote}
                  onChange={(e) => setNewHwNote(e.target.value)}
                  placeholder="Optional prep tip…"
                  className="field !min-h-9 !py-1 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <button type="submit" className="btn btn-sm">Add option</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {tab === "sessions" && (
        <div className="flex flex-col gap-6">
          <section className="card flex flex-col gap-4">
            <h2 className="text-lg font-semibold">Add a session</h2>
            <form
              className="grid gap-3 sm:grid-cols-3"
              onSubmit={(e) => {
                e.preventDefault();
                const res = demoAddSession(state, {
                  day: sessDay,
                  startTime: sessStart,
                  endTime: sessEnd,
                  kind: sessKind,
                  room: sessRoom,
                  title: sessTitle,
                  contact: sessContact,
                  note: sessNote,
                  maxPeople: sessMaxPeople ? Number(sessMaxPeople) : null,
                  turnMinutes: Number(sessTurnMinutes) || 60,
                });
                onApply(res);
                if (res.ok) {
                  setSessDay(addDays(sessDay, 3));
                  setSessTitle("");
                  setSessNote("");
                }
              }}
            >
              <div>
                <label className="label text-xs" htmlFor="ds-day">Date</label>
                <input id="ds-day" type="date" required value={sessDay} onChange={(e) => setSessDay(e.target.value)} className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-start">Start</label>
                <input id="ds-start" type="time" required value={sessStart} onChange={(e) => setSessStart(e.target.value)} className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-end">End</label>
                <input id="ds-end" type="time" required value={sessEnd} onChange={(e) => setSessEnd(e.target.value)} className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-kind">Type</label>
                <select id="ds-kind" value={sessKind} onChange={(e) => setSessKind(e.target.value)} className="field !min-h-9 !py-1 text-sm">
                  <option value="official">Official session</option>
                  <option value="optional">Optional slot</option>
                </select>
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-room">Room</label>
                <input id="ds-room" value={sessRoom} onChange={(e) => setSessRoom(e.target.value)} className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-mp">Room limit (optional)</label>
                <input id="ds-mp" type="number" min={1} max={500} placeholder="no limit" value={sessMaxPeople} onChange={(e) => setSessMaxPeople(e.target.value)} className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-tm">Turn length (min)</label>
                <input id="ds-tm" type="number" min={15} max={240} step={5} value={sessTurnMinutes} onChange={(e) => setSessTurnMinutes(e.target.value)} className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-title">Title (optional)</label>
                <input id="ds-title" value={sessTitle} onChange={(e) => setSessTitle(e.target.value)} placeholder="e.g. Guided visit" className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="ds-contact">Room contact (optional)</label>
                <input id="ds-contact" value={sessContact} onChange={(e) => setSessContact(e.target.value)} className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div className="sm:col-span-2">
                <label className="label text-xs" htmlFor="ds-note">Note (optional)</label>
                <input id="ds-note" value={sessNote} onChange={(e) => setSessNote(e.target.value)} placeholder="Optional note shown on schedule…" className="field !min-h-9 !py-1 text-sm" />
              </div>
              <div className="flex items-end">
                <button type="submit" className="btn btn-sm w-full">Add session</button>
              </div>
            </form>
          </section>

          <ul className="flex flex-col gap-3">
            {state.sessions.map((s) => {
              const count = state.bookings.filter((b) => b.sessionId === s.id).length;
              return (
                <li key={s.id} className="card flex flex-wrap items-center justify-between gap-3 !p-4">
                  <div className="flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">{s.day}</span>
                      <span className="tabular-nums text-sm">{s.startTime}–{s.endTime}</span>
                      <span className={`rounded px-2 py-0.5 text-xs font-semibold ${s.kind === "official" ? "bg-accent-soft text-accent" : "bg-warn-bg text-warn"}`}>
                        {s.kind}
                      </span>
                      {s.cancelled && <span className="rounded bg-bad-bg px-2 py-0.5 text-xs font-semibold text-bad">cancelled</span>}
                    </div>
                    <p className="muted text-xs">
                      {s.room}
                      {s.maxPeople ? ` · max ${s.maxPeople} people` : ""}
                      {s.contact ? ` · ${s.contact}` : ""}
                      {` · ${count} booking${count === 1 ? "" : "s"}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={s.cancelled ? "btn-secondary btn-sm" : "btn-danger btn-sm"}
                    onClick={() => onApply(demoToggleSessionCancelled(state, s.id))}
                  >
                    {s.cancelled ? "Restore session" : "Cancel session"}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {tab === "settings" && (
        <div className="flex flex-col gap-6">
          <form
            className="card flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              onApply(
                demoUpdateSettings(state, {
                  courseName: courseName.trim() || "Robotics & Control Lab (Demo)",
                  status,
                  seatsPerTurn: Math.max(1, Math.min(20, Number(seatsPerTurn) || 5)),
                  maxUpcomingBookings: maxBookings ? Math.max(1, Math.min(50, Number(maxBookings))) : null,
                  bookingWindowDays: windowDays ? Math.max(1, Math.min(180, Number(windowDays))) : null,
                  allowedDomains: allowedDomains.trim(),
                  waitlistEnabled,
                  deleteAfter,
                }),
              );
            }}
          >
            <h2 className="text-lg font-semibold">Lab rules &amp; privacy settings</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="label text-xs" htmlFor="set-name">Lab name</label>
                <input id="set-name" value={courseName} onChange={(e) => setCourseName(e.target.value)} className="field" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="set-status">Booking status</label>
                <select id="set-status" value={status} onChange={(e) => setStatus(e.target.value as "open" | "closed")} className="field">
                  <option value="open">Live (open for booking)</option>
                  <option value="closed">Paused (read-only schedule)</option>
                </select>
              </div>
              <div>
                <label className="label text-xs" htmlFor="set-seats">Default seats per group</label>
                <input id="set-seats" type="number" min={1} max={20} value={seatsPerTurn} onChange={(e) => setSeatsPerTurn(e.target.value)} className="field" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="set-max">Max upcoming bookings per user</label>
                <input id="set-max" type="number" min={1} max={50} placeholder="no limit" value={maxBookings} onChange={(e) => setMaxBookings(e.target.value)} className="field" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="set-win">Booking window (days in advance)</label>
                <input id="set-win" type="number" min={1} max={180} placeholder="any future session" value={windowDays} onChange={(e) => setWindowDays(e.target.value)} className="field" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="set-dom">Allowed email domains (production rule)</label>
                <input id="set-dom" value={allowedDomains} onChange={(e) => setAllowedDomains(e.target.value)} placeholder="e.g. university.edu" className="field" />
              </div>
              <div>
                <label className="label text-xs" htmlFor="set-del">GDPR: Delete personal data after</label>
                <input id="set-del" type="date" value={deleteAfter} onChange={(e) => setDeleteAfter(e.target.value)} className="field" />
              </div>
            </div>
            <label className="flex min-h-10 items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={waitlistEnabled} onChange={(e) => setWaitlistEnabled(e.target.checked)} />
              Enable “Notify me” waitlist alerts when spots open
            </label>
            <div>
              <button type="submit" className="btn btn-sm">Save settings</button>
            </div>
          </form>

          <section id="danger-zone" className="card flex flex-col gap-3 border-bad/40">
            <h2 className="text-lg font-semibold text-bad">Danger zone</h2>
            <p className="muted text-sm">
              Delete this local demo lab from your browser. Nothing on the server is affected — and whenever you type{" "}
              <code className="font-mono text-fg">demo</code> on the home page again, a brand-new sandbox copy is imported automatically.
            </p>
            <div>
              <button
                type="button"
                className="btn-danger btn-sm"
                onClick={() => {
                  setConfirmText("");
                  deleteDialogRef.current?.showModal();
                }}
              >
                Delete demo lab…
              </button>
            </div>

            <dialog
              ref={deleteDialogRef}
              onClick={(e) => {
                if (e.target === deleteDialogRef.current) deleteDialogRef.current?.close();
              }}
              className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/45"
            >
              <form
                className="flex flex-col gap-4 p-5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (confirmText.trim().toLowerCase() !== "demo") return;
                  deleteDialogRef.current?.close();
                  onDeleteDemo();
                }}
              >
                <h3 className="text-lg font-semibold text-bad">Delete demo lab?</h3>
                <p className="text-sm">
                  This clears your local sandbox bookings, hardware edits, and sessions from this browser. Type{" "}
                  <code className="font-mono text-fg">demo</code> again on the home page whenever you want to start fresh.
                </p>
                <div>
                  <label className="label" htmlFor="confirm-demo-delete">
                    Type <code className="font-mono text-fg">demo</code> to confirm
                  </label>
                  <input
                    id="confirm-demo-delete"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="demo"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="field font-mono"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn-secondary btn-sm" onClick={() => deleteDialogRef.current?.close()}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={confirmText.trim().toLowerCase() !== "demo"}
                    className="btn-danger btn-sm disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Delete demo lab
                  </button>
                </div>
              </form>
            </dialog>
          </section>
        </div>
      )}
    </div>
  );
}
