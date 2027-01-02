import type { AppDeps } from '../app/types.js';
import { releaseRuntimeFor } from '../releases/routes.js';
import { noteAttention } from '../builds/attention.js';
import { checkNextUpload } from '../uploads/check.js';
import { dropOldUploads } from '../uploads/drop.js';
import { keepReleasedGames } from './before.js';
import { inputCheckPublicKey } from './record.js';
import { inputCheckTurn, stopPlaying } from './run.js';
import { settleWaitingRelease } from './waiting.js';

const SWEEP_MS = 10 * 60_000;

/** Studio: writes down what is playable today, once, then plays the builds that wait. */
export function startInputChecks(deps: AppDeps, intervalMs = 15_000): { stop: () => void } {
  try {
    /* First the key: once the records are begun, a missing one counts as lost. */
    inputCheckPublicKey(deps);
    keepReleasedGames(deps);
  } catch (error) {
    const reason = (error as Error).message;
    deps.log({ event: 'input_check_off', level: 'error', reason });
    void noteAttention(deps, `input check: no build can be released: ${reason}`);
    // Nothing it finds could be signed.
    return { stop: () => undefined };
  }
  let swept = 0;
  const turn = async () => {
    if (Date.now() - swept >= SWEEP_MS) {
      swept = Date.now();
      await dropOldUploads(deps);
    }
    const { hostTooBusy } = await import('@ogm/gm-verify');
    const settle = (gameId: string, buildId: string) =>
      settleWaitingRelease(deps, releaseRuntimeFor(deps), gameId, buildId);
    await inputCheckTurn(deps, settle, undefined, undefined, hostTooBusy, (giveWay) =>
      checkNextUpload(deps, undefined, undefined, giveWay),
    );
  };
  const look = () =>
    void turn().catch((error: unknown) => deps.log({ event: 'input_check_error', reason: (error as Error).message }));
  const timer = setInterval(look, intervalMs);
  timer.unref();
  return {
    stop: () => {
      clearInterval(timer);
      stopPlaying(deps);
    },
  };
}
