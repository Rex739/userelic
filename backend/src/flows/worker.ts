import type { Db } from "../db/client.ts";
import { dueFlowIds } from "./engine.ts";
import type { FlowEngine } from "./engine.ts";

export const WORKER_INTERVAL_MS = 5_000;

export interface FlowWorker {
  timer: ReturnType<typeof setInterval>;
  /** One pass over the due flows (the interval calls this; exposed for tests). Overlapping passes are skipped. */
  tick(): Promise<void>;
  stop(): void;
}

/**
 * Background advancement of flows waiting on the network (relayer 202, bridge credit, unknown Stellar outcome,
 * transient provider errors). The timer is unref'd so it never keeps the process alive; call stop() on shutdown.
 */
export function startWorker(o: {
  db: Db; engine: FlowEngine; now: () => Date; intervalMs?: number; log?: (msg: string, err: unknown) => void;
}): FlowWorker {
  let running = false;
  let stopped = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      for (const id of await dueFlowIds(o.db, o.now())) {
        if (stopped) break;
        await o.engine.advance(o.db, id).catch((e) => o.log?.(`flow ${id}: advance failed`, e));
      }
    } catch (e) {
      o.log?.("flow worker pass failed", e);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), o.intervalMs ?? WORKER_INTERVAL_MS);
  timer.unref();
  return { timer, tick, stop: () => { stopped = true; clearInterval(timer); } };
}
