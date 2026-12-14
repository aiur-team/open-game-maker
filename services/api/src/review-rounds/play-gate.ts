import { createHash } from 'node:crypto';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';

export type ReviewPlayVerdict = {
  verdict: 'pass' | 'fail';
  url: string;
  generation?: string;
  browser: string;
  durationMs: number;
  viewport: { width: number; height: number; deviceScaleFactor: number; hasTouch: boolean };
};
export type ReviewPlayStatus = { state: 'unchecked' | 'checking' | 'pass' | 'fail'; generation?: string };
type Check = (url: string, cookie: string) => Promise<ReviewPlayVerdict>;
type Entry = { state: ReviewPlayStatus['state']; at: number; generation?: string };

/** A bounded serial queue. Cookies stay in memory only until their own check finishes. */
export function createReviewPlayGate(origin: string, check: Check, now: () => number = Date.now) {
  origin = new URL(origin).origin;
  const entries = new Map<string, Entry>();
  const perSession = new Map<string, number>();
  let tail = Promise.resolve();
  let queued = 0;
  return (url: string, cookie: string | undefined, userId: string): ReviewPlayStatus => {
    if (!cookie || !URL.canParse(url) || new URL(url).origin !== origin) return { state: 'unchecked' };
    const session = userId;
    const key = createHash('sha256').update(url).update('\0').update(cookie).digest('hex');
    const existing = entries.get(key);
    const params = new URL(url).searchParams;
    const immutable = Boolean(params.get('build') || params.get('generation'));
    if (
      existing &&
      (existing.state === 'checking' || (existing.state === 'pass' && immutable) || now() - existing.at < 60_000)
    ) {
      return { state: existing.state, ...(existing.generation ? { generation: existing.generation } : {}) };
    }
    if (queued >= 100 || (perSession.get(session) ?? 0) >= 3) return { state: 'unchecked' };
    if (entries.size >= 200 && !existing) {
      const evict = [...entries].find(([, entry]) => entry.state !== 'checking');
      if (!evict) return { state: 'unchecked' };
      entries.delete(evict[0]);
    }
    entries.set(key, { state: 'checking', at: now() });
    queued += 1;
    perSession.set(session, (perSession.get(session) ?? 0) + 1);
    tail = tail.then(async () => {
      try {
        const result = await check(url, cookie);
        const valid =
          result.url === url &&
          result.verdict === 'pass' &&
          result.browser === 'webkit' &&
          result.durationMs >= 60_000 &&
          result.viewport.width === 390 &&
          result.viewport.height === 844 &&
          result.viewport.deviceScaleFactor === 3 &&
          result.viewport.hasTouch === true;
        entries.set(key, {
          state: valid ? 'pass' : 'fail',
          at: now(),
          ...(valid && result.generation ? { generation: result.generation } : {}),
        });
      } catch {
        entries.set(key, { state: 'fail', at: now() });
      } finally {
        queued -= 1;
        const remaining = (perSession.get(session) ?? 1) - 1;
        if (remaining) perSession.set(session, remaining);
        else perSession.delete(session);
      }
    });
    return { state: 'checking' };
  };
}

const instances = new WeakMap<AppDeps, ReturnType<typeof createReviewPlayGate>>();

/** The server runs the browser with the requesting session, and never persists its cookies. */
export function reviewPlayGate(
  deps: AppDeps,
  url: string,
  cookie: string | undefined,
  userId: string,
): ReviewPlayStatus {
  let gate = instances.get(deps);
  if (!gate) {
    gate = createReviewPlayGate(deps.config.appOrigin, async (target, session) => {
      const verify = await import('@ogm/gm-verify');
      const slot = await verify.acquireSlot();
      try {
        const result = await verify.checkReviewPlay(target, undefined, session);
        const key = `review:play-check:${createHash('sha256').update(target).digest('hex')}`;
        const value = JSON.stringify({
          browser: result.browser,
          verdict: result.verdict,
          reason: result.reason === 'WebKit tab crash' ? result.reason : result.reason ? 'check failed' : undefined,
          durationMs: result.durationMs,
          generation: result.generation,
          peakJsHeapBytes: result.peakJsHeapBytes,
          peakDecodedImageBytes: result.peakDecodedImageBytes,
          checkedAt: new Date().toISOString(),
        });
        deps.db
          .insert(schema.appMeta)
          .values({ key, value })
          .onConflictDoUpdate({ target: schema.appMeta.key, set: { value } })
          .run();
        return result;
      } finally {
        slot.release();
      }
    });
    instances.set(deps, gate);
  }
  return gate(url, cookie, userId);
}
