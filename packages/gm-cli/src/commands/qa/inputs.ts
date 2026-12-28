import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { InputResult } from '@ogm/gm-verify';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { rejectSymlinkDirectories, runChild } from '../capture/shell.js';
import { niceCapture } from '../run/index.js';

/** Seven ways of playing, each loaded, started and played, and once more when the host stalled. */
const RUN_MS = 3 * 60 * 60_000;

export const command: GmCommand = {
  name: 'qa inputs',
  summary: 'start and play a build in the app with touch, mouse, keyboard and controller, as every release has to',
  usage: '<built game dir> [--only <case,…>] [--out shots/inputs]',
  example: 'qa inputs games/blobs/dist',
  flags: {
    only: { type: 'string', help: 'some of the ways, by id; never a pass on its own' },
    out: { type: 'string', default: 'shots/inputs', help: 'stills and inputs.json' },
  },
  async run(ctx, args, flags) {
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
