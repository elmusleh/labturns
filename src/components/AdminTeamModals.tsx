"use client";

import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";
import type { TeamsMode } from "@/lib/public";
import { parseTeamRoster } from "@/lib/teams";

const DIALOG_CLS =
  "m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(36rem,calc(100vw-3rem))] dark:ring-white/10";
const FIELD_CLS = "field !min-h-10 !py-1.5 text-sm";

export type AdminTeamMemberItem = {
  id: string;
  email: string;
  displayName: string;
};

export type AdminTeamSummary = {
  id: string;
  name: string;
  joinCode: string;
  locked: boolean;
  openToJoin: boolean;
  members: AdminTeamMemberItem[];
};

export type TeamAccess = "open" | "invite" | "locked";

function accessFromFlags(locked: boolean, openToJoin: boolean): TeamAccess {
  if (locked) return "locked";
  return openToJoin ? "open" : "invite";
}

const ACCESS_META: Record<TeamAccess, { label: string; hint: string }> = {
  open: {
    label: "Open to join",
    hint: "Unlocked — classmates without a team can click Join directly in All teams (emails stay private) or use the code.",
  },
  invite: {
    label: "Invite only",
    hint: "Unlocked — classmates can only join with the 6-character code or be added by an existing member.",
  },
  locked: {
    label: "Locked",
    hint: "Frozen — students cannot join, leave, or edit members. Only staff can change membership.",
  },
};

/** Single mutually-exclusive 3-way selector replacing contradictory Locked + Open checkboxes. */
function TeamAccessControl({
  defaultValue,
  label = "Membership access",
}: {
  defaultValue: TeamAccess;
  label?: string;
}) {
  const [value, setValue] = useState<TeamAccess>(defaultValue);
  const segBtn = (active: boolean) =>
    `min-h-10 sm:min-h-8 flex-1 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
      active ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
    }`;

  return (
    <div className="flex flex-col gap-2">
      <span className="label text-xs">{label}</span>
      <input type="hidden" name="membership_access" value={value} />
      <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label={label}>
        {(["open", "invite", "locked"] as const).map((opt) => (
          <button
            key={opt}
            type="button"
            aria-pressed={value === opt}
            onClick={() => setValue(opt)}
            className={segBtn(value === opt)}
          >
            {ACCESS_META[opt].label}
          </button>
        ))}
      </div>
      <p className="muted text-xs">{ACCESS_META[value].hint}</p>
    </div>
  );
}

/** Header modal: configure lab-wide team policy + bulk lock/unlock (matches HardwareSettingsModal & SessionSettingsModal). */
export function AdminTeamSettingsModal({
  mode,
  maxSize,
  lockOnBook,
  totalTeams,
  lockedCount,
  saveAction,
  setAllLockedAction,
}: {
  mode: TeamsMode;
  maxSize: number;
  lockOnBook: boolean;
  totalTeams: number;
  lockedCount: number;
  saveAction: (formData: FormData) => Promise<void>;
  setAllLockedAction: (formData: FormData) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [formKey, setFormKey] = useState(0);
  const [confirmBulk, setConfirmBulk] = useState<"yes" | "no" | null>(null);
  const unlockedCount = Math.max(0, totalTeams - lockedCount);

  const open = () => {
    setFormKey((k) => k + 1);
    setConfirmBulk(null);
    dialog.current?.showModal();
  };

  const handleAction = async (fd: FormData) => {
    try {
      await saveAction(fd);
    } finally {
      dialog.current?.close();
    }
  };

  const handleBulkLock = async (fd: FormData) => {
    try {
      await setAllLockedAction(fd);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="sliders" className="h-3.5 w-3.5" />
        Team settings
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className={DIALOG_CLS}
      >
        <div key={formKey} className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={`${uid}-h`} className="text-lg font-bold">Team settings</h2>
              <p className="muted mt-0.5 text-xs">
                Control whether teams are required, standard max size, and locking rules for this lab.
              </p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            <form action={handleAction} className="flex flex-col gap-4">
              <div>
                <label className="label text-xs" htmlFor={`${uid}-mode`}>Teams mode</label>
                <select id={`${uid}-mode`} name="teams_mode" defaultValue={mode} className={FIELD_CLS}>
                  <option value="off">Off — individual / optional per-booking teammates</option>
                  <option value="optional">Optional — students may form teams; team caps apply to members</option>
                  <option value="required">Required — students must join or create a team before booking</option>
                </select>
              </div>

              <div>
                <label className="label text-xs" htmlFor={`${uid}-max`}>Standard max members per team</label>
                <input
                  id={`${uid}-max`}
                  name="teams_max_size"
                  type="number"
                  min={2}
                  max={20}
                  defaultValue={maxSize}
                  className={`${FIELD_CLS} tabular-nums`}
                />
                <p className="muted mt-1 text-xs">Applies to students. Admins can still force-add an extra student for edge cases.</p>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold">
                <input type="checkbox" name="teams_lock_on_book" defaultChecked={lockOnBook} className="mt-0.5" />
                <span>
                  Auto-lock each team after its first booking
                  <span className="muted mt-0.5 block font-normal">
                    Prevents students from leaving and rebooking under a new team to bypass caps.
                  </span>
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="muted text-xs">Existing bookings are never cancelled.</p>
                <div className="flex items-center gap-2">
                  <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>Cancel</button>
                  <SubmitButton className="btn btn-sm" pendingLabel="Saving…">Save settings</SubmitButton>
                </div>
              </div>
            </form>

            {totalTeams > 0 && (
              <section className="flex flex-col gap-2.5 border-t border-line pt-4">
                <div>
                  <h3 className="text-sm font-semibold">Bulk lock / unlock</h3>
                  <p className="muted mt-0.5 text-xs">
                    Freeze or reopen all existing teams at once — useful after a team-formation deadline so students can no longer swap partners.
                  </p>
                </div>
                {confirmBulk ? (
                  <div className="flex flex-col gap-2.5 rounded-xl border border-warn-border bg-warn-bg/60 p-3 text-xs">
                    <p className="font-semibold text-fg">
                      {confirmBulk === "yes"
                        ? `Lock all ${unlockedCount} unlocked ${unlockedCount === 1 ? "team" : "teams"}? Students won’t be able to join, leave, or edit members.`
                        : `Unlock all ${lockedCount} locked ${lockedCount === 1 ? "team" : "teams"}? Students will be able to edit membership again.`}
                    </p>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmBulk(null)}>
                        Cancel
                      </button>
                      <form action={handleBulkLock}>
                        <input type="hidden" name="locked" value={confirmBulk} />
                        <SubmitButton className="btn btn-sm" pendingLabel={confirmBulk === "yes" ? "Locking…" : "Unlocking…"}>
                          {confirmBulk === "yes" ? "Yes, lock all" : "Yes, unlock all"}
                        </SubmitButton>
                      </form>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {unlockedCount > 0 && (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmBulk("yes")}>
                        Lock all {unlockedCount} unlocked {unlockedCount === 1 ? "team" : "teams"}
                      </button>
                    )}
                    {lockedCount > 0 && (
                      <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirmBulk("no")}>
                        Unlock all {lockedCount} locked {lockedCount === 1 ? "team" : "teams"}
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}

/** Header modal: create a single team manually (auto-numbers if name left blank; supports 1-person or >maxSize overrides). */
export function AdminCreateTeamModal({
  action,
  nextTeamNumber,
  maxSize,
}: {
  action: (formData: FormData) => Promise<void>;
  nextTeamNumber: number;
  maxSize: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [formKey, setFormKey] = useState(0);

  const open = () => {
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };

  const handleAction = async (fd: FormData) => {
    try {
      await action(fd);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={open}>
        <Icon name="plus" />
        Create team
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className={DIALOG_CLS}
      >
        <form key={formKey} action={handleAction} className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={`${uid}-h`} className="text-lg font-bold">Create a team</h2>
              <p className="muted mt-0.5 text-xs">
                As admin you can create 1-person solo teams or add more than {maxSize} members when needed.
              </p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <div>
              <label className="label text-xs" htmlFor={`${uid}-name`}>Team name (optional)</label>
              <input
                id={`${uid}-name`}
                name="name"
                maxLength={60}
                placeholder={`Leave blank for Team ${nextTeamNumber}`}
                className={FIELD_CLS}
              />
            </div>

            <div>
              <label className="label text-xs" htmlFor={`${uid}-members`}>Member emails (optional)</label>
              <textarea
                id={`${uid}-members`}
                name="members"
                rows={3}
                maxLength={2000}
                placeholder={"alice@university.edu\nbob@university.edu"}
                className="field !min-h-[5rem] !py-2 font-mono text-xs"
              />
              <p className="muted mt-1 text-xs">Separate emails with commas, spaces, or new lines. You can also add members later.</p>
            </div>

            <TeamAccessControl defaultValue="invite" />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>Cancel</button>
            <SubmitButton className="btn btn-sm" pendingLabel="Creating…">Create team</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** Header modal: bulk paste/import a roster from Moodle, StudIP, or Excel with live team/student preview. */
export function AdminImportTeamsModal({
  action,
  nextTeamNumber,
}: {
  action: (formData: FormData) => Promise<void>;
  nextTeamNumber: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [raw, setRaw] = useState("");
  const [formKey, setFormKey] = useState(0);

  const preview = useMemo(() => (raw.trim() ? parseTeamRoster(raw, nextTeamNumber) : null), [raw, nextTeamNumber]);
  const totalStudents = preview ? preview.teams.reduce((n, t) => n + t.emails.length, 0) : 0;

  const open = () => {
    setRaw("");
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };

  const handleAction = async (fd: FormData) => {
    try {
      await action(fd);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <svg width={14} height={14} viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" y1="3" x2="12" y2="15" />
        </svg>
        Bulk import
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className={DIALOG_CLS}
      >
        <form key={formKey} action={handleAction} className="flex max-h-[92vh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <h2 id={`${uid}-h`} className="text-lg font-bold">Bulk import teams</h2>
              <p className="muted mt-0.5 text-xs">
                Already have groups in Moodle, StudIP, or Excel? Paste one team per line to create many teams at once (leave names out to auto-number).
              </p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-3.5 overflow-y-auto px-5 py-4">
            <div>
              <label className="label text-xs" htmlFor={`${uid}-roster`}>Team list</label>
              <textarea
                id={`${uid}-roster`}
                name="roster"
                rows={6}
                required
                maxLength={40000}
                value={raw}
                onChange={(e) => setRaw(e.target.value)}
                placeholder={"Team 1: alice@uni.de, bob@uni.de, carol@uni.de\nTeam 2: dave@uni.de, eve@uni.de"}
                className="field font-mono text-xs"
              />
            </div>

            {preview && (
              <div className="rounded-xl border border-line bg-surface-muted/50 px-3.5 py-2.5 text-xs">
                <p className="font-semibold text-fg">
                  Ready to import: {preview.teams.length} {preview.teams.length === 1 ? "team" : "teams"} ({totalStudents}{" "}
                  {totalStudents === 1 ? "student" : "students"})
                </p>
                {preview.duplicates.length > 0 && (
                  <p className="mt-1 text-warn">
                    Duplicate email(s) skipped: {preview.duplicates.slice(0, 4).join(", ")}
                    {preview.duplicates.length > 4 ? ` (+${preview.duplicates.length - 4} more)` : ""}
                  </p>
                )}
                {preview.invalid.length > 0 && (
                  <p className="mt-1 text-bad">
                    Invalid address(es) ignored: {preview.invalid.slice(0, 4).join(", ")}
                    {preview.invalid.length > 4 ? ` (+${preview.invalid.length - 4} more)` : ""}
                  </p>
                )}
              </div>
            )}

            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
              <input type="checkbox" name="lock_imported" defaultChecked />
              Lock imported teams immediately
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>Cancel</button>
            <SubmitButton className="btn btn-sm" pendingLabel="Importing…">
              {preview && preview.teams.length > 0
                ? `Import ${preview.teams.length} ${preview.teams.length === 1 ? "team" : "teams"}`
                : "Import teams"}
            </SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}

/**
 * Full-control "Edit team" dialog for Admin → Teams:
 * - View all members with derived Title Case names & emails
 * - Force-add members even over maxSize or while locked (with clear admin-override note)
 * - 1-click "Move to team…" per member, or Remove member
 * - Rename team, toggle Locked / Open to classmates, and Delete team (danger zone bottom-left).
 */
export function EditTeamModal({
  team,
  otherTeams,
  maxSize,
  updateAction,
  addMemberAction,
  removeMemberAction,
  moveMemberAction,
  dangerAction,
}: {
  team: AdminTeamSummary;
  otherTeams: { id: string; name: string; count: number }[];
  maxSize: number;
  updateAction: (formData: FormData) => Promise<void>;
  addMemberAction: (formData: FormData) => Promise<void>;
  removeMemberAction: (formData: FormData) => Promise<void>;
  moveMemberAction: (formData: FormData) => Promise<void>;
  dangerAction: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const [formKey, setFormKey] = useState(0);
  const [movingMemberId, setMovingMemberId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [targetTeamId, setTargetTeamId] = useState<string>(otherTeams[0]?.id ?? "");

  const isOverMax = team.members.length > maxSize;
  const atOrOverMax = team.members.length >= maxSize;

  const open = () => {
    setFormKey((k) => k + 1);
    setMovingMemberId(null);
    setConfirmRemoveId(null);
    setTargetTeamId(otherTeams[0]?.id ?? "");
    dialog.current?.showModal();
  };

  const closeAfter = (fn: (fd: FormData) => Promise<void>) => async (fd: FormData) => {
    try {
      await fn(fd);
    } finally {
      dialog.current?.close();
    }
  };

  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="edit" className="h-3.5 w-3.5" />
        Edit
      </button>

      <dialog
        ref={dialog}
        aria-labelledby={`${uid}-h`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
        className={DIALOG_CLS}
      >
        <div key={formKey} className="flex max-h-[92vh] flex-col">
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 id={`${uid}-h`} className="text-lg font-bold">{team.name}</h2>
                <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs font-semibold text-muted">
                  {team.joinCode}
                </code>
              </div>
              <p className="muted mt-0.5 text-xs">
                {team.members.length} of {maxSize} standard seats
                {isOverMax ? " (admin override active)" : ""} · Manage members, lock status, or rename.
              </p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
              ×
            </button>
          </div>

          <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
            {/* Section 1: Members */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold">
                  Members{" "}
                  <span className="muted font-normal tabular-nums">({team.members.length})</span>
                </h3>
                {isOverMax && (
                  <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-semibold text-warn">
                    Admin override ({team.members.length}/{maxSize})
                  </span>
                )}
              </div>

              {team.members.length > 0 ? (
                <ul className="flex flex-col divide-y divide-line rounded-xl border border-line bg-surface-muted/25 px-3.5">
                  {team.members.map((m) => (
                    <li key={m.id} className="flex flex-col gap-2 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          {m.displayName && <span className="block truncate text-sm font-semibold text-fg">{m.displayName}</span>}
                          <span className="muted block break-all text-xs">{m.email}</span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {otherTeams.length > 0 && confirmRemoveId !== m.id && (
                            <button
                              type="button"
                              onClick={() => {
                                setMovingMemberId((cur) => (cur === m.id ? null : m.id));
                                setTargetTeamId(otherTeams[0]?.id ?? "");
                              }}
                              className="btn-secondary btn-sm !min-h-10 !px-2.5 text-xs sm:!min-h-8"
                            >
                              {movingMemberId === m.id ? "Cancel move" : "Move"}
                            </button>
                          )}
                          {confirmRemoveId === m.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(null)}
                                className="btn-secondary btn-sm !min-h-10 !px-2.5 text-xs sm:!min-h-8"
                              >
                                Keep
                              </button>
                              <form action={closeAfter(removeMemberAction)}>
                                <input type="hidden" name="teamId" value={team.id} />
                                <input type="hidden" name="memberId" value={m.id} />
                                <SubmitButton className="btn-danger btn-sm !min-h-10 !px-2.5 text-xs sm:!min-h-8" pendingLabel="…">
                                  Confirm remove
                                </SubmitButton>
                              </form>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setMovingMemberId(null);
                                setConfirmRemoveId(m.id);
                              }}
                              className="btn-danger btn-sm !min-h-10 !px-2.5 text-xs sm:!min-h-8"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>

                      {movingMemberId === m.id && otherTeams.length > 0 && (
                        <form action={closeAfter(moveMemberAction)} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-2">
                          <input type="hidden" name="memberId" value={m.id} />
                          <select
                            name="targetTeamId"
                            value={targetTeamId}
                            onChange={(e) => setTargetTeamId(e.target.value)}
                            aria-label={`Move ${m.email} to team`}
                            className="field !min-h-9 !w-auto flex-1 !py-1 text-xs"
                          >
                            {otherTeams.map((ot) => (
                              <option key={ot.id} value={ot.id}>
                                {ot.name} ({ot.count}/{maxSize})
                              </option>
                            ))}
                          </select>
                          <SubmitButton className="btn btn-sm !min-h-9 text-xs" pendingLabel="Moving…">
                            Move here
                          </SubmitButton>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted rounded-xl border border-dashed border-line px-3.5 py-3 text-xs">
                  No members in this team yet. Add an email below.
                </p>
              )}

              {/* Add member (with admin override clarity) */}
              <form action={closeAfter(addMemberAction)} className="flex flex-col gap-1.5">
                <input type="hidden" name="teamId" value={team.id} />
                <label className="label text-xs" htmlFor={`${uid}-add-email`}>Add member by email</label>
                <div className="flex gap-2">
                  <input
                    id={`${uid}-add-email`}
                    name="email"
                    type="email"
                    required
                    maxLength={254}
                    placeholder="student@university.edu"
                    className={FIELD_CLS}
                  />
                  <SubmitButton className="btn btn-sm shrink-0" pendingLabel="Adding…">
                    {atOrOverMax ? "Force add" : "Add"}
                  </SubmitButton>
                </div>
                {atOrOverMax && (
                  <p className="text-xs font-medium text-warn">
                    Team is at {team.members.length}/{maxSize} — as admin you can still force-add an extra student for edge cases.
                  </p>
                )}
              </form>
            </section>

            {/* Section 2: Name & Status Settings */}
            <form action={closeAfter(updateAction)} className="flex flex-col gap-3 border-t border-line pt-4">
              <input type="hidden" name="teamId" value={team.id} />
              <h3 className="text-sm font-bold">Team settings</h3>
              <div>
                <label className="label text-xs" htmlFor={`${uid}-rename`}>Team name</label>
                <input
                  id={`${uid}-rename`}
                  name="name"
                  required
                  maxLength={60}
                  defaultValue={team.name}
                  className={FIELD_CLS}
                />
              </div>
              <TeamAccessControl defaultValue={accessFromFlags(team.locked, team.openToJoin)} />
              <div className="flex justify-end">
                <SubmitButton className="btn-secondary btn-sm" pendingLabel="Saving…">Save team settings</SubmitButton>
              </div>
            </form>
          </div>

          {/* Footer: Danger bottom-left, Close bottom-right */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
            <div>{dangerAction}</div>
            <button type="button" className="btn-secondary btn-sm" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
