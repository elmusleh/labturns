"use client";

import { useRef, useState } from "react";

export type FaqItem = {
  q: string;
  a: string;
};

type Row = FaqItem & { key: number };

/** Admin editor for adding, editing, reordering, and removing /guide FAQ items. */
export function GuideFaqsEditor({ initial }: { initial: FaqItem[] }) {
  const hiddenRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>(() => initial.map((item, i) => ({ ...item, key: i + 1 })));
  const [nextKey, setNextKey] = useState(initial.length + 1);

  const notifyDirty = () => {
    hiddenRef.current?.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const add = () => {
    setRows((prev) => [...prev, { key: nextKey, q: "", a: "" }]);
    setNextKey((k) => k + 1);
    notifyDirty();
  };

  const update = (key: number, field: "q" | "a", value: string) => {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  };

  const remove = (key: number) => {
    setRows((prev) => prev.filter((r) => r.key !== key));
    notifyDirty();
  };

  const move = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    setRows((prev) => {
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      return copy;
    });
    notifyDirty();
  };

  const serialized = JSON.stringify(
    rows
      .map(({ q, a }) => ({ q: q.trim(), a: a.trim() }))
      .filter((x) => x.q.length > 0 && x.a.length > 0),
  );

  return (
    <div className="flex flex-col gap-3">
      <input ref={hiddenRef} type="hidden" name="guide_faqs" value={serialized} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="muted text-sm">Shown as expandable items at the bottom of /guide. Empty items are ignored when saving.</p>
        <button type="button" onClick={add} className="btn-secondary btn-sm">
          + Add question
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="muted rounded-md border border-dashed border-line px-3 py-3 text-sm">
          No FAQ items. Click <b>+ Add question</b> to add one, or leave empty to hide the Questions section on /guide.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r, idx) => (
            <li key={r.key} className="flex flex-col gap-2 rounded-lg border border-line bg-bg/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="muted text-xs font-semibold">Question {idx + 1}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => move(idx, -1)}
                    disabled={idx === 0}
                    aria-label={`Move question ${idx + 1} up`}
                    title="Move up"
                    className="btn-secondary !min-h-10 !w-10 !p-0 text-xs disabled:opacity-40 sm:!min-h-8 sm:!w-8"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => move(idx, 1)}
                    disabled={idx === rows.length - 1}
                    aria-label={`Move question ${idx + 1} down`}
                    title="Move down"
                    className="btn-secondary !min-h-10 !w-10 !p-0 text-xs disabled:opacity-40 sm:!min-h-8 sm:!w-8"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(r.key)}
                    aria-label={`Remove question ${idx + 1}`}
                    title="Remove question"
                    className="btn-danger !min-h-10 !w-10 !p-0 sm:!min-h-8 sm:!w-8"
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="h-3.5 w-3.5"
                    >
                      <path d="M3 6h18" />
                      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                      <path d="M10 11v6M14 11v6" />
                    </svg>
                  </button>
                </div>
              </div>
              <input
                type="text"
                maxLength={300}
                value={r.q}
                onChange={(e) => update(r.key, "q", e.target.value)}
                placeholder="Question…"
                className="field !min-h-10 !py-1.5 text-sm font-medium"
              />
              <textarea
                rows={2}
                maxLength={1500}
                value={r.a}
                onChange={(e) => update(r.key, "a", e.target.value)}
                placeholder="Answer…"
                className="field !min-h-16 !py-1.5 text-sm"
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
