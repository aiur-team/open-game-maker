import { expect, it } from 'vitest';
import type { CommandReviewEntry } from '@ogm/contracts/browser';
import { taskHistory } from './taskHistory';

it('keeps answered decisions and linked round verdicts when their versions are unknown', () => {
  const answer = (id: string, ticket: string | null, jobId: string | null): CommandReviewEntry => ({
    id,
    game_id: 'g',
    ticket,
    job_id: jobId,
    title: `Question ${id}`,
    command_id: id,
    decision_id: id,
    question: 'Pick one',
    option_id: 'a',
    likes: [{ option_id: 'a', label: 'Blue' }],
    dislikes: [],
    notes: null,
    at: '2026-01-03T00:00:00Z',
  });
  const history = taskHistory(
    { gameId: 'g', ticket: '1', jobId: 'job', title: 'Forest' },
    [
      { id: 'linked', ticket: '1', question: 'Linked', decisionIds: ['chosen'], verdict: 'approved', media: [] },
      { id: 'older', ticket: '1', question: 'Earlier round', verdict: 'needs_work', round: 1, media: [] },
    ],
    [answer('chosen', '1', null), answer('job-only', null, 'job'), answer('other', '2', null)],
    [{ id: 'preview', postedAt: '2026-01-04T00:00:00Z', sha: 'abc' }],
  );
  expect(history.map((item) => item.id)).toEqual([
    'preview:preview',
    'answer:chosen',
    'answer:job-only',
    'round:linked',
    'round:older',
  ]);
  expect(history.find((item) => item.id === 'answer:chosen')?.choice).toBe('Picked Blue');
  expect(history.find((item) => item.id === 'round:older')?.choice).toBe('Needs changes');
  expect(history[0]?.choice).toBeUndefined();
  expect(history.find((item) => item.id === 'round:older')?.summary).toBe('Round 1');
  expect(history[0]?.summary).toBe('Changed per notes');
});

it('matches job-only answers without including answers for another ticket', () => {
  const entry = {
    id: 'a',
    game_id: 'g',
    ticket: null,
    job_id: 'j',
    title: 'Title',
    question: 'Pick',
    option_id: 'a',
    decision_id: 'd',
    command_id: 'c',
    likes: [],
    dislikes: [],
    notes: null,
    at: '2026-01-01',
  } as CommandReviewEntry;
  expect(
    taskHistory({ gameId: 'g', jobId: 'j' }, [], [entry, { ...entry, id: 'b', ticket: '2' }], []).map(
      (item) => item.id,
    ),
  ).toEqual(['answer:a']);
});

it('keeps notes and dislikes without claiming an automatically supplied option was picked', () => {
  const entry: CommandReviewEntry = {
    id: 'a',
    game_id: 'g',
    ticket: '1',
    job_id: null,
    title: 'Title',
    question: 'Pick',
    option_id: 'a',
    decision_id: 'd',
    command_id: 'c',
    likes: [],
    dislikes: [{ option_id: 'b', label: 'Dark', reason: 'Too dark' }],
    notes: 'Try again',
    at: '2026-01-01',
  };
  const [item] = taskHistory({ gameId: 'g', ticket: '1' }, [], [entry], []);
  expect(item?.choice).toBeUndefined();
  expect(item?.summary).toBe('Disliked Dark: Too dark · Try again');
});

it.each([
  { superseded: true, decisionIds: ['d'] },
  // An answered Command sets its round's verdict too, and the round names it beside the design decisions it lists.
  {
    verdict: 'approved' as const,
    commandIds: ['d'],
    decisionIds: ['road-bend'],
    postedAt: '2026-01-01T00:00:00Z',
    verdictAt: '2026-01-02T00:00:01Z',
  },
])('gives a ledger answer the number of the round that asked it and shows that round once', (state) => {
  const entry: CommandReviewEntry = {
    id: 'a',
    game_id: 'g',
    ticket: '1',
    job_id: null,
    title: 'Bend',
    question: 'Which way should the road bend?',
    option_id: 'b',
    decision_id: 'd',
    command_id: 'c',
    likes: [{ option_id: 'b', label: 'B' }],
    dislikes: [],
    notes: null,
    at: '2026-01-02T00:00:00Z',
  };
  const asked = { id: 'asked', ticket: '1', question: 'Bend', round: 2, media: [], ...state };
  const approved = { id: 'old', ticket: '1', question: 'Forest', round: 1, verdict: 'approved' as const, media: [] };
  const history = taskHistory({ gameId: 'g', ticket: '1' }, [asked, approved], [entry], []);
  expect(history.map(({ id, choice, summary }) => [id, choice, summary])).toEqual([
    ['answer:a', 'Picked B', 'Round 2'],
    ['round:old', 'Approved', 'Round 1'],
  ]);
  expect(taskHistory({ gameId: 'g', ticket: '1' }, [], [entry], [])[0]?.summary).toBe('');
});
