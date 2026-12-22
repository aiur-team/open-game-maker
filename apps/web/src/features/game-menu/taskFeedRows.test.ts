import { describe, expect, it } from 'vitest';
import { TaskItem, type TasksPage } from '@ogm/contracts/browser';
import { taskFeedRows } from './taskFeedRows';

const game = 'g_00000000-0000-4000-8000-000000000002';
const command = (id: string, text = false) => ({
  job_id: null,
  ticket: '42',
  title: 'Question',
  command_id: id,
  decision_id: id,
  version: 1,
  question: 'Which one?',
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  blocking: false,
  opened_at: '2026-12-16T00:00:00.000Z',
  ...(text ? { text_only: true } : {}),
});
const session = { game_id: game, game_title: 'Game', count: 5, snapshot: 'abc' };
const id1 = 'dec_0000000000000001';
const id2 = 'dec_0000000000000002';

function page(): TasksPage {
  return {
    incomplete: false,
    tasks: [
      TaskItem.parse({
        identity: { source: 'game', daemon: 'game', repo: 'org/game', ticket: '42', command_id: id1, game_id: game },
        game_title: 'Game',
        command: command(id1, true),
        question_session: session,
      }),
      TaskItem.parse({
        identity: { source: 'core', daemon: 'pc', repo: 'org/core', ticket: '42', command_id: id2 },
        command: command(id2),
      }),
    ],
  };
}

describe('Task feed presentation', () => {
  it('keeps one identity per card and attaches the existing voice session to its question', () => {
    const result = taskFeedRows(page().tasks);
    expect(result.decisions).toHaveLength(1);
    expect(result.decisions[0]).toMatchObject({ game_id: game, decision_id: id1, taskQuestionSession: session });
    expect(result.commands).toEqual([expect.objectContaining({ source: 'core', daemon: 'pc', decision_id: id2 })]);
  });
  it('uses an empty list when the server has no verified Tasks', () => {
    expect(taskFeedRows([])).toEqual({ reviews: [], commands: [], decisions: [] });
  });

  it('shows a linked binary verdict as its existing round, and keeps unrelated rounds out', () => {
    const item = TaskItem.parse({
      identity: { source: 'game', daemon: 'game', repo: 'org/game', ticket: '42', command_id: id1, game_id: game },
      game_title: 'Game',
      command: {
        ...command(id1),
        review_round_id: 'round-1',
        options: [
          { id: 'approved', label: 'Looks right' },
          { id: 'needs_work', label: 'Needs work' },
        ],
      },
    });
    const result = taskFeedRows(
      [item],
      [
        { kind: 'round', gameId: game, round: { id: 'round-1', ticket: '42', question: 'How is it?', media: [] } },
        { kind: 'round', gameId: game, round: { id: 'stale', ticket: '42', question: 'Old', media: [] } },
      ],
    );
    expect(result.reviews).toEqual([
      expect.objectContaining({ taskCommand: expect.objectContaining({ decision_id: id1 }) }),
    ]);
    expect(result.commands).toEqual([]);
  });
});
