import type { Db } from "../db/client.ts";
import { dueFlowIds } from "./engine.ts";
import type { FlowEngine } from "./engine.ts";
import type { AccountFunder } from "../funding/service.ts";

export const WORKER_INTERVAL_MS = 5_000;

export interface FlowWorker {
  timer: ReturnType<typeof setInterval>;
  /** One pass over the due flows (the interval calls this; exposed for tests). Overlapping passes are skipped. */
  tick(): Promise<void>;
  /** Stop the interval and wait for an in-flight pass to finish. */
  stop(): Promise<void>;
}

/**
 * Background advancement of flows waiting on the network (relayer 202, bridge credit, unknown Stellar outcome,
 * transient provider errors). The timer is unref'd so it never keeps the process alive; call stop() on shutdown.
 */
export function startWorker(o: {
  db: Db; engine: FlowEngine; funder?: AccountFunder; now: () => Date; intervalMs?: number; log?: (msg: string, err: unknown) => void;
}): FlowWorker {
  let inFlight: Promise<void> | undefined;
  let stopped = false;
  const pass = async () => {
    await o.funder?.run(o.db).catch((e) => o.log?.("account funding pass failed", e));
    try {
      for (const id of await dueFlowIds(o.db, o.now())) {
        if (stopped) break;
        // Never queue behind a request holding the flow lock, and never rebuild signing payloads in the background.
        await o.engine.advance(o.db, id, { wait: false, refresh: false }).catch((e) => o.log?.(`flow ${id}: advance failed`, e));
      }
    } catch (e) {
      o.log?.("flow worker pass failed", e);
    }
  };
  const tick = async () => {
    if (inFlight || stopped) return;
    inFlight = pass().finally(() => { inFlight = undefined; });
    await inFlight;
  };
  const timer = setInterval(() => void tick(), o.intervalMs ?? WORKER_INTERVAL_MS);
  timer.unref();
  return {
    timer, tick,
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await inFlight;
    },
  };
}
