import { expect, it } from 'vitest';
import type { CreatorCommand } from '@ogm/contracts/browser';
import { taskHistory } from './taskHistory';
import { readSessionCommands, rememberScopedAnswer, scopedAnswerKey } from '../worker-builds/useAnsweredReviews';
import { buildAnswerRows } from '../worker-builds/ReviewInboxAnswers';

const command = {
  game_id: 'g',
  game_title: 'Game',
  job_id: null,
  ticket: '1',
  title: 'Color',
  question: 'Which color?',
  command_id: 'c',
  decision_id: 'd',
  version: 1,
  options: [{ id: 'b', label: 'Blue' }],
  blocking: false,
  opened_at: '2026-01-01T00:00:00Z',
} satisfies CreatorCommand;
const answer = {
  command,
  review: { likes: ['b'], dislikes: [], optionId: 'b', choice: 'Picked Blue' },
  at: '2026-01-02T00:00:00Z',
  localChoice: true,
  awaitingLedger: true,
};
const saved = { ...answer, localChoice: false, awaitingLedger: false };
const context = { gameId: 'g', ticket: '1' };
const ledger = [
  {
    id: 'saved',
    game_id: 'g',
    ticket: '1',
    job_id: null,
    title: 'Color',
    question: 'Which color?',
    command_id: 'c',
    decision_id: 'd',
    option_id: 'b',
    likes: [{ option_id: 'b', label: 'Blue' }],
    dislikes: [],
    notes: null,
    at: '2026-01-02T00:00:00Z',
  },
];

it('scopes session answers and keeps a pending newer answer beside an identical older ledger row', () => {
  const other = { ...answer, command: { ...command, decision_id: 'other', ticket: '2' } };
  expect(taskHistory(context, [], [], [], [answer, other])).toMatchObject([{ choice: 'Picked Blue' }]);
  expect(taskHistory(context, [], ledger, [], [saved])).toHaveLength(1);
  expect(taskHistory(context, [], ledger, [], [{ ...answer, command: { ...command, version: 2 } }])).toHaveLength(2);
  rememberScopedAnswer('u1', 's1', command, answer.review);
  expect(readSessionCommands(scopedAnswerKey('u1', 's1'))).toHaveLength(1);
  expect(readSessionCommands(scopedAnswerKey('u2', 's1'))).toHaveLength(0);
  expect(readSessionCommands(scopedAnswerKey('u1', 's2'))).toHaveLength(0);
  sessionStorage.removeItem(scopedAnswerKey('u1', 's1'));
});

it('retains an older round even when a later decision uses its ID', () => {
  const newer = {
    ...answer,
    command: { ...command, version: 2 },
    review: { likes: ['r'], dislikes: [], optionId: 'r', choice: 'Picked Red' },
  };
  const otherGame = { ...answer, command: { ...command, game_id: 'other' } };
  const round = {
    id: 'round',
    ticket: '1',
    question: 'Round',
    verdict: 'approved' as const,
    decisionIds: ['d'],
    media: [],
    postedAt: '2026-01-01T00:00:00Z',
  };
  expect(taskHistory(context, [round], [], [], [otherGame])).toMatchObject([{ choice: 'Looks right' }]);
  expect(taskHistory(context, [round], [], [], [newer]).map(({ choice }) => choice)).toEqual([
    'Picked Red',
    'Looks right',
  ]);
  expect(taskHistory(context, [round], ledger, [], [newer]).some(({ id }) => id === 'round:round')).toBe(true);
});

it('pairs each ledger entry with one matching choice, including rewritten change requests', () => {
  const renamed = {
    ...saved,
    command: { ...command, version: 2, options: [{ id: 'b', label: 'Azure' }] },
    review: { ...answer.review, choice: 'Picked Azure' },
  };
  const renamedLedger = { ...ledger[0]!, id: 'renamed', likes: [{ option_id: 'b', label: 'Azure' }] };
  expect(taskHistory(context, [], [ledger[0]!, renamedLedger], [], [renamed]).map(({ choice }) => choice)).toEqual([
    'Picked Blue',
    'Picked Azure',
  ]);
  const rejected = {
    ...saved,
    command: { ...command, options: [...command.options, { id: 'needs_work', label: 'Needs work' }] },
    review: { likes: [], dislikes: [{ option_id: 'b' }], optionId: 'b', choice: 'None of these' },
  };
  const transformed = {
    ...ledger[0]!,
    option_id: 'needs_work',
    likes: [{ option_id: 'needs_work', label: 'Needs work' }],
  };
  expect(taskHistory(context, [], [transformed], [], [rejected])).toMatchObject([{ choice: 'None of these' }]);
  const awaiting = { ...rejected, localChoice: true, awaitingLedger: true };
  expect(taskHistory(context, [], [transformed], [], [awaiting]).map(({ choice }) => choice)).toEqual([
    'None of these',
    undefined,
  ]);
  const rows = buildAnswerRows([], [], [{ id: transformed.id, gameId: 'g', review: transformed }], [awaiting]);
  expect(rows.find((row) => row.kind === 'saved-command')).toMatchObject({ choice: null });
  const selectedNeedsWork = {
    ...rejected,
    review: { likes: ['needs_work'], dislikes: [], optionId: 'needs_work', choice: 'Picked Needs work' },
  };
  const rejectedAgain = { ...rejected, command: { ...rejected.command, version: 2 } };
  const olderLedger = { ...transformed, id: 'old', at: '2026-01-01T00:00:00Z' };
  const newerLedger = { ...transformed, id: 'new', at: '2026-01-02T00:00:00Z' };
  expect(
    taskHistory(context, [], [newerLedger, olderLedger], [], [selectedNeedsWork, rejectedAgain]).map(
      ({ choice }) => choice,
    ),
  ).toEqual(['None of these', 'Picked Needs work']);
});
