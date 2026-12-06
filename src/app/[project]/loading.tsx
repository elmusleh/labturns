export default function ProjectLoading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-6 animate-pulse">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-2">
          <div className="h-3.5 w-36 rounded bg-line/70" />
          <div className="h-9 w-56 max-w-full rounded bg-line/70" />
          <div className="h-4 w-80 max-w-full rounded bg-surface-muted" />
        </div>
        <div className="h-9 w-28 rounded-lg bg-surface-muted" />
      </div>
      <div className="flex flex-col gap-4">
        <div className="card h-40 bg-surface-muted/40" />
        <div className="card h-40 bg-surface-muted/40" />
      </div>
    </div>
  );
}
