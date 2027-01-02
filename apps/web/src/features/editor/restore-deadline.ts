import { patientTimeout } from '@ogm/iframe-bridge';

/** Fetching the save is the app's own work, with its own limits; this one only ends a fetch without any. */
const FETCH_MS = 55_000;

/** The time a startup restore may take: first for the app to fetch the save, then for the game to take it (#4784). */
export function restoreDeadline() {
  let stopTimer = () => {};
  let expired = false;
  let stop!: () => void;
  let fail!: (error: Error) => void;
  const passed = new Promise<void>((resolve, reject) => {
    stop = resolve;
    fail = reject;
  });
  const limit = (ms: number) => {
    stopTimer();
    stopTimer = patientTimeout(() => {
      expired = true;
      fail(new Error('save restore timed out'));
    }, ms);
  };
  limit(FETCH_MS);
  return {
    /** Rejects when the time is up; `stop` resolves it. */
    passed,
    stop,
    expired: () => expired,
    /** The save goes to the game now, and its own time starts here. */
    sent: (manifest: { asyncSaves?: boolean }) => limit(manifest.asyncSaves ? 55_000 : 10_000),
    clear: () => stopTimer(),
  };
}
