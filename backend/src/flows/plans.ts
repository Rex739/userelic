/*
 * Step lists for each flow type (spec §10 flow boundaries). Pure: no I/O.
 *
 * Step kinds (flow_steps.kind):
 *   stellar_tx    user signs a Stellar transaction (a payment to the bridge deposit address + memo); backend submits it.
 *   ua_sign       user signs a SEP-53 message; backend submits it to the Templar relayer as ua_create or ua_execute.
 *   prepare       backend calls a Templar prepare endpoint and expands the result into ua_sign steps right after it.
 *   wait_deposit  backend polls the bridge until the stellar_tx deposit is credited.
 *   wait_withdraw backend polls the bridge until the withdrawal reaches Stellar.
 *   intent_sign   user signs a SEP-53 message that withdraws through HOT; backend has HOT carry it out.
 *   wait_payout   backend has HOT pay out the withdrawal and checks HOT's contract on Stellar until it is paid.
 * Assets cross by Templar's bridge or HOT's (`via`, see TemplarClient.bridgeTokens); steps without `via` use Templar's.
 * XOXNO loans (`provider: "xoxno"`) are on Stellar itself, so each action is one stellar_tx calling its contract.
 * Relayer polling (the brief's wait_submission) happens inside the ua_sign step itself: a pending submission leaves
 * the step `submitted` and is re-sent under the same Idempotency-Key until it is terminal.
 */
import type { BridgeName } from "../providers/templar.ts";
import type { XoxnoAction } from "../providers/xoxno.ts";
import { CREATE_DESCRIPTION } from "../templar/account.ts";

export type FlowType = "deposit" | "borrow" | "repay" | "withdraw" | "return" | "account";
export type StepKind = "stellar_tx" | "ua_sign" | "prepare" | "wait_deposit" | "wait_withdraw" | "intent_sign" | "wait_payout";
export type PrepareStepKind = "borrow" | "repay" | "collateral_deposit" | "collateral_withdraw" | "bridge_withdraw" | "hot_withdraw";

/** Flow-wide parameters stored in flows.params. Amounts are decimal-integer strings in base units. */
export interface FlowParams {
  /** Absent for Templar. */
  provider?: "xoxno";
  accountId?: string; // Templar universal account (derived; may not exist yet when the flow starts)
  marketId?: string;
  collateralAsset?: string; // Templar asset ids, e.g. nep245:v2_1.omni.hot.tg:<token>
  borrowAsset?: string;
  collateralRegistryId?: string; // registry ids of the same assets on Stellar
  borrowRegistryId?: string;
  amount?: string;
  collateralAmount?: string;
  borrowAmount?: string;
  /** Use money already in the lending account instead of bridging it in from Stellar. */
  fromAccount?: boolean;
  returnAsset?: string; // Templar asset id a `return` flow sends back
  /** Which bridge carries each asset. */
  collateralVia?: BridgeName;
  borrowVia?: BridgeName;
  returnVia?: BridgeName;
}

export type StepInput =
  | { assetId: string; templarAssetId: string; amount: string; via?: BridgeName } // stellar_tx
  | { xoxno: XoxnoAction; assetId: string; amount: string } // stellar_tx (a call to XOXNO)
  | { submitKind: "ua_create" } // ua_sign
  | { submitKind: "ua_execute"; txJson: string } // ua_sign (expanded from a prepare)
  | { prepareKind: PrepareStepKind; amount: string; withCollateral?: string; templarAssetId?: string } // prepare
  | { templarAssetId: string; amount: string } // wait_deposit, intent_sign
  | Record<string, never>; // wait_withdraw, wait_payout

export interface PlannedStep { kind: StepKind; description: string; input: StepInput }

const createAccount = (): PlannedStep => ({ kind: "ua_sign", description: CREATE_DESCRIPTION, input: { submitKind: "ua_create" } });

function bridgeIn(registryId: string, templarAssetId: string, amount: string, what: string, via: BridgeName = "templar"): PlannedStep[] {
  return [
    { kind: "stellar_tx", description: `Send ${what} to the ${via === "hot" ? "HOT" : "Templar"} bridge`, input: { assetId: registryId, templarAssetId, amount, via } },
    { kind: "wait_deposit", description: `Wait for the bridge to credit your ${what}`, input: { templarAssetId, amount } },
  ];
}

const prepare = (prepareKind: PrepareStepKind, amount: string, description: string, extra: { withCollateral?: string; templarAssetId?: string } = {}): PlannedStep =>
  ({ kind: "prepare", description, input: { prepareKind, amount, ...extra } });

/** Bridge `templarAssetId` from the universal account back to the user's Stellar address. */
const bridgeOut = (templarAssetId: string, amount: string, what: string, via: BridgeName = "templar"): PlannedStep[] => via === "hot" ? [
  prepare("hot_withdraw", amount, `Prepare sending ${what} back to Stellar`, { templarAssetId }),
  { kind: "intent_sign", description: `Send ${what} back to your Stellar account`, input: { templarAssetId, amount } },
  { kind: "wait_payout", description: `Wait for the bridge to deliver ${what} to your Stellar account`, input: {} },
] : [
  prepare("bridge_withdraw", amount, `Prepare sending ${what} back to Stellar`, { templarAssetId }),
  { kind: "wait_withdraw", description: `Wait for the bridge to deliver ${what} to your Stellar account`, input: {} },
];

const need = (v: string | undefined, field: string): string => {
  if (!v) throw new Error(`plan: missing ${field}`);
  return v;
};

function planXoxno(type: FlowType, p: FlowParams): PlannedStep[] {
  const step = (action: XoxnoAction, assetId: string | undefined, amount: string | undefined, description: string): PlannedStep =>
    ({ kind: "stellar_tx", description, input: { xoxno: action, assetId: need(assetId, "assetId"), amount: need(amount, "amount") } });
  const supply = (amount: string | undefined) => step("supply", p.collateralRegistryId, amount, "Deposit your collateral with XOXNO");
  switch (type) {
    case "deposit": return [supply(p.amount)];
    case "borrow": return [...(p.collateralAmount ? [supply(p.collateralAmount)] : []), step("borrow", p.borrowRegistryId, p.borrowAmount, "Borrow USDC from XOXNO")];
    case "repay": return [step("repay", p.borrowRegistryId, p.amount, "Repay USDC to XOXNO")];
    case "withdraw": return [step("withdraw", p.collateralRegistryId, p.amount, "Take your collateral back from XOXNO")];
    default: throw new Error(`plan: XOXNO has no ${type} action`);
  }
}

/** The steps of a new flow. `accountExists` false prepends the universal-account creation signature. */
export function planFlow(type: FlowType, p: FlowParams, accountExists: boolean): PlannedStep[] {
  if (p.provider === "xoxno") return planXoxno(type, p);
  const head = accountExists ? [] : [createAccount()];
  switch (type) {
    case "account":
      return head;
    case "deposit":
      return [
        ...head,
        ...(p.fromAccount ? [] : bridgeIn(need(p.collateralRegistryId, "collateralRegistryId"), need(p.collateralAsset, "collateralAsset"), need(p.amount, "amount"), "collateral", p.collateralVia)),
        prepare("collateral_deposit", need(p.amount, "amount"), "Prepare the collateral deposit"),
      ];
    case "borrow":
      return [
        ...head,
        ...(p.collateralAmount && !p.fromAccount
          ? bridgeIn(need(p.collateralRegistryId, "collateralRegistryId"), need(p.collateralAsset, "collateralAsset"), p.collateralAmount, "collateral", p.collateralVia)
          : []),
        prepare("borrow", need(p.borrowAmount, "borrowAmount"), "Prepare the borrow",
          p.collateralAmount ? { withCollateral: p.collateralAmount } : {}),
        ...bridgeOut(need(p.borrowAsset, "borrowAsset"), need(p.borrowAmount, "borrowAmount"), "the borrowed USDC", p.borrowVia),
      ];
    case "repay":
      return [
        ...head,
        ...(p.fromAccount ? [] : bridgeIn(need(p.borrowRegistryId, "borrowRegistryId"), need(p.borrowAsset, "borrowAsset"), need(p.amount, "amount"), "USDC", p.borrowVia)),
        prepare("repay", need(p.amount, "amount"), "Prepare the repayment"),
      ];
    case "withdraw":
      return [
        ...head,
        prepare("collateral_withdraw", need(p.amount, "amount"), "Prepare the collateral withdrawal"),
        ...bridgeOut(need(p.collateralAsset, "collateralAsset"), need(p.amount, "amount"), "the collateral", p.collateralVia),
      ];
    case "return":
      return [...head, ...bridgeOut(need(p.returnAsset, "returnAsset"), need(p.amount, "amount"), "your money", p.returnVia)];
  }
}
