"use client";

import { useRef, useState } from "react";
import { createProject } from "@/app/(platform)/new/actions";
import { HumanCheckButton } from "@/components/HumanCheckButton";
import { Icon } from "@/components/Icon";
import { MAX_TEMPLATE_BYTES, parseLabTemplate, type LabTemplate } from "@/lib/lab-template";
import { isValidProjectSlug, suggestProjectSlug } from "@/lib/paths";

type Initial = { course_name: string; course_code: string; term_label: string; institution_name: string; project_slug: string; copy_from: string };
type StartMode = "blank" | "copy" | "import";

/**
 * 2-step New Lab form:
 * 1. Pick how to start (Blank lab, Copy existing lab [if any], or Import .json template via drag-and-drop).
 * 2. Fill lab identity & URL code (pre-filled automatically on template import).
 */
export function NewProjectForm({
  sources,
  initial,
  turnstileSiteKey,
}: {
  sources: { id: string; label: string }[];
  initial: Initial;
  turnstileSiteKey?: string;
}) {
  const hasSources = sources.length > 0;
  const [startMode, setStartMode] = useState<StartMode>(initial.copy_from && hasSources ? "copy" : "blank");
  const [copyFrom, setCopyFrom] = useState(initial.copy_from || sources[0]?.id || "");
  const [name, setName] = useState(initial.course_name);
  const [code, setCode] = useState(initial.course_code);
  const [term, setTerm] = useState(initial.term_label);
  const [institution, setInstitution] = useState(initial.institution_name);
  const [slug, setSlug] = useState(initial.project_slug);
  const [slugEdited, setSlugEdited] = useState(Boolean(initial.project_slug));

  const [templateJson, setTemplateJson] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templatePreview, setTemplatePreview] = useState<LabTemplate | null>(null);
  const [templateError, setTemplateError] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const shownSlug = slugEdited ? slug : suggestProjectSlug(code, term);
  const slugOk = isValidProjectSlug(shownSlug);
  const importMissing = startMode === "import" && !templatePreview;
  const copyMissing = startMode === "copy" && !copyFrom;

  async function loadTemplateFile(file: File | null | undefined) {
    setTemplateError("");
    setTemplatePreview(null);
    setTemplateJson("");
    setTemplateName("");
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
      setTemplateName(file.name);
      setTemplatePreview(parsed.template);
      if (!name.trim() && parsed.template.lab.course_name) setName(parsed.template.lab.course_name);
      if (!code.trim() && parsed.template.lab.course_code) setCode(parsed.template.lab.course_code);
      if (!term.trim() && parsed.template.lab.term_label) setTerm(parsed.template.lab.term_label);
    } catch {
      setTemplateError("Could not read that file.");
    }
  }

  function clearTemplate() {
    setTemplateJson("");
    setTemplateName("");
    setTemplatePreview(null);
    setTemplateError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  const cardClass = (selected: boolean) =>
    `flex cursor-pointer flex-col gap-1.5 rounded-xl border-2 p-3.5 text-left transition-all duration-150 ${
      selected
        ? "border-accent bg-accent-soft/55 shadow-[var(--shadow-sm)] ring-1 ring-accent/20"
        : "border-line bg-surface hover:border-line-strong hover:bg-surface-muted/40"
    }`;

  return (
    <form action={createProject} className="card flex flex-col gap-6">
      <input type="hidden" name="start_mode" value={startMode === "copy" ? `copy:${copyFrom}` : startMode} />
      <input type="hidden" name="template_json" value={startMode === "import" ? templateJson : ""} />

      {/* Step 1: Choose starting point */}
      <fieldset className="flex flex-col gap-3">
        <legend className="text-base font-bold text-fg">1. How do you want to start?</legend>
        <div className={`grid gap-3 ${hasSources ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <label className={cardClass(startMode === "blank")}>
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold text-sm text-fg">
                <input
                  type="radio"
                  name="start_choice"
                  checked={startMode === "blank"}
                  onChange={() => setStartMode("blank")}
                  className="accent-[var(--accent)]"
                />
                Blank lab
              </span>
              <Icon name="plus" className="h-4 w-4 text-muted" />
            </span>
            <span className="muted pl-5 text-xs leading-relaxed">
              Start fresh and add hardware, rules, and sessions yourself.
            </span>
          </label>

          {hasSources && (
            <label className={cardClass(startMode === "copy")}>
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold text-sm text-fg">
                  <input
                    type="radio"
                    name="start_choice"
                    checked={startMode === "copy"}
                    onChange={() => setStartMode("copy")}
                    className="accent-[var(--accent)]"
                  />
                  Copy existing
                </span>
                <Icon name="copy" className="h-4 w-4 text-muted" />
              </span>
              <span className="muted pl-5 text-xs leading-relaxed">
                Reuse hardware, rules, and guide from a previous semester.
              </span>
            </label>
          )}

          <label className={cardClass(startMode === "import")}>
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold text-sm text-fg">
                <input
                  type="radio"
                  name="start_choice"
                  checked={startMode === "import"}
                  onChange={() => setStartMode("import")}
                  className="accent-[var(--accent)]"
                />
                Import .json
              </span>
              <Icon name="share" className="h-4 w-4 text-muted" />
            </span>
            <span className="muted pl-5 text-xs leading-relaxed">
              Upload a template file exported from Admin → Advanced.
            </span>
          </label>
        </div>

        {startMode === "copy" && hasSources && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface-muted/40 p-4">
            <label className="label text-sm" htmlFor="copy_source">Copy from lab</label>
            <select
              id="copy_source"
              className="field"
              value={copyFrom}
              onChange={(e) => setCopyFrom(e.target.value)}
            >
              {sources.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
            <p className="muted text-xs">
              Copies hardware types &amp; units, booking rules, guide, and FAQs — never students, bookings, or sessions.
            </p>
          </div>
        )}

        {startMode === "import" && (
          <div className="flex flex-col gap-2">
            <input
              ref={fileInputRef}
              id="template_file"
              type="file"
              accept=".json,application/json"
              onChange={(e) => void loadTemplateFile(e.target.files?.[0])}
              className="sr-only"
            />
            {!templatePreview ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  void loadTemplateFile(e.dataTransfer.files?.[0]);
                }}
                className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                  dragging ? "border-accent bg-accent-soft/50" : "border-line-strong bg-surface-muted/40"
                }`}
              >
                <p className="text-sm font-semibold text-fg">
                  Drop a <code className="font-mono">.json</code> lab template here, or choose a file
                </p>
                <p className="muted max-w-md text-xs">
                  Imports settings, hardware units, recurring schedules, upcoming sessions, and guide FAQs (max 100 KB, zero personal data).
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-secondary btn-sm mt-1"
                >
                  Choose .json file
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-good/40 bg-good-bg px-4 py-3 text-sm text-good">
                <div className="min-w-0">
                  <p className="font-semibold">
                    Loaded <code className="font-mono text-xs">{templateName}</code> — {templatePreview.lab.course_name}
                  </p>
                  <p className="text-xs opacity-90">
                    {templatePreview.hardware.length} hardware/visit {templatePreview.hardware.length === 1 ? "group" : "groups"} ·{" "}
                    {templatePreview.sessions.length} upcoming {templatePreview.sessions.length === 1 ? "session" : "sessions"} ·{" "}
                    {templatePreview.recurring_series.length} recurring {templatePreview.recurring_series.length === 1 ? "schedule" : "schedules"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-secondary btn-sm !min-h-10 text-xs sm:!min-h-8"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={clearTemplate}
                    className="btn-secondary btn-sm !min-h-10 text-xs sm:!min-h-8"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}
            {templateError && <p role="alert" className="text-sm text-bad">{templateError}</p>}
          </div>
        )}
      </fieldset>

      {/* Step 2: Lab identity & URL code */}
      <div className="flex flex-col gap-4 border-t border-line pt-5">
        <h2 className="text-base font-bold text-fg">2. Lab details</h2>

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
              autoCapitalize="characters"
              spellCheck={false}
              className="field uppercase"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="ROB-101"
            />
            <p className="muted mt-1 text-xs">Automatically uppercase. Shown in the top bar, emails and calendar entries.</p>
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
          <label className="label" htmlFor="institution_name">University or institution (optional)</label>
          <input
            id="institution_name"
            name="institution_name"
            maxLength={160}
            className="field"
            value={institution}
            onChange={(e) => setInstitution(e.target.value)}
            placeholder="e.g. Technical University of Munich"
          />
          <p className="muted mt-1 text-xs">Shown on this lab&apos;s Lab contact page as “… at &lt;name&gt;”. Leave empty to omit.</p>
        </div>

        <div>
          <label className="label" htmlFor="project_slug">Lab URL code</label>
          <div className="flex items-stretch">
            <span className="muted flex items-center rounded-l-lg border-[1.5px] border-r-0 border-line-strong bg-surface-muted px-3 font-mono text-sm">/</span>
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
          <p id="slug-help" className={`mt-1 text-xs ${shownSlug && !slugOk ? "text-bad" : "muted"}`}>
            {shownSlug && !slugOk
              ? "Use 3–40 lowercase letters, digits and hyphens, and not a reserved word (admin, demo, sandbox, login, new…)."
              : "Course code + term letter + 2-digit year, e.g. rob-101-f27. Every page of this lab lives under it."}
          </p>
        </div>
      </div>

      <div className="flex flex-col items-end gap-2 border-t border-line pt-4">
        <HumanCheckButton
          siteKey={turnstileSiteKey}
          pendingLabel={startMode === "import" ? "Importing…" : "Creating…"}
          disabled={importMissing || copyMissing || !slugOk}
        >
          {startMode === "import"
            ? "Import & create draft lab"
            : startMode === "copy"
              ? "Copy & create draft lab"
              : "Create draft lab"}
        </HumanCheckButton>
      </div>
    </form>
  );
}
