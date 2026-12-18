import type { ReleaseCheckHost } from './release-check-host.ts';

export async function rehearse(host: ReleaseCheckHost, gameId?: string): Promise<number> {
  const result = await host.backfill(false);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!result.ready) return 1;
  const selected = result.games.filter(
    (game) => game.buildId && game.designRev !== null && (!gameId || game.gameId === gameId || game.slug === gameId),
  );
  if (!selected.length) throw new Error('no playable releases selected for rehearsal');
  let verdict = 0;
  for (const game of selected) {
    const status = host.play({ ...game, buildId: game.buildId!, designRev: game.designRev! });
    if (status !== 0) verdict = status === 1 || verdict === 1 ? 1 : 75;
  }
  return verdict;
}
