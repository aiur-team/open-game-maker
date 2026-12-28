import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  acquireSlot,
  buildSlowPhoneReport,
  formatSlowPhoneReport,
  type HoldResult,
  type SlowPhoneFile,
} from '@ogm/gm-verify';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { runChild } from '../capture/shell.js';
import { niceCapture } from '../run/index.js';

type RunnerOutput = {
  candidate: { files: SlowPhoneFile[]; errors: string[]; holds: HoldResult[] };
  good?: { files: SlowPhoneFile[]; errors: string[] };
};

const TIMEOUT_MS = 600_000;

function resolveBuildDir(cwd: string, input: string, label: string): string {
  const dir = resolve(cwd, input);
  const index = resolve(dir, 'index.html');
  if (!existsSync(index) || !statSync(index).isFile()) {
    throw new UsageError(`${label} is missing index.html`, 'build the game before gm qa slow-phone');
  }
  return dir;
}

export const command: GmCommand = {
  name: 'qa slow-phone',
  summary:
    'check that a built game opens its title without waiting for sounds, music or video (pictures are not checked)',
  usage: '<built game dir> [--good <dir>] [--budget <MB>]',
  example: 'qa slow-phone games/blobs/dist --budget 2',
  flags: {
    good: { type: 'string', help: 'reference built game dir; fail when more than 10 % larger' },
    budget: { type: 'number', help: 'maximum download before the title opens, in MB' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) {
      throw new UsageError(
        'one built game directory is required',
        'gm qa slow-phone <built game dir> [--good <dir>] [--budget <MB>]',
      );
    }
    const dist = resolveBuildDir(ctx.cwd, args[0]!, 'built game directory');
    let good: string | undefined;
    if (flags.good !== undefined) {
      if (typeof flags.good !== 'string' || !flags.good) {
        throw new UsageError('--good must be a built game directory', 'gm qa slow-phone <built game dir> --good <dir>');
      }
      good = resolveBuildDir(ctx.cwd, flags.good, '--good directory');
    }
    let budget: number | undefined;
    if (flags.budget !== undefined) {
      if (typeof flags.budget !== 'number' || !Number.isFinite(flags.budget) || flags.budget <= 0) {
        throw new UsageError(
          '--budget must be a positive number of MB',
          'gm qa slow-phone <built game dir> --budget 2',
        );
      }
      budget = flags.budget;
    }

    const runner = fileURLToPath(import.meta.resolve('@ogm/gm-verify/app-capture/slow-phone'));
    const temp = mkdtempSync(resolve(tmpdir(), 'gm-slow-phone-'));
    const outFile = resolve(temp, 'result.json');
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    niceCapture();
    const slot = await acquireSlot({ runtimeDir: ctx.config.runtimeDir, signal: abort.signal });
    let raw: RunnerOutput;
    try {
      const code = await runChild(
        ctx.cwd,
        [
          runner,
          outFile,
          JSON.stringify({
            dist,
            ...(good ? { good } : {}),
            software: ctx.config.verifySoftwareGl,
          }),
        ],
        ctx.env ?? {},
        TIMEOUT_MS,
        abort.signal,
        process.execPath,
        ctx.json,
      );
      if (code !== 0) {
        ctx.err(code === EXIT.timeout ? 'slow-phone check timed out' : `slow-phone runner exited with code ${code}`);
        return code;
      }
      if (!existsSync(outFile)) throw new CommandError('slow-phone runner wrote no result');
      raw = JSON.parse(readFileSync(outFile, 'utf8')) as RunnerOutput;
    } finally {
      rmSync(temp, { recursive: true, force: true });
      slot.release();
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
    }

    const distLabel = relative(ctx.cwd, dist) || '.';
    const goodLabel = good ? relative(ctx.cwd, good) || '.' : '';
    for (const [label, measured] of [
      [distLabel, raw.candidate],
      [goodLabel, raw.good],
    ] as const) {
      if (!measured) continue;
      for (const error of measured.errors) ctx.err(`note: page error in ${label}: ${error}`);
      /* A total of 0 would pass every limit; it means the check missed the downloads. */
      if (!measured.files.length) throw new CommandError(`nothing was counted for ${label}: the check saw no download`);
    }
    const goodReport = raw.good ? buildSlowPhoneReport(goodLabel, raw.good.files) : undefined;
    const report = buildSlowPhoneReport(distLabel, raw.candidate.files, {
      holds: raw.candidate.holds,
      ...(budget !== undefined ? { budgetMb: budget } : {}),
      ...(goodReport ? { good: goodReport } : {}),
    });
    if (ctx.json) printJson(ctx, report);
    else for (const line of formatSlowPhoneReport(report)) ctx.out(line);
    return report.verdict === 'pass' ? EXIT.ok : EXIT.failed;
  },
};
