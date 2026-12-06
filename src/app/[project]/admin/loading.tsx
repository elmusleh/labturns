export default function AdminLoading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-6 animate-pulse">
      <div className="flex flex-col gap-2">
        <div className="h-8 w-44 rounded bg-line/70" />
        <div className="h-4 w-96 max-w-full rounded bg-surface-muted" />
      </div>
      <div className="card flex flex-col gap-3">
        <div className="h-5 w-40 rounded bg-line/70" />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="h-10 rounded bg-surface-muted" />
          <div className="h-10 rounded bg-surface-muted" />
          <div className="h-10 rounded bg-surface-muted" />
        </div>
      </div>
      <div className="card h-48 bg-surface-muted/40" />
    </div>
  );
}
