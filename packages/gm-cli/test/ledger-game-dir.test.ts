import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { gameDir } from '../src/outbox.js';
import { ledgerRules } from '../src/qa.js';
import { currentAssetScopeLocation } from '../src/asset-scope.js';
import { command as checkCommand, runSelected } from '../src/commands/check/index.js';
import type { GmContext } from '../src/command.js';
import { gm } from './helpers.js';

// A monorepo (Open-Games) holds many games under games/<slug>/. Each game's rejection ledger must stay with that
// game: Blobs' "goo blobs, never gems" must never constrain a sibling game.
describe('gameDir', () => {
  const repo = mkdtempSync(join(tmpdir(), 'gm-gamedir-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  const blobs = join(repo, 'games', 'blobs');
  mkdirSync(join(blobs, 'src'), { recursive: true });
  writeFileSync(join(blobs, 'gm.manifest.json'), '{}');

  it("answers the game's own folder from anywhere inside it", () => {
    expect(gameDir(blobs, repo)).toBe(blobs);
    expect(gameDir(join(blobs, 'src'), repo)).toBe(blobs);
  });

  it('uses a generic package manifest only without an enclosing game marker', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'gm-package-gamedir-'));
    try {
      const game = join(workspace, 'games', 'example');
      const tool = join(game, 'tools', 'gallery');
      mkdirSync(tool, { recursive: true });
      writeFileSync(join(tool, 'package.json'), '{}');
      writeFileSync(join(tool, 'manifest.json'), '{}');
      expect(gameDir(tool, workspace)).toBe(tool);

      const rootManifest = join(workspace, 'manifest.json');
      writeFileSync(join(workspace, 'package.json'), '{}');
      writeFileSync(rootManifest, '{}');
      expect(() => gameDir(tool, workspace)).toThrow('ambiguous game location');
      rmSync(rootManifest);

      writeFileSync(join(game, 'gm.manifest.json'), '{}');
      expect(gameDir(tool, workspace)).toBe(game);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('answers the repository root for a one-game repository or outside any game', () => {
    expect(gameDir(repo, repo)).toBe(repo);
    expect(gameDir(join(repo, 'games'), repo)).toBe(repo);
  });

  it('selects a nested game even if the repository also has a root manifest', () => {
    const mixed = mkdtempSync(join(tmpdir(), 'gm-mixed-gamedir-'));
    const nested = join(mixed, 'games', 'example');
    mkdirSync(join(nested, 'src'), { recursive: true });
    writeFileSync(join(mixed, 'gm.manifest.json'), '{}');
    writeFileSync(join(nested, 'gm.manifest.json'), '{}');
    expect(gameDir(join(nested, 'src'), mixed)).toBe(nested);
    expect(gameDir(mixed, mixed)).toBe(mixed);
  });

  it('keeps nested manifests inside an explicitly configured standalone fork', () => {
    const fork = mkdtempSync(join(tmpdir(), 'gm-root-gamedir-'));
    const nested = join(fork, 'games', 'example');
    mkdirSync(join(nested, 'src'), { recursive: true });
    writeFileSync(join(fork, 'gm.manifest.json'), '{}');
    writeFileSync(join(fork, '.ogm-build.json'), '{"version":1,"packageManager":"npm"}');
    writeFileSync(join(nested, 'gm.manifest.json'), '{}');
    expect(gameDir(nested, fork)).toBe(fork);
  });

  it.each(['gm.manifest.json', 'manifest.json'])(
    'refuses ambiguous pnpm fork builds when the root has %s',
    async (manifest) => {
      const fork = mkdtempSync(join(tmpdir(), 'gm-ambiguous-gamedir-'));
      const nested = join(fork, 'games', 'example');
      execFileSync('git', ['init', '-q'], { cwd: fork });
      mkdirSync(nested, { recursive: true });
      mkdirSync(join(fork, '.gm', 'context'), { recursive: true });
      writeFileSync(join(fork, manifest), '{}');
      writeFileSync(join(fork, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
      writeFileSync(join(nested, 'gm.manifest.json'), '{}');
      writeFileSync(join(nested, 'package.json'), JSON.stringify({ scripts: { build: 'vite build' } }));
      writeFileSync(join(fork, '.gm', 'context', 'preview.json'), JSON.stringify({ token: 'scoped-token' }));

      for (const args of [['live-build'], ['preview', '--ticket', '42'], ['check']]) {
        const result = await gm(args, { cwd: nested });
        expect(result.code).not.toBe(0);
        expect(result.err.join('\n')).toContain('ambiguous game location');
      }
      expect(() => ledgerRules({ cwd: nested } as GmContext)).toThrow('ambiguous game location');
      expect(() => currentAssetScopeLocation(nested)).toThrow('ambiguous game location');
      expect(gameDir(fork, fork)).toBe(fork);
    },
  );

  it('refuses ambiguous checks before executing a workspace TypeScript binary', async () => {
    const fork = mkdtempSync(join(tmpdir(), 'gm-check-ambiguous-'));
    const nested = join(fork, 'games', 'example');
    const cwd = join(nested, 'src');
    const bin = join(nested, 'node_modules', 'typescript', 'bin');
    const marker = join(fork, 'tsc-ran');
    execFileSync('git', ['init', '-q'], { cwd: fork });
    mkdirSync(cwd, { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(fork, 'gm.manifest.json'), '{}');
    writeFileSync(join(fork, 'package.json'), '{}');
    writeFileSync(join(nested, 'gm.manifest.json'), '{}');
    writeFileSync(join(cwd, 'tsconfig.json'), '{}');
    writeFileSync(join(bin, 'tsc'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');`);
    const context = { cwd } as GmContext;
    await expect(checkCommand.run(context, [], {})).rejects.toThrow('ambiguous game location');
    await expect(runSelected(context, { checks: ['typecheck'] })).rejects.toThrow('ambiguous game location');
    for (const args of [['check'], ['check', 'static']]) {
      const result = await gm(args, { cwd });
      expect(result.code).not.toBe(0);
      expect(result.err.join('\n')).toContain('ambiguous game location');
      expect(existsSync(marker)).toBe(false);
    }
  });

  it('does not run workspace checks when git metadata is broken', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gm-check-broken-git-'));
    const bin = join(root, 'node_modules', 'typescript', 'bin');
    const marker = join(root, 'tsc-ran');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(root, '.git'), 'gitdir: /nonexistent\n');
    writeFileSync(join(root, 'tsconfig.json'), '{}');
    writeFileSync(join(bin, 'tsc'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');`);
    const context = { cwd: root } as GmContext;
    await expect(checkCommand.run(context, [], {})).rejects.toThrow('not inside a git workspace');
    expect(existsSync(marker)).toBe(false);
  });
});
