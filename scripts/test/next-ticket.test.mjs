import assert from 'node:assert/strict';
import { test } from 'node:test';
import { free, holder, readAll, readPlan } from '../next-ticket.mjs';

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

test("the creator's order of epics comes before urgency", () => {
  const of = (number, epic, priority) => ticket(number, { labels: ['agent:queued', `priority:${priority}`, `epic:${epic}`] });
  assert.deepEqual(
    numbers([of(1, 'games', 1), of(2, 'make', 1), of(3, 'catalog', 1), of(4, 'settings', 1), of(5, 'editor', 3), of(6, 'editor', 2)]),
    [6, 5, 4, 3, 2, 1],
  );
});

const now = Date.parse('2027-01-02T12:00:00Z');
const said = (...bodies) => bodies.map((body) => ({ body, at: '2027-01-02T11:59:00Z' }));

test('two agents that claim at once: the first keeps it, until it is released', () => {
  assert.equal(holder(said('hello', 'Claimed by Ari', 'Claimed by Kim'), now), 'Ari');
  assert.equal(holder(said('Claimed by Ari', 'Released by Ari', 'Claimed by Kim'), now), 'Kim');
  assert.equal(holder(said('hello'), now), undefined);
});

test('a worker that died does not block its ticket forever', () => {
  const dead = { body: 'Claimed by Ari', at: '2027-01-01T08:00:00Z' };
  assert.equal(holder([dead, ...said('Claimed by Kim')], now), 'Kim');
});

const refused = (stderr) => Object.assign(new Error('gh failed'), { stderr });
/** GitHub's REST answers for 101 tickets and a pull request of the app, and a games repository that answers `games`. */
const github = ({ core = [], games }) => (path) => {
  const [, owner, repo] = path.split(/[/?]/);
  const issues = repo === 'open-game-maker' ? core : games;
  if (owner === 'aiur-team' || issues instanceof Error) throw owner === 'aiur-team' ? refused('(HTTP 403)') : issues;
  const page = Number(new URLSearchParams(path.split('?')[1]).get('page'));
  return JSON.stringify(page ? issues.slice((page - 1) * 100, page * 100) : {});
};
const issue = (number, more) => ({
  number, title: `T${number}`, html_url: `https://example.test/${number}`, body: body([`src/${number}.ts`]),
  labels: [{ name: 'agent:queued' }], issue_dependencies_summary: { blocked_by: 0, blocking: 0, total_blocked_by: 4 }, ...more,
});

test('tickets come over REST, from every page, under the name this machine may use', () => {
  const core = Array.from({ length: 103 }, (_, index) => issue(index + 1));
  core[0].pull_request = {};
  core[1].issue_dependencies_summary.blocked_by = 1;
  core[102].issue_dependencies_summary.blocking = 2;
  const { tickets, closed } = readAll(github({ core, games: [issue(7)] }));
  assert.deepEqual(closed, []);
  assert.equal(tickets.length, 103);
  assert.equal(tickets[0].name, 'its-everdred/open-game-maker');
  assert.deepEqual(numbers(tickets).slice(0, 3), [103, 3, 4]);
});

test('without the games repository the tickets of the app are listed; anything else unreadable is an error', () => {
  const core = [issue(1)];
  const { tickets, closed } = readAll(github({ core, games: refused('Not Found (HTTP 404)') }));
  assert.deepEqual([closed, numbers(tickets)], [['games'], [1]]);
  assert.throws(() => readAll(github({ core: refused('(HTTP 403)'), games: [] })), /no access/);
  assert.throws(() => readAll(github({ core, games: refused('API rate limit exceeded (HTTP 403)') })));
  assert.throws(() => readAll(github({ core, games: refused('HTTP 502') })));
});
