import { Check, CircleX, LoaderCircle } from "lucide-react";
import { Notice } from "@/components/shared/notice";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { errorMessage } from "@/lib/error-message";
import type { LendingFlow } from "@/services/api/lending";
import { cn } from "@/lib/utils";
import { currentStep } from "../lib/run-flow";

export const flowTitles: Record<LendingFlow["type"], string> = {
  account: "Opening your lending account", deposit: "Adding collateral", borrow: "Borrowing USDC", repay: "Repaying your loan", withdraw: "Taking back collateral", return: "Sending money back to your wallet",
};

interface FlowProgressProps {
  flow: LendingFlow;
  running: boolean;
  error: unknown;
  /** The transfer's real cost, when it is more than the user agreed to. Continuing accepts it. */
  newFee: string | undefined;
  onContinue: () => void;
  onCancel: () => void;
  onClose: () => void;
}

export function FlowProgress({ flow, running, error, newFee, onContinue, onCancel, onClose }: FlowProgressProps) {
  const waiting = currentStep(flow)?.status === "awaiting_signature"; // nothing is in flight, so it can be stopped
  return (
    <Card className="overview-card mb-6 grid gap-4 text-sm">
      <CardTitle>{flowTitles[flow.type]}</CardTitle>
      <ol className="grid gap-3">
        {flow.steps.map((step) => {
          const active = flow.status === "active" && step.position === flow.currentStep;
          return (
            <li key={step.position} aria-current={active ? "step" : undefined} className={cn("flex items-center gap-3", !active && step.status !== "succeeded" && "text-muted-foreground")}>
              <span className="grid size-5 shrink-0 place-items-center">
                {step.status === "succeeded" ? <Check size={16} className="text-green-700" aria-label="Done" />
                  : step.status === "failed" ? <CircleX size={16} className="text-destructive" aria-label="Failed" />
                  : active && running ? <LoaderCircle size={16} className="animate-spin" aria-label="In progress" />
                  : <span className="size-2 rounded-full bg-border" />}
              </span>
              {step.description}
            </li>
          );
        })}
      </ol>
      {running && <Notice>{flow.provider === "xoxno" ? "This usually takes under a minute." : "Moving assets can take a few minutes."} If you leave, you can continue from this page later.</Notice>}
      {newFee && <Notice>This transfer costs {newFee}, taken from what you receive. Continue to accept it.</Notice>}
      {!!error && !newFee && <Notice tone="error">{errorMessage(error)}</Notice>}
      {flow.status === "succeeded" && <Notice tone="success">Done.</Notice>}
      {!running && (
        <div className="flex gap-2">
          {flow.status === "active" ? (
            <>
              <Button onClick={onContinue}>{newFee ? "Accept and continue" : "Continue"}</Button>
              {waiting && <Button variant="outline" onClick={onCancel}>Cancel</Button>}
            </>
          ) : <Button variant="outline" onClick={onClose}>Close</Button>}
        </div>
      )}
    </Card>
  );
}
