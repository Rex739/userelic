import Link from "next/link";
import { AssetLabel } from "@/components/shared/asset-label";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Asset } from "@/services/api/assets";

export function AssetList({ assets }: { assets: Asset[] }) {
  return (
    <Card className="overflow-hidden border-border bg-white">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <caption className="sr-only">Available real-world assets</caption>
          <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-5 py-4 font-medium">Asset</th>
              <th scope="col" className="px-5 py-4 font-medium">Issuer</th>
              <th scope="col" className="px-5 py-4 font-medium">Details and risks</th>
              <th scope="col" className="px-5 py-4 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {assets.map((asset) => (
              <tr key={asset.id} className="align-middle">
                <th scope="row" className="min-w-[190px] px-5 py-4 font-normal"><AssetLabel code={asset.code} detail={asset.exposure} /></th>
                <td className="min-w-[150px] px-5 py-4 text-muted-foreground">{asset.provider}</td>
                <td className="max-w-[420px] px-5 py-4 text-xs leading-relaxed text-muted-foreground">{asset.notes || "—"}</td>
                <td className="whitespace-nowrap px-5 py-4 text-right">
                  {asset.routes.buy.state !== "disabled"
                    ? <Button asChild className="whitespace-nowrap"><Link href={`/explore/${asset.contractId}`}>View and buy</Link></Button>
                    : <Button variant="outline" className="whitespace-nowrap" disabled>Not available to buy</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
