// Loading skeletons — replace bare "Loading…" text with shimmer blocks
// that match the final layout, so pages don't jump when data lands.
//
//   if (loading) return <SkeletonRows rows={6} />;
//   {loading ? <SkeletonCards count={3} /> : <Stats data={data} />}

export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-md bg-slate-100 dark:bg-slate-800/60 ${className}`}
    />
  );
}

// A few stacked text lines (last one shorter).
export function SkeletonText({
  lines = 3,
  className = "",
}: {
  lines?: number;
  className?: string;
}) {
  return (
    <div className={`space-y-2 ${className}`}>
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton
          key={i}
          className={`h-3.5 ${i === lines - 1 ? "w-2/3" : "w-full"}`}
        />
      ))}
    </div>
  );
}

// Stacked rows — stand-in for a table/list while it loads.
export function SkeletonRows({
  rows = 6,
  className = "",
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div className={`space-y-2 ${className}`}>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-11 w-full" />
      ))}
    </div>
  );
}

// Card grid placeholder — stat cards, summaries, etc.
export function SkeletonCards({
  count = 3,
  className = "grid grid-cols-2 gap-3 sm:grid-cols-4",
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div className={className}>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <Skeleton className="h-3 w-20" />
          <Skeleton className="mt-3 h-6 w-16" />
        </div>
      ))}
    </div>
  );
}
