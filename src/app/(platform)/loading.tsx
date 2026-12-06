export default function PlatformLoading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-6 animate-pulse">
      <div className="flex flex-col gap-2">
        <div className="h-3.5 w-28 rounded bg-line/70" />
        <div className="h-9 w-64 max-w-full rounded bg-line/70" />
        <div className="h-4 w-96 max-w-full rounded bg-surface-muted" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card h-36 bg-surface-muted/40" />
        <div className="card h-36 bg-surface-muted/40" />
      </div>
    </div>
  );
}
