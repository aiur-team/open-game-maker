import { expect, it } from 'vitest';

import { readAnswer, readRequest, type RequestRead } from './request-review';

// Every Request here is invented: nothing in the app receives a real one yet.
type Answer = NonNullable<RequestRead['reviewCommand']>['review'];
const request = (count: number, answer: Partial<Answer> = {}, mode: 'single' | 'multiple' = 'single'): RequestRead => ({
  request_id: 'r1',
  revision: 1,
  question: 'Which frog?',
  evidenceHash: 'e1',
  optionsHash: 'h1',
  review: { mode, cards: Array.from({ length: count }, (_, n) => ({ id: `o${n + 1}`, label: `Frog ${n + 1}` })) },
  reviewCommand: { optionsHash: 'h1', review: { likes: [], dislikes: [], reviewAgain: false, ...answer } },
});
const approved = { likes: [{ id: 'o1' }], primary: 'o1', verdict: 'approve' } as const;

const saved = {
  question: 'Which frog?',
  option_id: 'b',
  likes: [
    { option_id: 'a', label: 'Small frog', note: 'Good eyes' },
    { option_id: 'b', label: 'Big frog', note: 'Best jump' },
  ],
  dislikes: [
    { option_id: 'c', label: 'Toad', reason: 'Too dark' },
    { option_id: 'd', label: 'Newt', reason: null },
  ],
  notes: 'Keep the pond',
};

it.each([
  [1, false],
  [2, true],
  [12, true],
  [13, false],
])('reads a Request with 2 to 12 options: %i', (count, isRead) => {
  const read = readRequest(request(count));
  expect(read !== undefined).toBe(isRead);
  if (read) expect(read.cards).toHaveLength(count);
});

it('keeps every rating and note, and says which options have none', () => {
  const read = readRequest(
    request(4, {
      likes: [{ id: 'o3', note: 'Good eyes' }, { id: 'o1' }],
      dislikes: [{ id: 'o2', reason: 'Too dark' }],
      primary: 'o1',
      notes: 'Keep the pond',
    }),
  );
  expect(read).toMatchObject({ picked: 'o1', notes: 'Keep the pond', allOptions: true });
  expect(read!.cards).toEqual([
    { id: 'o1', label: 'Frog 1', rating: 'like' },
    { id: 'o2', label: 'Frog 2', rating: 'dislike', note: 'Too dark' },
    { id: 'o3', label: 'Frog 3', rating: 'like', note: 'Good eyes' },
    { id: 'o4', label: 'Frog 4' },
  ]);
});

it('picks nothing and approves nothing when nothing was liked', () => {
  const read = readRequest(request(2, { dislikes: [{ id: 'o1' }, { id: 'o2' }], verdict: 'revise' }));
  expect(read).toMatchObject({ approved: false, designVersion: 'unknown' });
  expect(read).not.toHaveProperty('picked');
  // An older saved answer names an option all the same.
  expect(readAnswer({ ...saved, likes: [] })).not.toHaveProperty('picked');
});

it('is an approval only when the answer says so', () => {
  expect(readRequest(request(2, approved))!.approved).toBe(true);
  expect(readRequest(request(2, { ...approved, verdict: undefined }))!.approved).toBe(false);
  expect(readRequest(request(2, { ...approved, reviewAgain: true }))!.approved).toBe(false);
});

it.each([
  [
    'one record',
    [
      { option: 'o1', version: 'v1' },
      { option: 'o2', version: 'v2' },
    ],
    'v1',
  ],
  [
    'the same version twice',
    [
      { option: 'o1', version: 'v1' },
      { option: 'o1', version: 'v1' },
    ],
    'v1',
  ],
  [
    'two versions',
    [
      { option: 'o1', version: 'v1' },
      { option: 'o1', version: 'v2' },
    ],
    'unknown',
  ],
  ['none for the pick', [{ option: 'o2', version: 'v2' }], 'unknown'],
])('names the approved design from %s', (_name, designs, version) => {
  expect(readRequest(request(2, approved), { evidenceHash: 'e1', designs })!.designVersion).toBe(version);
  expect(
    readRequest(request(2, { ...approved, verdict: undefined }), { evidenceHash: 'e1', designs })!.designVersion,
  ).toBe('unknown');
});

it('does not take a newer version of the same option for the approved one', () => {
  const first = { evidenceHash: 'e1', designs: [{ option: 'o1', version: 'v1' }] };
  const second = { evidenceHash: 'e2', designs: [{ option: 'o1', version: 'v2' }] };
  const answered = request(2, approved);
  expect(readRequest(answered, first)!.designVersion).toBe('v1');
  // Opened again after the design changed: the saved approval is still of the first round.
  expect(readRequest(answered, second)!.designVersion).toBe('unknown');
  // The new round has no answer yet, and is its own approval once it has one.
  const reopened = { ...answered, revision: 2, evidenceHash: 'e2' };
  expect(readRequest({ ...reopened, reviewCommand: undefined }, second)).toBeUndefined();
  expect(readRequest(reopened, second)!.designVersion).toBe('v2');
});

it('keeps a returned option and its reason, and approves nothing', () => {
  const returned = { likes: [], dislikes: [{ id: 'o1', reason: 'Text too small' }], verdict: 'revise' } as const;
  const read = readRequest(request(2, { ...returned, reviewAgain: true }));
  expect(read).toMatchObject({ approved: false, designVersion: 'unknown' });
  expect(read!.cards[0]).toMatchObject({ rating: 'dislike', note: 'Text too small' });
});

it.each<[string, RequestRead]>([
  ['no answer', { ...request(2), reviewCommand: undefined }],
  ['no options to rate', { ...request(2), review: undefined }],
  ['an answer to other options', { ...request(2), optionsHash: 'h2' }],
  ['a rating of an unknown option', request(2, { dislikes: [{ id: 'x' }] })],
  ['an option rated twice', request(2, { likes: [{ id: 'o1' }], dislikes: [{ id: 'o1' }], primary: 'o1' })],
  ['a pick that was not liked', request(2, { likes: [{ id: 'o1' }], primary: 'o2' })],
  ['likes without the one pick asked for', request(2, { likes: [{ id: 'o1' }] })],
])('reads nothing from a Request with %s', (_name, row) => {
  expect(readRequest(row)).toBeUndefined();
});

it('reads this app’s own answer, and makes up no option, approval or design', () => {
  expect(readAnswer(saved)).toEqual({
    question: 'Which frog?',
    cards: [
      { id: 'a', label: 'Small frog', rating: 'like', note: 'Good eyes' },
      { id: 'b', label: 'Big frog', rating: 'like', note: 'Best jump' },
      { id: 'c', label: 'Toad', rating: 'dislike', note: 'Too dark' },
      { id: 'd', label: 'Newt', rating: 'dislike' },
    ],
    allOptions: false,
    picked: 'b',
    notes: 'Keep the pond',
    approved: false,
    designVersion: 'unknown',
  });
});
