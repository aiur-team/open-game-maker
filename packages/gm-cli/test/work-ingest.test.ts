import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { command } from '../src/commands/work/ingest.js';
import type { GmContext } from '../src/command.js';
import { tempDir } from './helpers.js';

// `gh api --paginate --jq <filter> <url>` answers with the JSON lines the filter would print.
function fakeGh(root: string, routes: Record<string, string[]>): string {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const cases = Object.entries(routes)
    .map(([url, lines]) => `  ${url}) cat <<'EOF'\n${lines.join('\n')}\nEOF\n  ;;`)
    .join('\n');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$5" in\n${cases}\n  *) exit 1 ;;\nesac\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  return bin;
}

const list = (repo: string) =>
  `'repos/${repo}/issues?labels=source:app&state=open&sort=created&direction=asc&per_page=100'`;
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
    ],
    [comments('o/games', 5)]: [JSON.stringify(pointer('m1'))],
    [comments('o/games', 6)]: [JSON.stringify('A worker note without a marker'), JSON.stringify(pointer('turn-7'))],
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

it('refuses a malformed repository flag', async () => {
  const ctx = { cwd: tempDir('gm-work-ingest-'), env: {}, json: false, out() {}, err() {} } as unknown as GmContext;
  await expect(command.run(ctx, [], { state: 's.json', repo: ['games'] })).rejects.toThrow('--repo takes');
});
