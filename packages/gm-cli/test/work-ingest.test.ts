import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import { command } from '../src/commands/work/ingest.js';
import type { GmContext } from '../src/command.js';
import { testTempDir as tempDir } from '../../../scripts/test/temp-directories.js';

// `gh api --paginate --jq <filter> <url>` answers with the JSON lines the filter would print; comments go through the
// command's own filter, printed raw as gh prints strings.
function fakeGh(root: string, routes: Record<string, string[]>): string {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const cases = Object.entries(routes)
    .map(([url, lines]) => {
      const print = url.includes('/comments?') ? 'jq -r "$4"' : 'cat';
      return `  ${url}) ${print} <<'EOF'\n${lines.join('\n')}\nEOF\n  ;;`;
    })
    .join('\n');
  writeFileSync(
    join(bin, 'gh'),
    `#!/bin/sh\ncase "$5" in\n${cases}\n  *'/issues?state=open&'*) ;;\n  *) exit 1 ;;\nesac\n`,
  );
  chmodSync(join(bin, 'gh'), 0o755);
  return bin;
}

const list = (repo: string) =>
  `'repos/${repo}/issues?labels=source:app&state=open&sort=created&direction=asc&per_page=100'`;
const changed = (repo: string) => `'repos/${repo}/issues?state=open&'*`;
const comments = (repo: string, n: number) => `'repos/${repo}/issues/${n}/comments?per_page=100'`;
// The runner's comment carries only a key; the creator's words stay in OGM.
const pointer = (key: string) => `A message from the app is waiting (\`ogm-msg:${key}\`).\n\n<!-- ogm-msg:${key} -->`;
const posted = (...comments: [body: string, author_association?: string][]) => [
  JSON.stringify(comments.map(([body, author_association = 'COLLABORATOR']) => ({ body, author_association }))),
];
const issue = (number: number, labels: string[], comments = 0, updated_at = '2026-12-18T10:00:00Z') =>
  JSON.stringify({ number, labels, updated_at, comments, pull: false });

// App-filed work must reach the fleet queue with no hand-written line, and each app message must reach its worker once.
it('queues app work oldest first, resumes a worker with new messages once, and skips held tickets', async () => {
  const root = tempDir('gm-work-ingest-');
  const bin = fakeGh(root, {
    [list('o/games')]: [
      issue(5, ['source:app', 'agent:todo', 'agent:queued'], 1),
      issue(6, ['source:app', 'agent:human-review'], 2),
      issue(7, ['source:app', 'agent:todo', 'hold:after-monday']),
      issue(8, ['source:app', 'agent:in-progress', 'agent:todo']),
      JSON.stringify({ number: 9, labels: ['source:app', 'agent:todo'], updated_at: '', comments: 0, pull: true }),
      issue(10, ['source:app', 'agent:todo', 'agent:parked']),
      issue(11, ['source:app', 'agent:todo', 'pc:todo']),
      issue(13, ['source:app', 'agent:todo', 'hold']),
      /* Claimed or kept for an agent from outside: that agent reads its messages itself. */
      issue(14, ['source:app', 'agent:in-progress', 'worker:external'], 1),
      issue(15, ['source:app', 'agent:todo', 'worker:external']),
    ],
    [comments('o/games', 5)]: posted([pointer('m1')]),
    [comments('o/games', 6)]: posted(['A worker note without a marker'], [pointer('turn-7')]),
    [comments('o/games', 14)]: posted([pointer('m9')]),
    [list('o/core')]: [issue(12, ['source:app', 'agent:todo'])],
  });
  const output: string[] = [];
  const ctx = {
    cwd: root,
    env: { PATH: `${bin}:/usr/bin:/bin` },
    json: false,
    out: (line: string) => output.push(line),
    err() {},
  } as unknown as GmContext;
  const flags = { state: 'ingest.json', repo: ['og=o/games', 'core=o/core'] };

  expect(await command.run(ctx, [], flags)).toBe(0);
  expect(output).toEqual([
    'og 5',
    `og 6 --resume --note 'New messages from the app (turn-7): read them with gm work messages o/games#6'`,
    'core 12',
  ]);

  output.length = 0;
  expect(await command.run(ctx, [], flags)).toBe(0);
  // Still todo until the launcher moves it; the tick drops lines already queued or running. No message repeats.
  expect(output).toEqual(['og 5', 'core 12']);
});

// The launcher reads this moments after the app posts, when GitHub's list can still miss the comment (#3313). The core
// repository is public, so a stranger's copy of the marker must not start a worker.
it("resumes for a comment GitHub listed late, and never for a stranger's marker", async () => {
  const root = tempDir('gm-work-ingest-late-');
  const output: string[] = [];
  const run = (listed: string) => {
    const bin = fakeGh(root, {
      [list('o/core')]: [listed],
      [comments('o/core', 6)]: posted([pointer('forged'), 'NONE'], [pointer('m2')]),
    });
    const ctx = {
      cwd: root,
      env: { PATH: `${bin}:/usr/bin:/bin` },
      json: false,
      out: (line: string) => output.push(line),
      err() {},
    } as unknown as GmContext;
    return command.run(ctx, [], { state: 'ingest.json', repo: ['core=o/core'] });
  };
  const labels = ['source:app', 'agent:human-review'];
  const justNow = new Date(Date.now() - 5_000).toISOString();

  expect(await run(issue(6, labels))).toBe(0);
  expect(output).toEqual([]);
  expect(await run(issue(6, labels, 2, justNow))).toBe(0);
  expect(output).toEqual([
    `core 6 --resume --note 'New messages from the app (m2): read them with gm work messages o/core#6'`,
  ]);
});

// An in-app review card answers a ticket the app did not file (#3441): its message must still resume the worker, in
// review or at work on something else meanwhile, and the ticket itself is never queued from here.
it('resumes a worker on a ticket the app did not file when it gets an app message, and never queues one', async () => {
  const root = tempDir('gm-work-ingest-');
  const bin = fakeGh(root, {
    [list('o/core')]: [issue(6, ['source:app', 'agent:human-review'], 1)],
    [changed('o/core')]: [
      issue(6, ['source:app', 'agent:human-review'], 1),
      issue(20, ['agent:human-review'], 2),
      issue(21, ['agent:todo'], 0),
      issue(22, ['agent:in-progress'], 1),
    ],
    [comments('o/core', 6)]: posted([pointer('m6')]),
    [comments('o/core', 20)]: posted([pointer('review-card-abc')]),
    [comments('o/core', 22)]: posted([pointer('review-card-def')]),
  });
  const output: string[] = [];
  const ctx = {
    cwd: root,
    env: { PATH: `${bin}:/usr/bin:/bin` },
    json: false,
    out: (line: string) => output.push(line),
    err() {},
  } as unknown as GmContext;

  expect(await command.run(ctx, [], { state: 'ingest.json', repo: ['core=o/core'] })).toBe(0);
  expect(output).toEqual([
    `core 6 --resume --note 'New messages from the app (m6): read them with gm work messages o/core#6'`,
    `core 20 --resume --note 'New messages from the app (review-card-abc): read them with gm work messages o/core#20'`,
    `core 22 --resume --note 'New messages from the app (review-card-def): read them with gm work messages o/core#22'`,
  ]);
});

it('lists only app work ready for dispatch without reading comments or touching message state', async () => {
  const root = tempDir('gm-work-ingest-ready-');
  const bin = fakeGh(root, {
    [list('o/games')]: [
      issue(5, ['source:app', 'agent:todo', 'agent:queued'], 1),
      issue(6, ['source:app', 'agent:human-review'], 1),
      issue(7, ['source:app', 'agent:todo', 'hold:after-monday']),
      issue(8, ['source:app', 'agent:todo', 'agent:in-progress']),
      issue(9, ['source:app', 'agent:todo', 'agent:parked']),
      issue(10, ['source:app', 'agent:todo', 'agent:cancelled']),
      issue(11, ['source:app', 'agent:queued']),
      issue(12, ['agent:todo']),
      issue(13, ['source:app', 'agent:todo', 'pc:queued']),
      issue(14, ['source:app', 'agent:todo', 'agent:paused']),
      JSON.stringify({ number: 15, labels: ['source:app', 'agent:todo'], updated_at: '', comments: 0, pull: true }),
      issue(16, ['source:app', 'agent:todo']),
      issue(17, ['source:app', 'agent:todo', 'hold']),
    ],
    [list('o/core')]: [issue(5, ['source:app', 'agent:todo'])],
  });
  const output: string[] = [];
  const ctx = {
    cwd: root,
    env: { PATH: `${bin}:/usr/bin:/bin` },
    json: false,
    out: (line: string) => output.push(line),
    err() {},
  } as unknown as GmContext;
  const flags = { 'ready-only': true, repo: ['og=o/games', 'core=o/core'] };
  const files = readdirSync(root);

  expect(await command.run(ctx, [], flags)).toBe(0);
  expect(output).toEqual(['og 5', 'og 16', 'core 5']);
  expect(readdirSync(root)).toEqual(files);

  // An existing message cursor belongs to the full ingest command and must stay unchanged.
  const cursor = '{"delivered":["o/games#6:m1"]}\n';
  writeFileSync(join(root, 'ingest.json'), cursor);
  output.length = 0;
  expect(await command.run({ ...ctx, json: true }, [], { ...flags, state: 'ingest.json' })).toBe(0);
  expect(output).toEqual([JSON.stringify({ lines: ['og 5', 'og 16', 'core 5'] })]);
  expect(readFileSync(join(root, 'ingest.json'), 'utf8')).toBe(cursor);
});

it('refuses a malformed repository flag', async () => {
  const ctx = { cwd: tempDir('gm-work-ingest-'), env: {}, json: false, out() {}, err() {} } as unknown as GmContext;
  await expect(command.run(ctx, [], { state: 's.json', repo: ['games'] })).rejects.toThrow('--repo takes');
});

afterEach(() => vi.unstubAllGlobals());

// #3934: the question rides on a resume that was going out anyway, and only for a ticket being worked on.
it('adds the progress question to a working ticket’s resume note only when the API says it is due', async () => {
  const root = tempDir('gm-work-ingest-ask-');
  const bin = fakeGh(root, {
    [list('o/games')]: [
      issue(6, ['source:app', 'agent:in-progress'], 1),
      issue(7, ['source:app', 'agent:human-review'], 1),
      issue(8, ['source:app', 'agent:rework'], 1),
    ],
    [comments('o/games', 6)]: posted([pointer('m6')]),
    [comments('o/games', 7)]: posted([pointer('m7')]),
    [comments('o/games', 8)]: posted([pointer('m8')]),
  });
  const fetch = vi.fn(async (url: string) => Response.json({ ask: url.endsWith('issue=6') }));
  vi.stubGlobal('fetch', fetch);
  const output: string[] = [];
  const ctx = {
    cwd: root,
    home: root,
    env: { PATH: `${bin}:/usr/bin:/bin`, OGM_INTERNAL_TOKEN: 'fixture-internal-token', OGM_API_PORT: '4222' },
    json: false,
    out: (line: string) => output.push(line),
    err() {},
  } as unknown as GmContext;

  expect(await command.run(ctx, [], { state: 'ingest.json', repo: ['og=o/games'] })).toBe(0);
  expect(output[0]).toContain('gm work progress o/games#6 <percent> <reason>');
  expect(output[1]).not.toContain('work progress');
  expect(output[2]).not.toContain('work progress');
  expect(output).toHaveLength(3);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('starts nothing while an admin has stopped the agents, and loses no message (#3721)', async () => {
  const root = tempDir('gm-work-ingest-stopped-');
  const bin = fakeGh(root, { [list('o/core')]: [issue(12, ['source:app', 'agent:todo'])] });
  const stops = join(root, 'cost-stops.json');
  const run = async (stopped?: string) => {
    if (stopped !== undefined) writeFileSync(stops, stopped);
    const output: string[] = [];
    const ctx = {
      cwd: root,
      env: { PATH: `${bin}:/usr/bin:/bin`, OGM_COST_STOPS_FILE: stops },
      json: true,
      out: (line: string) => output.push(line),
      err() {},
    } as unknown as GmContext;
    expect(await command.run(ctx, [], { state: 'ingest.json', repo: ['core=o/core'] })).toBe(0);
    return (JSON.parse(output.join('')) as { lines: string[] }).lines;
  };
  expect(await run('{"stopped":["agents"]}')).toEqual([]);
  expect(await run('half a fi')).toEqual([]);
  expect(readdirSync(root)).not.toContain('ingest.json');
  expect(await run('{"stopped":["netlify"]}')).toEqual(['core 12']);
});
