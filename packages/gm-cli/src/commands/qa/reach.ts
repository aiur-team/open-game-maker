import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ReachRun } from '@ogm/gm-verify';
import { z } from 'zod';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { rejectSymlinkDirectories, runChild } from '../capture/shell.js';
import { niceCapture } from '../run/index.js';

const WAYS = { keyboard: ['keyboard'], touch: ['touch'], both: ['keyboard', 'touch'] } as const;

/* Read loosely: older builds are played too, and the build checks own the full schema. */
const builtManifest = z.looseObject({
  controlBindings: z.record(z.string(), z.string()).nullish(),
  inputs: z
    .looseObject({
      controls: z
        .record(
          z.string(),
          z.looseObject({
            stick: z.string().optional(),
            secondStick: z.string().optional(),
            secondStickTap: z.string().optional(),
            buttons: z.array(z.looseObject({ action: z.string() })).optional(),
          }),
        )
        .optional(),
    })
    .nullish(),
});

export const command: GmCommand = {
  name: 'qa reach',
  summary: 'play a build with the keyboard alone, then touch alone; fail on a screen that answers no input',
  usage: '<built game dir> [--by both|keyboard|touch] [--scenario <name>] [--seconds 60] [--out shots/reach]',
  example: 'qa reach games/blobs/dist --by keyboard',
  flags: {
    by: { type: 'string', default: 'both', help: 'keyboard, touch or both, each from a fresh start' },
    scenario: { type: 'string', help: "start in one of the game's declared scenarios" },
    seconds: { type: 'number', default: 60, help: 'seconds of play for each way' },
    out: { type: 'string', default: 'shots/reach', help: 'stills and reach.json' },
    timeout: { type: 'number', default: 900, help: 'total timeout in seconds' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('one built game directory is required', 'gm help qa reach');
    const dist = resolve(ctx.cwd, args[0]!);
    for (const name of ['index.html', 'manifest.json', 'design/design.json'])
      if (!existsSync(resolve(dist, name)))
        throw new UsageError(`${args[0]} has no ${name}`, 'build the game, then gm qa reach <game>/dist');
    const by = WAYS[flags.by as keyof typeof WAYS];
    if (!by) throw new UsageError('--by must be both, keyboard or touch', 'gm qa reach <dist> --by keyboard');
    const seconds = flags.seconds as number;
    const timeout = flags.timeout as number;
    if (!(seconds > 0 && seconds <= 600)) throw new UsageError('--seconds must be 1 to 600', 'gm help qa reach');
    if (!(timeout > 0)) throw new UsageError('--timeout must be positive', 'gm help qa reach');

    const { acquireSlot, keyboardInputs, reachVerdict, touchInputs, REACH_RESULT } = await import('@ogm/gm-verify');
    const manifest = builtManifest.parse(JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8')));
    const inputs = {
      keyboard: keyboardInputs(manifest.controlBindings ?? undefined),
      touch: touchInputs(Object.values(manifest.inputs?.controls ?? {})),
    };
    const ways = by.map((way) => ({ way, inputs: inputs[way] })).filter((item) => item.inputs.length);
    if (ways.length < by.length)
      ctx.err('keyboard not played: the build declares no controlBindings, so its keys are unknown');

    const out = resolve(ctx.cwd, flags.out as string);
    rejectSymlinkDirectories(out);
    mkdirSync(out, { recursive: true });
    const resultFile = resolve(out, REACH_RESULT);
    rmSync(resultFile, { force: true });
    let runs: ReachRun[] = [];
    if (ways.length) {
      niceCapture();
      const slot = await acquireSlot({ runtimeDir: ctx.config.runtimeDir });
      try {
        const runner = fileURLToPath(import.meta.resolve('@ogm/gm-verify/app-capture/reach'));
        const plan = { dist, ways, seconds, software: ctx.config.verifySoftwareGl, scenario: flags.scenario };
        const signal = new AbortController().signal;
        const childArgs = [runner, out, JSON.stringify(plan)];
        await runChild(ctx.cwd, childArgs, ctx.env ?? {}, timeout * 1000, signal, process.execPath, ctx.json);
      } finally {
        slot.release();
      }
      if (existsSync(resultFile)) runs = JSON.parse(readFileSync(resultFile, 'utf8')) as ReachRun[];
    }
    const verdict = reachVerdict(runs);
    const shown = relative(ctx.cwd, out) || '.';
    if (ctx.json) printJson(ctx, { verdict, out: shown, runs });
    else {
      for (const run of runs) {
        ctx.out(`${run.way} ${run.verdict} in ${run.seconds} s: ${run.reason}`);
        if (run.silent.length) ctx.out(`  never answered or never on screen: ${run.silent.join(', ')}`);
      }
      ctx.out(`${verdict}: stills in ${shown}`);
    }
    return verdict === 'pass' ? EXIT.ok : verdict === 'fail' ? EXIT.failed : EXIT.host;
  },
};
