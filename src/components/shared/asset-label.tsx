import { CircleDollarSign, Landmark } from "lucide-react";
import { cn } from "@/lib/utils";

/** Icon, code and one line of detail: how an asset is shown in every list. */
export function AssetLabel({ code, detail, isCash = false }: { code: string; detail: string; isCash?: boolean }) {
  const Icon = isCash ? CircleDollarSign : Landmark;
  return (
    <div className="holding-name">
      <span className={cn("asset-icon", isCash && "cash-icon")}><Icon size={19} aria-hidden="true" /></span>
      <div><strong>{code}</strong><small>{detail}</small></div>
    </div>
  );
}
