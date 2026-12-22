import { existsSync } from 'node:fs';
import { readFile, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

import { gameManifestSchema, profileSchema } from '@ogm/contracts';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson } from '../../context.js';
import { gameMetadataDir, workspaceRoot } from '../../outbox.js';
import { withBrowser } from '../../qa.js';
import { rejectSymlinkDirectories } from '../capture/shell.js';

const usage = 'gm verify profile <mini|handheld-linux|handheld-android|deck> [--game <slug>]';

function locateGame(cwd: string, requested?: string): string {
  if (!requested) return existsSync(join(cwd, 'gm.manifest.json')) ? cwd : gameMetadataDir(cwd, workspaceRoot(cwd));
  const direct = resolve(cwd, requested);
  if (existsSync(join(direct, 'gm.manifest.json'))) return direct;
  return resolve(workspaceRoot(cwd), 'games', requested);
}

export const command: GmCommand = {
  name: 'verify profile',
  summary: 'play a local portable build with its device profile and record the offline journey and budgets',
  usage: '<profile> [--game <slug>] [--dist <directory>] [--out <directory>] [--json]',
  example: 'verify profile deck --game blobs',
  flags: {
    game: { type: 'string', help: 'game slug or path (default current game)' },
    dist: { type: 'string', help: 'built game directory (default <game>/dist)' },
    out: { type: 'string', help: 'report and screenshots directory (default <game>/shots/profile/<profile>)' },
    standalone: { type: 'boolean', help: 'open a self-contained local build without the SDK capture shell' },
    'mini-shim': {
      type: 'string',
      help: 'staged, browser-ready Mini realm prelude (default gm-mini-prelude.js in dist)',
    },
  },
  async run(ctx, args, flags) {
    const profile = profileSchema.safeParse(args[0]);
    if (args.length !== 1 || !profile.success || profile.data === 'web') {
      throw new UsageError('select a handheld profile', usage);
    }
    if (flags['mini-shim'] && profile.data !== 'mini') throw new UsageError('--mini-shim requires Mini', usage);
    const game = locateGame(ctx.cwd, flags.game as string | undefined);
    const verify = await import('@ogm/gm-verify');
    const dist = flags.dist ? resolve(ctx.cwd, flags.dist as string) : join(game, 'dist');
    const outDir = flags.out ? resolve(ctx.cwd, flags.out as string) : join(game, 'shots/profile', profile.data);
    rejectSymlinkDirectories(outDir);
    const insideBuild = relative(existsSync(dist) ? await realpath(dist) : dist, outDir);
    if (!insideBuild || (!isAbsolute(insideBuild) && insideBuild !== '..' && !insideBuild.startsWith(`..${sep}`))) {
      throw new UsageError('profile output must be outside the build', usage);
    }
    await rm(join(outDir, verify.PROFILE_REPORT), { force: true });
    const manifest = gameManifestSchema.parse(JSON.parse(await readFile(join(game, 'gm.manifest.json'), 'utf8')));
    let config: ReturnType<typeof verify.profileLaunchConfig>;
    try {
      config = verify.profileLaunchConfig(profile.data, manifest);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (ctx.json) printJson(ctx, { profile: profile.data, game: manifest.id, verdict: 'fail', errors: [message] });
      else ctx.err(message);
      return EXIT.failed;
    }
    const journey = verify.readJourney(join(game, 'qa/journeys', `profile-${profile.data}.json`));
    if (journey.kind !== 'solo') throw new UsageError('profile verification needs a solo journey', usage);
    verify.validateProfileJourney(journey, config);
    if (!existsSync(join(dist, 'index.html')))
      throw new UsageError('build the game before verifying its profile', usage);
    const shim = flags['mini-shim'] ? resolve(ctx.cwd, flags['mini-shim'] as string) : join(dist, 'gm-mini-prelude.js');
    const miniPrelude =
      profile.data === 'mini' && (flags['mini-shim'] || existsSync(shim)) ? await readFile(shim, 'utf8') : undefined;
    const result = await withBrowser(
      ctx,
      (browser) =>
        verify.verifyProfile(browser, {
          dist,
          outDir,
          game: manifest.id,
          title: manifest.title,
          config,
          journey,
          miniPrelude,
          standalone: flags.standalone === true,
        }),
      config.flags,
    );
    if (ctx.json) printJson(ctx, result);
    else {
      for (const lane of result.lanes) {
        ctx.out(`${lane.verdict} ${lane.viewport.width}×${lane.viewport.height} (${lane.network})`);
        for (const step of lane.steps)
          ctx.out(`${step.ok ? 'pass' : 'FAIL'} ${step.step}${step.error ? ` — ${step.error}` : ''}`);
        for (const error of lane.errors) ctx.err(error);
        for (const warning of lane.warnings) ctx.err(`warning ${warning}`);
        for (const note of lane.unchecked) ctx.out(`unchecked ${note}`);
      }
      for (const error of result.errors) ctx.err(error);
      for (const warning of result.warnings) ctx.err(`warning ${warning}`);
      ctx.out(`${result.verdict} ${join(outDir, verify.PROFILE_REPORT)}`);
    }
    return result.verdict === 'pass' ? EXIT.ok : EXIT.failed;
  },
};
