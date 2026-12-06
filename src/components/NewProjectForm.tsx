"use client";

import { useState } from "react";
import { createProject } from "@/app/(platform)/new/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { isValidProjectSlug, suggestProjectSlug } from "@/lib/paths";

type Initial = { course_name: string; course_code: string; term_label: string; project_slug: string; copy_from: string };

/** New-project form: the URL code follows the short code and term until edited by hand. */
export function NewProjectForm({ sources, initial }: { sources: { id: string; label: string }[]; initial: Initial }) {
  const [code, setCode] = useState(initial.course_code);
  const [term, setTerm] = useState(initial.term_label);
  const [slug, setSlug] = useState(initial.project_slug);
  const [slugEdited, setSlugEdited] = useState(Boolean(initial.project_slug));
  const shownSlug = slugEdited ? slug : suggestProjectSlug(code, term);
  const slugOk = isValidProjectSlug(shownSlug);

  return (
    <form action={createProject} className="card flex flex-col gap-5">
      <div>
        <label className="label" htmlFor="course_name">Course or lab name</label>
        <input id="course_name" name="course_name" required maxLength={200} className="field" defaultValue={initial.course_name}
          placeholder="Advanced Methods in Control Engineering (MRO-M-1)" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="course_code">Short code</label>
          <input id="course_code" name="course_code" maxLength={24} className="field" value={code} onChange={(e) => setCode(e.target.value)} placeholder="MRO-M-1" />
          <p className="muted mt-1 text-sm">Shown in the top bar, emails and calendar entries.</p>
        </div>
        <div>
          <label className="label" htmlFor="term_label">Term / semester</label>
          <input id="term_label" name="term_label" maxLength={60} className="field" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Fall 2027/2028" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="project_slug">Lab URL code</label>
        <div className="flex items-stretch">
          <span className="muted flex items-center rounded-l-lg border border-r-0 border-line bg-surface-muted px-3 font-mono text-sm">/</span>
          <input
            id="project_slug" name="project_slug" required maxLength={40} className="field !rounded-l-none font-mono"
            value={shownSlug} onChange={(e) => { setSlug(e.target.value.toLowerCase()); setSlugEdited(true); }}
            pattern="[a-z0-9]+(-[a-z0-9]+)*" autoCapitalize="none" spellCheck={false} aria-describedby="slug-help"
          />
        </div>
        <p id="slug-help" className={`mt-1 text-sm ${shownSlug && !slugOk ? "text-bad" : "muted"}`}>
          {shownSlug && !slugOk
            ? "Use 3–40 lowercase letters, digits and hyphens, and not a reserved word (admin, login, new…)."
            : "Course code + term letter + 2-digit year, e.g. mro-m-1-f27. Every page of this lab lives under it."}
        </p>
      </div>
      <div>
        <label className="label" htmlFor="copy_from">Start from</label>
        <select id="copy_from" name="copy_from" className="field" defaultValue={initial.copy_from}>
          <option value="">A blank lab</option>
          {sources.map((s) => <option key={s.id} value={s.id}>Copy of {s.label}</option>)}
        </select>
        <p className="muted mt-1 text-sm">
          Copying takes over the hardware types and units, guide, FAQs, schedule texts, and booking rules. Never people,
          sessions, or bookings: add the new dates under Sessions.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
        <SubmitButton pendingLabel="Creating…">Create draft lab</SubmitButton>
      </div>
    </form>
  );
}
