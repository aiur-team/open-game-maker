import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { InputResult } from '@ogm/gm-verify';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { askInputCheck, inputExceptions, inputLines, waitForInputCheck } from '../../input-check-host.js';
import { readEnvFile } from '../publish/index.js';
import { rejectSymlinkDirectories, runChild } from '../capture/shell.js';
import { niceCapture } from '../run/index.js';

/** Seven ways of playing, each loaded, started and played, and once more when the host stalled. */
const RUN_MS = 3 * 60 * 60_000;

export const command: GmCommand = {
  name: 'qa inputs',
  summary: 'start and play a build in the app with touch, mouse, keyboard and controller, as every release has to',
  usage: '<built game dir> [--only <case,…>] [--out shots/inputs] | --game <slug> --build <id> | --exceptions',
  example: 'qa inputs games/blobs/dist',
  flags: {
    only: { type: 'string', help: 'some of the ways, by id; never a pass on its own' },
    game: { type: 'string', help: 'with --build: have the API play an uploaded build again, and wait for it' },
    build: { type: 'string', help: 'the build id, with --game' },
    exceptions: { type: 'boolean', help: 'list what people play now without a pass, since when and why' },
    out: { type: 'string', default: 'shots/inputs', help: 'stills and inputs.json' },
  },
  async run(ctx, args, flags) {
    if (flags.exceptions || flags.game || flags.build) return onHost(ctx, args, flags);
    if (args.length !== 1) throw new UsageError('one built game directory is required', 'gm help qa inputs');
    const dist = resolve(ctx.cwd, args[0]!);
    for (const name of ['index.html', 'manifest.json', 'design/design.json'])
      if (!existsSync(resolve(dist, name)))
        throw new UsageError(`${args[0]} has no ${name}`, 'build the game, then gm qa inputs <game>/dist');
    const { acquireSlot, hostTooBusy, INPUT_CASES, INPUT_CHECK_RESULT, inputVerdict } = await import('@ogm/gm-verify');
    const only = (flags.only as string | undefined)?.split(',').map((id) => id.trim());
    const unknown = only?.filter((id) => !INPUT_CASES.some((item) => item.id === id));
    if (unknown?.length)
      throw new UsageError(`--only: no such way: ${unknown.join(', ')}`, INPUT_CASES.map(({ id }) => id).join(','));

    const busy = hostTooBusy();
    if (busy) {
      ctx.err(`not started: ${busy}`);
      return EXIT.host;
    }

    const out = resolve(ctx.cwd, flags.out as string);
    rejectSymlinkDirectories(out);
    mkdirSync(out, { recursive: true });
    const file = resolve(out, INPUT_CHECK_RESULT);
    rmSync(file, { force: true });
    niceCapture();
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const slot = await acquireSlot({ runtimeDir: ctx.config.runtimeDir, signal: abort.signal });
    let code: number;
    try {
      const runner = fileURLToPath(import.meta.resolve('@ogm/gm-verify/app-capture/input-check'));
      const plan = JSON.stringify({ dist, software: ctx.config.verifySoftwareGl, ...(only ? { only } : {}) });
      code = await runChild(
        ctx.cwd,
        [runner, out, plan],
        ctx.env ?? {},
        RUN_MS,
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
    const results = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as InputResult[]) : [];
    const verdict = inputVerdict(results);
    const shown = relative(ctx.cwd, out) || '.';
    if (ctx.json) printJson(ctx, { verdict, out: shown, results });
    else {
      for (const { id, verdict: one, reason } of results) ctx.out(`${one} ${id}: ${reason}`);
      ctx.out(`${verdict}: stills in ${shown}`);
    }
    return { pass: EXIT.ok, fail: EXIT.failed, inconclusive: EXIT.host }[verdict];
  },
};

/** The API's own check: the only one that opens a build to people. */
async function onHost(ctx: GmContext, args: string[], flags: Record<string, unknown>): Promise<number> {
  const { game, build, exceptions } = flags as { game?: string; build?: string; exceptions?: boolean };
  if (args.length || (exceptions ? game || build : !game || !build))
    throw new UsageError('use --game with --build, or --exceptions alone', 'gm help qa inputs');
  const envDir = ctx.env?.OGM_ENV_DIR || join(ctx.home ?? homedir(), '.config', 'ogm', 'env');
  const env = readEnvFile(join(envDir, 'api.env'));
  if (!env.OGM_INTERNAL_TOKEN || !env.OGM_API_PORT)
    throw new UsageError(`${envDir}/api.env has no OGM_INTERNAL_TOKEN or OGM_API_PORT`, 'run it on the API host');
  const host = { api: `http://127.0.0.1:${env.OGM_API_PORT}`, token: env.OGM_INTERNAL_TOKEN };
  if (exceptions) {
    const answer = await inputExceptions(host);
    if (ctx.json) printJson(ctx, answer);
    else {
      for (const { slug, buildId, kind, since, by, reason, faults } of answer.exceptions) {
        ctx.out(
          `${slug} ${buildId}: ${kind === 'before' ? 'played before the check' : `let through by ${by}`}, ${since}`,
        );
        for (const line of [...(reason ? [reason] : []), ...(faults ?? ['not played yet'])]) ctx.out(`  ${line}`);
      }
      ctx.out(
        `${answer.exceptions.length} without a pass; OGM_INPUT_CHECK_PUBLIC_KEY for production: ${answer.publicKey}`,
      );
    }
    return EXIT.ok;
  }
  await askInputCheck(host, game!, build!);
  const check = await waitForInputCheck(host, game!, build!, { say: ctx.err });
  if (ctx.json) printJson(ctx, check);
  else {
    for (const line of inputLines(check.results)) ctx.out(line);
    ctx.out(check.state);
  }
  return check.state === 'passed' ? EXIT.ok : check.state === 'failed' ? EXIT.failed : EXIT.host;
}
