import { schema } from '@ogm/db';
import { and, eq, inArray } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { cleared } from '../input-checks/gate.js';
import { ReleaseError } from './errors.js';
import { withPublishLock } from './publish-lock.js';

/*
 * A build that waits for its input check or its release can be held (#4868): it is played all the same, and no version
 * is made of it until somebody releases it. The hold belongs to the waiting row in `publish_checks`, and counts only
 * while that row waits. Whoever releases the build publishes it `evenHeld`, so a try that fails leaves it held.
 *
 * A private game's players get its newest build without a version, as soon as it passed the input check. So its row
 * (`skipped_private`) can carry a hold as well, and `heldBack` is asked wherever a build is served without a version.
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

const WAITS = ['pending', 'skipped_private'] as const;
const canCarryHold = (deps: AppDeps, buildId: string) =>
  deps.db
    .select({ id: schema.publishChecks.id, result: schema.publishChecks.publishResult })
    .from(schema.publishChecks)
    .where(and(eq(schema.publishChecks.buildId, buildId), inArray(schema.publishChecks.publishResult, [...WAITS])))
    .all();

/** The hold that nobody ended since, also once the publish that carried it is over: a newer build, or a failed check. */
export function heldBack(deps: AppDeps, buildId: string): Hold | undefined {
  const row = deps.sqlite
    .prepare<[string], { value: string }>(
      "SELECT m.value FROM publish_checks p JOIN app_meta m ON m.key = 'release-hold:' || p.id WHERE p.build_id = ? LIMIT 1",
    )
    .get(buildId);
  return row && (JSON.parse(row.value) as Hold);
}

const endedKey = (buildId: string) => `release-hold-ended:${buildId}`;
/** When a hold of this build ended: its players can have it since then, not since it was made or passed. */
export function holdEndedAt(deps: AppDeps, buildId: string): number | undefined {
  const row = deps.sqlite
    .prepare<[string], { value: string }>('SELECT value FROM app_meta WHERE key = ?')
    .get(endedKey(buildId));
  return row && Date.parse(row.value);
}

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
  const [held] = canCarryHold(deps, buildId).flatMap(({ id }) => value.get(holdKey(id)) ?? []);
  return held === undefined ? undefined : (JSON.parse(held) as Hold);
}

/** Asked while the game's publish lock is held, so that a hold comes either before a version or too late for it. */
export function requireNotHeld(deps: AppDeps, buildId: string): void {
  if (holdOf(deps, buildId)) throw new ReleaseError('build_held', 409);
}

/** Takes a waiting build out of the queue. Waits for a release that is being made, and is refused after it. */
export function holdBuild(deps: AppDeps, build: { id: string; gameId: string }, by: string): Promise<Hold> {
  return withPublishLock(deps, build.gameId, async () => {
    const held = heldBack(deps, build.id);
    const rows = canCarryHold(deps, build.id);
    /* A private game's players have a build that passed, unless it was held before. */
    const waiting = rows.filter(({ result }) => result === 'pending' || held || !cleared(deps, build.id));
    if (!waiting.length) {
      const { releases } = schema;
      const released =
        rows.length > 0 ||
        deps.db.select({ id: releases.id }).from(releases).where(eq(releases.buildId, build.id)).get();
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
  deps.sqlite
    .prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .run(endedKey(build.id), new Date().toISOString());
  deps.log({ event: 'build_hold_ended', gameId: build.gameId, buildId: build.id, by });
}
