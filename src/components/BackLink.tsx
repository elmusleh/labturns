import Link from "next/link";

type Props = {
  href: string;
  label: string;
};

/** Consistent back navigation link with a crisp left arrow icon. */
export function BackLink({ href, label }: Props) {
  return (
    <nav aria-label="Back" className="no-print">
      <Link
        href={href}
        prefetch={false}
        className="group inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 py-1 -ml-2 text-sm font-medium text-muted no-underline transition-colors hover:bg-accent-soft/60 hover:text-accent"
      >
        <svg
          width={16}
          height={16}
          aria-hidden="true"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-4 w-4 shrink-0 transition-transform group-hover:-translate-x-0.5"
        >
          <path d="M12.5 15 7.5 10l5-5" />
        </svg>
        <span>{label}</span>
      </Link>
    </nav>
  );
}
