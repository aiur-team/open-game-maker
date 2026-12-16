import type { Runtime } from '../core/runtime.js';

const PROGRESS_INTERVAL_MS = 10_000;
const PROGRESS_BUDGET_MS = 120_000;

/** Recognize allocation failures without treating unrelated RangeErrors as memory exhaustion. */
export function isWasmOutOfMemory(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /\bout of memory\b|could not allocate (?:wasm )?memory|array buffer allocation failed|cannot enlarge memory arrays|\baborted\(oom\)/iu.test(
    message,
  );
}

/** Report pending runtime startup through the first frame or a failure. */
export function beginWasmStartup(runtime: Pick<Runtime<unknown, unknown>, 'send'>) {
  const progress = () => runtime.send('load.progress', { phase: 'boot', loaded: 0, total: 1, cachedBytes: 0 });
  progress();
  const interval = setInterval(progress, PROGRESS_INTERVAL_MS);
  // After the budget, let the host's normal load-stall handling take over.
  const deadline = setTimeout(() => clearInterval(interval), PROGRESS_BUDGET_MS);
  let finished = false;
  const finish = () => {
    finished = true;
    clearInterval(interval);
    clearTimeout(deadline);
  };
  return {
    finish,
    fail(error: unknown) {
      if (finished) return;
      finish();
      if (isWasmOutOfMemory(error)) {
        runtime.send('error', {
          code: 'runtime-out-of-memory',
          message: 'The browser could not allocate enough memory to start the game.',
        });
      }
    },
  };
}
