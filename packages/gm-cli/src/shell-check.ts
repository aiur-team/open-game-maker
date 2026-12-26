/** `gm qa sound-resume` and `gm qa two-devices`: play a built game on a phone in the app and check one thing. */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ShellCheck, ShellCheckName } from '@ogm/gm-verify';

import { EXIT, UsageError, type GmCommand } from './command.js';
import { rejectSymlinkDirectories, runChild } from './commands/capture/shell.js';
import { niceCapture } from './commands/run/index.js';
import { printJson } from './context.js';
import { playtestGame, readPlaytestPlan } from './playtest-plan.js';

const TIMEOUT_MS = 600_000;

export function shellCheckCommand(name: ShellCheckName, summary: string): GmCommand {
  return {
    name: `qa ${name}`,
    summary,
    usage: '<game dir> [--mode <id>] [--out <file>]',
    example: `qa ${name} games/blobs`,
    flags: {
      mode: { type: 'string', help: 'play this mode of gm.manifest.json (default: the first)' },
      out: { type: 'string', help: `the result (default <game>/shots/${name}.json)` },
    },
    async run(ctx, args, flags) {
      if (args.length !== 1) throw new UsageError('one game directory is required', `gm help qa ${name}`);
      const game = playtestGame(ctx.cwd, args[0]!);
      const dist = resolve(game, 'dist');
      for (const file of ['index.html', 'design/design.json'])
        if (!existsSync(resolve(dist, file)))
          throw new UsageError(`${args[0]} has no dist/${file}`, `build the game before gm qa ${name}`);
      let plan;
      try {
        plan = readPlaytestPlan(game, { all: false, ...(flags.mode ? { mode: flags.mode as string } : {}) });
      } catch (error) {
        throw new UsageError(error instanceof Error ? error.message : String(error), `gm help qa ${name}`);
      }
      const out = resolve(ctx.cwd, (flags.out as string | undefined) ?? resolve(game, `shots/${name}.json`));
      rejectSymlinkDirectories(dirname(out));
      mkdirSync(dirname(out), { recursive: true });
      rmSync(out, { force: true });

      const { acquireSlot } = await import('@ogm/gm-verify');
      const abort = new AbortController();
      const stop = () => abort.abort();
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      niceCapture();
      const slot = await acquireSlot({ runtimeDir: ctx.config.runtimeDir, signal: abort.signal });
      let code: number;
      try {
        const { keys, controls, modes } = plan;
        const runner = fileURLToPath(import.meta.resolve(`@ogm/gm-verify/app-capture/${name}`));
        const software = ctx.config.verifySoftwareGl;
        const input = JSON.stringify({ dist, taps: modes[0]!.taps, keys, controls, software });
        code = await runChild(
          ctx.cwd,
          [runner, out, input],
          ctx.env ?? {},
          TIMEOUT_MS,
          abort.signal,
          process.execPath,
          ctx.json,
        );
      } finally {
        slot.release();
        process.removeListener('SIGINT', stop);
        process.removeListener('SIGTERM', stop);
      }
      if (code === 130) return code;
      const result: ShellCheck = existsSync(out)
        ? (JSON.parse(readFileSync(out, 'utf8')) as ShellCheck)
        : { verdict: 'inconclusive', reasons: [`the browser run ended with ${code}`], measured: {} };
      const shown = relative(ctx.cwd, out);
      if (ctx.json) printJson(ctx, { ...result, out: shown });
      else {
        for (const reason of result.reasons) ctx.out(`${result.verdict}: ${reason}`);
        ctx.out(`${name} ${result.verdict}: ${JSON.stringify(result.measured)}`);
      }
      return { pass: EXIT.ok, fail: EXIT.failed, inconclusive: EXIT.host }[result.verdict];
    },
  };
}
