"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Confirm } from "@/components/Confirm";
import { Icon } from "@/components/Icon";
import { SubmitButton } from "@/components/SubmitButton";
import { ACCESS_MODES } from "@/lib/access";
import type { AccessMode } from "@/lib/public";

type Action = (formData: FormData) => Promise<void>;

const DIALOG =
  "m-auto max-h-[94dvh] w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border-2 border-line-strong/85 bg-surface p-0 text-fg shadow-2xl ring-1 ring-black/5 backdrop:bg-black/55 backdrop:backdrop-blur-[2px] sm:w-[min(32rem,calc(100vw-3rem))] dark:ring-white/10";

function DialogHeader({ id, title, hint, onClose }: { id: string; title: string; hint: string; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-4 pb-3.5">
      <div className="min-w-0 flex-1">
        <h2 id={id} className="text-lg font-bold">{title}</h2>
        <p className="muted mt-0.5 text-xs">{hint}</p>
      </div>
      <button type="button" onClick={onClose} aria-label="Close" className="btn-secondary btn-sm !min-h-10 !w-10 !px-0 shrink-0 sm:!min-h-8 sm:!w-8">
        ×
      </button>
    </div>
  );
}

function DialogFooter({ onCancel, label, pending }: { onCancel: () => void; label: string; pending: string }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
      <button type="button" className="btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
      <SubmitButton className="btn btn-sm" pendingLabel={pending}>{label}</SubmitButton>
    </div>
  );
}

/** Edit who can book: one dialog, one Save (matches Edit lab contact). */
export function EditAccessModal({
  action,
  accessMode,
  allowedDomains,
  privateSchedule,
  invitedCount,
}: {
  action: Action;
  accessMode: AccessMode;
  allowedDomains: string[];
  privateSchedule: boolean;
  invitedCount: number;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [mode, setMode] = useState<AccessMode>(accessMode);
  const [formKey, setFormKey] = useState(0);
  const close = () => dialog.current?.close();

  const open = () => {
    setMode(accessMode);
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };
  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      close();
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
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) close();
        }}
        className={DIALOG}
      >
        <form key={formKey} action={handleAction} className="flex max-h-[92vh] flex-col">
          <DialogHeader id={headingId} title="Who can book" hint="Lab staff can always book and manage this lab." onClose={close} />

          <div className="flex flex-col gap-4 overflow-y-auto px-5 py-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="label text-xs">Access</legend>
              {ACCESS_MODES.map((opt) => (
                <label
                  key={opt.value}
                  className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                    mode === opt.value ? "border-accent bg-accent-soft/50" : "border-line hover:border-line-strong"
                  }`}
                >
                  <input
                    type="radio"
                    name="access_mode"
                    value={opt.value}
                    checked={mode === opt.value}
                    onChange={() => setMode(opt.value)}
                    className="mt-1"
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-semibold">{opt.title}</span>
                    <span className="muted text-xs">{opt.subtitle}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            {mode === "domains" && (
              <div>
                <label className="label text-xs" htmlFor={`${uid}-domains`}>Allowed email domains</label>
                <input
                  id={`${uid}-domains`}
                  name="allowed_domains"
                  defaultValue={allowedDomains.join(", ")}
                  required
                  maxLength={1000}
                  placeholder="stud.university.edu, university.edu"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="field !min-h-10 !py-1.5 text-sm"
                />
                <p className="muted mt-1 text-xs">Comma-separated. Students must sign in with an address ending in one of these.</p>
              </div>
            )}

            {mode === "invite_only" && (
              <div className="flex flex-col gap-3">
                <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input type="checkbox" name="private_schedule" defaultChecked={privateSchedule} className="mt-1" />
                  <span>
                    <span className="font-semibold">Hide the schedule from people who aren&apos;t invited</span>
                    <span className="muted block text-xs">
                      Off: anyone with the link can see times and free places, only invited people can book. On: everyone
                      else sees a &ldquo;private lab&rdquo; page.
                    </span>
                  </span>
                </label>
                {invitedCount === 0 && (
                  <p className="rounded-lg border border-warn-border bg-warn-bg px-3 py-2 text-xs text-warn">
                    The invite list is empty. After saving, add people under <b>Invited people</b>; until then only staff can book.
                  </p>
                )}
              </div>
            )}
          </div>

          <DialogFooter onCancel={close} label="Save" pending="Saving…" />
        </form>
      </dialog>
    </>
  );
}

/** Paste addresses into the invite list (names and '+' aliases are dropped server-side). */
function AddInvitesModal({ action, courseId, returnTo }: { action: Action; courseId?: string | null; returnTo?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();
  const headingId = `${uid}-heading`;
  const [formKey, setFormKey] = useState(0);
  const close = () => dialog.current?.close();
  const open = () => {
    setFormKey((k) => k + 1);
    dialog.current?.showModal();
  };
  const handleAction = async (formData: FormData) => {
    try {
      await action(formData);
    } finally {
      close();
    }
  };
  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={open}>
        <Icon name="plus" className="h-3.5 w-3.5" />
        Add people
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClick={(e) => {
          if (e.target === dialog.current) close();
        }}
        className={DIALOG}
      >
        <form key={formKey} action={handleAction} className="flex max-h-[92vh] flex-col">
          {courseId && <input type="hidden" name="course_id" value={courseId} />}
          {returnTo && <input type="hidden" name="return" value={returnTo} />}
          <DialogHeader id={headingId} title="Add people" hint="Paste one address or a whole class list." onClose={close} />
          <div className="flex flex-col gap-2 overflow-y-auto px-5 py-4">
            <label className="label text-xs" htmlFor={`${uid}-emails`}>Email addresses</label>
            <textarea
              id={`${uid}-emails`}
              name="emails"
              required
              rows={6}
              placeholder={"alice@stud.university.edu\nBob Smith <bob@stud.university.edu>"}
              autoCapitalize="none"
              spellCheck={false}
              className="field !min-h-[8rem] !py-2 font-mono text-xs"
            />
            <p className="muted text-xs">
              One per line, or separated by commas or semicolons. Lists copied from Moodle, Excel or Outlook work; names are
              dropped and only addresses are stored, until the lab&apos;s data deletion date.
            </p>
          </div>
          <DialogFooter onCancel={close} label="Add" pending="Adding…" />
        </form>
      </dialog>
    </>
  );
}

/** Invite list block: header with Add people / Clear list, then the addresses (styled like the Staff list). */
export function InviteList({
  emails,
  active,
  addAction,
  removeAction,
  clearAction,
  courseId = null,
  returnTo,
}: {
  emails: string[];
  /** False when access is not "Invited people only": the list is kept but not used. */
  active: boolean;
  addAction: Action;
  removeAction: Action;
  clearAction: Action;
  courseId?: string | null;
  returnTo?: string;
}) {
  const uid = useId();
  const [search, setSearch] = useState("");
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? emails.filter((e) => e.includes(q)) : emails;
  }, [emails, search]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-semibold">Invited people</h3>
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-fg">{emails.length}</span>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          {emails.length > 0 && (
            <Confirm label="Clear list" title="Clear the invite list?" className="btn-secondary btn-sm">
              <p>
                Removes all <b>{emails.length}</b> addresses. Existing bookings stay; new bookings need the person to be
                invited again.
              </p>
              <form action={clearAction}>
                {courseId && <input type="hidden" name="course_id" value={courseId} />}
                {returnTo && <input type="hidden" name="return" value={returnTo} />}
                <button className="btn-danger" type="submit">Clear list</button>
              </form>
            </Confirm>
          )}
          <AddInvitesModal action={addAction} courseId={courseId} returnTo={returnTo} />
        </div>
      </div>
      {!active && (
        <p className="muted text-xs">Not in use: access is not set to Invited people only. The list is kept in case you switch back.</p>
      )}
      {emails.length === 0 ? (
        <p className="card muted text-sm">Nobody invited yet. Use Add people to paste addresses.</p>
      ) : (
        <>
          {emails.length > 8 && (
            <div>
              <label className="sr-only" htmlFor={`${uid}-search`}>Search invited people</label>
              <input
                id={`${uid}-search`}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search addresses"
                className="field !min-h-9 !py-1.5 text-sm"
              />
            </div>
          )}
          <ul className="card flex max-h-96 flex-col divide-y divide-line overflow-y-auto !py-1">
            {shown.map((em) => (
              <li key={em} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0 break-all text-sm">{em}</span>
                <form action={removeAction} className="shrink-0">
                  {courseId && <input type="hidden" name="course_id" value={courseId} />}
                  {returnTo && <input type="hidden" name="return" value={returnTo} />}
                  <input type="hidden" name="email" value={em} />
                  <SubmitButton className="btn-secondary btn-sm" pendingLabel="Removing…" ariaLabel={`Remove ${em}`}>
                    Remove
                  </SubmitButton>
                </form>
              </li>
            ))}
            {shown.length === 0 && <li className="muted py-3 text-sm">No address matches &ldquo;{search}&rdquo;.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
