import type { Metadata } from "next";
import Link from "next/link";
import { Confirm } from "@/components/Confirm";
import { Flash } from "@/components/Flash";
import { createClient } from "@/lib/supabase/server";
import { formatRange, formatShortDay } from "@/lib/time";
import { addSession, deleteSession, regenerateTurns, setSessionCancelled, updateSessionRoom } from "../actions";
import { projectPath, requireProject } from "@/lib/project";

export const metadata: Metadata = { title: "Sessions" };

export default async function SessionsPage({ searchParams }: PageProps<"/[project]/admin/sessions">) {
  const sp = await searchParams;
  const base = await projectPath();
  const supabase = await createClient();
  const project = await requireProject();
  const { data: sessions } = await supabase.from("sessions").select("*").eq("project_id", project.id).order("starts_at");
  const now = new Date();

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-3xl font-extrabold">Sessions</h1>
        <p className="muted">
          Each session is split into turns for every unit of hardware. Leave room limit empty when only hardware units cap capacity.
          Cancelling a session cancels its bookings and emails those students.
        </p>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <section className="card flex flex-col gap-4" aria-labelledby="add">
        <h2 id="add" className="text-xl font-semibold">Add a session</h2>
        <form action={addSession} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
          <div><label className="label" htmlFor="day">Date</label><input id="day" name="day" type="date" required className="field" /></div>
          <div className="grid grid-cols-2 gap-3 sm:contents">
            <div><label className="label" htmlFor="start">Start</label><input id="start" name="start" type="time" required defaultValue="09:45" className="field" /></div>
            <div><label className="label" htmlFor="end">End</label><input id="end" name="end" type="time" required defaultValue="12:00" className="field" /></div>
          </div>
          <div>
            <label className="label" htmlFor="kind">Type</label>
            <select id="kind" name="kind" className="field"><option value="optional">Optional slot</option><option value="official">Official session</option></select>
          </div>
          <div><label className="label" htmlFor="room">Room</label><input id="room" name="room" maxLength={80} className="field" defaultValue="Lab room" /></div>
          <div><label className="label" htmlFor="mp">Room limit (optional)</label><input id="mp" name="max_people" type="number" min={1} max={500} className="field" placeholder="no limit" /></div>
          <div className="grid grid-cols-2 gap-3 sm:contents">
            <div><label className="label" htmlFor="tm">Turn length (min)</label><input id="tm" name="turn_minutes" type="number" min={15} max={240} step={5} className="field" placeholder="60" /></div>
            <div><label className="label" htmlFor="gap">Break (min)</label><input id="gap" name="gap_minutes" type="number" min={0} max={120} step={5} defaultValue={0} className="field" /></div>
          </div>
          <div className="sm:col-span-1"><label className="label" htmlFor="contact">Room contact (optional)</label><input id="contact" name="contact" maxLength={160} className="field" placeholder="e.g. Lab assistant name / email" /></div>
          <div className="sm:col-span-1"><label className="label" htmlFor="note">Note (optional)</label><input id="note" name="note" maxLength={300} className="field" /></div>
          <button className="btn w-full sm:w-auto" type="submit">Add session</button>
        </form>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="list" className="text-xl font-semibold">All sessions</h2>
          <form action={regenerateTurns}><button className="btn-secondary !min-h-9 !py-1 text-sm" type="submit">Rebuild turns for future sessions</button></form>
        </div>

        <ul className="flex flex-col gap-3">
          {(sessions ?? []).map((s) => {
            const past = new Date(s.ends_at) < now;
            return (
              <li key={s.id} className={`card flex flex-col gap-3 ${past ? "opacity-60" : ""}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="font-bold">{formatShortDay(s.starts_at)}</span>
                    <span className="tabular-nums text-sm">{formatRange(s.starts_at, s.ends_at)}</span>
                    <span className={`rounded px-2 py-0.5 text-xs font-semibold ${s.kind === "official" ? "bg-accent-soft text-accent" : "bg-warn-bg text-warn"}`}>
                      {s.kind}
                    </span>
                    {s.cancelled && <span className="rounded bg-bad-bg px-2 py-0.5 text-xs font-semibold text-bad">cancelled</span>}
                  </div>
                  <span className="muted text-xs tabular-nums">
                    {s.turn_minutes ? `${s.turn_minutes}′ turns` : "default turns"}
                    {s.gap_minutes ? ` · ${s.gap_minutes}′ break` : ""}
                  </span>
                </div>

                <form action={updateSessionRoom} className="grid grid-cols-1 items-end gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_7rem_1fr_1fr_auto]">
                  <input type="hidden" name="sessionId" value={s.id} />
                  <div>
                    <label className="label text-xs" htmlFor={`room-${s.id}`}>Room</label>
                    <input id={`room-${s.id}`} name="room" defaultValue={s.room ?? ""} maxLength={80} className="field !min-h-9 !py-1 text-sm" />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`mp-${s.id}`}>Room limit</label>
                    <input id={`mp-${s.id}`} name="max_people" type="number" min={1} max={500} defaultValue={s.max_people ?? ""} placeholder="no limit" className="field !min-h-9 !py-1 text-sm" />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`contact-${s.id}`}>Room contact (optional)</label>
                    <input id={`contact-${s.id}`} name="contact" defaultValue={s.contact ?? ""} maxLength={160} placeholder="Assistant / email…" className="field !min-h-9 !py-1 text-sm" />
                  </div>
                  <div>
                    <label className="label text-xs" htmlFor={`note-${s.id}`}>Note (optional)</label>
                    <input id={`note-${s.id}`} name="note" defaultValue={s.note ?? ""} maxLength={300} placeholder="Optional day note…" className="field !min-h-9 !py-1 text-sm" />
                  </div>
                  <button className="btn-secondary btn-sm w-full lg:w-auto" type="submit">Save</button>
                </form>

                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
                  <Link className="btn-secondary btn-sm" href={`${base}/admin/bookings?session=${s.id}`}>Bookings</Link>
                  {!past && (
                    <Confirm label={s.cancelled ? "Restore" : "Cancel…"} className={s.cancelled ? "btn-secondary btn-sm" : "btn-danger btn-sm"}>
                      {!s.cancelled && <p>All bookings in this session are cancelled and those students get an email.</p>}
                      <form action={setSessionCancelled}>
                        <input type="hidden" name="sessionId" value={s.id} />
                        <input type="hidden" name="cancelled" value={s.cancelled ? "no" : "yes"} />
                        <button className={s.cancelled ? "btn-secondary" : "btn-danger"} type="submit">{s.cancelled ? "Restore session" : "Cancel session"}</button>
                      </form>
                    </Confirm>
                  )}
                  <Confirm label="Delete…" title="Delete this session?">
                    <p>This permanently deletes the session. Any students with active bookings in this session will be notified by email first.</p>
                    <form action={deleteSession}>
                      <input type="hidden" name="sessionId" value={s.id} />
                      <button className="btn-danger" type="submit">Delete session</button>
                    </form>
                  </Confirm>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
