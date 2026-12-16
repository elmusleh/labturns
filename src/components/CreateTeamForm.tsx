"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { hasPlusAlias, isValidEmail, normaliseEmail } from "@/lib/domain";

type Props = {
  action: (formData: FormData) => Promise<void>;
  myEmail: string;
  maxSize: number;
  allowedDomains: string[];
};

/**
 * Guided "Create a new team" form:
 * - Auto-numbers teams sequentially (Team 1, Team 2, …) so students never worry about naming.
 * - Replaces error-prone comma-separated textareas with a live Email Chip Builder that validates
 *   each address immediately (format, own email, '+' alias, allowed domain, duplicates, max size).
 * - Optional checkbox to list the team (counts only, zero emails) in "Teams looking for members".
 */
export function CreateTeamForm({ action, myEmail, maxSize, allowedDomains }: Props) {
  const uid = useId();
  const [draft, setDraft] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const [openToJoin, setOpenToJoin] = useState(false);

  const meLower = myEmail.toLowerCase();
  const maxTeammates = Math.max(0, maxSize - 1);
  const domainSet = new Set(allowedDomains.map((d) => d.toLowerCase()));

  const validateOne = (raw: string, existing: string[]): { ok: true; email: string } | { ok: false; error: string } => {
    const email = normaliseEmail(raw);
    if (!email) return { ok: false, error: "" };
    if (hasPlusAlias(email)) {
      return { ok: false, error: "Please use a regular email address without '+' aliases." };
    }
    if (!isValidEmail(email)) {
      return { ok: false, error: `"${raw.trim()}" is not a valid email address (e.g. name@university.edu).` };
    }
    if (email === meLower) {
      return { ok: false, error: "You are already included automatically — no need to add your own email." };
    }
    if (existing.includes(email)) {
      return { ok: false, error: `${email} is already added above.` };
    }
    if (domainSet.size > 0) {
      const domain = email.split("@")[1] ?? "";
      if (!domainSet.has(domain)) {
        return {
          ok: false,
          error: `Only ${allowedDomains.map((d) => `@${d}`).join(" or ")} addresses are allowed in this lab.`,
        };
      }
    }
    if (existing.length >= maxTeammates) {
      return { ok: false, error: `Maximum team size reached (${maxSize} members including you).` };
    }
    return { ok: true, email };
  };

  const commitDraft = (): { ok: boolean; nextMembers: string[] } => {
    const raw = draft.trim();
    if (!raw) {
      setHint(null);
      return { ok: true, nextMembers: members };
    }
    // Still support pasting multiple emails separated by commas, semicolons, spaces, or newlines.
    const tokens = raw.split(/[\s,;]+/).filter(Boolean);
    const next = [...members];
    const rejected: string[] = [];
    let firstError: string | null = null;

    for (const tok of tokens) {
      const res = validateOne(tok, next);
      if (res.ok) {
        next.push(res.email);
      } else {
        rejected.push(tok);
        if (res.error && !firstError) firstError = res.error;
      }
    }

    setMembers(next);
    if (firstError) {
      setHint(firstError);
      setDraft(rejected.join(", "));
      return { ok: false, nextMembers: next };
    }
    setDraft("");
    setHint(null);
    return { ok: true, nextMembers: next };
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commitDraft();
    }
  };

  const removeMember = (addr: string) => {
    setMembers((prev) => prev.filter((x) => x !== addr));
    setHint(null);
  };

  const handleSubmit = async (formData: FormData) => {
    const { ok, nextMembers } = commitDraft();
    if (!ok) return;
    formData.set("members", nextMembers.join("\n"));
    formData.set("open_to_join", openToJoin ? "yes" : "no");
    await action(formData);
  };

  const atLimit = members.length >= maxTeammates;

  return (
    <form action={handleSubmit} className="flex flex-col gap-3.5">
      <input type="hidden" name="members" value={members.join("\n")} />
      <input type="hidden" name="open_to_join" value={openToJoin ? "yes" : "no"} />

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label className="label !mb-0 text-xs" htmlFor={`${uid}-email`}>
            Add teammates (optional)
          </label>
          <span className="muted text-[11px] font-semibold tabular-nums">
            {1 + members.length} of {maxSize} members (incl. you)
          </span>
        </div>

        <div className="flex gap-2">
          <input
            id={`${uid}-email`}
            type="text"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            disabled={atLimit}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              if (hint) setHint(null);
            }}
            onKeyDown={onKeyDown}
            placeholder={
              atLimit
                ? "Team is full"
                : allowedDomains.length > 0
                  ? `partner@${allowedDomains[0]}`
                  : "partner@university.edu"
            }
            className="field !min-h-10 !py-1.5 text-sm"
          />
          <button
            type="button"
            disabled={atLimit || draft.trim().length === 0}
            onClick={() => commitDraft()}
            className="btn-secondary btn-sm shrink-0"
          >
            Add
          </button>
        </div>

        {hint ? (
          <p role="alert" className="text-xs font-semibold text-bad">
            {hint}
          </p>
        ) : (
          <p className="muted text-[11px]">
            Type one email at a time and press <b>Add</b> (or leave empty and share the join code afterwards).
          </p>
        )}

        {members.length > 0 && (
          <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Teammates to add">
            {members.map((addr) => (
              <li
                key={addr}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-good/40 bg-good-bg px-2.5 py-1 text-xs font-medium text-fg"
              >
                <span aria-hidden="true" className="text-good font-bold">✓</span>
                <span className="truncate">{addr}</span>
                <button
                  type="button"
                  onClick={() => removeMember(addr)}
                  aria-label={`Remove ${addr}`}
                  className="-mr-1 ml-0.5 inline-flex min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-full text-good hover:bg-surface hover:text-bad"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="label !mb-0 text-xs">Membership access</span>
        <div className="inline-flex rounded-lg border border-line-strong bg-surface-muted p-0.5" role="group" aria-label="Membership access">
          <button
            type="button"
            aria-pressed={!openToJoin}
            onClick={() => setOpenToJoin(false)}
            className={`min-h-10 flex-1 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors sm:min-h-8 ${
              !openToJoin ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
            }`}
          >
            Invite only
          </button>
          <button
            type="button"
            aria-pressed={openToJoin}
            onClick={() => setOpenToJoin(true)}
            className={`min-h-10 flex-1 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors sm:min-h-8 ${
              openToJoin ? "border-accent/50 bg-accent-soft text-accent shadow-[var(--shadow-xs)]" : "border-transparent muted hover:text-fg"
            }`}
          >
            Open to join
          </button>
        </div>
        <p className="muted text-[11px]">
          {openToJoin
            ? "Listed as open in All teams (only team number and free spots — emails stay private) so classmates can click Join until full."
            : "Classmates can only join with your 6-character code or when you add their email."}
        </p>
      </div>

      <SubmitButton className="btn btn-sm w-full" pendingLabel="Creating team…">
        Create team
      </SubmitButton>
    </form>
  );
}
