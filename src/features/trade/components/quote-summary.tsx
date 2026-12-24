import { Notice } from "@/components/shared/notice";
import { formatUnits, formatUsd } from "@/lib/money";
import type { Quote } from "@/services/api/swap";

interface QuoteSummaryProps { quote: Quote; codeOut: string; setupFee: { amount: string; decimals: number } | undefined }

export function QuoteSummary({ quote, codeOut, setupFee }: QuoteSummaryProps) {
  const total = setupFee && BigInt(quote.amountIn) + BigInt(setupFee.amount);
  const lines: [string, string][] = [
    ["You receive about", `${formatUnits(quote.amountOut, quote.decimalsOut)} ${codeOut}`],
    ["You receive at least", `${formatUnits(quote.minOut, quote.decimalsOut)} ${codeOut}`],
    ["Price impact", `${Number(quote.priceImpactPct).toFixed(2)}%`],
    ...(setupFee && total ? [
      ["One-off wallet setup fee", formatUsd(setupFee.amount, setupFee.decimals)],
      ["Total you pay", formatUsd(total, quote.decimalsIn)],
    ] satisfies [string, string][] : []),
  ];
  return (
    <>
      <dl className="grid gap-2 rounded-lg bg-muted/50 p-4 text-sm">
        {lines.map(([label, value]) => (
          <div className="flex justify-between gap-4" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="tabular-numbers font-medium">{value}</dd></div>
        ))}
      </dl>
      {quote.risk.level === "high" && <Notice tone="error">This trade is large for the market and would get a poor price. Try a smaller amount.</Notice>}
    </>
  );
}
