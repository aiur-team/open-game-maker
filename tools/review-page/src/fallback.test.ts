import { expect, it } from 'vitest';
import { collectReviewTickets, type Run, type Source } from './sources.js';

const source: Source = { key: 'core', checkout: '.', repository: 'example/repo', aiur: 'aiur', decideRepo: 'core' };

it('makes a fallback from the newest merged PR when no prototype review was written', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([{ number: 12, title: 'Game change', body: '', labels: [], updatedAt: '2026-12-17' }]);
    if (args[0] === 'issue') return JSON.stringify({ comments: [] });
    if (!args.includes('all')) return '[]';
    return JSON.stringify([
      {
        number: 20,
        state: 'MERGED',
        mergedAt: '2026-12-16T00:00:00Z',
        body: 'Refs #12\nold.png',
        author: { login: 'worker' },
      },
      {
        number: 21,
        state: 'MERGED',
        mergedAt: '2026-12-17T00:00:00Z',
        body: 'Refs #12\nPlay: https://example.test/g/demo/play?scenario=start\nlatest.png',
        author: { login: 'worker' },
      },
    ]);
  };
  const cards = collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, (text) =>
    [...text.matchAll(/\w+\.png/g)].map((match) => ({ kind: 'img', src: match[0] })),
  );
  expect(cards).toMatchObject([
    {
      ticket: 12,
      prNumber: 21,
      shared: [{ kind: 'img', src: 'latest.png' }],
      take: 'Review the current build.',
    },
  ]);
  expect(cards[0]?.play).toBeUndefined();
});

it('shows the latest PR prototype review text on its ticket card', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([{ number: 12, title: 'Game change', body: '', labels: [], updatedAt: '2026-12-17' }]);
    if (args[0] === 'issue') return JSON.stringify({ comments: [] });
    return JSON.stringify([
      {
        number: 21,
        state: 'OPEN',
        updatedAt: '2026-12-17T01:00:00Z',
        body: 'Refs #12\n## Prototype review\n**Works now:** Jumping\n**Known limitations:** No sound',
        author: { login: 'worker' },
      },
    ]);
  };
  const cards = collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, () => [
    { kind: 'img', src: 'latest.png' },
  ]);
  expect(cards[0]?.take).toContain('Works now: Jumping');
  expect(cards[0]?.take).toContain('Known limitations: No sound');
  expect(cards[0]?.at).toBe('2026-12-17T01:00:00Z');
});

it('ignores newer unrelated PRs that only mention the ticket as related work', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([{ number: 12, title: 'Game change', body: '', labels: [], updatedAt: '2026-12-17' }]);
    if (args[0] === 'issue') return JSON.stringify({ comments: [] });
    return JSON.stringify([
      { number: 21, state: 'OPEN', updatedAt: '2026-12-16', body: 'Refs #12\nright.png', author: { login: 'worker' } },
      {
        number: 22,
        state: 'OPEN',
        updatedAt: '2026-12-17',
        body: 'Closes #14\nRelated work: #12\nwrong.png',
        author: { login: 'worker' },
      },
    ]);
  };
  const cards = collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, (text) =>
    [...text.matchAll(/\w+\.png/g)].map((match) => ({ kind: 'img', src: match[0] })),
  );
  expect(cards[0]).toMatchObject({ prNumber: 21, shared: [{ kind: 'img', src: 'right.png' }] });
});

it.each(['Prototype review: none (code only)', '## Prototype review\nNone'])(
  'does not invent a fallback when the PR says %s',
  (waiver) => {
    const run: Run = (_program, args) => {
      if (args[0] === 'issue' && args[1] === 'list')
        return JSON.stringify([{ number: 12, title: 'Code', body: '', author: { login: 'worker' }, labels: [] }]);
      if (args[0] === 'issue') return JSON.stringify({ comments: [] });
      return JSON.stringify([{ number: 21, state: 'OPEN', body: `Refs #12\n${waiver}`, author: { login: 'worker' } }]);
    };
    expect(collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, () => [])).toEqual([]);
  },
);

it('keeps independent workpad evidence when a later code-only PR waives prototype review', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([{ number: 12, title: 'Review', body: '', labels: [], updatedAt: '2026-12-17' }]);
    if (args[0] === 'issue')
      return JSON.stringify({ comments: [{ body: '## Agent Workpad\nround.png', author: { login: 'worker' } }] });
    return JSON.stringify([
      { number: 21, state: 'OPEN', body: 'Refs #12\nPrototype review: none', author: { login: 'worker' } },
    ]);
  };
  const cards = collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, (text) =>
    text.includes('round.png') ? [{ kind: 'img', src: 'round.png' }] : [],
  );
  expect(cards).toMatchObject([{ ticket: 12, shared: [{ src: 'round.png' }] }]);
  expect(cards[0]?.prNumber).toBeUndefined();
});

it('keeps an explicitly requested app preview when a later PR waives prototype review', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([
        { number: 12, title: 'Review', body: '', labels: [{ name: 'role:ui' }], updatedAt: '2026-12-17' },
      ]);
    if (args[0] === 'issue')
      return JSON.stringify({
        comments: [{ body: '## Agent Workpad\nPlease review the app preview', author: { login: 'worker' } }],
      });
    return JSON.stringify([
      { number: 21, state: 'OPEN', body: 'Refs #12\nPrototype review: none', author: { login: 'worker' } },
    ]);
  };
  expect(
    collectReviewTickets(
      { ...source, appPreviewOrigin: 'https://example.test', trustedAuthors: ['worker'] },
      run,
      () => [],
    ),
  ).toMatchObject([{ ticket: 12, appPreview: 'https://example.test/' }]);
});

it('keeps design stills on a PR that waives only its playable prototype', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([{ number: 12, title: 'Design', body: '', labels: [], updatedAt: '2026-12-17' }]);
    if (args[0] === 'issue') return JSON.stringify({ comments: [] });
    return JSON.stringify([
      {
        number: 21,
        state: 'OPEN',
        body: 'Refs #12\nPrototype review: none (mock only)\nPlay: https://example.test/live/demo/12?scenario=start\nmock.png',
        author: { login: 'worker' },
      },
    ]);
  };
  expect(
    collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, (text) =>
      text.includes('mock.png') ? [{ kind: 'img', src: 'mock.png' }] : [],
    ),
  ).toMatchObject([{ ticket: 12, shared: [{ src: 'mock.png' }] }]);
  expect(
    collectReviewTickets({ ...source, trustedAuthors: ['worker'] }, run, (text) =>
      text.includes('mock.png') ? [{ kind: 'img', src: 'mock.png' }] : [],
    )[0]?.play,
  ).toBeUndefined();
});

it('does not create a prototype card from incidental media on a waived code-only PR', () => {
  const run: Run = (_program, args) => {
    if (args[0] === 'issue' && args[1] === 'list')
      return JSON.stringify([
        { number: 12, title: 'Code', body: '', labels: [{ name: 'role:ui' }], updatedAt: '2026-12-17' },
      ]);
    if (args[0] === 'issue') return JSON.stringify({ comments: [] });
    return JSON.stringify([
      { number: 21, state: 'OPEN', body: 'Refs #12\nPrototype review: none\nbadge.png', author: { login: 'worker' } },
    ]);
  };
  expect(
    collectReviewTickets(
      { ...source, appPreviewOrigin: 'https://example.test', trustedAuthors: ['worker'] },
      run,
      (text) => (text.includes('badge.png') ? [{ kind: 'img', src: 'badge.png' }] : []),
    ),
  ).toEqual([]);
});
