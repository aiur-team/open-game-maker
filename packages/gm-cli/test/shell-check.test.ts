import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ShellCheck } from '@ogm/gm-verify';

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
function game(): string {
  const root = tempDir('gm-shell-check-');
  roots.push(root);
  mkdirSync(join(root, 'dist/design'), { recursive: true });
  for (const file of ['index.html', 'design/design.json']) writeFileSync(join(root, 'dist', file), '{}');
  const modes = [
    { id: 'solo', label: 'Solo', tap: 'Play' },
    { id: 'versus', label: 'Versus', tap: 'Versus>Start' },
  ];
  writeFileSync(join(root, 'gm.manifest.json'), JSON.stringify({ modes, controlBindings: { KeyA: 'move.left' } }));
  return root;
}

/** The next browser run ends with this result, or without one. */
function runnerWrites(verdict?: ShellCheck['verdict'], code = 0) {
  runChild.mockImplementationOnce(async (_cwd: string, args: string[]) => {
    if (verdict) writeFileSync(args[1]!, JSON.stringify({ verdict, reasons: [`why ${verdict}`], measured: {} }));
    return code;
  });
}

afterEach(() => {
  runChild.mockReset();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe.each(['sound-resume', 'two-devices'])('gm qa %s', (name) => {
  it('exits 0, 1 or 75 with the verdict, and 75 when the browser run left no result', async () => {
    const dir = game();
    for (const [verdict, code] of [
      ['pass', 0],
      ['fail', 1],
      ['inconclusive', 75],
    ] as const) {
      runnerWrites(verdict);
      const result = await gm(['qa', name, dir]);
      expect(result.code).toBe(code);
      expect(result.out[0]).toBe(`${verdict}: why ${verdict}`);
    }
    runnerWrites(undefined, 1);
    expect((await gm(['qa', name, dir])).code).toBe(75);
  });

  it('plays the mode that was asked for in its own runner', async () => {
    runnerWrites('pass');
    await gm(['qa', name, game(), '--mode', 'versus']);
    const [runner, , plan] = runChild.mock.calls[0]![1] as string[];
    expect(runner).toContain(`app-capture/${name}`);
    expect(JSON.parse(plan!)).toMatchObject({ taps: ['Versus', 'Start'], keys: [{ key: 'KeyA' }] });
  });

  it('refuses a game that was not built and an unknown mode with exit 2', async () => {
    const dir = game();
    expect((await gm(['qa', name, dir, '--mode', 'none'])).code).toBe(2);
    rmSync(join(dir, 'dist'), { recursive: true });
    expect((await gm(['qa', name, dir])).code).toBe(2);
    expect(runChild).not.toHaveBeenCalled();
  });
});
