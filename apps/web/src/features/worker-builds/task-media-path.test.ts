import { TaskItem } from '@ogm/contracts/browser';
import { expect, it } from 'vitest';
import { taskFeedRows } from '../game-menu/taskFeedRows';
import { commandMediaPath, roundMediaPath } from './task-media-path';

const game = 'g_70000000-0000-4000-8000-000000000001';
const id = 'dec_0000000000000001';
const command = {
  job_id: null,
  ticket: '12',
  title: 'Review',
  command_id: id,
  decision_id: id,
  version: 2,
  question: 'Which?',
  blocking: false,
  opened_at: '2026-12-16T00:00:00Z',
  options: [
    { id: 'approved', label: 'A' },
    { id: 'needs_work', label: 'B' },
  ],
};
const expected = new URLSearchParams({
  task_repo: 'fixture/home',
  task_daemon: 'home',
  task_ticket: '12',
  task_command: id,
  task_version: '2',
});

it('preserves a linked Task identity on missing-round media requests', () => {
  const task = TaskItem.parse({
    identity: { source: 'game', daemon: 'home', repo: 'fixture/home', ticket: '12', command_id: id, game_id: game },
    game_title: 'Home',
    command: { ...command, review_round_id: 'round' },
  });
  const review = taskFeedRows(
    [task],
    [
      {
        kind: 'round',
        gameId: game,
        round: {
          id: 'round',
          ticket: '12',
          question: 'Which?',
          media: [],
        },
      },
    ],
  ).reviews[0]!;
  expect(review.kind).toBe('round');
  if (review.kind !== 'round') throw new Error('expected round');
  expect(roundMediaPath(review)).toBe(`/games/${game}/review-rounds/round/missing-media?${expected}`);
  expect(roundMediaPath(review, true)).toBe(`/games/${game}/review-rounds/round/missing-media?kind=build&${expected}`);
});

it('preserves core Task identity while leaving older non-Task paths unchanged', () => {
  const task = TaskItem.parse({
    identity: { source: 'core', daemon: 'pc', repo: 'fixture/home', ticket: '12', command_id: id },
    command,
  });
  const core = taskFeedRows([task]).commands[0]!;
  const coreExpected = new URLSearchParams(expected);
  coreExpected.set('task_daemon', 'pc');
  expect(commandMediaPath(core)).toBe(`/core/commands/${id}/missing-media?daemon=pc&${coreExpected}`);
  expect(commandMediaPath({ ...command, source: 'core', daemon: 'pc' })).toBe(
    `/core/commands/${id}/missing-media?daemon=pc`,
  );
});
