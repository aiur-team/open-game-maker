import type { Server } from 'node:http';

import type { LogLine } from './types.js';

export interface ShutdownPlan {
  /** Build uploads and publishes to let finish while the API still serves everything; runs before `stop` (#3694). */
  publishes?: () => Promise<unknown> | null;
  /** Publishes get this long; one that is cut continues when it is sent again. */
  publishGraceMs?: number;
  /** Halts timers and pollers; runs first, synchronously. */
  stop: () => void;
  /** Background work to let finish, by name, read after `stop` ran. */
  drains: () => Record<string, Promise<unknown> | null | undefined>;
  servers: Pick<Server, 'close' | 'closeAllConnections'>[];
  /** Releases what the drains still use (the database); runs once, just before exit. */
  close: () => void;
  log: (line: LogLine) => void;
  exit: (code: number) => void;
  /** In-flight requests get this long before open connections (SSE streams, keep-alives) are cut. */
  requestGraceMs?: number;
  /** Background drains get this long before the process exits anyway. */
  deadlineMs?: number;
}

const delay = (ms: number) => new Promise<'timeout'>((resolve) => setTimeout(resolve, ms, 'timeout').unref());

/**
 * SIGTERM handling (#2377): let running publishes finish, stop taking requests, cut long-lived streams after a short grace, wait a bounded time
 * for background work, then exit. Without the deadline and the explicit exit an open SSE stream or a stray timer kept
 * the API alive until systemd's SIGKILL 30 s later.
 */
export async function shutdown(plan: ShutdownPlan): Promise<void> {
  const publishes = plan.publishes?.();
  if (publishes) {
    const cut = await Promise.race([publishes, delay(plan.publishGraceMs ?? 180_000)]);
    if (cut === 'timeout') plan.log({ event: 'shutdown_publish_cut' });
  }
  const startedAt = Date.now();
  const requestGraceMs = plan.requestGraceMs ?? 2_000;
  const deadlineMs = plan.deadlineMs ?? 5_000;
  plan.log({ event: 'shutdown_started' });
  const pending = new Set<string>();
  let drained: Promise<unknown> = Promise.resolve();
  try {
    plan.stop();
    drained = Promise.all(
      Object.entries(plan.drains()).map(([name, work]) => {
        if (!work) return undefined;
        pending.add(name);
        return work.then(
          () => pending.delete(name),
          () => pending.delete(name),
        );
      }),
    );
  } catch (error) {
    plan.log({ event: 'shutdown_stop_error', error: error instanceof Error ? error.name : 'unknown' });
  }

  const serversClosed = Promise.all(
    plan.servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  if ((await Promise.race([serversClosed, delay(requestGraceMs)])) === 'timeout')
    for (const server of plan.servers) server.closeAllConnections();

  const left = Math.max(0, deadlineMs - (Date.now() - startedAt));
  const timedOut = (await Promise.race([Promise.all([drained, serversClosed]), delay(left)])) === 'timeout';
  if (timedOut) plan.log({ event: 'shutdown_forced', pending: [...pending].sort() });
  try {
    plan.close();
  } catch (error) {
    plan.log({ event: 'shutdown_close_error', error: error instanceof Error ? error.name : 'unknown' });
  }
  plan.log({ event: 'shutdown_done', ms: Date.now() - startedAt });
  plan.exit(0);
}
