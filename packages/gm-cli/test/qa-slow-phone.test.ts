import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { COMMANDS_DIR, loadCommands } from '../src/cli.js';
import { extractCommands } from '../src/skills/lint.js';
import { gm, tempDir } from './helpers.js';

const runChild = vi.hoisted(() => vi.fn());
vi.mock('../src/commands/capture/shell.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/commands/capture/shell.js')>()),
  runChild,
}));
vi.mock('../src/commands/run/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/commands/run/index.js')>()),
  niceCapture: () => {},
}));
vi.mock('@ogm/gm-verify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/gm-verify')>()),
  acquireSlot: async () => ({ release: () => {} }),
}));

const roots: string[] = [];
function build(name: string): string {
  const root = tempDir();
  roots.push(root);
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, 'index.html'), '<html></html>');
  return root;
}

function measured(sizes: Record<string, number>): { files: unknown[]; errors: string[] } {
  return {
    files: Object.entries(sizes).map(([path, bytes]) => ({ path, bytes, rawBytes: bytes, compressed: true })),
    errors: [],
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function runnerWrites(result: unknown): void {
  runChild.mockImplementationOnce(async (_cwd: string, args: string[]) => {
    writeFileSync(args[1]!, JSON.stringify(result));
    return 0;
  });
}

describe('gm qa slow-phone command', () => {
  it('prints the total, the slow 4G estimate and passes without a budget', async () => {
    const root = build('dist');
    runnerWrites({ candidate: measured({ 'game.js': 500_000, 'a.png': 250_000 }) });
    const result = await gm(['qa', 'slow-phone', 'dist'], { cwd: root });
    expect(result.code, result.err.join('\n')).toBe(0);
    const text = result.out.join('\n');
    expect(text).toContain('total: 750.0 KB (750000 B) in 2 files');
    expect(text).toContain('slow 4G estimate');
    expect(text).toContain('pass');
  });

  it('exits 1 over --budget', async () => {
    const root = build('dist');
    runnerWrites({ candidate: measured({ 'game.js': 3_000_000 }) });
    const result = await gm(['qa', 'slow-phone', 'dist', '--budget', '2'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.out.join('\n')).toContain('exceeds budget 2 MB');
  });

  it('exits 1 when the build is more than 10 % larger than --good, and hands the runner both builds', async () => {
    const root = build('dist');
    mkdirSync(join(root, 'old'));
    writeFileSync(join(root, 'old', 'index.html'), '<html></html>');
    runChild.mockImplementationOnce(async (_cwd: string, args: string[]) => {
      const plan = JSON.parse(args[2]!);
      expect(plan.dist).toBe(join(root, 'dist'));
      expect(plan.good).toBe(join(root, 'old'));
      writeFileSync(
        args[1]!,
        JSON.stringify({
          candidate: measured({ 'game.js': 1_000_000, 'sounds/music.ogg': 200_000 }),
          good: measured({ 'game.js': 1_000_000 }),
        }),
      );
      return 0;
    });
    const result = await gm(['qa', 'slow-phone', 'dist', '--good', 'old', '--json'], { cwd: root });
    expect(result.code).toBe(1);
    const report = JSON.parse(result.out.join('\n'));
    expect(report.verdict).toBe('fail');
    expect(report.comparison.addedOrGrown[0].path).toBe('sounds/music.ogg');
  });
});

describe('gm qa slow-phone measurement faults', () => {
  it('exits 1 when the title waits for a kind of file, and names it', async () => {
    const root = build('dist');
    const holds = [{ kind: 'sounds', result: 'waits', files: [{ path: 'hit.mp3' }], normalMs: 900 }];
    runnerWrites({ candidate: { ...measured({ 'game.js': 1 }), holds } });
    const result = await gm(['qa', 'slow-phone', 'dist'], { cwd: root });
    expect(result.code).toBe(1);
    expect(result.out.join('\n')).toContain('fail: the title waits for sounds: hit.mp3');
  });

  it.each([
    ['dist', { candidate: measured({}), good: measured({ 'game.js': 1 }) }],
    ['old', { candidate: measured({ 'game.js': 1 }), good: measured({}) }],
  ])('is an error, not a pass or a verdict, when nothing was counted for %s', async (label, result) => {
    const root = build('dist');
    mkdirSync(join(root, 'old'));
    writeFileSync(join(root, 'old', 'index.html'), '<html></html>');
    runnerWrites(result);
    const run = await gm(['qa', 'slow-phone', 'dist', '--good', 'old'], { cwd: root });
    expect(run.code).toBe(1);
    expect(run.err.join('\n')).toContain(`nothing was counted for ${label}`);
    expect(run.out).toEqual([]);
  });

  it('notes page errors on stderr without changing the verdict', async () => {
    const root = build('dist');
    runnerWrites({ candidate: { ...measured({ 'game.js': 1 }), errors: ['boom'] } });
    const result = await gm(['qa', 'slow-phone', 'dist'], { cwd: root });
    expect(result.code).toBe(0);
    expect(result.err.join('\n')).toContain('note: page error in dist: boom');
  });
});

describe('gm qa slow-phone arguments and sections', () => {
  it('refuses a directory that is not built', async () => {
    const root = tempDir();
    roots.push(root);
    mkdirSync(join(root, 'dist'));
    const result = await gm(['qa', 'slow-phone', 'dist'], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('missing index.html');
  });

  it('prints largest, uncompressed, and other-screen-size sections', async () => {
    const root = build('dist');
    runnerWrites({
      candidate: {
        files: [
          { path: 'game.js', bytes: 500_000, rawBytes: 1_500_000, compressed: true },
          { path: 'sounds/hit.wav', bytes: 90_000, rawBytes: 90_000, compressed: false, uncompressed: true },
          {
            path: 'art/bg-2048w.webp',
            bytes: 120_000,
            rawBytes: 120_000,
            compressed: false,
            otherScreenSize: 'for 2048w',
          },
        ],
        errors: [],
      },
    });
    const result = await gm(['qa', 'slow-phone', 'dist'], { cwd: root });
    expect(result.code, result.err.join('\n')).toBe(0);
    const text = result.out.join('\n');
    expect(text).toContain('largest (3):');
    expect(text).toContain('uncompressed (1):');
    expect(text).toContain('sounds/hit.wav');
    expect(text).toContain('other screen size (1):');
    expect(text).toContain('art/bg-2048w.webp');
  });

  it('refuses a budget that is not a positive number', async () => {
    const root = build('dist');
    const result = await gm(['qa', 'slow-phone', 'dist', '--budget', '0'], { cwd: root });
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('--budget');
  });
});

describe('gm-qa first download page', () => {
  const skillPath = fileURLToPath(new URL('../../../skills/gm-qa/references/first-download.md', import.meta.url));

  it('stays under 100 lines and names only registered gm commands', async () => {
    const text = readFileSync(skillPath, 'utf8');
    expect(text.trimEnd().split('\n').length).toBeLessThan(100);
    const registry = await loadCommands(COMMANDS_DIR);
    const named = extractCommands(text).map((c) => c.replace(/^gm /, ''));
    expect(named).toContain('qa slow-phone');
    expect(named.filter((name) => !registry.has(name))).toEqual([]);
  });
});
