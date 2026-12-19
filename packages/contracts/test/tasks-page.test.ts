import { describe, expect, it } from 'vitest';
import { TaskItem, TasksPage } from '../src/tasks.js';

const gameId = 'g_00000000-0000-4000-8000-000000000002';
const commandId = 'dec_0000000000000001';
const identity = {
  source: 'game',
  daemon: 'game',
  repo: 'org/game',
  ticket: '42',
  command_id: commandId,
  game_id: gameId,
};
const command = {
  job_id: null,
  ticket: '42',
  title: 'Question',
  command_id: commandId,
  decision_id: commandId,
  version: 1,
  question: 'Which one?',
  options: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
  ],
  blocking: false,
  opened_at: '2026-12-16T00:00:00.000Z',
};

describe('Tasks page contract', () => {
  it('requires the canonical Command and ticket to match the identity', () => {
    const item = { identity, command, game_title: 'Game' };
    expect(TasksPage.parse({ tasks: [item], incomplete: false }).tasks).toHaveLength(1);
    expect(TaskItem.safeParse({ ...item, command: { ...command, ticket: '43' } }).success).toBe(false);
    expect(TaskItem.safeParse({ ...item, command: { ...command, decision_id: 'dec_0000000000000002' } }).success).toBe(
      false,
    );
    expect(TaskItem.safeParse({ ...item, identity: { ...identity, command_id: 'report:3' } }).success).toBe(false);
  });
  it('does not attach another game’s voice session to a Task', () => {
    expect(
      TaskItem.safeParse({
        identity,
        command,
        game_title: 'Game',
        question_session: {
          game_id: 'g_00000000-0000-4000-8000-000000000003',
          game_title: 'Other',
          count: 5,
        },
      }).success,
    ).toBe(false);
  });
});
