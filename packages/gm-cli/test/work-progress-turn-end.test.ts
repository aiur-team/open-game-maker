import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { turnEnd } from '../src/work-progress-turn-end.js';
import { tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

type Issue = { state?: string; labels?: string[]; pull?: boolean };

/** A checkout on `branch`, a `gh` that knows one issue, and an API that says whether the agent is due a question. */
function setup(options: { branch?: string; ask?: boolean; issue?: Issue | 'down'; api?: number } = {}) {
  const { branch = 'aiur/42', ask = true, issue = {}, api = 200 } = options;
  const root = tempDir('gm-turn-end-');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
  git('init', '-q', '-b', branch);
  git('remote', 'add', 'origin', 'git@github.com:o/games.git');
  mkdirSync(join(root, 'bin'));
  const answer =
    issue === 'down'
      ? 'exit 1'
      : `echo '${JSON.stringify({ state: issue.state ?? 'open', labels: issue.labels ?? [], pull: issue.pull ?? false })}'`;
  writeFileSync(join(root, 'bin/gh'), `#!/bin/sh\n[ "$2" = repos/o/games/issues/42 ] || exit 1\n${answer}\n`);
  chmodSync(join(root, 'bin/gh'), 0o755);
  const fetch = vi.fn(async (_url: string, init: RequestInit) =>
    Response.json(init.method === 'POST' ? { recorded: true } : { report: null, ask }, { status: api }),
  );
  vi.stubGlobal('fetch', fetch);
  const ctx = {
    cwd: root,
    home: root,
    env: {
      PATH: `${join(root, 'bin')}:/usr/bin:/bin`,
      OGM_INTERNAL_TOKEN: 'fixture-internal-token',
      OGM_API_PORT: '4222',
    },
    json: false,
    out: vi.fn(),
    err: vi.fn(),
  } as unknown as GmContext;
  const posted = () =>
    fetch.mock.calls.filter(([, init]) => init.method === 'POST').map(([, init]) => JSON.parse(String(init.body)));
  return { ctx, posted, fetch };
}

// #3934: an agent that has not reported gets the question when its turn ends, on the ticket its branch names.
it('asks a quiet agent at the end of its turn', async () => {
  const { ctx, posted } = setup();
  const answer = await turnEnd(ctx, {});
  expect(answer).toMatchObject({ decision: 'block' });
  expect(answer!.reason).toBe(
    'Your turn has ended. Then report your progress: gm work progress o/games#42 <percent> <reason>',
  );
  expect(posted()).toEqual([]);
});

it('takes the ticket a launcher names over the branch', async () => {
  const { ctx } = setup({ branch: 'main' });
  expect(await turnEnd(ctx, {})).toBeNull();
  expect((await turnEnd(ctx, {}, { repo: 'o/games', issue: 42 }))!.reason).toContain('o/games#42');
});

it('asks once per turn: an agent that still gives no number is recorded and may stop', async () => {
  const { ctx, posted } = setup();
  expect(await turnEnd(ctx, { stop_hook_active: true }, undefined, 'executor')).toBeNull();
  expect(posted()).toEqual([
    { repo: 'o/games', issue: 42, agent: 'executor', failed: { step: 'turn_end', error: 'no_report' } },
  ]);
});

it.each([
  ['it reported lately', { ask: false }],
  ['the API does not answer', { api: 500 }],
  ['the branch names no ticket', { branch: 'release/together-1229b' }],
  ['the number is a pull request', { issue: { pull: true } }],
  ['the ticket is closed', { issue: { state: 'closed' } }],
  ['it waits for the creator', { issue: { labels: ['agent:human-review'] } }],
  ['it is paused', { issue: { labels: ['agent:paused-budget'] } }],
  ['it is on hold', { issue: { labels: ['hold:after-monday'] } }],
  ['GitHub does not answer', { issue: 'down' as const }],
])('lets the turn end when %s', async (_why, options) => {
  const { ctx, posted } = setup(options);
  expect(await turnEnd(ctx, {})).toBeNull();
  expect(await turnEnd(ctx, { stop_hook_active: true })).toBeNull();
  expect(posted()).toEqual([]);
});

it('runs when a session stops, and a missing or older gm never holds the session', () => {
  const path = join(import.meta.dirname, '../../../.claude/settings.json');
  const { hooks } = JSON.parse(readFileSync(path, 'utf8')) as {
    hooks: { Stop: { hooks: { command: string }[] }[] };
  };
  const command = hooks.Stop.flatMap((entry) => entry.hooks).find((hook) => hook.command.includes('gm work progress'));
  expect(command?.command).toContain('--turn-end');
  const root = tempDir('gm-turn-end-old-');
  const run = () => spawnSync('/bin/sh', ['-c', command!.command], { env: { PATH: root }, encoding: 'utf8' });
  expect(run()).toMatchObject({ status: 0, stdout: '', stderr: '' });
  writeFileSync(join(root, 'gm'), '#!/bin/sh\necho "unknown option --turn-end" >&2\nexit 2\n');
  chmodSync(join(root, 'gm'), 0o755);
  expect(run()).toMatchObject({ status: 0, stdout: '', stderr: '' });
});
