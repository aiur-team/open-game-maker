/// <reference types="vite/client" />

import { apiOrigin } from './origin';

/**
 * Answers to what the games list asks first, which public/theme-init.js requested before any script was there (#4977).
 * Each serves the first question of its kind while the page opens. Later questions go to the API as always.
 */
type HeadStart = Partial<Record<string, Promise<Response>>>;

/** The account and the games are each read under two keys as the list opens (capability.ts and jobs.ts are the second). */
const READERS = 2;
/** From when the app's scripts run: a list that opens later asks anew. */
const FRESH_MS = 5_000;

/** The API's own tests use this client without a page. */
const page = typeof window === 'undefined' || typeof document === 'undefined' ? undefined : window;
const started = performance.now();
const reads = new Map<string, number>();
let over = false;

/** The early answers are from before a change, or before the page was left: every question goes to the API from now on. */
export function endHeadStart(): void {
  over = true;
}
if (page) {
  page.addEventListener('pagehide', endHeadStart, { once: true });
  document.addEventListener('visibilitychange', () => document.hidden && endHeadStart());
}

/** Nothing when there is no head start. Else its answer, or undefined when that is no use and the caller has to ask. */
export function headStart(path: string, signal?: AbortSignal | null): Promise<Response | undefined> | undefined {
  const answer = (page as { ogmHeadStart?: HeadStart } | undefined)?.ogmHeadStart?.[path];
  const read = reads.get(path) ?? 0;
  if (over || !answer || apiOrigin || read >= READERS || performance.now() - started > FRESH_MS) return undefined;
  reads.set(path, read + 1);
  return untilAborted(
    answer.then(
      (response) => (response.ok ? response.clone() : undefined),
      () => undefined,
    ),
    signal,
  );
}

/** The caller's signal ends the wait, as it would end a request of its own. */
function untilAborted<T>(answer: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return answer;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    void answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
