import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { schema } from '@ogm/db';
import type { AppDeps } from '../app/types.js';
import { isQaUser } from '../auth/qa-accounts.js';
import { listBranches } from '../design/store.js';
import { checkPreviewPlay } from './play-session.js';

export type ReviewPlayVerdict = {
  verdict: 'pass' | 'fail';
  reason?: string;
  failure?: string;
  url: string;
  generation?: string;
  browser: string;
  durationMs: number;
  viewport: { width: number; height: number; deviceScaleFactor: number; hasTouch: boolean };
};
export type ReviewPlayStatus = { state: 'unchecked' | 'checking' | 'pass' | 'fail'; generation?: string };
type Check = (url: string) => Promise<ReviewPlayVerdict>;
type Entry = { state: ReviewPlayStatus['state']; at: number; generation?: string };

/** Only a full minute in iPhone-size WebKit on exactly this link counts. */
function passed(result: ReviewPlayVerdict, url: string): boolean {
  return (
    result.url === url &&
    result.verdict === 'pass' &&
    result.browser === 'webkit' &&
    result.durationMs >= 60_000 &&
    result.viewport.width === 390 &&
    result.viewport.height === 844 &&
    result.viewport.deviceScaleFactor === 3 &&
    result.viewport.hasTouch === true
  );
}

const gameFailures = ['play_missing', 'play_unavailable', 'frame_missing', 'first_frame_missing'];

/** False when the check never got to the game: no browser, session or access, or a preview that is down. */
function triedGame({ failure, reason = '' }: ReviewPlayVerdict): boolean {
  if (failure) return gameFailures.includes(failure);
  return !/^(?:page\.goto|browser|apiRequestContext|navigation failed|could not|live generation)/u.test(reason);
}

/**
 * A bounded serial queue. A caller that may not start checks only reads what others' checks found. `kept` returns a
 * pass from before the last restart, and is asked only for a link that names its build.
 */
export function createReviewPlayGate(
  origin: string,
  check: Check,
  kept: (url: string) => ReviewPlayStatus | undefined = () => undefined,
  now: () => number = Date.now,
) {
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
    const earlier = immutable ? kept(url) : undefined;
    if (earlier) return earlier;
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
        const valid = passed(result, url);
        entries.set(url, {
          state: valid ? 'pass' : triedGame(result) ? 'fail' : 'unchecked',
          at: now(),
          ...(valid && result.generation ? { generation: result.generation } : {}),
        });
      } catch {
        entries.set(url, { state: 'unchecked', at: now() });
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

/** Raise this when the check gets stricter: what passed an earlier check then runs again. */
const checkVersion = 1;

/** The editor opens a build with its design as it is now, so a kept pass for that link counts only for that design. */
function openDesign(deps: AppDeps, url: string): number | undefined {
  const { pathname, searchParams } = new URL(url);
  const gameId = /^\/g\/([^/]+)$/u.exec(pathname)?.[1];
  if (!gameId || searchParams.get('mode') !== 'edit') return undefined;
  const linked = searchParams.get('v') ?? 'main';
  const branches = listBranches(deps.sqlite, decodeURIComponent(gameId));
  return branches.find((branch) => branch.id === linked || branch.name === linked)?.headRev;
}

const resultKey = (url: string) => `review:play-check:${createHash('sha256').update(url).digest('hex')}`;

function keptPass(deps: AppDeps, url: string): ReviewPlayStatus | undefined {
  const row = deps.db
    .select()
    .from(schema.appMeta)
    .where(eq(schema.appMeta.key, resultKey(url)))
    .get();
  if (!row) return undefined;
  const result = JSON.parse(row.value) as { verdict: string; check?: number; design?: number; generation?: string };
  if (result.verdict !== 'pass' || result.check !== checkVersion || result.design !== openDesign(deps, url))
    return undefined;
  return { state: 'pass', ...(result.generation ? { generation: result.generation } : {}) };
}

const instances = new WeakMap<AppDeps, ReturnType<typeof createReviewPlayGate>>();

/** Checks run on the tailnet preview as QA; without a preview origin nothing is checked. */
export function reviewPlayGate(deps: AppDeps, url: string, userId: string): ReviewPlayStatus {
  let gate = instances.get(deps);
  if (!gate) {
    const preview = deps.config.previewOrigins?.[0];
    if (!preview) return { state: 'unchecked' };
    const checkAndKeep: Check = async (target) => {
      const design = openDesign(deps, target);
      const checked = await checkPreviewPlay(deps, preview, target);
      const result = { ...checked, url: target };
      const key = resultKey(target);
      const value = JSON.stringify({
        browser: result.browser,
        check: checkVersion,
        design,
        verdict: passed(result, target) ? 'pass' : 'fail',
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
    };
    gate = createReviewPlayGate(deps.config.appOrigin, checkAndKeep, (target) => keptPass(deps, target));
    instances.set(deps, gate);
  }
  /* The check's own browser loads review lists too; letting QA start checks would queue them forever. */
  return gate(url, userId, () => !isQaUser(deps.db, userId));
}
