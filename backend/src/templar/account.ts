import type { Config } from "../config.ts";
import { AppError } from "../errors.ts";
import { fetchJson } from "../http.ts";
import type { FetchLike } from "../http.ts";
import type { TemplarClient } from "../providers/templar.ts";
import { buildCreatePayload } from "./sep53.ts";
import type { UaConfig } from "./sep53.ts";

export const CREATE_DESCRIPTION = "Create your Templar account (signed with your Stellar key; no NEAR wallet or gas needed)";

/** Hash of the latest final NEAR block (base58), from NEAR JSON-RPC `block` — the Templar relayer config has none. */
export async function nearFinalBlockHash(fetchFn: FetchLike, rpcUrl: string): Promise<string> {
  const r = (await fetchJson(fetchFn, "near", rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "userelic", method: "block", params: { finality: "final" } }),
  })) as { result?: { header?: { hash?: unknown } } } | null;
  const hash = r?.result?.header?.hash;
  if (typeof hash !== "string")
    throw new AppError(502, "provider_unavailable", "near returned an unexpected response", { provider: "near", field: "header.hash" });
  return hash;
}

function parseUaConfig(raw: unknown): UaConfig {
  const c = raw as Partial<UaConfig> | null;
  const ok = c && typeof c === "object" && typeof c.executor_id === "string" && typeof c.registry_id === "string" &&
    typeof c.pow_difficulty === "number" && typeof c.chain_id === "string" && typeof c.blockref_max_age_secs === "string" &&
    typeof c.version_key === "string";
  if (!ok) throw new AppError(502, "provider_unavailable", "templar returned an unexpected response", { provider: "templar", field: "universal-account/config" });
  return c as UaConfig;
}

/** Universal-account bootstrap for a Stellar key: builds the SEP-53 create message (used by the flow engine). */
export class AccountService {
  templar: TemplarClient;
  config: Config;
  fetch: FetchLike;
  constructor(templar: TemplarClient, config: Config, fetchFn: FetchLike) {
    this.templar = templar;
    this.config = config;
    this.fetch = fetchFn;
  }

  /**
   * A fresh ua_create message (new NEAR block reference + proof of work) and how long, in seconds, the relayer
   * accepts its block reference (config.blockref_max_age_secs).
   */
  async createMessage(stellarAddress: string): Promise<{ message: string; maxAgeSec: number }> {
    const cfg = parseUaConfig(await this.templar.uaConfig());
    if (!/^[1-9][0-9]{0,6}$/.test(cfg.blockref_max_age_secs))
      throw new AppError(502, "provider_unavailable", "templar returned an unexpected response", { provider: "templar", field: "blockref_max_age_secs" });
    const block = await nearFinalBlockHash(this.fetch, this.config.nearRpcUrl);
    const { message } = await buildCreatePayload(cfg, stellarAddress, block);
    return { message, maxAgeSec: Number(cfg.blockref_max_age_secs) };
  }
}
