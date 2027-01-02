import assert from 'node:assert/strict';
import { test } from 'node:test';
import { free, holder, readPlan } from '../next-ticket.mjs';

const body = (files, blocked = 'nothing') =>
  `Old text\n<!-- plan:2027-01-02 -->\n- Files: ${files.map((f) => `\`${f}\``).join(', ')}\n- Blocked by: ${blocked}\n- Works best on: a cloud agent\n`;
const ticket = (number, { labels = ['agent:queued', 'priority:2'], files = [`src/${number}.ts`], blocked, ...rest } = {}) => ({
  repo: 'core', number, labels, openBlockers: 0, unblocks: 0, plan: readPlan(body(files, blocked)), ...rest,
});
const numbers = (tickets, options) => free(tickets, options).map((t) => t.number);

test('an agent never gets work that somebody else is doing in the same files', () => {
  const taken = ticket(1, { labels: ['agent:in-progress'], files: ['src/editor/*'] });
  assert.deepEqual(numbers([taken, ticket(2, { files: ['src/editor/a.ts'] }), ticket(3)]), [3]);
  assert.deepEqual(numbers([{ ...taken, repo: 'games' }, ticket(2, { files: ['src/editor/a.ts'] })]), [2]);
});

test('held, parked, blocked and undecided tickets are not free', () => {
  assert.deepEqual(
    numbers([
      ticket(1, { labels: ['agent:queued', 'hold:later'] }),
      ticket(2, { labels: ['agent:queued', 'agent:parked'] }),
      ticket(3, { openBlockers: 1 }),
      ticket(4, { blocked: '#12, creator decides' }),
      ticket(5, { files: [] }),
      ticket(6, { blocked: '#12, aiur-team/open-game-maker#3' }),
    ]),
    [6],
  );
});

test('the most urgent ticket comes first, then the one that frees most others', () => {
  const urgent = ticket(9, { labels: ['agent:queued', 'priority:1'] });
  assert.deepEqual(numbers([ticket(1), ticket(2, { unblocks: 3 }), urgent]), [9, 2, 1]);
});

test('two agents that claim at once: the first keeps it, until it is released', () => {
  assert.equal(holder(['hello', 'Claimed by Ari', 'Claimed by Kim']), 'Ari');
  assert.equal(holder(['Claimed by Ari', 'Released by Ari', 'Claimed by Kim']), 'Kim');
  assert.equal(holder(['hello']), undefined);
});
