import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { gameFolder } from '../../capture-folders.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { catalogRoot } from '../../skills/catalog.js';
import { pythonEnv } from '../../python-env.js';

const exec = promisify(execFile);
type CheckResult = { tool: string; exitCode: number; output: string };
type Exec = typeof exec;

export function spriteCheckCommands(
  root: string,
  sheet: string,
  output: string,
  rows: number,
  cols: number,
  palette?: string,
): string[][] {
  const qc = join(root, 'vendor/sprite-forge/generate2dsprite/scripts/sheet_qc.py');
  const pixelQa = join(root, 'vendor/sprite-forge/codeart2d/scripts/pixel_qa.py');
  return [
    [
      qc,
      'spill',
      '--input',
      sheet,
      '--rows',
      String(rows),
      '--cols',
      String(cols),
      '--output-dir',
      join(output, 'sheet'),
    ],
    [
      pixelQa,
      '--input',
      sheet,
      '--review',
      join(output, 'pixels.png'),
      '--report',
      join(output, 'pixels.json'),
      '--onion',
      ...(palette ? ['--palette', palette] : []),
    ],
  ];
}

export async function runSpriteCheckTools(
  python: string,
  commands: string[][],
  metrics: string,
  sheet: string,
  cwd: string,
  run: Exec = exec,
): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const command of commands) {
    try {
      const result = await run(python, command, { cwd, maxBuffer: 8 * 1024 * 1024 });
      results.push({ tool: command[0]!, exitCode: 0, output: result.stdout.trim() });
    } catch (error) {
      const failure = error as { code?: number; stdout?: string; stderr?: string; message?: string };
      results.push({
        tool: command[0]!,
        exitCode: Number(failure.code) || 1,
        output: `${failure.stdout ?? ''}${failure.stderr ?? failure.message ?? ''}`.trim(),
      });
    }
  }
  const metricCode =
    'import sys; sys.path.insert(0, sys.argv[1]); import spritemetrics; print(spritemetrics.crispness(spritemetrics.load(sys.argv[2])))';
  try {
    const result = await run(python, ['-c', metricCode, metrics, sheet], { cwd });
    results.push({ tool: 'crispness', exitCode: 0, output: result.stdout.trim() });
  } catch (error) {
    const failure = error as { code?: number; stderr?: string; message?: string };
    results.push({
      tool: 'crispness',
      exitCode: Number(failure.code) || 1,
      output: failure.stderr ?? failure.message ?? '',
    });
  }
  return results;
}

export function createSpriteCheckCommand(runTools = runSpriteCheckTools): GmCommand {
  return {
    name: 'sprite check',
    summary: 'run sheet and pixel-art quality checks on a sprite sheet',
    usage: '<sheet.png> --rows N --cols N [--palette <file>] [--out <directory>]',
    example: 'sprite check sprites/run.png --rows 2 --cols 8 --out sprites/run-qa',
    flags: {
      rows: { type: 'number', help: 'number of sheet rows' },
      cols: { type: 'number', help: 'number of sheet columns' },
      palette: { type: 'string', help: 'optional palette or PixelSpec to validate against' },
      out: { type: 'string', default: 'sprite-qa', help: 'directory for reports and review images' },
      python: { type: 'string', help: 'Python executable (default: gm py environment)' },
    },
    async run(ctx, args, flags) {
      if (args.length !== 1) throw new UsageError('provide one sprite sheet', 'gm help sprite check');
      const rows = Number(flags.rows),
        cols = Number(flags.cols);
      if (!Number.isSafeInteger(rows) || rows < 1 || !Number.isSafeInteger(cols) || cols < 1)
        throw new UsageError('--rows and --cols must be positive integers', 'gm help sprite check');
      const root = catalogRoot(ctx.cwd, ctx.skillsDir);
      const sheet = resolve(ctx.cwd, args[0]!);
      const output = gameFolder(ctx.cwd, String(flags.out), 'sprite-qa');
      if (existsSync(output))
        throw new UsageError(`output directory already exists: ${output}`, 'choose a new --out directory');
      const overridePython = typeof flags.python === 'string';
      const pythonRoot = pythonEnv(ctx, undefined);
      if (!overridePython && !existsSync(join(pythonRoot, '.ready')))
        throw new UsageError(
          'managed image Python is not provisioned',
          'run gm py setup on the host before starting the sandbox',
        );
      const python = overridePython ? String(flags.python) : join(pythonRoot, 'bin/python');
      const metrics = join(root, 'gm-sprite-forge/scripts');
      const commands = spriteCheckCommands(
        root,
        sheet,
        output,
        rows,
        cols,
        typeof flags.palette === 'string' ? resolve(ctx.cwd, flags.palette) : undefined,
      );
      await mkdir(output, { recursive: true });
      const results = await runTools(python, commands, metrics, sheet, ctx.cwd);
      const ok = results.every((result) => result.exitCode === 0);
      if (ctx.json) ctx.out(JSON.stringify({ ok, sheet, output, results }));
      else
        for (const result of results) (result.exitCode === 0 ? ctx.out : ctx.err)(`${result.tool}: ${result.output}`);
      return ok ? EXIT.ok : EXIT.failed;
    },
  };
}

export const command = createSpriteCheckCommand();
