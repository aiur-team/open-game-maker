/** Later than this, the timer was held up by a frozen page, not by ordinary timer jitter. */
const FROZEN_MS = 250;

/**
 * A timeout that does not count time the page was frozen. Fired late, it waits that long again, so an answer that
 * arrived during the freeze and queued behind the timer is read first (issue 5230). Returns a stop function.
 */
export function patientTimeout(onTimeout: () => void, ms: number): () => void {
  let due = performance.now() + ms;
  const check = () => {
    const late = performance.now() - due;
    if (late <= FROZEN_MS) return onTimeout();
    due = performance.now() + late;
    timer = setTimeout(check, late);
  };
  let timer = setTimeout(check, ms);
  return () => clearTimeout(timer);
}
