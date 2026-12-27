"use client";

import Link from "next/link";
import { useState } from "react";
import { Dialog } from "radix-ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { guideSteps } from "../lib/steps";

function GuideSteps() {
  const [index, setIndex] = useState(0);
  const { title, points } = guideSteps[index]!;
  const last = index === guideSteps.length - 1;
  return (
    <>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{index + 1} of {guideSteps.length}</span>
        <Dialog.Close className="-m-2 cursor-pointer rounded-lg p-2 font-medium underline-offset-4 hover:underline">Skip</Dialog.Close>
      </div>
      <div aria-live="polite" className="min-h-52 sm:min-h-44">
        <Dialog.Title className="text-2xl font-semibold tracking-tight">{title}</Dialog.Title>
        <Dialog.Description asChild>
          <div className="mt-4 grid gap-3 text-sm leading-relaxed text-muted-foreground">{points.map((point) => <p key={point}>{point}</p>)}</div>
        </Dialog.Description>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div aria-hidden="true" className="flex gap-1.5">
          {guideSteps.map((step, i) => <span key={step.title} className={cn("size-2 rounded-full", i === index ? "bg-primary" : "bg-border")} />)}
        </div>
        <div className="flex gap-2">
          {index > 0 && <Button variant="outline" onClick={() => setIndex(index - 1)}>Back</Button>}
          {last
            ? <Dialog.Close asChild><Button asChild><Link href="/wallet">Open my wallet</Link></Button></Dialog.Close>
            : <Button onClick={() => setIndex(index + 1)}>Next</Button>}
        </div>
      </div>
    </>
  );
}

/** The welcome guide. Skipping, finishing and Escape all close it; a click beside it does not, as that is easily done by accident. */
export function GuideDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto rounded-2xl bg-white p-6 shadow-xl outline-none"
          // Focus the guide itself: its first button is Skip, which Enter would press.
          onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <GuideSteps />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
