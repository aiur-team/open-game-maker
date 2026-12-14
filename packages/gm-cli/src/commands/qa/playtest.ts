import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCENARIO_NAME } from '@ogm/contracts';
import type { PlaytestRun } from '@ogm/gm-verify';

import { CommandError, EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { readPlaytestPlan } from '../../playtest-plan.js';
import { buildUrl } from '../../qa.js';
import { hostedBuild } from '../../qa-hosted.js';
import { niceCapture } from '../run/index.js';
import { rejectSymlinkDirectories, runChild } from '../capture/shell.js';

export const command: GmCommand = {
  name: 'qa playtest',
  summary: 'play every mode of a built game with a seeded bot at four touch sizes; fail on broken state or screen',
  usage:
    '<game dir> [--all-modes | --mode <id> | --scenario <name>] [--probe feel] [--review-clip] [--url <hosted build>] [--seconds 15] [--seed 1] [--out <dir>]',
  example: 'qa playtest games/blobs --all-modes',
  flags: {
    'all-modes': { type: 'boolean', default: false, help: 'play every mode in gm.manifest.json (default: the first)' },
    mode: { type: 'string', help: 'play only this mode id' },
    scenario: { type: 'string', help: "start play in one of the game's declared scenarios instead of a mode's taps" },
    probe: {
      type: 'string',
      help: "feel: sample the game's probes() each frame; report hit-stop frames, input latency and pacing",
    },
    'review-clip': {
      type: 'boolean',
      default: false,
      help: 'record a review clip only: the first size, no baseline bot, play capped at --seconds of wall-clock time',
    },
    seconds: { type: 'number', default: 15, help: 'seconds of play per mode and size' },
    seed: { type: 'number', default: 1, help: 'bot seed; the same seed replays the same inputs' },
    dist: { type: 'string', help: 'built game directory (default <game>/dist)' },
    url: { type: 'string', help: 'play a hosted build instead, e.g. https://<games-host>:10000/g/<game>/<build>/' },
    out: { type: 'string', help: 'stills, clips and playtest.json (default <game>/shots/playtest)' },
    timeout: { type: 'number', default: 1800, help: 'total timeout in seconds' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('one game directory is required', 'gm help qa playtest');
    if (flags['all-modes'] && flags.mode !== undefined)
      throw new UsageError('--all-modes and --mode conflict', 'gm qa playtest <game> --all-modes');
    const scenario = typeof flags.scenario === 'string' ? flags.scenario : undefined;
    if (flags.scenario !== undefined && (!scenario || !SCENARIO_NAME.test(scenario)))
      throw new UsageError('--scenario must be a declared scenario name', 'gm qa playtest <game> --scenario arena');
    if (scenario && (flags['all-modes'] || flags.mode !== undefined))
      throw new UsageError('--scenario replaces the modes', 'gm qa playtest <game> --scenario arena');
    if (flags.probe !== undefined && flags.probe !== 'feel')
      throw new UsageError('--probe must be feel', 'gm qa playtest <game> --probe feel');
    const seconds = flags.seconds as number;
    const seed = flags.seed as number;
    const timeout = flags.timeout as number;
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 600)
      throw new UsageError('--seconds must be between 0 and 600', 'gm help qa playtest');
    if (!Number.isInteger(seed)) throw new UsageError('--seed must be an integer', 'gm help qa playtest');
    if (!Number.isFinite(timeout) || timeout <= 0) throw new UsageError('invalid timeout', 'gm help qa playtest');
    const game = resolve(ctx.cwd, args[0]!);
    let plan;
    try {
      plan = readPlaytestPlan(game, {
        all: flags['all-modes'] === true,
        ...(typeof flags.mode === 'string' ? { mode: flags.mode } : {}),
      });
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error), 'gm help qa playtest');
    }
    /* A scenario starts past the title, so no mode's taps apply: play it as its own mode. */
    if (scenario) plan = { ...plan, modes: [{ id: scenario.replace('/', '-'), taps: [] }] };
    if (typeof flags.url === 'string' && flags.dist !== undefined)
      throw new UsageError('--url and --dist conflict', 'gm help qa playtest');
    const url = typeof flags.url === 'string' ? buildUrl({ url: flags.url }, 'playtest') : undefined;
    const hosted = url ? hostedBuild(ctx, url) : undefined;
    let source:
      { dist: string } | { url: string; credentialFile?: string; gamesOrigin?: string; requireAuthenticated?: boolean };
    if (url) {
      source = {
        url: hosted?.url ?? (url.endsWith('/') ? url : `${url}/`),
        ...(hosted
          ? { gamesOrigin: new URL(url).origin, requireAuthenticated: hosted.requireAuthenticated === true }
          : {}),
      };
    } else {
      const dist = resolve(ctx.cwd, typeof flags.dist === 'string' ? flags.dist : resolve(game, 'dist'));
      for (const name of ['index.html', 'design/design.json'])
        if (!existsSync(resolve(dist, name)))
          throw new UsageError(`game build is missing ${name}`, 'build the game before gm qa playtest');
      source = { dist };
    }
    const out = resolve(ctx.cwd, typeof flags.out === 'string' ? flags.out : resolve(game, 'shots/playtest'));
    rejectSymlinkDirectories(out);
    rmSync(resolve(out, 'playtest.json'), { force: true });
    mkdirSync(out, { recursive: true });

    const { acquireSlot } = await import('@ogm/gm-verify');
    const runner = fileURLToPath(import.meta.resolve('@ogm/gm-verify/app-capture/playtest'));
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const deadline = Date.now() + timeout * 1000;
    niceCapture();
    const slot = await acquireSlot({ runtimeDir: ctx.config.runtimeDir, signal: abort.signal });
    let credentials: string | undefined;
    try {
      if (hosted?.cookie && 'url' in source) {
        credentials = mkdtempSync(resolve(tmpdir(), 'gm-playtest-auth-'));
        const credentialFile = resolve(credentials, 'session.json');
        writeFileSync(credentialFile, JSON.stringify(hosted.cookie), { mode: 0o600, flag: 'wx' });
        source = { ...source, credentialFile };
      }
      const play = (software: boolean) =>
        runChild(
          ctx.cwd,
          [
            runner,
            out,
            JSON.stringify({
              game: source,
              modes: plan.modes,
              seconds,
              seed,
              compareBaseline: flags['review-clip'] !== true,
              ...(flags['review-clip'] === true ? { reviewClip: true } : {}),
              keys: plan.keys,
              board: plan.board,
              software,
              ...(scenario ? { scenario } : {}),
              ...(flags.probe === 'feel' ? { probe: 'feel' } : {}),
            }),
          ],
          ctx.env ?? {},
          Math.max(1, deadline - Date.now()),
          abort.signal,
          process.execPath,
          ctx.json,
        );
      let code = await play(ctx.config.verifySoftwareGl);
      if (code === 42 && !ctx.config.verifySoftwareGl && !abort.signal.aborted) {
        ctx.err('playtest: GPU screenshot stalled; retrying with SwiftShader');
        code = await play(true);
      }
      if (code === 42) code = EXIT.timeout;
      if (code !== 0) {
        ctx.err(code === EXIT.timeout ? 'playtest timed out' : `playtest runner exited with code ${code}`);
        return code;
      }
    } finally {
      if (credentials) rmSync(credentials, { recursive: true, force: true });
      slot.release();
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
    }
    const resultFile = resolve(out, 'playtest.json');
    if (!existsSync(resultFile)) throw new CommandError('playtest runner wrote no playtest.json');
    const runs = JSON.parse(readFileSync(resultFile, 'utf8')) as PlaytestRun[];
    const failed = runs.some((run) => run.failures.length);
    const shown = relative(ctx.cwd, out) || '.';
    if (ctx.json) printJson(ctx, { verdict: failed ? 'fail' : 'pass', out: shown, notes: plan.notes, runs });
    else {
      for (const note of plan.notes) ctx.out(`note: ${note}`);
      for (const run of runs) {
        ctx.out(
          `${run.mode} at ${run.viewport} (${run.bot} bot, seed ${run.seed}): ${run.failures.length ? 'fail' : 'pass'}`,
        );
        if (run.baselineComparison) {
          ctx.out(`  baseline comparison: ${run.baselineComparison.verdict}`);
          for (const line of run.baselineComparison.differences) ctx.out(`    ${line}`);
        }
        for (const line of run.failures) ctx.out(`  ${line}`);
        for (const line of run.unchecked) ctx.out(`  unchecked: ${line}`);
        if (run.feel)
          ctx.out(
            `  feel: hit-stop ${run.feel.hitStops.join(', ') || 'none'} ticks; input latency median ${run.feel.medianInputLatencyMs ?? '?'} ms, max ${run.feel.maxInputLatencyMs ?? '?'} ms`,
          );
        if (run.pacing && run.pacing.deathsPerAttempt !== null)
          ctx.out(`  pacing: ${run.pacing.deathsPerAttempt} deaths per attempt`);
        if (run.pacing && run.pacing.meanRewardGap !== null)
          ctx.out(`  pacing: ${run.pacing.meanRewardGap} s between rewards (longest ${run.pacing.longestRewardGap} s)`);
      }
      ctx.out(`${failed ? 'fail' : 'pass'}: stills and clips in ${shown}`);
    }
    return failed ? EXIT.failed : EXIT.ok;
  },
};
