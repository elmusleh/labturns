"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LOCALE_COOKIE, SUPPORTED_LOCALES, type LocaleCode } from "@/lib/i18n";

/**
 * Compact footer language selector placed next to ThemeToggle.
 * Ready for future locales: adding an entry to SUPPORTED_LOCALES automatically enables switching
 * and persists the user's choice in the `labturns_locale` cookie.
 */
export function LanguageToggle({ initialLocale = "en" }: { initialLocale?: LocaleCode }) {
  const [locale, setLocale] = useState<LocaleCode>(initialLocale);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const menuId = useId();

  const current = SUPPORTED_LOCALES.find((l) => l.code === locale) ?? SUPPORTED_LOCALES[0];

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; SameSite=Lax`;
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (!open) return;
    const onEvent = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") setOpen(false);
        return;
      }
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("click", onEvent);
    document.addEventListener("keydown", onEvent);
    return () => {
      document.removeEventListener("click", onEvent);
      document.removeEventListener("keydown", onEvent);
    };
  }, [open]);

  const selectLocale = (next: LocaleCode) => {
    setLocale(next);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-haspopup="menu"
        aria-label={`Language: ${current.label}`}
        title={`Language: ${current.label}`}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface-muted px-2 text-xs font-semibold text-fg transition-colors hover:border-line-strong hover:text-accent"
      >
        <svg
          width={14}
          height={14}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="h-3.5 w-3.5 text-muted"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
        </svg>
        <span className="tracking-wide">{current.short}</span>
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          className="absolute right-0 bottom-full z-40 mb-1.5 w-48 max-w-[calc(100vw-2rem)] rounded-xl border border-line-strong bg-surface p-1.5 text-left shadow-xl"
        >
          <p className="muted px-2.5 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-wider">Language</p>
          {SUPPORTED_LOCALES.map((opt) => {
            const active = opt.code === locale;
            return (
              <button
                key={opt.code}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => selectLocale(opt.code)}
                className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  active ? "bg-accent-soft text-accent" : "text-fg hover:bg-surface-muted"
                }`}
              >
                <span>
                  {opt.nativeLabel} <span className="muted font-normal">({opt.short})</span>
                </span>
                {active && <span aria-hidden="true">✓</span>}
              </button>
            );
          })}
          {SUPPORTED_LOCALES.length === 1 && (
            <p className="muted mt-1 border-t border-line px-2.5 pt-1.5 pb-0.5 text-[11px]">
              More languages coming soon.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
