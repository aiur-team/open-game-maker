import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { auditOgmReviews, type OgmReviewPublication } from './ogm-review-audit.ts';

let root: string;
let state: string;
let attention: string;
let server: Server;
let publication: OgmReviewPublication;
let commands: unknown[];
let partial: boolean;
let requests: number;
const id = 'dec_1234567890abcdef';
const second = 'dec_abcdef1234567890';
const round = { repo: 'owner/game', ticket: 11, cardIds: [id] };
const visible = {
  repo: round.repo,
  ticket: String(round.ticket),
  command_id: id,
  decision_id: id,
  daemon: 'core',
  source: 'core',
};

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'ogm-review-audit-'));
  state = join(root, 'state');
  attention = join(root, 'attention');
  mkdirSync(state);
  commands = [];
  partial = false;
  requests = 0;
  server = createServer((req, res) => {
    requests++;
    if (req.url !== '/api/v1/me/core-commands' || req.headers.cookie !== 'owner_session=fixture') {
      res.writeHead(403).end();
      return;
    }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ commands, source: 'off', targetsUnavailable: partial }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('test server failed');
  publication = {
    origin: `http://127.0.0.1:${addr.port}`,
    sessionFile: join(root, 'owner.json'),
    database: join(root, 'ogm.sqlite3'),
  };
  writeFileSync(
    publication.sessionFile,
    JSON.stringify({
      cookies: [
        { name: 'owner_session', value: 'fixture', domain: '127.0.0.1', path: '/', expires: -1, secure: false },
      ],
    }),
    { mode: 0o600 },
  );
  const db = new DatabaseSync(publication.database);
  db.exec('CREATE TABLE work_events (repo TEXT, issue INTEGER, kind TEXT, detail TEXT)');
  db.close();
});

afterEach(async () => {
  vi.useRealTimers();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

const audit = (rounds = [round]) => auditOgmReviews(state, attention, rounds, publication);
const stored = () => JSON.parse(readFileSync(join(state, 'ogm-uncarded-reviews.json'), 'utf8'));

it('counts only exact app-visible or answered rounds, alerts once per missing ticket and clears on publication', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T00:00:00Z'));
  const absent = { ...round, cardIds: [] };
  commands = [{ ...visible, repo: 'other/game' }];
  expect(await audit([absent])).toMatchObject({ status: 'ok', count: 1 });
  expect(await audit()).toMatchObject({ status: 'ok', count: 1, tickets: ['owner/game#11'] });
  expect(readFileSync(attention, 'utf8').trim().split('\n')).toHaveLength(1);
  commands = [visible];
  expect(await audit()).toMatchObject({ status: 'ok', count: 0, alerted: [], zeroSince: '2026-12-21T00:00:00.000Z' });
  // A second question has to be present too, and a different ticket's answer does not stand in for it.
  const revised = { ...round, cardIds: [id, second] };
  const db = new DatabaseSync(publication.database);
  const answered = db.prepare('INSERT INTO work_events VALUES (?, ?, ?, ?)');
  answered.run(round.repo, 12, 'message.posted', JSON.stringify({ key: `review-${second}` }));
  expect(await audit([revised])).toMatchObject({ count: 1 });
  answered.run(round.repo, round.ticket, 'message.posted', JSON.stringify({ key: `review-${second}` }));
  db.close();
  expect(await audit([revised])).toMatchObject({ count: 0, alerted: [] });
  expect(readFileSync(attention, 'utf8').trim().split('\n')).toHaveLength(2);
  expect(requests).toBe(5);
});

it('records unknown publication on a partial response and restarts zero evidence after outage or stale interval', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-21T00:00:00Z'));
  commands = [visible];
  expect(await audit()).toMatchObject({ count: 0, zeroSince: '2026-12-21T00:00:00.000Z' });
  vi.setSystemTime(Date.now() + 300_000);
  partial = true;
  expect(await audit()).toMatchObject({ status: 'unavailable' });
  expect(stored()).not.toHaveProperty('count');
  expect(stored()).not.toHaveProperty('zeroSince');
  partial = false;
  vi.setSystemTime(Date.now() + 300_000);
  expect(await audit()).toMatchObject({ count: 0, zeroSince: '2026-12-21T00:10:00.000Z' });
  vi.setSystemTime(Date.now() + 600_001);
  expect(await audit()).toMatchObject({ count: 0, zeroSince: '2026-12-21T00:20:00.001Z' });
});

it('does not assert zero without discovery, publication config, or an authorized session', async () => {
  expect(await auditOgmReviews(state, attention, undefined, publication)).toMatchObject({ status: 'unavailable' });
  expect(await auditOgmReviews(state, attention, [], undefined)).toMatchObject({ status: 'unavailable' });
  writeFileSync(publication.sessionFile, JSON.stringify({ cookies: [] }));
  expect(await audit([])).toMatchObject({ status: 'unavailable' });
  expect(requests).toBe(0);
});

it('counts generated cards only once their expected Play and images are visible in the app', async () => {
  const play = 'https://example.test/live/game/12?scenario=start&generation=12345678-1234-1234-1234-123456789abc';
  const expected = { ...round, expectations: { [id]: { play, mediaCount: 2 } } };
  const check = () => auditOgmReviews(state, attention, [expected], publication);
  const image = { media: { url: 'https://app.example.test/image' } };
  commands = [{ ...visible, play_url: play, options: [image, {}] }];
  expect(await check()).toMatchObject({ status: 'ok', count: 1 });
  commands = [{ ...visible, play_url: 'https://example.test/live/game/12?scenario=start', options: [image, image] }];
  expect(await check()).toMatchObject({ status: 'ok', count: 1 });
  commands = [{ ...visible, play_url: play, options: [image, image] }];
  expect(await check()).toMatchObject({ status: 'ok', count: 0, alerted: [] });
  expect(readFileSync(attention, 'utf8').trim().split('\n')).toHaveLength(1);
});
