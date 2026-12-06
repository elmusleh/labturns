"use client";

import { useState } from "react";
import { createProject } from "@/app/(platform)/new/actions";
import { HumanCheckButton } from "@/components/HumanCheckButton";
import { MAX_TEMPLATE_BYTES, parseLabTemplate, type LabTemplate } from "@/lib/lab-template";
import { isValidProjectSlug, suggestProjectSlug } from "@/lib/paths";

type Initial = { course_name: string; course_code: string; term_label: string; project_slug: string; copy_from: string };

/** New-project form: blank, Sandbox template, copy from an existing lab, or import a .json template. */
export function NewProjectForm({
  sources,
  initial,
  turnstileSiteKey,
}: {
  sources: { id: string; label: string }[];
  initial: Initial;
  turnstileSiteKey?: string;
}) {
  const [name, setName] = useState(initial.course_name);
  const [code, setCode] = useState(initial.course_code);
  const [term, setTerm] = useState(initial.term_label);
  const [slug, setSlug] = useState(initial.project_slug);
  const [slugEdited, setSlugEdited] = useState(Boolean(initial.project_slug));
  const [startMode, setStartMode] = useState<string>(initial.copy_from ? `copy:${initial.copy_from}` : "blank");
  const [templateJson, setTemplateJson] = useState("");
  const [templatePreview, setTemplatePreview] = useState<LabTemplate | null>(null);
  const [templateError, setTemplateError] = useState("");

  const shownSlug = slugEdited ? slug : suggestProjectSlug(code, term);
  const slugOk = isValidProjectSlug(shownSlug);
  const importMissing = startMode === "import" && !templatePreview;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    setTemplateError("");
    setTemplatePreview(null);
    setTemplateJson("");
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_TEMPLATE_BYTES) {
      setTemplateError("File is larger than 100 KB.");
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseLabTemplate(text);
      if (!parsed.ok) {
        setTemplateError(parsed.error);
        return;
      }
      setTemplateJson(text);
      setTemplatePreview(parsed.template);
      if (!name.trim() && parsed.template.lab.course_name) setName(parsed.template.lab.course_name);
      if (!code.trim() && parsed.template.lab.course_code) setCode(parsed.template.lab.course_code);
      if (!term.trim() && parsed.template.lab.term_label) setTerm(parsed.template.lab.term_label);
    } catch {
      setTemplateError("Could not read that file.");
    }
  }

  return (
    <form action={createProject} className="card flex flex-col gap-5">
      <input type="hidden" name="start_mode" value={startMode} />
      <input type="hidden" name="template_json" value={startMode === "import" ? templateJson : ""} />

      <div>
        <label className="label" htmlFor="start_mode_select">Start from</label>
        <select
          id="start_mode_select"
          className="field"
          value={startMode}
          onChange={(e) => {
            const next = e.target.value;
            setStartMode(next);
            if (next === "sandbox" && !name.trim() && !code.trim()) {
              setName("Robotics & Control Lab (Sandbox)");
              setCode("SANDBOX");
              setTerm("Sandbox");
            }
          }}
        >
          <option value="blank">A blank lab</option>
          <option value="sandbox">Official Sandbox template (pre-filled example)</option>
          <option value="import">Import a lab template (.json)</option>
          {sources.map((s) => (
            <option key={s.id} value={`copy:${s.id}`}>Copy of {s.label}</option>
          ))}
        </select>
        <p className="muted mt-1 text-sm">
          {startMode === "import"
            ? "Have an already existing lab template? Upload a .json file exported from Admin → Settings."
            : startMode === "sandbox"
              ? "Pre-fills hardware kits, a no-hardware lab visit option, recurring & upcoming sessions, sample benches, and guide FAQs."
              : "Copying takes over hardware types and units, guide, FAQs, schedule texts, and booking rules — never personal data."}
        </p>
      </div>

      {startMode === "import" && (
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-muted/40 p-4">
          <label className="label text-sm" htmlFor="template_file">Lab template file (.json)</label>
          <input
            id="template_file"
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-fg hover:file:bg-surface-muted"
          />
          {templateError && <p role="alert" className="text-sm text-bad">{templateError}</p>}
          {templatePreview && (
            <p className="rounded-md border border-good/35 bg-good-bg px-3 py-2 text-xs text-good">
              Ready to import: <b>{templatePreview.lab.course_name}</b> · {templatePreview.hardware.length} hardware/visit{" "}
              {templatePreview.hardware.length === 1 ? "group" : "groups"} · {templatePreview.sessions.length} upcoming{" "}
              {templatePreview.sessions.length === 1 ? "session" : "sessions"} · {templatePreview.recurring_series.length} recurring{" "}
              {templatePreview.recurring_series.length === 1 ? "schedule" : "schedules"}.
            </p>
          )}
        </div>
      )}

      <div>
        <label className="label" htmlFor="course_name">Course or lab name</label>
        <input
          id="course_name"
          name="course_name"
          required
          maxLength={200}
          className="field"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Robotics & Control Lab (ROB-101)"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="course_code">Short code</label>
          <input
            id="course_code"
            name="course_code"
            maxLength={24}
            className="field"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ROB-101"
          />
          <p className="muted mt-1 text-sm">Shown in the top bar, emails and calendar entries.</p>
        </div>
        <div>
          <label className="label" htmlFor="term_label">Term / semester</label>
          <input
            id="term_label"
            name="term_label"
            maxLength={60}
            className="field"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            placeholder="Fall 2027/2028"
          />
        </div>
      </div>

      <div>
        <label className="label" htmlFor="project_slug">Lab URL code</label>
        <div className="flex items-stretch">
          <span className="muted flex items-center rounded-l-lg border border-r-0 border-line bg-surface-muted px-3 font-mono text-sm">/</span>
          <input
            id="project_slug"
            name="project_slug"
            required
            maxLength={40}
            className="field !rounded-l-none font-mono"
            value={shownSlug}
            onChange={(e) => {
              setSlug(e.target.value.toLowerCase());
              setSlugEdited(true);
            }}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="slug-help"
          />
        </div>
        <p id="slug-help" className={`mt-1 text-sm ${shownSlug && !slugOk ? "text-bad" : "muted"}`}>
          {shownSlug && !slugOk
            ? "Use 3–40 lowercase letters, digits and hyphens, and not a reserved word (admin, demo, sandbox, login, new…)."
            : "Course code + term letter + 2-digit year, e.g. rob-101-f27. Every page of this lab lives under it."}
        </p>
      </div>

      <div className="flex flex-col items-end gap-2 border-t border-line pt-4">
        <HumanCheckButton
          siteKey={turnstileSiteKey}
          pendingLabel={startMode === "import" ? "Importing…" : "Creating…"}
          disabled={importMissing || !slugOk}
        >
          {startMode === "import"
            ? "Import lab from template"
            : startMode === "sandbox"
              ? "Create from Sandbox template"
              : "Create draft lab"}
        </HumanCheckButton>
      </div>
    </form>
  );
}
