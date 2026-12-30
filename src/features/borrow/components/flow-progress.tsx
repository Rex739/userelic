"use client";

import { Check, CircleCheck, CircleX, LoaderCircle, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { Notice } from "@/components/shared/notice";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/error-message";
import { cn } from "@/lib/utils";
import type { LendingFlow } from "@/services/api/lending";
import { currentStep } from "../lib/run-flow";

export const flowTitles: Record<LendingFlow["type"], string> = {
  account: "Opening your lending account", deposit: "Adding collateral", borrow: "Borrowing USDC", repay: "Repaying your loan", withdraw: "Taking back collateral", return: "Sending money back to your wallet",
};
const successTitles: Record<LendingFlow["type"], string> = {
  account: "Lending account opened", deposit: "Collateral added", borrow: "Loan completed", repay: "Repayment completed", withdraw: "Collateral returned", return: "Transfer completed",
};

interface FlowProgressProps {
  flow?: LendingFlow;
  running: boolean;
  error: unknown;
  newFee?: string;
  open: boolean;
  onContinue: () => void;
  onCancel: () => void;
  onClose: () => void;
}

export function FlowProgress({ flow, running, error, newFee, open, onContinue, onCancel, onClose }: FlowProgressProps) {
  const waiting = flow && currentStep(flow)?.status === "awaiting_signature";
  const success = flow?.status === "succeeded";
  return <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="flow-dialog-overlay" />
      <Dialog.Content className="flow-dialog">
        <Dialog.Close className="flow-dialog-close" aria-label="Close"><X size={18} /></Dialog.Close>
        {success && <CircleCheck className="text-green-700" size={32} aria-hidden="true" />}
        <Dialog.Title className="flow-dialog-title">{success ? successTitles[flow.type] : flow ? flowTitles[flow.type] : "Preparing your transaction"}</Dialog.Title>
        <Dialog.Description className="flow-dialog-description">{success ? "Your transaction was confirmed." : "Follow the steps below. You can close this window and return later."}</Dialog.Description>
        {flow && <ol className="grid gap-3 text-sm">
          {flow.steps.map((step) => {
            const active = flow.status === "active" && step.position === flow.currentStep;
            return <li key={step.position} aria-current={active ? "step" : undefined} className={cn("flex items-center gap-3", !active && step.status !== "succeeded" && "text-muted-foreground")}>
              <span className="grid size-5 shrink-0 place-items-center">{step.status === "succeeded" ? <Check size={16} className="text-green-700" aria-label="Done" /> : step.status === "failed" ? <CircleX size={16} className="text-destructive" aria-label="Failed" /> : active && running ? <LoaderCircle size={16} className="animate-spin" aria-label="In progress" /> : <span className="size-2 rounded-full bg-border" />}</span>{step.description}
            </li>;
          })}
        </ol>}
        {!flow && running && <div className="flex items-center gap-3 text-sm"><LoaderCircle className="animate-spin" size={18} /> Preparing your transaction…</div>}
        {running && <Notice>You can continue in the background. If another signature is needed, return to this page to continue.</Notice>}
        {newFee && <Notice>This transfer costs {newFee}, taken from what you receive. Continue to accept it.</Notice>}
        {!!error && !newFee && <Notice tone="error">{errorMessage(error)}</Notice>}
        <div className="flex flex-wrap gap-2">
          {running ? <Button variant="outline" onClick={onClose}>Continue in background</Button> : success ? <Button onClick={onClose}>Done</Button> : flow?.status === "active" ? <>
            <Button onClick={onContinue}>{newFee ? "Accept and continue" : "Continue"}</Button>
            {waiting && <Button variant="outline" onClick={onCancel}>Cancel action</Button>}
          </> : <Button variant="outline" onClick={onClose}>Close</Button>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
