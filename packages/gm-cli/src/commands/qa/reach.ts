import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCENARIO_NAME } from '@ogm/contracts';
import { askedControls } from '@ogm/contracts/input';
import type { ReachInput, ReachRun, ReachWay } from '@ogm/gm-verify';
import { z } from 'zod';

import { EXIT, UsageError, type GmCommand, type GmContext } from '../../command.js';
import { printJson } from '../../context.js';
import { rejectSymlinkDirectories, runChild } from '../capture/shell.js';
import { niceCapture } from '../run/index.js';

const WAYS: Record<string, ReachWay[]> = { keyboard: ['keyboard'], touch: ['touch'], both: ['keyboard', 'touch'] };
/** Opening the build, and the last round of a way, on top of its seconds of play. */
const SPARE_SECONDS = 420;

/* Read loosely: older builds are played too, and the build checks own the full schema. */
const builtManifest = z.looseObject({
  controlBindings: z.record(z.string(), z.string()).nullish(),
  inputs: z
    .looseObject({
      controls: z
        .record(
          z.string(),
          z.looseObject({
            landscape: z.string().optional(),
            stick: z.string().optional(),
            secondStick: z.string().optional(),
            secondStickMode: z.string().optional(),
            secondStickTap: z.string().optional(),
            buttons: z.array(z.looseObject({ action: z.string() })).optional(),
          }),
        )
        .optional(),
    })
    .nullish(),
});

function readManifest(dist: string) {
  try {
    return builtManifest.parse(JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8')));
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
    throw new UsageError(`invalid manifest.json: ${reason}`, 'rebuild the game, then gm qa reach <game>/dist');
  }
}

type Plan = { dist: string; ways: { way: ReachWay; inputs: ReachInput[] }[]; seconds: number; scenario?: string };

/** Plays the plan in a browser of its own; the runner writes its result into `out`. */
async function playPlan(ctx: GmContext, out: string, plan: Plan): Promise<number> {
  const { acquireSlot } = await import('@ogm/gm-verify');
  const runner = fileURLToPath(import.meta.resolve('@ogm/gm-verify/app-capture/reach'));
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  niceCapture();
  const slot = await acquireSlot({ runtimeDir: ctx.config.runtimeDir, signal: abort.signal });
  try {
    const run = (software: boolean) =>
      runChild(
        ctx.cwd,
        [runner, out, JSON.stringify({ ...plan, software })],
        ctx.env ?? {},
        plan.ways.length * (plan.seconds + SPARE_SECONDS) * 1000,
        abort.signal,
        process.execPath,
        ctx.json,
      );
    const code = await run(ctx.config.verifySoftwareGl);
    if (code !== 42 || ctx.config.verifySoftwareGl) return code;
    ctx.err('reach: GPU screenshot stalled; retrying with SwiftShader');
    return await run(true);
  } finally {
    slot.release();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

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
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('one built game directory is required', 'gm help qa reach');
    const dist = resolve(ctx.cwd, args[0]!);
    for (const name of ['index.html', 'manifest.json', 'design/design.json'])
      if (!existsSync(resolve(dist, name)))
        throw new UsageError(`${args[0]} has no ${name}`, 'build the game, then gm qa reach <game>/dist');
    const by = WAYS[flags.by as string];
    if (!by) throw new UsageError('--by must be both, keyboard or touch', 'gm qa reach <dist> --by keyboard');
    const scenario = flags.scenario as string | undefined;
    if (scenario !== undefined && !SCENARIO_NAME.test(scenario))
      throw new UsageError('--scenario must be a declared scenario name', 'gm qa reach <dist> --scenario arena');
    const seconds = flags.seconds as number;
    if (!(seconds > 0 && seconds <= 600)) throw new UsageError('--seconds must be 1 to 600', 'gm help qa reach');

    const { keyboardInputs, reachVerdict, touchInputs, REACH_RESULT } = await import('@ogm/gm-verify');
    const manifest = readManifest(dist);
    const inputs: Record<ReachWay, ReachInput[]> = {
      keyboard: keyboardInputs(manifest.controlBindings ?? {}),
      touch: touchInputs(Object.values(askedControls(manifest.inputs?.controls ?? {}))),
    };
    const out = resolve(ctx.cwd, flags.out as string);
    rejectSymlinkDirectories(out);
    mkdirSync(out, { recursive: true });
    const resultFile = resolve(out, REACH_RESULT);
    rmSync(resultFile, { force: true });

    const ways = by.filter((way) => inputs[way].length).map((way) => ({ way, inputs: inputs[way] }));
    const code = ways.length ? await playPlan(ctx, out, { dist, ways, seconds, ...(scenario ? { scenario } : {}) }) : 0;
    if (code === 130) return code;
    const played = existsSync(resultFile) ? (JSON.parse(readFileSync(resultFile, 'utf8')) as ReachRun[]) : [];
    const unplayed = (way: ReachWay): ReachRun => ({
      way,
      verdict: 'inconclusive',
      reason: inputs[way].length
        ? `not played: the runner ${code === EXIT.timeout ? 'timed out' : `exited with ${code}`}`
        : 'not played: the build declares no controlBindings, so its keys are unknown',
      answered: {},
      silent: [],
      stills: [],
      seconds: 0,
    });
    const runs = by.map((way) => played.find((run) => run.way === way) ?? unplayed(way));
    writeFileSync(resultFile, JSON.stringify(runs, null, 2));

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
    return { pass: EXIT.ok, fail: EXIT.failed, inconclusive: EXIT.host }[verdict];
  },
};
