/** Seat dots: filled = taken, empty = free. Text alternative for screen readers. */
export function Seats({ total, taken, closed }: { total: number; taken: number; closed?: boolean }) {
  const free = Math.max(total - taken, 0);
  const label = closed ? `Closed by team, ${taken} of ${total} seats used` : `${free} of ${total} seats free`;
  return (
    <span className="inline-flex items-center gap-1" role="img" aria-label={label} title={label}>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="inline-block h-3.5 w-3.5 rounded-sm border-[1.5px]"
          style={{
            borderColor: i < taken ? "var(--accent)" : "var(--line-strong)",
            background: i < taken ? "var(--accent)" : closed ? "var(--line-strong)" : "var(--seat-empty)",
          }}
        />
      ))}
    </span>
  );
}

export function turnState(t: { kit_available: boolean; seats_total: number; seats_taken: number; closed: boolean }) {
  if (!t.kit_available) return { key: "unavailable", label: "Kit out of service" } as const;
  if (t.closed) return { key: "closed", label: "Closed by team" } as const;
  if (t.seats_taken >= t.seats_total) return { key: "full", label: "Full" } as const;
  if (t.seats_taken === 0) return { key: "free", label: "Free" } as const;
  return { key: "partly", label: `${t.seats_total - t.seats_taken} open` } as const;
}
