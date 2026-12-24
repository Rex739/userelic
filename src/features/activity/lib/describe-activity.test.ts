import { expect, it } from "vitest";
import type { Asset } from "@/services/api/assets";
import type { ActivityItem } from "@/services/api/transactions";
import { describeActivity } from "./describe-activity";

const assets = [{ id: "u", code: "USDC", decimals: 7 }, { id: "j", code: "deJAAA", decimals: 18 }] as Asset[];
const item = (kind: string, trade: ActivityItem["trade"] = null) => ({ kind, trade }) as ActivityItem;

it("describes trades with the received asset's own decimals", () => {
  expect(describeActivity(item("swap", { side: "buy", assetId: "j", amountIn: "10000000", amountOut: "1500000000000000000" }), assets))
    .toEqual({ title: "Bought deJAAA", amount: "about 1.5 deJAAA", incoming: false });
  expect(describeActivity(item("swap", { side: "sell", assetId: "j", amountIn: "1", amountOut: "20000000" }), assets))
    .toEqual({ title: "Sold deJAAA", amount: "about 2 USDC", incoming: true });
});

it("falls back for unknown kinds and assets", () => {
  expect(describeActivity(item("withdrawal"), assets).title).toBe("Withdrawal");
  expect(describeActivity(item("something_new"), assets).title).toBe("Transaction");
  expect(describeActivity(item("swap", { side: "buy", assetId: "gone", amountIn: "1", amountOut: "1" }), assets).title).toBe("Trade");
});

it("describes payments read from the network", () => {
  const transfer = { code: "yUSDC", amount: "2500000", decimals: 7 };
  const line = (kind: string) => describeActivity({ kind, trade: null, transfer } as ActivityItem, assets);
  expect(line("received")).toEqual({ title: "Received yUSDC", amount: "0.25 yUSDC", incoming: true });
  expect(line("sent")).toEqual({ title: "Sent yUSDC", amount: "0.25 yUSDC", incoming: false });
  expect(line("converted").title).toBe("Converted to yUSDC");
});
