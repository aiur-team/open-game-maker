import { compareOrder } from '@aiur/group-build-order/compareOrder';
import { expect, it } from 'vitest';
import { parseBuildOrder } from '../../../vendor/aiur-build-order/src/index.js';
import { ACCESS, answer, EXPECTED, LOOKALIKE, OBSERVED, ORDERS } from './order-fixtures';
import { orderInput } from './order-input';

const NOW = Date.parse(OBSERVED) + 1000;
const compare = (order: object, reader: object = {}) => {
  const input = orderInput(order, 'game-a', ACCESS)!;
  return compareOrder(input.snapshot, { ...input.reader, asOfMs: NOW, maxAgeMs: 300_000, ...reader });
};

/** What today's reader makes of the same answer: each step's wave and its links, or nothing at all. */
const present = (order: object) => {
  const parsed = parseBuildOrder(order);
  return parsed.ok && parsed.document.waves.map(({ tickets }) => tickets);
};

it.each([
  ['needs a later step', [['11'], ['10']]],
  ['prerequisite left out', false],
  ['closed without proof', [['11'], ['10']]],
  ['loop', [['11'], ['10']]],
  ['changed rank', [['11'], ['10']]],
  ['old copy', [['11']]],
] as const)('reads the same answer with today’s reader and with the package: %s', (name, waves) => {
  expect(present(ORDERS[name])).toEqual(waves);
  const { revision, observedMs } = orderInput(ORDERS[name], 'game-a', ACCESS)!.snapshot;
  expect(compare(ORDERS[name])).toEqual({ ...EXPECTED[name], revision, observedMs });
});

it('keeps needs that are not known apart from needing nothing', () => {
  const step = (needs?: string[]) =>
    compare(answer([{ id: '10', number: 10, title: 'Step 10', status: 'queued', ...(needs && { needs }) }]));
  expect(step()).toMatchObject({ holds: [{ ticket: '10', reason: 'unknown prerequisites' }], waves: null });
  expect(step([])).toMatchObject({ holds: [], waves: [['10']] });
});

it('no longer waits for a step that landed', () => {
  const later = ORDERS['closed without proof'];
  expect(compare(later)).toMatchObject({ holds: [{ ticket: '10', on: '11' }] });
  const tickets = later.tickets.map((step) => (step.id === '11' ? { ...step, landed: true } : step));
  expect(compare({ ...later, tickets })).toMatchObject({ kind: 'compared', holds: [] });
});

it('takes no lookalike id for a prerequisite', () => {
  expect(compare(LOOKALIKE)).toMatchObject({
    kind: 'compared',
    holds: [{ ticket: '10', on: '11', reason: 'unverified' }],
    conflicts: [],
  });
});

it.each([
  ['another game', { project: 'game-b' }],
  ['an earlier stretch of access', { grant: 'before' }],
  ['another revision', { revision: 'older' }],
  ['a step this reader may not see', { readable: ['10'] }],
])('is denied for %s', (_name, reader) => {
  expect(compare(ORDERS.loop, reader)).toEqual({ kind: 'denied' });
});

it('refuses a time before the plan was read', () => {
  expect(compare(ORDERS.loop, { asOfMs: NOW - 2000 })).toEqual({ kind: 'invalid' });
});
