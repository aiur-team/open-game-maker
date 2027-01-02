/** Later than this, the timer was held up by a frozen page, not by ordinary timer jitter. */
const FROZEN_MS = 250;

/**
 * A timeout that does not count time the page was frozen. Fired late, it waits that long once more, so an answer that
 * arrived during the freeze and queued behind the timer is read first (issue 5230). Only once: a throttled background
 * tab is always late and would otherwise never time out. Returns a stop function.
 */
export function patientTimeout(onTimeout: () => void, ms: number): () => void {
  const due = performance.now() + ms;
  let timer = setTimeout(() => {
    const late = performance.now() - due;
    if (late <= FROZEN_MS) return onTimeout();
    timer = setTimeout(onTimeout, late);
  }, ms);
  return () => clearTimeout(timer);
}
