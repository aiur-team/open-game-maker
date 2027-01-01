import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';

import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/work/progress.js';
import { tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

function context(out: (line: string) => void = vi.fn()): GmContext {
  const root = tempDir('gm-work-progress-');
  return {
    cwd: root,
    home: root,
    env: { OGM_INTERNAL_TOKEN: 'fixture-internal-token', OGM_API_PORT: '4222' },
    json: false,
    out,
    err: vi.fn(),
  } as unknown as GmContext;
}

it('reports a percent and reason, or why there is none, with the internal token', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  const sent = () => JSON.parse(String(fetch.mock.lastCall![1].body)) as unknown;

  expect(await command.run(context(), ['o/games#6', '40', 'built,', 'untested'], {})).toBe(0);
  expect(fetch.mock.lastCall![0]).toBe('http://127.0.0.1:4222/internal/work/progress');
  expect(sent()).toEqual({ repo: 'o/games', issue: 6, percent: 40, reason: 'built, untested' });

  await command.run(context(), ['o/games#6'], { failed: 'review', error: 'no estimate', agent: 'executor' });
  expect(sent()).toEqual({
    repo: 'o/games',
    issue: 6,
    agent: 'executor',
    failed: { step: 'review', error: 'no estimate' },
  });
  await expect(command.run(context(), ['o/games#6', '40'], {})).rejects.toThrow('reason');
  await expect(command.run(context(), ['o/games#6', '140', 'x'], {})).rejects.toThrow('0 to 100');
});

it('lists the tickets with no number for the hourly check', async () => {
  const missing = [{ repo: 'o/games', issue: 6, agent: 'worker', step: 'rework', error: 'no_report', at: 'now' }];
  vi.stubGlobal('fetch', async () => Response.json({ missing }));
  const output: string[] = [];
  await command.run(
    context((line) => output.push(line)),
    [],
    { missing: true },
  );
  expect(output).toEqual(['o/games#6 agent=worker step=rework error=no_report at=now']);
});

// Issue 5195: the ticket body's first call names no ticket; the checkout's branch and origin give it.
it("reports for the checkout's own ticket when none is named", async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  const ctx = context();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: ctx.cwd });
  git('init', '-q', '-b', 'aiur/42-first-playable');
  git('remote', 'add', 'origin', 'git@github.com:o/games.git');
  expect(await command.run(ctx, ['5', 'read', 'the', 'ticket'], {})).toBe(0);
  expect(JSON.parse(String(fetch.mock.lastCall![1].body))).toEqual({
    repo: 'o/games',
    issue: 42,
    percent: 5,
    reason: 'read the ticket',
  });
  await expect(command.run(context(), ['5', 'x'], {})).rejects.toThrow("ticket's checkout");
});
