import { strict as assert } from 'node:assert';
import { test } from 'node:test';

import { followAttack, type Look } from '../bin/blobs-online-attack.ts';
import type { View } from '../bin/blobs-online-play.ts';

// What both pages showed, look by look, as in the recording of December 31 (#5079): B earns an attack, A clears.

type Seen = { ticks: number; cells?: string; earned?: number; waits?: boolean; sums?: Record<string, string> };
const page = (seat: number, { ticks, cells = '', earned = 0, waits = false, sums = {} }: Seen): View => ({
  ...{ screen: null, heading: '', reason: '', sides: [], connection: '', fps: [], attacks: [], seat, epoch: '1' },
  board: {
    ...{ style: 'colour-pair', cols: 6, cells, ticks },
    engine: { outgoingTotal: earned, incoming: waits ? [{ from: 1 - seat, strength: 5 }] : [] } as never,
  },
  sums: Object.fromEntries(Object.entries(sums).map(([tick, sum]) => [`1:${tick}`, [sum]])),
});
/** B (seat 1) attacks A (seat 0); `got` is the earned attack as A's page has it from B. */
const look = (b: Seen, a: Seen, got = b.earned): Look => ({
  from: page(1, b),
  to: page(0, a),
  fromGot: page(0, a),
  toGot: page(1, { ...b, earned: got }),
});
const names = { from: 'B', to: 'A' };
const start = look({ ticks: 100 }, { ticks: 100, cells: '11112200' });
const waiting = look({ ticks: 200, earned: 5 }, { ticks: 200, cells: '11112200', waits: true });

test('an attack that a clear on the other board cancelled passes, once both games agree again', () => {
  const follow = followAttack(names, start);
  assert.deepEqual(follow(waiting), { seen: "it waiting on A's board, not landed" });
  const gone = { ticks: 260, cells: '2200', sums: { 240: 'x' } };
  assert.equal(follow(look({ ticks: 260, earned: 5, sums: { 240: 'x' } }, gone)).done, undefined);
  const sums = { 240: 'x', 300: 'y' };
  assert.deepEqual(follow(look({ ticks: 320, earned: 5, sums }, { ticks: 320, cells: '2200', sums })), {
    done: 'cancelled',
  });
});

test('an attack that one page earned and the other never got is lost', () => {
  const follow = followAttack(names, start);
  const sums = { 240: 'x', 300: 'y' };
  const lost = look({ ticks: 320, earned: 5, sums }, { ticks: 320, cells: '2200', sums }, 0);
  assert.deepEqual(follow(lost), { seen: "it lost: B's page earned it, A's page never got it" });
  assert.deepEqual(follow(lost), { seen: "it lost: B's page earned it, A's page never got it" });
});

const sums = { 240: 'x', 300: 'y' };
/** One look at both boards at the same time; the sums are those of both games, unless A's differ. */
const both = (ticks: number, cells: string, more: Partial<Seen> = {}) =>
  look({ ticks, earned: 5, sums: ticks < 300 ? { 240: 'x' } : sums }, { ticks, cells, sums, ...more });
test('an attack that went in any other way did not pass', () => {
  const gone = "it gone from A's board, neither landed nor cancelled";
  const cases: [string, Look[], string][] = [
    ['no clear', [both(260, '11112200'), both(320, '11112200')], gone],
    ['a clear after it was gone', [both(260, '11112200'), both(290, '2200'), both(320, '2200')], gone],
    [
      'a clear long before it was gone',
      [both(210, '2200', { waits: true }), both(310, '2200'), both(360, '2200')],
      gone,
    ],
    ['a new round', [both(10, ''), both(320, '')], "it earned by B, never on A's board"],
    [
      'two games that differ',
      [both(260, '2200', { sums: { 240: 'x' } }), both(320, '2200', { sums: { 240: 'x', 300: 'z' } })],
      'the attack gone and two games that differ',
    ],
  ];
  for (const [name, looks, seen] of cases) {
    const follow = followAttack(names, start);
    follow(waiting);
    const fates = looks.map(follow);
    assert.deepEqual(fates.at(-1), { seen }, name);
    assert.ok(
      fates.every(({ done }) => !done),
      name,
    );
  }
});

test('an older attack that a clear cancelled does not stand for a new one that never arrived', () => {
  const follow = followAttack(names, waiting);
  follow(both(260, '2200', { sums: { 240: 'x' } }));
  const later = look({ ticks: 320, earned: 10, sums }, { ticks: 320, cells: '2200', sums });
  assert.deepEqual(follow(later), { seen: "it earned by B, never on A's board" });
});

test('an attack that landed and came back to the attacker passes as landed', () => {
  const follow = followAttack(names, start);
  const hit = { id: '1:0:9:landed', from: 1, to: 0, landed: true };
  const landed = { ...waiting, to: { ...waiting.to, attacks: [hit] } };
  assert.deepEqual(follow(landed), { seen: "it on A's board only; B's app never got it" });
  assert.deepEqual(follow({ ...landed, fromGot: { ...landed.fromGot, attacks: [hit] } }), { done: 'landed' });
});
