import type { ReactNode } from "react";
import { errorMessage } from "@/lib/error-message";
import { Notice } from "./notice";

interface QueryLike<T> { data: T | undefined; error: unknown; refetch: () => unknown }

/** Shows a query's loading and error states, and `children` once it has data. */
export function QueryState<T>({ query, loading = "Loading…", children }: { query: QueryLike<T>; loading?: string; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (!query.error) return <p role="status" className="py-6 text-sm text-muted-foreground">{loading}</p>;
  return (
    <Notice tone="error">
      {errorMessage(query.error)}{" "}
      <button type="button" className="cursor-pointer font-medium underline" onClick={() => query.refetch()}>Try again</button>
    </Notice>
  );
}
