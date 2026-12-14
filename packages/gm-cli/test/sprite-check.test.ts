import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GmContext } from '../src/command.js';
import { createSpriteCheckCommand, runSpriteCheckTools, spriteCheckCommands } from '../src/commands/sprite/check.js';

describe('sprite check', () => {
  it('runs sheet spill, palette QA and returns both output locations', () => {
    expect(spriteCheckCommands('/skills', '/game/run.png', '/game/qa', 2, 8, '/game/palette.json')).toEqual([
      [
        '/skills/vendor/sprite-forge/generate2dsprite/scripts/sheet_qc.py',
        'spill',
        '--input',
        '/game/run.png',
        '--rows',
        '2',
        '--cols',
        '8',
        '--output-dir',
        '/game/qa/sheet',
      ],
      [
        '/skills/vendor/sprite-forge/codeart2d/scripts/pixel_qa.py',
        '--input',
        '/game/run.png',
        '--review',
        '/game/qa/pixels.png',
        '--report',
        '/game/qa/pixels.json',
        '--onion',
        '--palette',
        '/game/palette.json',
      ],
    ]);
  });

  it('runs all three checks and marks a failed QA command as an overall failure', async () => {
    const calls: string[][] = [];
    const results = await runSpriteCheckTools(
      'python',
      [
        ['sheet-qc.py', 'spill'],
        ['pixel-qa.py', '--input', 'sheet.png'],
      ],
      '/skills/gm-sprite-forge/scripts',
      'sheet.png',
      '/game',
      async (_python, args) => {
        calls.push(args);
        if (args[0] === 'pixel-qa.py')
          throw Object.assign(new Error('pixel failure'), { code: 1, stderr: 'failed gate' });
        return { stdout: 'ok', stderr: '' };
      },
    );
    expect(calls).toHaveLength(3);
    expect(calls[2]).toContain('/skills/gm-sprite-forge/scripts');
    expect(results.map(({ tool, exitCode }) => [tool, exitCode])).toEqual([
      ['sheet-qc.py', 0],
      ['pixel-qa.py', 1],
      ['crispness', 0],
    ]);
    expect(results.every(({ exitCode }) => exitCode === 0)).toBe(false);
  });

  it('returns failure and reports every subprocess result from the registered command', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'sprite-check-command-'));
    try {
      const output: string[] = [];
      const command = createSpriteCheckCommand(async () => [
        { tool: 'sheet-qc', exitCode: 0, output: 'spill clear' },
        { tool: 'pixel-qa', exitCode: 1, output: 'palette mismatch' },
        { tool: 'crispness', exitCode: 0, output: '1.0' },
      ]);
      const ctx = { cwd, skillsDir: null, json: true, out: (line: string) => output.push(line) } as GmContext;
      expect(await command.run(ctx, ['run.png'], { rows: 2, cols: 8, python: 'python' })).toBe(1);
      expect(JSON.parse(output[0]!)).toMatchObject({
        ok: false,
        results: [
          { tool: 'sheet-qc', exitCode: 0 },
          { tool: 'pixel-qa', exitCode: 1 },
          { tool: 'crispness', exitCode: 0 },
        ],
      });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
