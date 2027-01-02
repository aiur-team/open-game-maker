import type { BlobHash } from '@ogm/blob-store';
import type { GameCommand } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { expect, it } from 'vitest';

import { recordReview } from '../../src/reviews/store.js';
import { decidedPicture } from '../../src/tasks/task-picture.js';
import { makeDeps } from '../helpers.js';

// One order decides a task's picture (issue 3758): the creator's choice, an open request, then the agent's newest.
const GAME = 'g_37580000-0000-4000-8000-000000000001';
const at = (hour: number) => `2027-01-02T${String(hour).padStart(2, '0')}:00:00.000Z`;

async function setup() {
  const deps = makeDeps();
  deps.db
    .insert(schema.games)
    .values({
      id: GAME,
      ownerId: 'u',
      title: 'Trees',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at(0),
    })
    .run();
  const put = async (name: string, mime = 'image/webp') => (await deps.blobStore.put(Buffer.from(name), mime)).hash;
  let count = 0;
  const round = (hash: BlobHash, hour: number, more: Partial<typeof schema.reviewRounds.$inferInsert> = {}) => {
    const id = `round-${(count += 1)}`;
    const media = JSON.stringify([
      { kind: 'still', role: 'target', ref: `sha256:${'f'.repeat(64)}` },
      { kind: 'still', ref: hash },
    ]);
    deps.db
      .insert(schema.reviewRounds)
      .values({
        ...{ id, gameId: GAME, track: 'look', phase: 'build', category: 'art', round: count, ticket: '12', sha: 's' },
        ...{ media, postedAt: at(hour), ...(more.verdict && { verdictSource: 'preview' as const }), ...more },
      })
      .run();
    return id;
  };
  const answer = (pictures: Record<string, string | undefined>, optionId: string, hour: number, ticket = '12') =>
    recordReview(deps.db, {
      gameId: GAME,
      command: {
        ...{ job_id: null, ticket, title: 'Trees', command_id: `dec_${hour}`, decision_id: `dec_${hour}`, version: 1 },
        ...{ question: 'Which trees?', blocking: false, pick: 'one', opened_at: at(hour) },
        options: Object.entries(pictures).map(([id, url]) => ({
          id,
          label: id,
          ...(url ? { media: { url, width: 8, height: 8 } } : {}),
        })),
      } as GameCommand,
      optionId,
      review: { likes: [optionId], dislikes: [] },
      at: at(hour),
    });
  const url = (hash: string) => `https://app.example.test/blobs/sha256/${hash.slice(7)}`;
  const shown = async (ticket = '12') => {
    const picture = await decidedPicture(deps, GAME, ticket);
    return picture && [picture.hash, picture.from];
  };
  return { deps, put, round, answer, url, shown };
}

it('shows the chosen option until a later request, and goes back when that is withdrawn', async () => {
  const { deps, put, round, answer, url, shown } = await setup();
  const [oak, pine, asked] = [await put('oak'), await put('pine'), await put('asked')];
  expect(await shown()).toBeUndefined();
  answer({ oak: url(oak), pine: url(pine) }, 'pine', 8);
  expect(await shown()).toEqual([pine, 'chosen']);
  const id = round(asked, 9);
  expect(await shown()).toEqual([asked, 'request']);
  deps.db
    .insert(schema.reviewDismissals)
    .values({ roundId: id, dismissedAt: at(10) })
    .run();
  expect(await shown()).toEqual([pine, 'chosen']);
  /* An answer in words alone chooses no picture, so the earlier choice stays. */
  answer({ yes: undefined, no: undefined }, 'yes', 11);
  expect(await shown()).toEqual([pine, 'chosen']);
  expect(await shown('13')).toBeUndefined();
});

it('keeps the picture of an approved request, and none of one that needs changes', async () => {
  const { put, round, shown } = await setup();
  const [first, second] = [await put('first'), await put('second')];
  round(first, 8, { verdict: 'approved', verdictAt: at(9) });
  expect(await shown()).toEqual([first, 'chosen']);
  round(second, 10, { verdict: 'needs_work', verdictAt: at(11) });
  expect(await shown()).toEqual([first, 'chosen']);
});

it('shows the option chosen in a request, not the request’s first picture, once it is approved', async () => {
  const { put, round, answer, url, shown } = await setup();
  const [oak, pine] = [await put('oak'), await put('pine')];
  answer({ oak: url(oak), pine: url(pine) }, 'pine', 9);
  round(oak, 8, { decisionIds: '["dec_9"]', verdict: 'approved', verdictAt: at(10) });
  expect(await shown()).toEqual([pine, 'chosen']);
});

it('takes the later of two choices, whichever was asked first', async () => {
  const { put, round, answer, url, shown } = await setup();
  const [oak, road] = [await put('oak'), await put('road')];
  answer({ oak: url(oak) }, 'oak', 9);
  round(road, 8, { verdict: 'approved', verdictAt: at(10) });
  expect(await shown()).toEqual([road, 'chosen']);
});

it('asks with the newest request only', async () => {
  const { put, round, shown } = await setup();
  const [old, newer] = [await put('old'), await put('newer')];
  round(old, 8);
  round(newer, 9, { verdict: 'needs_work', verdictAt: at(10) });
  expect(await shown()).toBeUndefined();
});

it('goes back to the one before when a picture was deleted, and never takes a clip for a picture', async () => {
  const { deps, put, round, answer, url, shown } = await setup();
  const [pine, approved, clip] = [await put('pine'), await put('approved'), await put('clip', 'video/mp4')];
  round(approved, 9, { verdict: 'approved', verdictAt: at(9) });
  answer({ pine: url(pine) }, 'pine', 8);
  expect(await shown()).toEqual([approved, 'chosen']);
  await deps.blobStore.delete(approved);
  expect(await shown()).toEqual([pine, 'chosen']);
  answer({ clip: url(clip) }, 'clip', 10);
  expect(await shown()).toEqual([pine, 'chosen']);
});
