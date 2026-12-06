"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { BackLink } from "@/components/BackLink";
import { Icon } from "@/components/Icon";
import { QrModal } from "@/components/QrModal";
import { ScheduleDayView } from "@/components/ScheduleDayView";
import {
  buildDemoScheduleDays,
  DEMO_STORAGE_KEY,
  deleteDemoState,
  demoBookTurn,
  demoCancelBooking,
  demoMoveBooking,
  demoSimulateTeammateClaim,
  demoToggleWaitlist,
  demoTurnId,
  demoUpdateSeats,
  findDemoSlotWindow,
  loadOrCreateDemoState,
  readDemoState,
  saveDemoState,
  subscribeDemoState,
  type DemoActionResult,
  type DemoState,
} from "@/lib/demo-sandbox";
import {
  fragmentedSeatsInfo,
  groupBlocker,
  pickDefaultGroup,
  splitGroupName,
  withoutBooking,
} from "@/lib/schedule";
import { formatDay, formatRange, formatShortDay } from "@/lib/time";
import { DemoAdminPanel, type AdminTab } from "./DemoAdminPanel";

function rawDemoSnapshot(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(DEMO_STORAGE_KEY);
  } catch {
    return null;
  }
}

function Boxes({ total, taken }: { total: number; taken: number }) {
  return (
    <span aria-hidden="true" className="flex gap-[3px]">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className="inline-block h-3 w-3 rounded-sm border-[1.5px]"
          style={{
            borderColor: i < taken ? "var(--accent)" : "var(--line-strong)",
            background: i < taken ? "var(--accent)" : "var(--seat-empty)",
          }}
        />
      ))}
    </span>
  );
}

function formatLetterList(letters: string[]): string {
  if (letters.length <= 1) return letters[0] ?? "";
  if (letters.length === 2) return `${letters[0]} and ${letters[1]}`;
  return `${letters.slice(0, -1).join(", ")}, and ${letters[letters.length - 1]}`;
}

export function DemoSandbox() {
  const router = useRouter();
  const sp = useSearchParams();
  const [nowMs] = useState(() => Date.now());
  const [flash, setFlash] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [qrSvg, setQrSvg] = useState<string>("");

  // Subscribe to browser localStorage; on first visit (when demo doesn't exist yet), import a fresh copy.
  const raw = useSyncExternalStore(subscribeDemoState, rawDemoSnapshot, () => null);
  useEffect(() => {
    if (!readDemoState()) {
      loadOrCreateDemoState();
    }
  }, []);

  const state: DemoState | null = useMemo(() => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DemoState;
      return parsed && parsed.version === 1 ? parsed : null;
    } catch {
      return null;
    }
  }, [raw]);

  const role: "user" | "admin" = sp.get("role") === "admin" ? "admin" : "user";
  const adminTab = (["overview", "hardware", "sessions", "settings"].includes(sp.get("tab") ?? "")
    ? sp.get("tab")
    : "overview") as AdminTab;
  const userTab: "schedule" | "me" = sp.get("tab") === "me" ? "me" : "schedule";
  const bookSessionId = sp.get("book");
  const bookAt = sp.get("at");
  const preselectLetter = sp.get("u") ?? undefined;
  const moveId = sp.get("move") ?? undefined;
  const manageId = sp.get("manage");

  const days = useMemo(() => (state ? buildDemoScheduleDays(state, nowMs) : []), [state, nowMs]);

  const myBookings = useMemo(
    () => (state ? state.bookings.filter((b) => b.owner === "me").sort((a, b) => a.slotAt.localeCompare(b.slotAt)) : []),
    [state],
  );

  const mineByTurn = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of myBookings) {
      map.set(demoTurnId(b.sessionId, b.slotAt, b.kitId), `/demo?manage=${encodeURIComponent(b.id)}`);
    }
    return map;
  }, [myBookings]);

  const managedBooking = useMemo(
    () => (manageId ? myBookings.find((b) => b.id === manageId) ?? null : null),
    [manageId, myBookings],
  );

  // Generate a real scannable SVG QR code whenever viewing a managed booking.
  useEffect(() => {
    if (!managedBooking) return;
    let active = true;
    const shareUrl = `${window.location.origin}/demo?book=${encodeURIComponent(managedBooking.sessionId)}&at=${encodeURIComponent(managedBooking.slotAt)}&u=${managedBooking.letter}`;
    QRCode.toString(shareUrl, {
      type: "svg",
      margin: 0,
      errorCorrectionLevel: "M",
      color: { dark: "#16212b", light: "#ffffff" },
    })
      .then((svg) => {
        if (active) setQrSvg(svg);
      })
      .catch(() => {
        if (active) setQrSvg("");
      });
    return () => {
      active = false;
    };
  }, [managedBooking]);

  const applyResult = <T,>(result: DemoActionResult<T>, onSuccess?: (data?: T) => void) => {
    if (!result.ok) {
      setFlash({ kind: "error", text: result.error });
      return;
    }
    saveDemoState(result.state);
    if (result.notice) setFlash({ kind: "ok", text: result.notice });
    onSuccess?.(result.data);
  };

  const handleDeleteDemo = () => {
    deleteDemoState();
    router.push("/?ok=demo_deleted");
  };

  if (!state) {
    return (
      <div className="card flex items-center gap-3 py-8 text-sm text-muted">
        <Icon name="clock" />
        Preparing your browser sandbox…
      </div>
    );
  }

  const s = state.settings;
  const bookingWindowUntilMs = s.bookingWindowDays ? nowMs + s.bookingWindowDays * 86_400_000 : undefined;

  // Locate slot when booking or moving
  const bookingDay = bookSessionId ? days.find((d) => d.sessionId === bookSessionId) : undefined;
  const rawBookingSlot = bookingDay && bookAt ? bookingDay.slots.find((sl) => sl.at === bookAt) : undefined;
  const movingBooking = moveId ? myBookings.find((b) => b.id === moveId) : undefined;
  const bookingSlot =
    rawBookingSlot && movingBooking
      ? withoutBooking(rawBookingSlot, demoTurnId(movingBooking.sessionId, movingBooking.slotAt, movingBooking.kitId), movingBooking.seats)
      : rawBookingSlot;

  return (
    <div className="flex flex-col gap-6">
      {/* Sandbox banner with User / Admin switcher */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/35 bg-accent-soft/55 px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
          <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-fg">
            Local demo
          </span>
          <span className="font-semibold text-fg">Saved only in this browser</span>
          <span className="muted text-xs">
            · Resumes when you reopen <code className="font-mono text-fg">demo</code>. Delete in Admin → Danger zone to start fresh.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Switch sandbox role" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
            <button
              type="button"
              onClick={() => {
                setFlash(null);
                router.push("/demo");
              }}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                role === "user" ? "bg-accent text-accent-fg" : "text-fg hover:bg-surface-muted"
              }`}
            >
              User
            </button>
            <button
              type="button"
              onClick={() => {
                setFlash(null);
                router.push("/demo?role=admin");
              }}
              className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                role === "admin" ? "bg-accent text-accent-fg" : "text-fg hover:bg-surface-muted"
              }`}
            >
              Admin
            </button>
          </div>
          <Link href="/new" className="btn-secondary btn-sm !min-h-8 text-xs">
            Create real lab
          </Link>
        </div>
      </div>

      {/* Lab header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="eyebrow">
            {s.courseCode} · {s.termLabel} · {role === "admin" ? "Admin view" : "User view"}
          </p>
          <h1 className="text-3xl font-extrabold tracking-tight">{s.courseName}</h1>
          <p className="muted max-w-2xl text-sm">{s.description}</p>
        </div>
        {role === "user" && !bookSessionId && !manageId && (
          <div className="no-print flex items-center gap-2">
            <Link
              href="/demo"
              className={userTab === "schedule" ? "btn btn-sm" : "btn-secondary btn-sm"}
            >
              Schedule
            </Link>
            <Link
              href="/demo?tab=me"
              className={userTab === "me" ? "btn btn-sm" : "btn-secondary btn-sm"}
            >
              My bookings ({myBookings.length})
            </Link>
          </div>
        )}
      </header>

      {s.status === "closed" && role === "user" && (
        <p className="rounded-lg border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-warn">
          <b>Bookings are currently paused</b> (try switching to <b>Admin → Settings</b> to re-open them).
        </p>
      )}

      {flash && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
            flash.kind === "ok"
              ? "border-good/35 bg-good-bg text-good"
              : "border-bad/35 bg-bad-bg text-bad"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="font-bold opacity-75 hover:opacity-100" aria-label="Dismiss message">
            ×
          </button>
        </div>
      )}

      {/* ADMIN MODE */}
      {role === "admin" && (
        <DemoAdminPanel
          state={state}
          tab={adminTab}
          onTabChange={(nextTab) => {
            setFlash(null);
            router.push(`/demo?role=admin&tab=${nextTab}`);
          }}
          onApply={(res) => applyResult(res)}
          onDeleteDemo={handleDeleteDemo}
        />
      )}

      {/* USER MODE: BOOK / MOVE FORM */}
      {role === "user" && bookSessionId && bookingDay && bookingSlot && (
        <DemoBookPanel
          key={`${bookSessionId}|${bookingSlot.at}|${preselectLetter ?? ""}|${moveId ?? ""}`}
          state={state}
          day={bookingDay}
          slot={bookingSlot}
          preselect={preselectLetter}
          moving={movingBooking}
          nowMs={nowMs}
          onBook={(hardwareId, letter, seats) => {
            if (movingBooking) {
              applyResult(
                demoMoveBooking(state, movingBooking.id, {
                  sessionId: bookingDay.sessionId,
                  slotAt: bookingSlot.at,
                  hardwareId,
                  letter,
                }, nowMs),
                (b) => router.push(b ? `/demo?manage=${encodeURIComponent(b.id)}` : "/demo?tab=me"),
              );
            } else {
              applyResult(
                demoBookTurn(state, {
                  sessionId: bookingDay.sessionId,
                  slotAt: bookingSlot.at,
                  hardwareId,
                  letter,
                  seats,
                }, nowMs),
                (b) => router.push(b ? `/demo?manage=${encodeURIComponent(b.id)}` : "/demo?tab=me"),
              );
            }
          }}
          onToggleWaitlist={(hardwareId) => {
            applyResult(demoToggleWaitlist(state, bookingDay.sessionId, hardwareId));
          }}
        />
      )}

      {/* USER MODE: MANAGE BOOKING */}
      {role === "user" && !bookSessionId && manageId && (
        managedBooking ? (
          <DemoManagePanel
            key={`${managedBooking.id}-${managedBooking.seats}`}
            state={state}
            booking={managedBooking}
            days={days}
            qrSvg={qrSvg}
            onResize={(seats) => applyResult(demoUpdateSeats(state, managedBooking.id, seats))}
            onSimulateClaim={() => applyResult(demoSimulateTeammateClaim(state, managedBooking.id))}
            onCancel={() =>
              applyResult(demoCancelBooking(state, managedBooking.id), () => router.push("/demo?tab=me"))
            }
          />
        ) : (
          <div className="card flex max-w-3xl flex-col gap-3">
            <h2 className="text-lg font-semibold">Booking not found</h2>
            <p className="muted text-sm">This booking may have been cancelled.</p>
            <div>
              <Link href="/demo" className="btn btn-sm">Back to schedule</Link>
            </div>
          </div>
        )
      )}

      {/* USER MODE: MY BOOKINGS */}
      {role === "user" && !bookSessionId && !manageId && userTab === "me" && (
        <div className="flex max-w-3xl flex-col gap-6">
          <section className="flex flex-col gap-3">
            <h2 className="text-xl font-bold">Your upcoming demo bookings</h2>
            {myBookings.length === 0 ? (
              <div className="card flex flex-col items-start gap-2 border-dashed">
                <p className="text-sm font-semibold">No bookings yet</p>
                <p className="muted text-sm">Pick any open time on the schedule to book solo or for a team.</p>
                <Link href="/demo" className="btn btn-sm">Browse schedule</Link>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {myBookings.map((b) => {
                  const win = findDemoSlotWindow(state, b.sessionId, b.slotAt);
                  const hw = state.hardware.find((h) => h.id === b.hardwareId);
                  const kit = hw?.kits.find((k) => k.id === b.kitId);
                  return (
                    <li key={b.id} className="card flex flex-wrap items-center justify-between gap-4 !p-4">
                      <div className="flex items-center gap-3">
                        <span className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg bg-accent text-accent-fg">
                          <span className="text-[9px] font-semibold uppercase leading-none">Group</span>
                          <span className="font-display text-xl font-extrabold leading-none">{b.letter}</span>
                        </span>
                        <div>
                          <p className="font-semibold">
                            {win ? `${formatShortDay(win.startsAt)} · ${formatRange(win.startsAt, win.endsAt)}` : b.slotAt}
                          </p>
                          <p className="muted text-xs">
                            {hw ? splitGroupName(hw.name).name : b.hardwareId}
                            {kit ? ` (${kit.label})` : ""} · {b.seats} {b.seats === 1 ? "person" : "people"}
                          </p>
                        </div>
                      </div>
                      <Link href={`/demo?manage=${encodeURIComponent(b.id)}`} className="btn-secondary btn-sm">
                        Manage
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {state.waitlist.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-lg font-bold">Waitlist alerts</h2>
              <ul className="flex flex-col gap-2">
                {state.waitlist.map((w) => {
                  const sess = state.sessions.find((x) => x.id === w.sessionId);
                  const hw = state.hardware.find((h) => h.id === w.hardwareId);
                  return (
                    <li key={`${w.sessionId}|${w.hardwareId}`} className="card flex items-center justify-between gap-3 !p-3 text-sm">
                      <span>
                        <b>{hw ? splitGroupName(hw.name).name : w.hardwareId}</b>
                        {sess ? ` · ${sess.day} (${sess.startTime}–${sess.endTime})` : ""}
                      </span>
                      <button
                        type="button"
                        className="btn-secondary btn-sm text-xs"
                        onClick={() => applyResult(demoToggleWaitlist(state, w.sessionId, w.hardwareId))}
                      >
                        Remove
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* USER MODE: SCHEDULE */}
      {role === "user" && !bookSessionId && !manageId && userTab === "schedule" && (
        <div className="flex flex-col gap-8">
          {movingBooking && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-accent bg-accent-soft px-4 py-3 text-sm">
              <span>
                <b>Moving Group {movingBooking.letter}</b> ({movingBooking.seats} {movingBooking.seats === 1 ? "person" : "people"}). Pick a new time or bench below.
              </span>
              <Link href={`/demo?manage=${encodeURIComponent(movingBooking.id)}`} className="btn-secondary btn-sm">
                Cancel move
              </Link>
            </div>
          )}

          {days.length === 0 ? (
            <div className="card flex flex-col gap-2">
              <p className="font-semibold">No active sessions</p>
              <p className="muted text-sm">Switch to <b>Admin → Sessions</b> to add or restore a session.</p>
            </div>
          ) : (
            days.map((d) => (
              <ScheduleDayView
                key={d.sessionId}
                d={d}
                mine={mineByTurn}
                bookingWindowUntilMs={bookingWindowUntilMs}
                bookingWindowDays={s.bookingWindowDays}
                bookLabel={movingBooking ? "Move here" : "Book"}
                bookHref={
                  s.status === "open"
                    ? (t, g) =>
                        `/demo?book=${encodeURIComponent(t.sessionId)}&at=${encodeURIComponent(t.at)}${g ? `&u=${g.letter}` : ""}${movingBooking ? `&move=${encodeURIComponent(movingBooking.id)}` : ""}`
                    : undefined
                }
                notifyAction={
                  s.waitlistEnabled && state.hardware[0] ? (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => applyResult(demoToggleWaitlist(state, d.sessionId, state.hardware[0].id))}
                    >
                      {state.waitlist.some((w) => w.sessionId === d.sessionId) ? "On waitlist ✓" : "Notify me"}
                    </button>
                  ) : undefined
                }
              />
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** In-browser booking / move panel matching the real BookForm UX 1-to-1. */
function DemoBookPanel({
  state,
  day,
  slot,
  preselect,
  moving,
  nowMs,
  onBook,
  onToggleWaitlist,
}: {
  state: DemoState;
  day: ReturnType<typeof buildDemoScheduleDays>[number];
  slot: ReturnType<typeof buildDemoScheduleDays>[number]["slots"][number];
  preselect?: string;
  moving?: DemoState["bookings"][number];
  nowMs: number;
  onBook: (hardwareId: string, letter: string, seats: number) => void;
  onToggleWaitlist: (hardwareId: string) => void;
}) {
  const pre = slot.groups.find((g) => g.letter === preselect);
  const [hwId, setHwId] = useState(pre?.hardwareId ?? moving?.hardwareId ?? "");
  const [seats, setSeats] = useState(moving?.seats ?? 1);
  const [picked, setPicked] = useState(preselect ?? "");
  const [waitHwId, setWaitHwId] = useState(slot.hardware.find((h) => h.units > 0)?.groupId ?? "");

  const hw = slot.hardware.find((h) => h.groupId === hwId);
  const need = moving?.seats ?? seats;
  const maxGroupCap = state.settings.seatsPerTurn;
  const group = hw ? pickDefaultGroup(slot.groups, hw, need, picked) : undefined;
  const fragmented = hw && !group ? fragmentedSeatsInfo(slot.groups, hw, need) : null;
  const anyFree = slot.free > 0;
  const windowDays = state.settings.bookingWindowDays;
  const tooEarly = Boolean(windowDays && Date.parse(slot.at) > nowMs + windowDays * 86_400_000);

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <BackLink href={moving ? `/demo?move=${encodeURIComponent(moving.id)}` : "/demo"} label="Back to schedule" />
      <header className="flex flex-col gap-1">
        <p className="eyebrow">{day.kind === "official" ? "Official session" : "Optional slot"} · {formatDay(slot.at)}</p>
        <h2 className="text-2xl font-extrabold">{moving ? "Move to" : "Book"} {formatRange(slot.at, slot.end)}</h2>
        <p className="muted text-sm">
          {slot.free > 0 ? `${slot.free} of ${slot.capacity} places free` : "Full"}
          {day.room ? ` · ${day.room}` : ""}
        </p>
      </header>

      {tooEarly ? (
        <p className="card text-sm">
          Bookings aren&apos;t open yet — this lab opens slots <b>{windowDays} days</b> in advance.
        </p>
      ) : !anyFree ? (
        <section className="card flex flex-col gap-3">
          <h3 className="text-lg font-semibold">This time is full</h3>
          {state.settings.waitlistEnabled ? (
            <>
              <p className="muted text-sm">Join the waitlist to simulate receiving an email alert when a spot frees up.</p>
              <div className="flex flex-wrap gap-4">
                {slot.hardware.filter((h) => h.units > 0).map((h) => (
                  <label key={h.groupId} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="wait-hw"
                      checked={waitHwId === h.groupId}
                      onChange={() => setWaitHwId(h.groupId)}
                    />
                    {h.name}
                  </label>
                ))}
              </div>
              <div>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => waitHwId && onToggleWaitlist(waitHwId)}
                >
                  {state.waitlist.some((w) => w.sessionId === day.sessionId && w.hardwareId === waitHwId)
                    ? "Leave waitlist"
                    : "Notify me when a spot opens"}
                </button>
              </div>
            </>
          ) : (
            <p className="muted text-sm">Pick another time on the schedule, or walk in.</p>
          )}
        </section>
      ) : (
        <form
          className="card flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            if (group && hw) onBook(hw.groupId, group.letter, need);
          }}
        >
          <div>
            <label className="label" htmlFor="demo-hw">1. Which hardware or visit option?</label>
            <select
              id="demo-hw"
              className="field"
              value={hwId}
              required
              onChange={(e) => {
                setHwId(e.target.value);
                setPicked("");
              }}
            >
              <option value="" disabled>Choose an option…</option>
              {slot.hardware.filter((h) => h.units > 0).map((h) => (
                <option key={h.groupId} value={h.groupId}>
                  {h.labs ? `${h.name} (${h.labs})` : h.name}
                </option>
              ))}
            </select>
          </div>

          {!moving && (
            <div className={hw ? "" : "opacity-60"}>
              <label className="label" htmlFor="demo-seats">2. How many people are you booking for?</label>
              <select
                id="demo-seats"
                className="field"
                value={seats}
                disabled={!hw}
                onChange={(e) => {
                  setSeats(Number(e.target.value));
                  setPicked("");
                }}
              >
                {Array.from({ length: maxGroupCap }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "1 — just me" : `${n} — me and ${n - 1} teammate${n > 2 ? "s" : ""}`}
                  </option>
                ))}
              </select>
              <p className="muted mt-1 text-xs">
                Solo bookings default to joining an open group so empty benches stay free for full teams — you can still pick any open letter below.
              </p>
            </div>
          )}

          <fieldset disabled={!hw} className={hw ? "" : "opacity-60"}>
            <legend className="label">{moving ? "2. Pick a group" : "3. Pick a group"}</legend>
            {!hw ? (
              <p className="muted text-sm">Choose an option first to see which groups are available.</p>
            ) : (
              <>
                <p className="muted mb-2 text-sm">
                  Each letter is one {hw.short} for up to {maxGroupCap} people. Join an open one or start an empty bench.
                </p>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {slot.groups.map((g) => {
                    const blocker = groupBlocker(g, hw, need);
                    const selected = group?.letter === g.letter;
                    return (
                      <label
                        key={g.letter}
                        className={`flex flex-col gap-1 rounded-lg border-2 p-2 transition-all ${
                          blocker
                            ? "border-dashed border-line-strong/75 bg-surface-muted"
                            : selected
                              ? "border-accent bg-accent-soft ring-1 ring-accent/25"
                              : "cursor-pointer border-line-strong bg-surface hover:border-accent"
                        }`}
                      >
                        <span className="flex items-center justify-between gap-1">
                          <span className="flex items-center gap-1.5">
                            <input
                              type="radio"
                              name="demo-group"
                              checked={selected}
                              disabled={Boolean(blocker)}
                              onChange={() => setPicked(g.letter)}
                            />
                            <span className="font-display text-xl font-extrabold leading-none">{g.letter}</span>
                          </span>
                          {g.short && <span className="muted text-[11px]">{g.short}</span>}
                        </span>
                        <Boxes total={g.total} taken={g.taken} />
                        <span className={`text-xs ${blocker ? "muted" : "font-semibold text-fg"}`}>
                          {blocker ?? `${g.free} free`}
                        </span>
                      </label>
                    );
                  })}
                </div>
                {!group && fragmented && (
                  <p className="mt-3 rounded-lg border border-warn/50 bg-warn-bg px-3 py-2 text-xs text-warn">
                    No single group has {need} free seats — {fragmented.totalFree} seats are free across Groups {formatLetterList(fragmented.letters)}.
                  </p>
                )}
              </>
            )}
          </fieldset>

          {group && hw ? (
            <button type="submit" className="btn">
              {moving ? `Move my booking to group ${group.letter}` : `Book group ${group.letter} · ${hw.name.toLowerCase()}`}
            </button>
          ) : (
            <p className="muted text-sm">{hw ? "Adjust the number of people above or pick another time." : "Choose an option to continue."}</p>
          )}
        </form>
      )}
    </div>
  );
}

/** Manage one demo booking: resize seats, view/share QR modal, simulate teammate claim, move, or cancel. */
function DemoManagePanel({
  state,
  booking,
  days,
  qrSvg,
  onResize,
  onSimulateClaim,
  onCancel,
}: {
  state: DemoState;
  booking: DemoState["bookings"][number];
  days: ReturnType<typeof buildDemoScheduleDays>;
  qrSvg: string;
  onResize: (seats: number) => void;
  onSimulateClaim: () => void;
  onCancel: () => void;
}) {
  const [seats, setSeats] = useState(booking.seats);
  const win = findDemoSlotWindow(state, booking.sessionId, booking.slotAt);
  const hw = state.hardware.find((h) => h.id === booking.hardwareId);
  const kit = hw?.kits.find((k) => k.id === booking.kitId);
  const day = days.find((d) => d.sessionId === booking.sessionId);
  const slot = day?.slots.find((sl) => sl.at === booking.slotAt);
  const group = slot?.groups.find((g) => g.letter === booking.letter);
  const maxSeats = group ? Math.min(state.settings.seatsPerTurn, group.free + booking.seats) : state.settings.seatsPerTurn;
  const others = group ? Math.max(0, group.taken - booking.seats) : 0;
  const hwClean = hw ? splitGroupName(hw.name).name : booking.hardwareId;
  const when = win ? `${formatDay(win.startsAt)}, ${formatRange(win.startsAt, win.endsAt)}` : booking.slotAt;
  const origin = typeof window !== "undefined" ? window.location.origin : "https://labturns.com";
  const shareUrl = `${origin}/demo?book=${encodeURIComponent(booking.sessionId)}&at=${encodeURIComponent(booking.slotAt)}&u=${booking.letter}`;

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <BackLink href="/demo?tab=me" label="Back to My bookings" />

      <header className="flex items-start gap-4">
        <span className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl bg-accent text-accent-fg">
          <span className="text-[10px] font-semibold uppercase leading-none tracking-wider">Group</span>
          <span className="font-display text-3xl font-extrabold leading-none">{booking.letter}</span>
        </span>
        <div>
          <p className="eyebrow">Manage demo booking</p>
          <h2 className="text-2xl font-extrabold">{when}</h2>
          <p className="muted text-sm">
            {hwClean} {kit ? `(${kit.label})` : ""}{day?.room ? ` · ${day.room}` : ""}
          </p>
        </div>
      </header>

      <section className="card flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">Group {booking.letter}</h3>
          {group && <Boxes total={group.total} taken={group.taken} />}
        </div>
        <p className="text-sm">
          You booked for <b>{booking.seats} {booking.seats === 1 ? "person (just you)" : "people"}</b>.
          {others > 0 ? ` ${others} other ${others === 1 ? "user has" : "users have"} seats in group ${booking.letter}.` : ""}
          {group ? ` ${group.free} ${group.free === 1 ? "place is" : "places are"} still free.` : ""}
        </p>

        <form
          className="flex flex-wrap items-end gap-3 border-t border-line pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            onResize(seats);
          }}
        >
          <div className="min-w-0 grow sm:max-w-xs">
            <label className="label text-xs" htmlFor="manage-seats">Number of people</label>
            <select
              id="manage-seats"
              value={seats}
              onChange={(e) => setSeats(Number(e.target.value))}
              className="field !min-h-10 !py-1 text-sm"
            >
              {Array.from({ length: Math.max(maxSeats, 1) }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "1 — just me" : `${n} — me and ${n - 1} teammate${n > 2 ? "s" : ""}`}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="btn-secondary btn-sm">Save</button>
        </form>
      </section>

      {hw?.note && (
        <section className="card flex flex-col gap-1">
          <h3 className="text-base font-semibold">Note for {hwClean}</h3>
          <p className="muted text-sm">{hw.note}</p>
        </section>
      )}

      <section className="card flex flex-col gap-3">
        <div>
          <h3 className="text-lg font-semibold">Share with teammates</h3>
          <p className="muted text-sm">
            {booking.seats > 1
              ? `You reserved ${booking.seats} seats in group ${booking.letter}. Share a claim-a-seat QR or link so teammates can claim 1 seat as their own.`
              : `Share the QR or link so teammates can join free spots in group ${booking.letter}.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {qrSvg && (
            <QrModal
              svg={qrSvg}
              title={booking.seats > 1 ? `Claim a seat in Group ${booking.letter}` : `Join Group ${booking.letter}`}
              subtitle={booking.seats > 1 ? "In a real lab, scanning lets a teammate claim 1 seat independently." : `Open Group ${booking.letter} directly.`}
              shareUrl={shareUrl}
              shareText={`LabTurns demo: Group ${booking.letter} (${hwClean}) on ${when}: ${shareUrl}`}
              downloadName={`demo-group-${booking.letter.toLowerCase()}-qr.svg`}
              triggerLabel={booking.seats > 1 ? "Share claim-a-seat QR" : "Share join-group QR"}
              triggerClassName="btn btn-sm"
            />
          )}
          {booking.seats > 1 && (
            <button type="button" className="btn-secondary btn-sm" onClick={onSimulateClaim}>
              Simulate teammate claiming 1 seat
            </button>
          )}
        </div>
      </section>

      <section className="card flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold">Move or cancel</h3>
          <p className="muted text-xs">Moving keeps your current seat until the new spot succeeds.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/demo?move=${encodeURIComponent(booking.id)}`} className="btn-secondary btn-sm">
            Pick new time or group
          </Link>
          <button type="button" className="btn-danger btn-sm" onClick={onCancel}>
            Free my {booking.seats > 1 ? `${booking.seats} places` : "place"}
          </button>
        </div>
      </section>
    </div>
  );
}
