import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { AppError, badRequest } from "../errors.ts";
import { fetchJson, isStellarAccount } from "../http.ts";
import type { FetchLike } from "../http.ts";
import type { TemplarClient } from "../providers/templar.ts";
import { buildCreatePayload } from "./sep53.ts";
import type { UaConfig } from "./sep53.ts";

export interface SigningStep { kind: "sep53_message"; message: string; description: string }
export interface EnsureResult { accountId: string; exists: boolean; signing?: SigningStep[] }

const CREATE_DESCRIPTION = "Create your Templar account (signed with your Stellar key; no NEAR wallet or gas needed)";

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

/**
 * Universal-account bootstrap for a Stellar key. Until the flow engine lands (Task 11) `ensure` only reports the
 * account and, when it does not exist yet, the one SEP-53 message the wallet must sign to create it.
 */
export class AccountService {
  templar: TemplarClient;
  config: Config;
  fetch: FetchLike;
  constructor(templar: TemplarClient, config: Config, fetchFn: FetchLike) {
    this.templar = templar;
    this.config = config;
    this.fetch = fetchFn;
  }

  async ensure(_db: Db, stellarAddress: string): Promise<EnsureResult> {
    if (!isStellarAccount(stellarAddress)) throw badRequest("invalid_address", "expected a Stellar G... account address");
    const { accountId, exists } = await this.templar.uaDerive(stellarAddress);
    if (exists) return { accountId, exists };
    const cfg = parseUaConfig(await this.templar.uaConfig());
    const block = await nearFinalBlockHash(this.fetch, this.config.nearRpcUrl);
    const { message } = await buildCreatePayload(cfg, stellarAddress, block);
    return { accountId, exists, signing: [{ kind: "sep53_message", message, description: CREATE_DESCRIPTION }] };
  }
}
