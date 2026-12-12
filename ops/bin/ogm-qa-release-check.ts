import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { readApiEnv, ReleaseCheckHost, releaseChecksEnabled, validId } from './release-check-host.ts';

async function main(): Promise<number> {
  const { values: args } = parseArgs({
    options: {
      repo: { type: 'string' },
      api: { type: 'string' },
      game: { type: 'string' },
      build: { type: 'string' },
      sweep: { type: 'boolean' },
      inventory: { type: 'boolean' },
      backfill: { type: 'boolean' },
      apply: { type: 'boolean' },
      rehearse: { type: 'boolean' },
      locked: { type: 'boolean' },
    },
  });
  if (!args.repo || (args.apply && !args.backfill)) throw new Error('usage: --repo <checkout>');
  const modes = [args.sweep, args.inventory, args.backfill, args.rehearse, Boolean(args.build)].filter(Boolean);
  if (modes.length !== 1 || (args.game && !args.build && !args.rehearse))
    throw new Error('choose one release check mode');
  const api = readApiEnv();
  // Routine off-mode sweeps do no work and need no API credential.
  if (args.sweep && !releaseChecksEnabled(api)) return 0;
  const host = new ReleaseCheckHost(args.repo, api, args.api);
  function output(value: object): void {
    process.stdout.write(`${JSON.stringify(value)}\n`);
  }
  if (args.backfill) {
    const result = await host.backfill(args.apply === true);
    output(result);
    return result.ready ? 0 : 1;
  }
  if (args.rehearse) {
    const result = await host.backfill(false);
    output(result);
    if (!result.ready) return 1;
    const selected = result.games.filter(
      (game) =>
        game.buildId && game.designRev !== null && (!args.game || game.gameId === args.game || game.slug === args.game),
    );
    if (!selected.length) throw new Error('no playable releases selected for rehearsal');
    let verdict = 0;
    for (const game of selected) {
      const status = host.play({ ...game, buildId: game.buildId!, designRev: game.designRev! });
      if (status !== 0) verdict = status === 1 || verdict === 1 ? 1 : 75;
    }
    return verdict;
  }
  const inventory = await host.inventory(args.build);
  if (args.inventory) {
    output(inventory);
    return 0;
  }
  if (!inventory.enabled || !inventory.artifactReleaseGate)
    throw new Error('game release checks are disabled on the API');
  if (args.sweep) {
    let pending = !(await host.retryFailures());
    for (const build of inventory.candidates) {
      const run = spawnSync(
        process.execPath,
        [
          import.meta.filename,
          '--repo',
          args.repo,
          '--game',
          build.gameId,
          '--build',
          build.buildId,
          ...(args.api ? ['--api', args.api] : []),
        ],
        { stdio: ['ignore', 'pipe', 2], encoding: 'utf8', timeout: 3_960_000 },
      );
      if (run.stdout) process.stdout.write(run.stdout);
      try {
        const outcome = JSON.parse(run.stdout).publishResult;
        if (run.error || run.status !== 0 || outcome === 'pending') pending = true;
      } catch {
        pending = true;
      }
    }
    // Reviews can stay held after the release check or an inconclusive play. Recheck settled builds each sweep.
    const { live, skipped } = inventory.candidates.length ? await host.inventory() : inventory;
    await host.retryHeldReview([...live, ...(skipped ?? [])]);
    return pending ? 75 : 0;
  }

  if (!args.game || !args.build || !validId(args.game) || !validId(args.build))
    throw new Error('a single release check needs game and build IDs');
  const matches = (build: { gameId: string; slug: string | null; buildId: string }) =>
    (build.gameId === args.game || build.slug === args.game) && build.buildId === args.build;
  const candidate = inventory.candidates.find(matches);
  if (!candidate) {
    output({
      publishResult: inventory.live.some(matches)
        ? 'published'
        : inventory.rejected.some(matches)
          ? 'failed'
          : 'skipped',
      ...(inventory.skipped?.some(matches) ? { skipReason: 'private' } : {}),
    });
    return 0;
  }
  if (!args.locked) {
    mkdirSync(host.state, { recursive: true, mode: 0o700 });
    const run = spawnSync(
      'flock',
      [
        '-n',
        '-E',
        '75',
        join(host.state, `${candidate.gameId}.lock`),
        process.execPath,
        import.meta.filename,
        ...process.argv.slice(2),
        '--locked',
      ],
      { stdio: 'inherit', timeout: 3_930_000 },
    );
    return run.error || run.status === null ? 75 : run.status;
  }
  output(await host.check(candidate));
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'game release check did not finish'}\n`);
    process.exitCode = 75;
  });
