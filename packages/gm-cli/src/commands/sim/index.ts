import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { overlayFolder } from '../../outbox.js';
import { niceCapture, parseScenario } from '../run/index.js';
import { rejectSymlinkDirectories } from '../capture/shell.js';

export const command: GmCommand = {
  name: 'sim',
  summary: 'pacing and economy simulator: step a build for N seconds, write probes per tick (CSV), a plot and pacing',
  usage:
    '<game dir> [--scenario <name>] [--seconds 60] [--seed 1] [--probe gold,deaths] [--inputs <script.json>] [--dist <dir>] [--out <dir>]',
  example: 'sim games/blobs --scenario arena --seconds 300 --seed 1 --probe gold,deaths,rewards',
  flags: {
    scenario: { type: 'string', help: "start in one of the game's declared scenarios" },
    seconds: { type: 'number', default: 60, help: 'seconds of game time to simulate (up to 3600)' },
    seed: { type: 'number', help: 'scenario seed; the same seed replays the same run' },
    probe: { type: 'string', help: 'comma-separated probe names to plot (default every numeric probe)' },
    inputs: { type: 'string', help: 'logical input script JSON replayed on its ticks (default: no input)' },
    dist: { type: 'string', help: 'built game directory (default <game>/dist)' },
    out: { type: 'string', help: 'sim.csv, sim.svg and sim.json (default <game>/shots/sim)' },
  },
  async run(ctx, args, flags) {
    if (args.length !== 1) throw new UsageError('one game directory is required', 'gm help sim');
    const seconds = flags.seconds as number;
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 3600)
      throw new UsageError('--seconds must be between 0 and 3600', 'gm sim <game> --seconds 60');
    const scenario = parseScenario(flags, 'sim');
    const probes =
      typeof flags.probe === 'string'
        ? flags.probe
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
        : undefined;
    if (probes && probes.length === 0) throw new UsageError('--probe needs probe names', 'gm sim <game> --probe gold');
    const named = resolve(ctx.cwd, args[0]!);
    const game = overlayFolder(named) ?? named;
    const dist = resolve(ctx.cwd, typeof flags.dist === 'string' ? flags.dist : resolve(game, 'dist'));
    if (!existsSync(resolve(dist, 'index.html')))
      throw new UsageError(`no built game in ${relative(ctx.cwd, dist) || '.'}`, 'build the game before gm sim');
    const out = resolve(ctx.cwd, typeof flags.out === 'string' ? flags.out : resolve(game, 'shots/sim'));
    rejectSymlinkDirectories(out);

    const verify = await import('@ogm/gm-verify');
    let inputs;
    if (typeof flags.inputs === 'string')
      try {
        inputs = verify.readInputScript(resolve(ctx.cwd, flags.inputs));
      } catch (error) {
        const cause = error instanceof Error ? error.message.split('\n')[0] : String(error);
        throw new UsageError(`--inputs could not be read: ${cause}`, 'gm sim <game> --inputs script.json');
      }
    niceCapture();
    const server = await verify.serveStatic(dist, { game: true });
    try {
      const result = await verify.simulate({
        url: server.url,
        outDir: out,
        seconds,
        ...scenario,
        ...(probes ? { probes } : {}),
        ...(inputs ? { inputs } : {}),
        software: ctx.config.verifySoftwareGl,
        slots: { runtimeDir: ctx.config.runtimeDir },
      });
      const shown = relative(ctx.cwd, out) || '.';
      if (ctx.json) printJson(ctx, { out: shown, ...result });
      else {
        const { pacing } = result;
        ctx.out(`${result.ticks} ticks; plotted ${result.plotted.join(', ') || 'nothing (no numeric probes)'}`);
        if (pacing.deathsPerAttempt !== null) ctx.out(`deaths per attempt: ${pacing.deathsPerAttempt}`);
        if (pacing.meanRewardGap !== null)
          ctx.out(`seconds between rewards: mean ${pacing.meanRewardGap}, longest ${pacing.longestRewardGap}`);
        if (pacing.missing.length) ctx.out(`unchecked: the game reports no ${pacing.missing.join(', ')} probe`);
        for (const note of result.unchecked) ctx.out(`unchecked: ${note}`);
        ctx.out(`${shown}/sim.csv  ${shown}/sim.svg  ${shown}/sim.json`);
      }
      return EXIT.ok;
    } finally {
      await server.close();
    }
  },
};
