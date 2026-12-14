import { expect, it } from 'vitest';
import { selectCards } from './build.js';
import type { Card } from './cards.js';
import { duplicateRounds, oneCardPerRound } from './rounds.js';

const card = (key: string, extra: Partial<Card> = {}): Card => ({
  key,
  repo: 'core',
  ticket: 12,
  decision: '',
  title: key,
  at: '2026-12-07T10:00:00Z',
  mode: 'review',
  shared: [],
  options: [],
  ...extra,
});
const command = (id: string, extra: Partial<Card> = {}) =>
  card(id, { decision: id, title: 'Which look reads best?', ...extra });

// Kevin saw and answered the same ticket round twice: each post of it, and the ticket itself, made a card.
it('shows one card for two posts of the same ticket round', () => {
  const cards = oneCardPerRound([
    command('dec_a', { at: '2026-12-07T10:00:00Z' }),
    command('dec_b', { at: '2026-12-07T10:05:00Z', source: 'pc' }),
  ]);
  expect(cards.map((item) => item.key)).toEqual(['dec_b']);
  expect(duplicateRounds(cards)).toEqual({});
});

it('lets a new round with the same round key replace the previous one, and drops the internal key', () => {
  const cards = oneCardPerRound([
    command('dec_a', { round: 'blobs/hud', at: '2026-12-07T10:00:00Z' }),
    command('dec_b', { round: 'blobs/hud', title: 'Round 2: which HUD?', at: '2026-12-07T11:00:00Z' }),
  ]);
  expect(cards.map((item) => [item.key, item.round])).toEqual([['dec_b', undefined]]);
});

it('lets the newest live feed round replace the older one', () => {
  const cards = oneCardPerRound([
    card('pack-rounds-r1', { at: '2026-12-07T09:00:00Z' }),
    card('pack-rounds-r2', { at: '2026-12-07T11:00:00Z' }),
  ]);
  expect(cards.map((item) => item.key)).toEqual(['pack-rounds-r2']);
});

it('adds the ticket card evidence to its review Command instead of showing it twice', () => {
  const cards = oneCardPerRound([
    command('dec_a', { shared: [{ kind: 'img', src: 'm/a.png' }] }),
    card('ticket-core-12', {
      at: '2026-12-07T12:00:00Z',
      shared: [
        { kind: 'img', src: 'm/a.png' },
        { kind: 'img', src: 'm/pr.png' },
      ],
      play: 'https://example.test/play',
    }),
  ]);
  expect(cards.map((item) => item.key)).toEqual(['dec_a']);
  expect(cards[0]!.shared.map((item) => item.src)).toEqual(['m/a.png', 'm/pr.png']);
  expect(cards[0]!.play).toBe('https://example.test/play');
});

// Evidence the creator has not seen must reach him even after he answered the Command it joins.
it('brings an answered Command back when the ticket adds new evidence to it', () => {
  const answered = command('dec_a', { shared: [{ kind: 'img', src: 'm/a.png' }] });
  const picked = Date.parse('2026-12-07T10:30:00Z');
  const baselines = { dec_a: { at: picked, card: structuredClone(answered) } };
  const cards = oneCardPerRound([
    answered,
    card('ticket-core-12', { at: '2026-12-07T12:00:00Z', shared: [{ kind: 'img', src: 'm/pr.png' }] }),
  ]);
  const later = Date.parse('2026-12-07T13:00:00Z');
  expect(selectCards(cards, [], { dec_a: picked }, later, baselines)).toMatchObject([
    { key: 'dec_a', ignoreSavedBefore: picked },
  ]);
});

it('keeps ticket evidence a choice Command cannot show', () => {
  const choice = command('dec_a', { mode: 'multi', options: [{ id: 'a', label: 'A', media: [] }] });
  const cards = oneCardPerRound([choice, card('ticket-core-12', { shared: [{ kind: 'img', src: 'm/pr.png' }] })]);
  expect(cards.map((item) => item.key)).toEqual(['dec_a', 'ticket-core-12']);
});

// A worker's separate open questions must each stay answerable, or the worker waits forever.
it('keeps distinct questions on one ticket, other tickets and cards outside any ticket', () => {
  const cards = oneCardPerRound([
    command('dec_a'),
    command('dec_b', { title: 'Which font?' }),
    command('dec_e', { options: [{ id: 'serif', label: 'Serif', media: [] }] }),
    command('dec_c', { ticket: 13 }),
    command('dec_d', { repo: 'open-games' }),
    card('pack-humble-x', { ticket: 0 }),
  ]);
  expect(cards).toHaveLength(6);
});

it('never lets a blocked card hide the round', () => {
  const cards = oneCardPerRound(
    [
      command('dec_old', { at: '2026-12-07T09:00:00Z' }),
      command('dec_new', { at: '2026-12-07T11:00:00Z' }),
      card('ticket-core-12', { play: 'https://example.test/play' }),
    ],
    new Set(['dec_new']),
  );
  expect(cards.map((item) => item.key)).toEqual(['dec_old', 'dec_new']);
});

it('reports a ticket that still shows more than one card', () => {
  expect(
    duplicateRounds([
      command('dec_a'),
      card('pack-rounds-r1'),
      command('dec_b', { ticket: 13 }),
      card('x', { ticket: 0 }),
    ]),
  ).toEqual({ 'core#12': ['dec_a', 'pack-rounds-r1'] });
});
