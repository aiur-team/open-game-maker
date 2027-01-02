import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { acquireSlot, launch } from '@ogm/gm-verify';
import { describe, expect, it, vi } from 'vitest';

import { CHECKS } from '../src/checks/index.js';
import { runConformance } from '../src/runner.js';
import { MANIFEST } from './fake-session.js';

vi.mock('@ogm/gm-verify', { spy: true });

describe('runConformance', () => {
  it.each(['alias', 'parent'])('protects imported source files when output is the %s', async (output) => {
    const root = mkdtempSync(join(tmpdir(), 'gm-sdk-output-alias-'));
    const gameDir = join(root, output === 'parent' ? 'design' : 'game');
    const outDir = output === 'parent' ? root : join(root, 'alias');
    const level = join(gameDir, 'design/level.json');
    mkdirSync(join(gameDir, 'design'), { recursive: true });
    if (output === 'alias') symlinkSync(gameDir, outDir, 'dir');
    writeFileSync(level, '{}');
    writeFileSync(
      join(gameDir, 'gm.manifest.json'),
      JSON.stringify({ ...MANIFEST, capabilities: ['external-game'], saves: false }),
    );
    vi.mocked(launch).mockRejectedValueOnce(new Error('browser launch must not run'));

    try {
      await expect(runConformance({ gameDir, outDir, runtimeDir: root })).rejects.toThrow(/Conformance output/);
      expect(readFileSync(level, 'utf8')).toBe('{}');
      expect(launch).not.toHaveBeenCalled();
    } finally {
      vi.mocked(launch).mockReset();
    }
  });

  it('rejects a generated build directory linked to the source before writing outputs', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gm-sdk-generated-output-'));
    const gameDir = join(root, 'game');
    const outDir = join(root, 'report');
    mkdirSync(gameDir);
    mkdirSync(outDir);
    symlinkSync(gameDir, join(outDir, 'build-test'), 'dir');
    vi.mocked(acquireSlot).mockRejectedValueOnce(new Error('output validation must finish before acquiring a slot'));

    try {
      await expect(runConformance({ gameDir, outDir, runtimeDir: root })).rejects.toThrow(/Conformance output/);
      expect(existsSync(join(outDir, '.host'))).toBe(false);
      expect(acquireSlot).not.toHaveBeenCalled();
    } finally {
      vi.mocked(acquireSlot).mockReset();
    }
  });

  it('refuses a published build of another game before it starts a browser', async () => {
    const root = mkdtempSync(join(tmpdir(), 'gm-sdk-other-game-'));
    for (const id of ['mine', 'other']) {
      mkdirSync(join(root, id));
      writeFileSync(join(root, id, 'index.html'), '<!doctype html>');
      const manifest = { ...MANIFEST, id, capabilities: ['external-game'] };
      writeFileSync(join(root, id, 'manifest.json'), JSON.stringify(manifest));
    }
    vi.mocked(launch).mockRejectedValueOnce(new Error('browser launch must not run'));
    try {
      const report = await runConformance({
        gameDir: join(root, 'mine'),
        publishedDir: join(root, 'other'),
        outDir: join(root, 'out'),
        runtimeDir: root,
      });
      expect(report.checks[0]).toMatchObject({
        id: 'C0',
        status: 'fail',
        detail: expect.stringContaining('--published holds the game other, not mine'),
      });
      expect(launch).not.toHaveBeenCalled();
    } finally {
      vi.mocked(launch).mockReset();
    }
  });

  it('reports a game that cannot load as C0 with every check unchecked, and drops a stale save', async () => {
    const gameDir = mkdtempSync(join(tmpdir(), 'gm-sdk-empty-'));
    const outDir = mkdtempSync(join(tmpdir(), 'gm-sdk-out-'));
    writeFileSync(join(outDir, 'save.json'), JSON.stringify({ saveSchemaVersion: 1, data: { stale: true } }));

    const report = await runConformance({ gameDir, outDir, runtimeDir: mkdtempSync(join(tmpdir(), 'gm-sdk-run-')) });

    expect(report.checks[0]).toMatchObject({ id: 'C0', status: 'fail' });
    expect(report.checks.slice(1)).toEqual(
      CHECKS.map((check) => ({ id: check.id, name: check.name, status: 'unchecked', detail: 'boot-failed' })),
    );
    expect(existsSync(join(outDir, 'save.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(outDir, 'conformance.json'), 'utf8'))).toMatchObject({ checks: report.checks });
  });
});
