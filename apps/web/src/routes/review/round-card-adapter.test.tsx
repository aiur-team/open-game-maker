import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { ReviewCardDraft } from '../../features/worker-builds/ReviewCard';
import { legacyRoundAnswer, roundCardItems } from './round-card-adapter';

it('preserves the original beside its candidate and carries a note-only item as a change request', () => {
  const items = roundCardItems([
    { kind: 'still', url: '/target.png', role: 'target' },
    { kind: 'still', url: '/new.png' },
  ]);
  expect(items[0]).toMatchObject({ original: true, group: 'Original and candidate', image: '/target.png' });
  expect(items[1]?.group).toBe(items[0]?.group);
  expect(legacyRoundAnswer({ votes: {}, notes: { '1': 'Widen the bend' }, note: '', again: true }, items)).toEqual({
    verdict: 'needs_work',
    outcome: 'changes',
    note: 'Option B: Widen the bend',
    reReview: true,
  });
});

const three = roundCardItems([
  { kind: 'still', url: '/a.png' },
  { kind: 'still', url: '/b.png' },
  { kind: 'still', url: '/c.png' },
]);
const one = three.slice(0, 1);
const draft = (votes: ReviewCardDraft['votes'], more: Partial<ReviewCardDraft> = {}): ReviewCardDraft => ({
  votes,
  notes: {},
  note: '',
  again: false,
  ...more,
});
const verdicts = [{ id: 'approved' }, { id: 'needs_work' }, { id: 'kill' }];

it('approves without a word, since the server counts an approval with a note as a change request', () => {
  for (const [items, votes] of [
    [one, { '0': 'up' }],
    [three, { '0': 'up', '1': 'up', '2': 'up' }],
  ] as const)
    expect(legacyRoundAnswer(draft(votes), items, verdicts)).toEqual({
      verdict: 'approved',
      outcome: 'up',
      note: '',
      reReview: false,
    });
});

it('says which pictures an answer is about when it leaves some out', () => {
  expect(legacyRoundAnswer(draft({ '1': 'up' }), three, verdicts)).toMatchObject({ note: 'Option B: Thumbs up' });
  // Turning down one picture must not end the task, which is what `kill` does on the server.
  expect(legacyRoundAnswer(draft({ '1': 'down' }), three, verdicts)).toEqual({
    verdict: 'needs_work',
    outcome: 'down',
    note: 'Option B: Thumbs down',
    reReview: false,
  });
});

it('keeps a thumbs down apart from needs changes, also where the server has no such verdict', () => {
  expect(legacyRoundAnswer(draft({ '0': 'changes' }), one, verdicts)).toMatchObject({
    verdict: 'needs_work',
    note: '',
  });
  expect(legacyRoundAnswer(draft({ '0': 'down' }), one, verdicts)).toMatchObject({ verdict: 'kill', note: '' });
  // A new round contradicts ending the task, and an older request offers no way to end it.
  const said = { verdict: 'needs_work', outcome: 'down', note: 'Option A: Thumbs down' };
  expect(legacyRoundAnswer(draft({ '0': 'down' }, { again: true }), one, verdicts)).toMatchObject(said);
  expect(legacyRoundAnswer(draft({ '0': 'down' }), one, verdicts.slice(0, 2))).toMatchObject(said);
  expect(legacyRoundAnswer(draft({ '0': 'down' }), one)).toMatchObject(said);
});

// Metadata and content-addressed media now belong to the shared card's data adapter.
it('keeps how each still and clip was made and resolves their content IDs', () => {
  const hash = 'a'.repeat(64);
  const items = roundCardItems([
    { kind: 'still', id: `sha256:${hash}`, role: 'target', meta: { kind: 'pack original', cost_usd: null } },
    { kind: 'clip', url: '/clip.mp4', meta: { kind: 'in-game capture', tool: 'playwright' } },
  ]);
  expect(items[0]?.image).toBe(`/blobs/sha256/${hash}`);
  render(
    <>
      {items.map(({ id, detail }) => (
        <div key={id}>{detail}</div>
      ))}
    </>,
  );
  expect(screen.getByText('pack original · free')).toBeVisible();
  expect(screen.getByText('in-game capture · playwright')).toBeVisible();
});
