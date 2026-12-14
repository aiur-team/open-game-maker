import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { reviewScreens } from '../src/look/screens.js';
import { gm, tempDir } from './helpers.js';

function game(screens: object): string {
  const root = tempDir('gm-host-screens-');
  writeFileSync(join(root, 'gm.manifest.json'), '{}');
  mkdirSync(join(root, 'review'));
  writeFileSync(join(root, 'review/decisions.json'), JSON.stringify({ screens }));
  /* Both commands read a committed game repository; CI's temp dir has no parent repository to stand in. */
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { cwd: root });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'fixture');
  return root;
}

/* Kevin, 2026-12-08: "pause screen should be defined by OGM, never the game!" A listed host screen made a worker ask. */
it('fails the look and decision checks on a pause target, saying whose screen it is', async () => {
  const root = game({ pause: { target: 'review/pause.png' } });
  for (const args of [
    ['look', 'check'],
    ['decisions', 'check'],
  ]) {
    const result = await gm(args, { cwd: root });
    expect(result.code).not.toBe(0);
    const output = [...result.out, ...result.err].join('\n');
    expect(output).toContain('screen "pause" is host-owned');
    expect(output).toContain('gm-ui-hud');
    expect(output).toContain('core #2155');
  }
});

it('refuses every host-owned screen, even pending or marked as the host', () => {
  for (const name of ['pause', 'paused', 'settings', 'save', 'saves', 'bug-report', 'leave'])
    expect(() => reviewScreens(game({ [name]: { target: null } }))).toThrow('host-owned');
  expect(() => reviewScreens(game({ menu: { target: 't.png', host: 'pause' } }))).toThrow('host-owned');
  expect(reviewScreens(game({ title: { target: 't.png' } }))).toHaveLength(1);
});
