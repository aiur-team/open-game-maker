import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { deleteUserEvents, ingestPlayEvents } from '../src/creator-analytics/ingest.js';
import { rollup } from '../src/creator-analytics/rollup.js';
import { makeDeps } from './helpers.js';

const branchId = 'branch_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const props = {
  buckets: [100, 5, 2, 1, 0, 1],
  worstMs: 180,
  width: 1020,
  height: 770,
  dpr: 2,
  deviceKind: 'ipad',
  buildId: 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV',
};

function seed() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: 'g-frames',
      ownerId: 'u-owner',
      title: 'Frames',
      visibility: 'listed',
      repoVisibility: 'private',
      createdAt: '2026-11-01T00:00:00.000Z',
    })
    .run();
  return deps;
}

function frames(ts: string, sessionId: string) {
  return { ts, branchId, env: 'published', sessionId, name: 'frame_stats', props };
}

describe('creator frame stats storage', () => {
  it('keeps frame summaries in their own table, never among play events', () => {
    const deps = seed();
    const result = ingestPlayEvents(deps.db, 'u-player', 'g-frames', [
      { ts: '2026-11-01T12:00:00.000Z', branchId, env: 'published', sessionId: 's-1', name: 'session_start' },
      frames('2026-11-01T12:02:00.000Z', 's-1'),
    ]);
    expect(result).toEqual({ accepted: 2, rejected: 0, reasons: [] });
    expect(
      deps.db
        .select()
        .from(schema.creatorAnalyticsEvents)
        .all()
        .map(({ name }) => name),
    ).toEqual(['session_start']);
    const [stored] = deps.db.select().from(schema.creatorFrameStats).all();
    expect(JSON.parse(stored!.propsJson)).toEqual(props);
    expect(stored).not.toHaveProperty('userId');
    expect(stored!.pseudoUserId).not.toContain('u-player');
  });

  it('prunes frame summaries with the play events’ retention', () => {
    const deps = seed();
    ingestPlayEvents(deps.db, 'u-player', 'g-frames', [
      frames('2026-07-01T12:00:00.000Z', 'old'),
      frames('2026-10-30T12:00:00.000Z', 'recent'),
    ]);
    rollup(deps.db, '2026-11-01', { now: '2026-11-02T03:00:00.000Z', retentionDays: 90 });
    expect(
      deps.db
        .select()
        .from(schema.creatorFrameStats)
        .all()
        .map(({ sessionId }) => sessionId),
    ).toEqual(['recent']);
  });

  it('deletes one user’s frame summaries with their play events', () => {
    const deps = seed();
    ingestPlayEvents(deps.db, 'u-player', 'g-frames', [frames('2026-11-01T12:00:00.000Z', 'mine')]);
    ingestPlayEvents(deps.db, 'u-other', 'g-frames', [frames('2026-11-01T12:00:00.000Z', 'theirs')]);
    expect(deleteUserEvents(deps.db, 'u-player')).toBe(1);
    expect(
      deps.db
        .select()
        .from(schema.creatorFrameStats)
        .all()
        .map(({ sessionId }) => sessionId),
    ).toEqual(['theirs']);
  });
});
