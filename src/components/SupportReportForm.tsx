"use client";

import { useId, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";

type Topic = "bug" | "feature" | "question";

const TOPICS: { value: Topic; label: string }[] = [
  { value: "bug", label: "Bug / issue" },
  { value: "feature", label: "Feature request" },
  { value: "question", label: "Question / help" },
];

/**
 * Direct support / bug-report form in Admin → Advanced.
 * Transparently attaches non-PII lab configuration & viewport/browser context (never student emails or bookings)
 * and lets the admin opt in to allowing the operator to inspect this lab's configuration to troubleshoot.
 */
export function SupportReportForm({
  action,
  contextSummary,
}: {
  action: (formData: FormData) => Promise<void>;
  contextSummary: string;
}) {
  const uid = useId();
  const [topic, setTopic] = useState<Topic>("bug");
  const [message, setMessage] = useState("");
  const [clientInfo] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    return `${window.innerWidth}x${window.innerHeight} · ${navigator.userAgent.slice(0, 140)}`;
  });

  const segBtn = (active: boolean) =>
    `flex-1 cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
      active ? "bg-surface text-fg shadow-[var(--shadow-xs)]" : "muted hover:text-fg"
    }`;

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="topic" value={topic} />
      <input type="hidden" name="client_info" value={clientInfo} />

      <div className="flex flex-col gap-1.5">
        <span className="label text-xs">Topic</span>
        <div className="inline-flex max-w-md rounded-lg border border-line bg-surface-muted p-0.5" role="group" aria-label="Support topic">
          {TOPICS.map((t) => (
            <button
              key={t.value}
              type="button"
              aria-pressed={topic === t.value}
              onClick={() => setTopic(t.value)}
              className={segBtn(topic === t.value)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <label className="label text-xs" htmlFor={`${uid}-msg`}>What happened or what do you need?</label>
        <textarea
          id={`${uid}-msg`}
          name="message"
          rows={4}
          required
          minLength={10}
          maxLength={2000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={
            topic === "bug"
              ? "Describe the page, what you clicked, and what went wrong…"
              : topic === "feature"
                ? "Describe the workflow or improvement you'd like to see…"
                : "Ask anything about setting up or running your lab…"
          }
          className="field text-sm"
        />
      </div>

      <div className="rounded-xl border border-line bg-surface-muted/40 px-3.5 py-2.5 text-xs">
        <p className="font-semibold text-fg">Automatically included context (zero student data)</p>
        <p className="muted mt-0.5 font-mono text-[11px] break-words">{contextSummary}</p>
      </div>

      <label className="flex cursor-pointer items-start gap-2.5 text-xs font-semibold">
        <input type="checkbox" name="allow_inspect" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" />
        <span>
          Grant the platform operator temporary 7-day support access to inspect this lab
          <span className="muted mt-0.5 block font-normal">
            Off by default — leave unchecked if you only want a reply by email. Auto-expires after 7 days and can be revoked anytime in People &amp; access.
          </span>
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="muted text-xs">Sent directly to the platform operator with your admin email as Reply-To.</p>
        <SubmitButton className="btn btn-sm w-full sm:w-auto" disabled={message.trim().length < 10} pendingLabel="Sending…">
          Send report
        </SubmitButton>
      </div>
    </form>
  );
}
