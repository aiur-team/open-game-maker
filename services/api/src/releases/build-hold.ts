import { schema } from '@ogm/db';
import { and, eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { ReleaseError } from './errors.js';
import { withPublishLock } from './publish-lock.js';

/*
 * A build that waits for its input check or its release can be held (#4868): it is played all the same, and no version
 * is made of it until somebody releases it. The hold belongs to the waiting row in `publish_checks`, and counts only
 * while that row waits. Whoever releases the build publishes it `evenHeld`, so a try that fails leaves it held.
 */

export type Hold = { by: string; at: string };
const holdKey = (checkId: string) => `release-hold:${checkId}`;

/** The publishes of this build that still wait. */
export const waitingPublishes = (deps: AppDeps, buildId: string) =>
  deps.db
    .select({ id: schema.publishChecks.id })
    .from(schema.publishChecks)
    .where(and(eq(schema.publishChecks.buildId, buildId), eq(schema.publishChecks.publishResult, 'pending')))
    .all();

/** Holds one waiting publish, also before its build is there. */
export function holdPublish(deps: AppDeps, checkId: string, by: string): Hold {
  const hold = { by, at: new Date().toISOString() };
  deps.sqlite
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
    .run(holdKey(checkId), JSON.stringify(hold));
  return hold;
}

export function holdOf(deps: AppDeps, buildId: string): Hold | undefined {
  const value = deps.sqlite.prepare<[string], string>('SELECT value FROM app_meta WHERE key = ?').pluck();
  const [held] = waitingPublishes(deps, buildId).flatMap(({ id }) => value.get(holdKey(id)) ?? []);
  return held === undefined ? undefined : (JSON.parse(held) as Hold);
}

/** Asked while the game's publish lock is held, so that a hold comes either before a version or too late for it. */
export function requireNotHeld(deps: AppDeps, buildId: string): void {
  if (holdOf(deps, buildId)) throw new ReleaseError('build_held', 409);
}

/** Takes a waiting build out of the queue. Waits for a release that is being made, and is refused after it. */
export function holdBuild(deps: AppDeps, build: { id: string; gameId: string }, by: string): Promise<Hold> {
  return withPublishLock(deps, build.gameId, async () => {
    const waiting = waitingPublishes(deps, build.id);
    if (!waiting.length) {
      const { releases } = schema;
      const released = deps.db.select({ id: releases.id }).from(releases).where(eq(releases.buildId, build.id)).get();
      throw new ReleaseError(released ? 'build_released' : 'build_not_waiting', 409);
    }
    for (const { id } of waiting) holdPublish(deps, id, by);
    deps.log({ event: 'build_held', gameId: build.gameId, buildId: build.id, by });
    return holdOf(deps, build.id)!;
  });
}

/** Forgets every hold of the build: if it still waits, it does so as any other, and the next turn releases it. */
export function endHold(deps: AppDeps, build: { id: string; gameId: string }, by: string): void {
  const { changes } = deps.sqlite
    .prepare("DELETE FROM app_meta WHERE key IN (SELECT 'release-hold:' || id FROM publish_checks WHERE build_id = ?)")
    .run(build.id);
  if (!changes) return;
  deps.log({ event: 'build_hold_ended', gameId: build.gameId, buildId: build.id, by });
}
