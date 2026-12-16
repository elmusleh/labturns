"use client";

import { useEffect, useState } from "react";

/** Floating circular "back to top" button shown after scrolling down ~400px. */
export function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 400);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (!visible) return null;

  const scrollToTop = () => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  };

  return (
    <button
      type="button"
      onClick={scrollToTop}
      aria-label="Back to top"
      title="Back to top"
      className="no-print fixed bottom-16 right-4 z-20 grid h-11 w-11 cursor-pointer place-items-center rounded-full border border-line-strong bg-surface text-fg shadow-md transition hover:border-accent hover:bg-accent-soft hover:text-accent focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent sm:bottom-6 sm:right-6"
    >
      <svg width={20} height={20} viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 19V5" />
        <path d="m5 12 7-7 7 7" />
      </svg>
    </button>
  );
}
