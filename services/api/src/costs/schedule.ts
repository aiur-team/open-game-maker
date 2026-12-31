import type { AppDeps } from '../app/types.js';
import { type CostReader, CostReadError } from './reading.js';
import { READ_PROVIDERS, type ReadProvider, saveFailure, saveResult, takeTurn } from './store.js';

type Deps = Pick<AppDeps, 'db' | 'log'>;

/** Reads every provider whose hour, or longer wait after a failure, is over. One provider's failure stops no other. */
export async function readDueCosts(
  { db, log }: Deps,
  readers: Record<ReadProvider, CostReader>,
  now: Date,
): Promise<void> {
  await Promise.all(
    READ_PROVIDERS.filter((provider) => takeTurn(db, provider, now)).map(async (provider) => {
      try {
        saveResult(db, provider, await readers[provider](now), now);
      } catch (error) {
        const failures = saveFailure(db, provider, now);
        // Only our own words: a library's message can hold the address or a piece of the answer.
        const reason = error instanceof CostReadError ? error.message : error instanceof Error ? error.name : 'unknown';
        log({ event: 'cost_read_failed', provider, reason, failures });
      }
    }),
  );
}

/**
 * Looks each minute for a provider that is due. Opening the page reads only what this saved. `after` compares the
 * figures with the limits, also in a minute without a new reading: a limit or a period can change by itself.
 */
export function startCostReadings(
  deps: Deps,
  readers: Record<ReadProvider, CostReader>,
  after: (now: Date) => Promise<void>,
) {
  let pending: Promise<void> | null = null;
  const tick = () => {
    pending ??= readDueCosts(deps, readers, new Date())
      .then(() => after(new Date()))
      .catch((error: unknown) => deps.log({ event: 'cost_readings_error', error: (error as Error).name }))
      .finally(() => {
        pending = null;
      });
  };
  tick();
  const timer = setInterval(tick, 60_000);
  timer.unref();
  return { stop: () => clearInterval(timer), idle: () => pending };
}
