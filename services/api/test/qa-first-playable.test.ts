import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { tick } from '../src/jobs/scheduler.js';
import { makeDeps } from './helpers.js';

const BEFORE = new Date('2026-11-02T07:59:59.000Z');
const RESET = new Date('2026-11-02T08:00:00.000Z');
const defaults = { dailyAllowanceMicroUsd: 20_000_000, resetZone: 'America/Los_Angeles' };

function setup() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: BEFORE.toISOString(),
    })
    .run();
  return { deps };
}

function queued(deps: ReturnType<typeof makeDeps>, id: string, createdAt: string, start: 'now' | 'at_reset' = 'now') {
  deps.db
    .insert(schema.jobs)
    .values({
      id,
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'feature',
      complexity: 1,
      state: 'queued',
      start,
      startAt: start === 'at_reset' ? RESET.toISOString() : null,
      slot: 'edit',
      plan: JSON.stringify({
        title: 'Feature',
        summary: 'Build it',
        scope: { included: ['feature'], excluded: [] },
        tickets: [{ key: 'T1', skills: [], dependsOn: [], acceptanceCriteria: ['works'] }],
      }),
      reservation: '{"amountMicroUsd":500000,"sizeClass":"small","confidence":"low"}',
      hardCapMicroUsd: 500_000,
      createdAt,
      updatedAt: createdAt,
    })
    .run();
}

/** The host file the QA runner writes: one game id. */
function naming(id: string) {
  const file = join(mkdtempSync(join(tmpdir(), 'qa-first-playable-')), 'game');
  writeFileSync(file, `${id}\n`);
  return file;
}

describe('QA first-playable opt-in', () => {
  it("runs only the named QA game's first-playable child; other test-game children stay parked (#3256)", () => {
    const { deps } = setup();
    deps.db.update(schema.games).set({ test: true }).where(eq(schema.games.id, 'g_1')).run();
    queued(deps, 'j_parent', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({ kind: 'new_game', slot: 'new_game', state: 'running' })
      .where(eq(schema.jobs.id, 'j_parent'))
      .run();
    const base = { _plannerBase: { branch: 'aiur/42', sha: 'a'.repeat(40) } };
    queued(deps, 'j_child', BEFORE.toISOString());
    deps.db
      .update(schema.jobs)
      .set({
        idempotencyKey: 'planner:j_parent:starter',
        aiurIssueNumber: 42,
        aiurRepo: 'owner/game',
        plan: JSON.stringify({ ...base, _firstPlayable: true }),
      })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    const input = { db: deps.db, sqlite: deps.sqlite, events: deps.events, defaults };
    expect(tick(input, RESET)).toEqual([]);
    expect(tick({ ...input, qaFirstPlayableFile: join(tmpdir(), 'qa-first-playable-missing', 'game') }, RESET)).toEqual(
      [],
    );
    expect(tick({ ...input, qaFirstPlayableFile: naming('') }, RESET)).toEqual([]);
    // A real game's id in the file does nothing: only a test game's child is ever held back or let through.
    deps.db
      .insert(schema.games)
      .values({
        id: 'g_real',
        ownerId: 'u_1',
        title: 'Real',
        visibility: 'private',
        repoVisibility: 'private',
        createdAt: BEFORE.toISOString(),
      })
      .run();
    expect(tick({ ...input, qaFirstPlayableFile: naming('g_real') }, RESET)).toEqual([]);
    deps.db
      .update(schema.jobs)
      .set({ plan: JSON.stringify(base) })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    expect(tick({ ...input, qaFirstPlayableFile: naming('g_1') }, RESET)).toEqual([]);
    deps.db
      .update(schema.jobs)
      .set({ plan: JSON.stringify({ ...base, _firstPlayable: true }) })
      .where(eq(schema.jobs.id, 'j_child'))
      .run();
    expect(tick({ ...input, qaFirstPlayableFile: naming('g_1') }, RESET)).toEqual(['j_child']);
  });
});
