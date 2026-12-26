import type { ReactNode } from "react";

/** Label and value rows. Rows without a value are left out. */
export function DetailList({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid gap-2 rounded-lg bg-muted/50 p-4 text-sm">
      {rows.filter(([, value]) => value !== undefined).map(([label, value]) => (
        <div className="flex justify-between gap-4" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="tabular-numbers text-right font-medium">{value}</dd></div>
      ))}
    </dl>
  );
}
