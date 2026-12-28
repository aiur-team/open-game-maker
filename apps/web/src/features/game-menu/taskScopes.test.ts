import { expect, it } from 'vitest';
import { groupRequests, taskCardContext } from './taskScopes';
import type { ReviewCard } from './model';
import type { CreatorCommand } from '@ogm/contracts/browser';

const card = (gameId: string, ticket: string): ReviewCard => ({
  key: `${gameId}:${ticket}`,
  title: `${gameId} ${ticket}`,
  sub: 'Round 1',
  review: { kind: 'round', gameId, round: { id: ticket, ticket, question: null, media: [] } },
});

it('does not put a game voice queue in a ticket conversation', () => {
  const sessions = [{ game_id: 'g1', game_title: 'Helm', count: 2 }];
  const cards = [card('g1', '1')];
  expect(groupRequests('game', { gameId: 'g1' }, cards, [], sessions, new Map())[0]).toMatchObject({
    title: 'Requests',
    cards,
    sessions,
  });
  expect(groupRequests('chat', { gameId: 'g1', ticket: '1' }, cards, [], sessions, new Map())[0]?.sessions).toEqual([]);
});

it('uses job identity only when a decision has no ticket, including before the job is linked', () => {
  const command = (id: string, ticket: string | null) =>
    ({
      game_id: 'g1',
      decision_id: id,
      ticket,
      job_id: 'job',
      question: id,
      options: [],
    }) as unknown as CreatorCommand;
  const cards = [command('matching', '1'), command('other-ticket', '2'), command('job-only', null)].map(
    (item) => ({ key: item.decision_id, title: item.question, sub: '', command: item }) as ReviewCard,
  );
  const context = { gameId: 'g1', ticket: '1', jobId: 'job' };
  expect(groupRequests('chat', context, cards, [], [], new Map())[0]?.cards.map((item) => item.key)).toEqual([
    'matching',
    'job-only',
  ]);
  expect(
    groupRequests('chat', { gameId: 'g1', jobId: 'job' }, cards, [], [], new Map())[0]?.cards.map((item) => item.key),
  ).toEqual(['job-only']);
});

it('preserves a chat job when opening or advancing to a task', () => {
  const command = {
    game_id: 'g1',
    job_id: 'job',
    ticket: null,
    decision_id: 'd',
    title: 'Choice',
  } as unknown as CreatorCommand;
  const entry = { key: 'd', title: 'Choice', sub: '', command } as ReviewCard;
  expect(taskCardContext(entry)).toMatchObject({ gameId: 'g1', jobId: 'job' });
  const current = { gameId: 'g1', ticket: '1', jobId: 'job', title: 'Road' };
  expect(taskCardContext({ ...entry, command: { ...command, ticket: '1' } }, current)).toBe(current);
  expect(taskCardContext(entry, current)).toBe(current);
});
