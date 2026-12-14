import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { gm, tempDir } from './helpers.js';

const parityCheck = vi.hoisted(() => vi.fn(async () => false));
vi.mock('../src/look/parity-check.js', async (original) => ({
  ...(await original<typeof import('../src/look/parity-check.js')>()),
  parityCheck,
}));

function game(decisions?: object): string {
  const root = tempDir('gm-parity-scope-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  git('init');
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  if (decisions) {
    mkdirSync(join(root, 'review'));
    writeFileSync(join(root, 'review/decisions.json'), JSON.stringify(decisions));
  }
  git('add', '-A');
  git('commit', '-m', 'fixture');
  return root;
}

async function parityResults(root: string) {
  const run = await gm(['look', 'check', '--all', '--json'], { cwd: root });
  return (JSON.parse(run.out.join('\n')).stills as { path: string }[]).filter((item) => item.path.includes('/parity'));
}

/* Kevin 2026-12-05: "make sure these new gates don't slow down or block unrelated tickets, only prototypes that have mocks already". */
it(
  'never runs the parity gate for a UI ticket with no approved mock or design source',
  { timeout: 60_000 },
  async () => {
    for (const root of [game(), game({ screens: { menu: { target: 'menu.png' } } })]) {
      parityCheck.mockClear();
      expect(await parityResults(root)).toEqual([]);
      expect(parityCheck).not.toHaveBeenCalled();
      expect(existsSync(join(root, 'look/parity'))).toBe(false);
    }
  },
);

/* Kevin 2026-12-08, "Advise only" (#2154): drift from the design is reported and never fails the check. */
it('warns, without failing, on a designed screen that is off its design', { timeout: 60_000 }, async () => {
  parityCheck.mockClear();
  const root = game({ screens: { board: { target: 'target.png', source: 'design.html' } } });
  const run = await gm(['look', 'check', '--changed', 'HEAD', '--json'], { cwd: root });
  expect(run.code).toBe(0);
  expect(JSON.parse(run.out.join('\n'))).toMatchObject({
    ok: true,
    stills: [{ path: 'look/parity/board/parity.json', status: 'warning' }],
  });
  expect(parityCheck).toHaveBeenCalledOnce();
});
