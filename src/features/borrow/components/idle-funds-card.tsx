import { AssetLabel } from "@/components/shared/asset-label";
import { DetailList } from "@/components/shared/detail-list";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatUnits, formatUsd } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import type { IdleFunds } from "@/services/api/lending";

interface IdleFundsCardProps {
  funds: IdleFunds;
  asset: Asset;
  valueDecimals: number;
  /** Undefined when the fee is not known until the transfer is prepared. */
  fee: string | undefined;
  open: boolean;
  busy: boolean;
  onReturn: () => void;
  onUse?: () => void;
}

export function IdleFundsCard({ funds, asset, valueDecimals, fee, open, busy, onReturn, onUse }: IdleFundsCardProps) {
  return (
    <Card className="overview-card grid content-start gap-4 text-sm">
      <AssetLabel code={asset.code} detail="In your lending account, not in a loan" />
      <DetailList rows={[
        ["Amount", `${formatUnits(funds.amount, funds.decimals)} ${asset.code}${funds.value === null ? "" : ` (${formatUsd(funds.value, valueDecimals)})`}`],
        ["Transfer fee", fee === undefined ? "Shown before you confirm" : `${formatUnits(fee, funds.decimals)} ${asset.code}`],
      ]} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={!open || busy} onClick={onReturn}>Send to my wallet</Button>
        {onUse && <Button variant="outline" disabled={busy} onClick={onUse}>Use for a loan</Button>}
      </div>
    </Card>
  );
}
