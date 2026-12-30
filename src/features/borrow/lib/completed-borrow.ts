import { create } from "zustand";
import type { LendingFlow } from "@/services/api/lending";

/** Carries a confirmed result across client-side navigation, without persisting financial data. */
export const useCompletedBorrow = create<{ flow?: LendingFlow; show: (flow: LendingFlow) => void; clear: () => void }>((set) => ({
  show: (flow) => set({ flow }),
  clear: () => set({ flow: undefined }),
}));
