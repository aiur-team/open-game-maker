import { expect, it } from 'vitest';
import { askedByCommand, decisionImage, optionImage, orderThread } from './ticket-thread';
import type { Round } from '../../routes/review/RoundReviews';

const row = (kind: string, at: string, id: string) => ({ kind, at, item: { id } });
const read = (entries: ReturnType<typeof orderThread>) =>
  entries.map((entry) => (entry.kind === 'message' && 'text' in entry.item ? entry.item.text : entry.kind));

it('puts chat and decisions in time order, with the open decision last', () => {
  const entries = orderThread(
    [
      { text: 'Round 2 is up.', at: '2026-12-16T00:00:00Z' },
      { text: 'No time of its own' },
      { text: 'Trees adjusted', at: '2026-12-18T00:00:00.500Z' },
    ],
    [
      row('command', '2026-12-14T00:00:00Z', 'open'),
      row('answered', '2026-12-17T00:00:00Z', 'answer:two'),
      row('answered', '2026-12-15T00:00:00Z', 'answer:one'),
    ],
  );
  expect(read(entries)).toEqual([
    'answered',
    'Round 2 is up.',
    'No time of its own',
    'answered',
    'Trees adjusted',
    'command',
  ]);
});

it('keeps only the creator’s words from a message whose decision has a row', () => {
  const at = '2026-12-16T00:00:00Z';
  const messages = [
    { text: 'Liked Wider bend\nMore trees', at, decision: { id: 'one', notes: 'More trees' } },
    { text: 'Liked Golden forest', at, decision: { id: 'two', notes: '' } },
    { text: 'Liked A\nDisliked B: too dark', at, decision: { id: 'three' } },
  ];
  const rows = ['one', 'two', 'three'].map((id) => row('answered', at, `answer:${id}`));
  expect(read(orderThread(messages, rows)).filter((text) => text !== 'answered')).toEqual([
    'More trees',
    'Liked A\nDisliked B: too dark',
  ]);
  expect(read(orderThread(messages, []))).toEqual(messages.map(({ text }) => text));
});

it('shows representative round artwork, excluding a concept target', () => {
  const still = (fill: string) => ({ kind: 'still' as const, id: `sha256:${fill.repeat(64)}` });
  const round = (media: Round['media']): Round => ({ id: 'r', ticket: '12', question: null, media });
  expect(decisionImage(undefined, round([still('a'), { ...still('b'), role: 'target' }]))).toContain('a'.repeat(64));
  expect(decisionImage(undefined, round([still('a'), still('b')]))).toContain('a'.repeat(64));
  expect(decisionImage(undefined, round([{ kind: 'still', url: '/older-round.png' }]))).toBe('/older-round.png');
});

it('retains a legacy direct image or video poster and excludes unsafe schemes', () => {
  const poster = 'https://example.test/art.png?signature=abc';
  expect(
    optionImage({
      id: 'clip',
      label: 'Clip',
      media: { url: 'https://example.test/clip.mp4', kind: 'video', poster, width: 1, height: 1 },
    }),
  ).toBe(poster);
  expect(
    optionImage({ id: 'image', label: 'Image', media: { url: 'javascript:alert(1)', width: 1, height: 1 } }),
  ).toBeUndefined();
});

it('shows a round and its decision once, unless only the round has the media', () => {
  const picture = { kind: 'still' as const, id: `sha256:${'a'.repeat(64)}` };
  const review = (round: Partial<Round>) => ({
    kind: 'round' as const,
    gameId: 'g',
    round: { id: 'r', ticket: '12', question: null, media: [], decisionIds: ['d'], ...round },
  });
  const words = { decision_id: 'd', options: [{ id: 'a', label: 'Yes' }] };
  const pictured = {
    decision_id: 'other',
    review_round_id: 'r',
    options: [{ id: 'a', label: 'A', media: { url: `/blobs/sha256/${'a'.repeat(64)}`, width: 1, height: 1 } }],
  };
  expect(askedByCommand(review({}), [words])).toBe(true);
  expect(askedByCommand(review({ media: [picture] }), [pictured])).toBe(true);
  expect(askedByCommand(review({ media: [picture] }), [words])).toBe(false);
  expect(askedByCommand(review({ playUrl: '/play' }), [pictured])).toBe(false);
  const posted = review({ postedAt: '2026-12-16T00:00:00Z' });
  expect(askedByCommand(posted, [{ ...words, answeredAt: '2026-12-15T00:00:00Z' }])).toBe(false);
  expect(askedByCommand(posted, [{ ...words, answeredAt: '2026-12-17T00:00:00Z' }])).toBe(true);
  expect(askedByCommand(review({ id: 'else', decisionIds: [] }), [words, pictured])).toBe(false);
});
