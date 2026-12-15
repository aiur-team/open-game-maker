import { createHash } from 'node:crypto';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { previewPlaySession } from './play-session.js';

export type ReviewPlayVerdict = {
  verdict: 'pass' | 'fail';
  url: string;
  generation?: string;
  browser: string;
  durationMs: number;
  viewport: { width: number; height: number; deviceScaleFactor: number; hasTouch: boolean };
};
export type ReviewPlayStatus = { state: 'unchecked' | 'checking' | 'pass' | 'fail'; generation?: string };
type Check = (url: string) => Promise<ReviewPlayVerdict>;
type Entry = { state: ReviewPlayStatus['state']; at: number; generation?: string };

/** A bounded serial queue. A caller that may not start checks only reads what others' checks found. */
export function createReviewPlayGate(origin: string, check: Check, now: () => number = Date.now) {
  origin = new URL(origin).origin;
  const entries = new Map<string, Entry>();
  const perUser = new Map<string, number>();
  let tail = Promise.resolve();
  let queued = 0;
  return (url: string, userId: string, mayStart: () => boolean = () => true): ReviewPlayStatus => {
    if (!URL.canParse(url) || new URL(url).origin !== origin) return { state: 'unchecked' };
    const existing = entries.get(url);
    const params = new URL(url).searchParams;
    const immutable = Boolean(params.get('build') || params.get('generation'));
    if (
      existing &&
      (existing.state === 'checking' || (existing.state === 'pass' && immutable) || now() - existing.at < 60_000)
    ) {
      return { state: existing.state, ...(existing.generation ? { generation: existing.generation } : {}) };
    }
    if (!mayStart() || queued >= 100 || (perUser.get(userId) ?? 0) >= 3) return { state: 'unchecked' };
    if (entries.size >= 200 && !existing) {
      const evict = [...entries].find(([, entry]) => entry.state !== 'checking');
      if (!evict) return { state: 'unchecked' };
      entries.delete(evict[0]);
    }
    entries.set(url, { state: 'checking', at: now() });
    queued += 1;
    perUser.set(userId, (perUser.get(userId) ?? 0) + 1);
    tail = tail.then(async () => {
      try {
        const result = await check(url);
        const valid =
          result.url === url &&
          result.verdict === 'pass' &&
          result.browser === 'webkit' &&
          result.durationMs >= 60_000 &&
          result.viewport.width === 390 &&
          result.viewport.height === 844 &&
          result.viewport.deviceScaleFactor === 3 &&
          result.viewport.hasTouch === true;
        entries.set(url, {
          state: valid ? 'pass' : 'fail',
          at: now(),
          ...(valid && result.generation ? { generation: result.generation } : {}),
        });
      } catch {
        entries.set(url, { state: 'fail', at: now() });
      } finally {
        queued -= 1;
        const remaining = (perUser.get(userId) ?? 1) - 1;
        if (remaining) perUser.set(userId, remaining);
        else perUser.delete(userId);
      }
    });
    return { state: 'checking' };
  };
}

const instances = new WeakMap<AppDeps, ReturnType<typeof createReviewPlayGate>>();

/** Checks run on the tailnet preview as QA; without a preview origin nothing is checked. */
export function reviewPlayGate(deps: AppDeps, url: string, userId: string): ReviewPlayStatus {
  let gate = instances.get(deps);
  if (!gate) {
    const preview = deps.config.previewOrigins?.[0];
    if (!preview) return { state: 'unchecked' };
    gate = createReviewPlayGate(deps.config.appOrigin, async (target) => {
      const verify = await import('@ogm/gm-verify');
      const slot = await verify.acquireSlot();
      try {
        /* A broken host setup otherwise reads as a broken build: the queue only records `fail`. */
        const opened = await previewPlaySession(deps, preview, target).catch((error: Error) => {
          deps.log({ event: 'review-play-check-setup-failed', level: 'warn', reason: error.message });
          throw error;
        });
        const checked = await verify.checkReviewPlay(opened.url, undefined, opened.cookie).finally(opened.end);
        const result = { ...checked, url: target };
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
  /* The check's own browser loads review lists too; letting QA start checks would queue them forever. */
  return gate(url, userId, () => !isQaUser(deps.db, userId));
}
