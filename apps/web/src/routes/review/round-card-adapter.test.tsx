import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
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
    note: 'Option B: Widen the bend',
    reReview: true,
  });
});

it('keeps rejection distinct from a change request and does not add a note to a plain single approval', () => {
  const items = roundCardItems([{ kind: 'still', url: '/new.png' }]);
  expect(legacyRoundAnswer({ votes: { '0': 'down' }, notes: {}, note: '', again: false }, items).verdict).toBe('kill');
  expect(legacyRoundAnswer({ votes: { '0': 'changes' }, notes: {}, note: '', again: false }, items).verdict).toBe(
    'needs_work',
  );
  expect(legacyRoundAnswer({ votes: { '0': 'up' }, notes: {}, note: '', again: false }, items)).toEqual({
    verdict: 'approved',
    note: '',
    reReview: false,
  });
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
