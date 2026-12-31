export type ListArtReport = { notKept: string[]; again: Array<{ file: string; bytes: number }> };
export type ListedArt = { title: string; releaseState?: string; stats?: { version?: string } } & Partial<
  Record<'coverUrl' | 'logoUrl' | 'trailerUrl', string | null>
>;

const CARD_FILE = /\/card\/([0-9a-f]{64}\.[a-z0-9]+)\?/u;

/**
 * Every released game's thumbnail, logo and trailer has an address that names its content (#4099), and a visit after the
 * first downloads none of the pictures (#4105). A game without a version is in its maker's list only, and its New Game
 * logo stays on the host. `seen` has, for each address, the bytes of its requests in order.
 */
export function listArtReport(
  games: readonly ListedArt[],
  seen: ReadonlyMap<string, readonly { transferSize: number }[]>,
): ListArtReport {
  const kinds = ['coverUrl', 'logoUrl', 'trailerUrl'] as const;
  return {
    notKept: games
      .filter((game) => game.releaseState === 'released' && game.stats?.version)
      .flatMap((game) =>
        kinds.filter((kind) => game[kind] && !CARD_FILE.test(game[kind])).map((kind) => `${game.title}: ${kind}`),
      ),
    again: [...seen].flatMap(([url, samples]) => {
      const file = CARD_FILE.exec(url)?.[1];
      const bytes = samples.slice(1).reduce((sum, sample) => sum + sample.transferSize, 0);
      return file && !file.endsWith('.mp4') && bytes > 0 ? [{ file, bytes }] : [];
    }),
  };
}
