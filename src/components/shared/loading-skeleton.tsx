import { Skeleton } from "@/components/ui/skeleton";

type SkeletonVariant = "lines" | "table" | "cards" | "form" | "overview";

export function LoadingSkeleton({ label = "Loading…", variant = "lines" }: { label?: string; variant?: SkeletonVariant }) {
  return (
    <div role="status" aria-label={label} aria-busy="true">
      <span className="sr-only">{label}</span>
      {variant === "table" ? (
        <div className="overflow-hidden rounded-xl border border-border bg-white">
          <div className="flex gap-6 border-b border-border bg-muted/30 px-5 py-4"><Skeleton className="h-4 w-28" /><Skeleton className="hidden h-4 w-24 sm:block" /><Skeleton className="ml-auto h-4 w-20" /></div>
          {Array.from({ length: 5 }, (_, i) => <div key={i} className="flex items-center gap-4 border-b border-border px-5 py-4 last:border-0"><Skeleton className="h-9 w-9 shrink-0 rounded-xl" /><div className="grid flex-1 gap-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-3 w-36 max-w-full" /></div><Skeleton className="hidden h-4 w-32 sm:block" /><Skeleton className="h-10 w-24" /></div>)}
        </div>
      ) : variant === "cards" || variant === "overview" ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => <div key={i} className="grid gap-4 rounded-xl border border-border bg-white p-5"><Skeleton className="h-4 w-28" /><Skeleton className="h-7 w-32" /><Skeleton className="h-3 w-3/4" /></div>)}
        </div>
      ) : variant === "form" ? (
        <div className="grid gap-5 rounded-xl border border-border bg-white p-5"><Skeleton className="h-5 w-36" />{[0, 1].map((i) => <div key={i} className="grid gap-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-10 w-full" /></div>)}<Skeleton className="h-11 w-40" /></div>
      ) : (
        <div className="grid gap-4 py-4">{[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-3"><Skeleton className="h-9 w-9 shrink-0 rounded-lg" /><div className="grid flex-1 gap-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-1/2" /></div></div>)}</div>
      )}
    </div>
  );
}
