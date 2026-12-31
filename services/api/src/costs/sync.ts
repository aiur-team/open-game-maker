import type { AppDeps } from '../app/types.js';
import { HttpError } from '../app/errors.js';
import type { LifecycleDeps } from '../jobs/spend-cap.js';
import type { ActionsSwitch } from './actions-switch.js';
import { type By, resumeTarget, stopTarget } from './controls.js';
import { syncPausedJobs } from './paused-jobs.js';
import type { CostTarget } from './providers.js';
import { isStopped, writeStopsFile } from './stops.js';

/** What a stop reaches outside the API; the studio sets it at its start (`Registry.costStops`). */
export type CostStopSeams = { file: string; actions: ActionsSwitch; lifecycle: LifecycleDeps };
export type StopDeps = Pick<AppDeps, 'db' | 'log' | 'registry' | 'aiurClientForGame'>;

/** Running builds and GitHub Actions, one pass at a time and never in the caller's way: a failure is tried each minute. */
const passes = new WeakMap<AppDeps['registry'], Promise<void>>();
export function syncStops(deps: StopDeps): Promise<void> {
  const seams = deps.registry.costStops;
  if (!seams) return Promise.resolve();
  const pass = async () => {
    try {
      writeStopsFile(deps.db, seams.file);
    } catch (error) {
      deps.log({ event: 'admin-alert', code: 'cost_stop_file_failed', error: (error as Error).message });
    }
    try {
      await syncPausedJobs(deps, seams.lifecycle, new Date());
      await (isStopped(deps.db, 'actions') ? seams.actions.off() : seams.actions.on());
    } catch (error) {
      deps.log({ event: 'admin-alert', code: 'cost_stop_sync_failed', error: (error as Error).message });
    }
  };
  const next = (passes.get(deps.registry) ?? Promise.resolve()).then(pass);
  passes.set(deps.registry, next);
  return next;
}

/** After a change: the host's scripts must know before the admin is told that it is done. The rest follows at once. */
function tellHost(deps: StopDeps): void {
  const seams = deps.registry.costStops;
  if (!seams) return;
  void syncStops(deps);
  try {
    writeStopsFile(deps.db, seams.file);
  } catch (error) {
    deps.log({ event: 'admin-alert', code: 'cost_stop_file_failed', error: (error as Error).message });
    throw new HttpError(500, 'cost_stop_file_failed');
  }
}

const logged = (deps: StopDeps, kind: string, id: CostTarget, by: By) =>
  deps.log({ event: 'cost_control_changed', kind, provider: id, by: by === 'limit' ? by : by.userId });

export async function stopCosts(deps: StopDeps, id: CostTarget, by: By, now: Date): Promise<void> {
  if (id === 'actions') {
    // Nothing on this host runs the checks. If GitHub does not turn them off, the page must not say that they are off.
    const actions = deps.registry.costStops?.actions;
    if (!actions) throw new HttpError(503, 'actions_stop_unavailable');
    await actions.off().catch((error: unknown) => {
      deps.log({ event: 'admin-alert', code: 'actions_stop_failed', error: (error as Error).message });
      throw new HttpError(502, 'actions_stop_failed');
    });
  }
  if (stopTarget(deps.db, id, by, now)) logged(deps, 'stopped', id, by);
  tellHost(deps);
}

export function resumeCosts(
  deps: StopDeps,
  id: CostTarget,
  to: { limitUsd?: number; resetsAt: string },
  by: By,
  now: Date,
): void {
  if (resumeTarget(deps.db, id, to, by, now)) logged(deps, 'resumed', id, by);
  tellHost(deps);
}
