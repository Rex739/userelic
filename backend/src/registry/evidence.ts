import { readFileSync } from "node:fs";
import type { Network } from "../config.ts";

export interface Evidence { assetId: string; route: string; network: Network; hashes: string[]; at: string }

export function loadEvidence(path: string): Evidence[] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`invalid evidence file ${path}: ${(e as Error).message}`);
  }
  if (!Array.isArray(data)) throw new Error(`invalid evidence file ${path}: expected an array`);
  for (const e of data) {
    if (!e || typeof e.assetId !== "string" || typeof e.route !== "string" || typeof e.network !== "string"
      || typeof e.at !== "string" || !Array.isArray(e.hashes) || !e.hashes.every((h: unknown) => typeof h === "string"))
      throw new Error(`invalid evidence entry in ${path}: ${JSON.stringify(e)}`);
  }
  return data as Evidence[];
}
