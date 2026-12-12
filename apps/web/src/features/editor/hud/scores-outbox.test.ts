import 'fake-indexeddb/auto';

import { deleteDB } from 'idb';
import { expect, it } from 'vitest';

import { ScoresOutbox, type PendingScore } from './scores-outbox';

const firstId = 'web_01JF1C0DEE00RAT7JFWB6T9999';
const secondId = 'web_01JF1C0DEE00RAT7JFWB6T999A';

function score(id: string, createdAt: number): PendingScore {
  return {
    gameId: 'g-castle',
    body: { id, board: 'high', value: 42, buildId: 'bld-tested' },
    createdAt,
    attempts: 0,
    nextAttemptAt: 0,
  };
}

it('retains queued scores across reopening and isolates signed-in accounts on the same browser', async () => {
  const name = 'ogm-scores-test';
  const creator = await ScoresOutbox.open('u-creator', name);
  const player = await ScoresOutbox.open('u-player', name);
  try {
    await creator.enqueue(score(secondId, 20));
    await creator.enqueue(score(firstId, 10));
    await player.enqueue(score(firstId, 40));
    creator.close();

    const reopened = await ScoresOutbox.open('u-creator', name);
    try {
      expect((await reopened.pending()).map((entry) => entry.body.id)).toEqual([firstId, secondId]);
      expect(await player.pending()).toEqual([expect.objectContaining(score(firstId, 40))]);
      await reopened.remove(firstId);
      expect((await reopened.pending()).map((entry) => entry.body.id)).toEqual([secondId]);
      expect((await player.pending()).map((entry) => entry.body.id)).toEqual([firstId]);
    } finally {
      reopened.close();
    }
  } finally {
    creator.close();
    player.close();
    await deleteDB(name);
  }
});
