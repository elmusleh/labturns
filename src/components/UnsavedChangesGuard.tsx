"use client";

import { useEffect } from "react";

/**
 * Warns before closing or reloading the tab if a long form (such as Admin → Settings)
 * has unsaved edits; clears automatically when the form submits.
 */
export function UnsavedChangesGuard({ formId }: { formId: string }) {
  useEffect(() => {
    const form = document.getElementById(formId);
    if (!form) return;
    let dirty = false;

    const markDirty = () => {
      dirty = true;
    };
    const clearDirty = () => {
      dirty = false;
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = "";
    };

    form.addEventListener("input", markDirty);
    form.addEventListener("change", markDirty);
    form.addEventListener("submit", clearDirty);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      form.removeEventListener("input", markDirty);
      form.removeEventListener("change", markDirty);
      form.removeEventListener("submit", clearDirty);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [formId]);

  return null;
}
