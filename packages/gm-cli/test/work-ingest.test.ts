import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { command } from '../src/commands/work/ingest.js';
import type { GmContext } from '../src/command.js';
import { testTempDir as tempDir } from '../../../scripts/test/temp-directories.js';

// `gh api --paginate --jq <filter> <url>` answers with the JSON lines the filter would print.
function fakeGh(root: string, routes: Record<string, string[]>): string {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const cases = Object.entries(routes)
    .map(([url, lines]) => {
      // gh emits string values raw unless the filter explicitly encodes them as JSON.
      const check = url.includes('/comments?') ? `[ "$4" = '.[].body | tojson' ] || exit 1\n` : '';
      return `  ${url}) ${check}cat <<'EOF'\n${lines.join('\n')}\nEOF\n  ;;`;
    })
    .join('\n');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$5" in\n${cases}\n  *) exit 1 ;;\nesac\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  return bin;
}

const list = (repo: string, label = 'source:app') =>
  `'repos/${repo}/issues?labels=${label}&state=open&sort=created&direction=asc&per_page=100'`;
const comments = (repo: string, n: number) => `'repos/${repo}/issues/${n}/comments?per_page=100'`;
// The runner's comment carries only a key; the creator's words stay in OGM.
const pointer = (key: string) => `A message from the app is waiting (\`ogm-msg:${key}\`).\n\n<!-- ogm-msg:${key} -->`;
const issue = (number: number, labels: string[], comments = 0) =>
  JSON.stringify({ number, labels, updated_at: '2026-12-18T10:00:00Z', comments, pull: false });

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
    ],
    [comments('o/games', 5)]: [JSON.stringify(pointer('m1'))],
    [comments('o/games', 6)]: [JSON.stringify('A worker note without a marker'), JSON.stringify(pointer('turn-7'))],
    [list('o/core')]: [issue(12, ['source:app', 'agent:todo'])],
    [list('o/games', 'agent:human-review')]: [],
    [list('o/core', 'agent:human-review')]: [],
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

// An in-app review card answers a ticket the app did not file (#3441): its message must still resume the worker, while
// the ticket itself is never queued from here.
it('resumes a human-review ticket the app did not file when it gets an app message, and never queues one', async () => {
  const root = tempDir('gm-work-ingest-');
  const bin = fakeGh(root, {
    [list('o/core')]: [issue(6, ['source:app', 'agent:human-review'], 1)],
    [list('o/core', 'agent:human-review')]: [
      issue(6, ['source:app', 'agent:human-review'], 1),
      issue(20, ['agent:human-review'], 2),
      issue(21, ['agent:human-review', 'agent:todo'], 0),
    ],
    [comments('o/core', 6)]: [JSON.stringify(pointer('m6'))],
    [comments('o/core', 20)]: [JSON.stringify(pointer('review-card-abc'))],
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
