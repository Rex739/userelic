import type { ReactNode } from "react";
import { errorMessage } from "@/lib/error-message";
import { Notice } from "./notice";
import { LoadingSkeleton } from "./loading-skeleton";

interface QueryLike<T> { data: T | undefined; error: unknown; refetch: () => unknown }

/** Shows a query's loading and error states, and `children` once it has data. */
export function QueryState<T>({ query, loading = "Loading…", variant = "lines", children }: { query: QueryLike<T>; loading?: string; variant?: "lines" | "table" | "cards" | "form" | "overview"; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (!query.error) return <LoadingSkeleton label={loading} variant={variant} />;
  return (
    <Notice tone="error">
      {errorMessage(query.error)}{" "}
      <button type="button" className="cursor-pointer font-medium underline" onClick={() => query.refetch()}>Try again</button>
    </Notice>
  );
}
