"use client";

import { useEffect, useRef, useState } from "react";

export type ThemeChoice = "system" | "light" | "dark";

const OPTIONS: { value: ThemeChoice; label: string }[] = [
  { value: "system", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/**
 * Compact 3-way theme switcher (Auto / Light / Dark) persisted in a cookie so SSR
 * renders the chosen theme immediately with zero flash.
 */
export function ThemeToggle({ initialTheme = "system" }: { initialTheme?: ThemeChoice }) {
  const [theme, setTheme] = useState<ThemeChoice>(initialTheme);
  const mounted = useRef(false);

  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const root = document.documentElement;
    if (theme === "system") {
      root.removeAttribute("data-theme");
      document.cookie = "labturns_theme=; path=/; max-age=0; SameSite=Lax";
    } else {
      root.setAttribute("data-theme", theme);
      document.cookie = `labturns_theme=${theme}; path=/; max-age=31536000; SameSite=Lax`;
    }
  }, [theme]);

  return (
    <div role="group" aria-label="Theme" className="inline-flex items-center rounded-lg border border-line bg-surface-muted p-0.5 text-[11px]">
      {OPTIONS.map((opt) => {
        const active = theme === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => setTheme(opt.value)}
            className={`rounded-md px-2 py-1 font-semibold transition-colors ${
              active ? "bg-surface text-fg shadow-[var(--shadow-xs)]" : "muted hover:text-fg"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
