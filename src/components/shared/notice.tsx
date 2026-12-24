import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const tones = {
  info: "border-border bg-muted/50 text-muted-foreground",
  success: "border-green-200 bg-green-50 text-green-900",
  error: "border-red-200 bg-red-50 text-destructive",
} as const;

/** A short message box. Errors are announced to screen readers at once, other tones politely. */
export function Notice({ tone = "info", className, children }: { tone?: keyof typeof tones; className?: string; children: ReactNode }) {
  return <div role={tone === "error" ? "alert" : "status"} className={cn("rounded-lg border px-4 py-3 text-sm", tones[tone], className)}>{children}</div>;
}
