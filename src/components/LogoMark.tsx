/** The LabTurns mark (same drawing as assets/brand/labturns-mark.svg), in theme colours so it follows dark mode. */
export function LogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg width={24} height={24} viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="7" fill="var(--accent)" />
      <path d="M11 8v15h11" fill="none" stroke="var(--accent-fg)" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="21.5" cy="10.5" r="2.8" fill="var(--accent-fg)" opacity="0.6" />
    </svg>
  );
}
