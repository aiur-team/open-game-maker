import { z } from 'zod';
import { UsageError, type GmContext } from './command.js';
import { hostEnv, request } from './commands/publish/index.js';
import { screenshotGames, type ScreenshotBuild, type ScreenshotInventory } from './screenshot-freshness.js';

const facts = z.object({
  game: z.object({ id: z.string() }),
  visibility: z.string(),
  releaseState: z.string(),
  servingBuild: z.object({ id: z.string(), gitSha: z.string(), releaseId: z.string().nullable() }).nullable(),
});

export async function screenshotGame(ctx: GmContext, slug: string) {
  const env = hostEnv(ctx, ctx.home ?? '');
  if (!env.OGM_INTERNAL_TOKEN || !env.OGM_API_PORT)
    throw new UsageError('screenshot QA needs API credentials', 'configure api.env');
  const api = `http://127.0.0.1:${env.OGM_API_PORT}`;
  const response = await request(`${api}/internal/operator/games/${encodeURIComponent(slug)}`, {
    headers: { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return undefined;
  if (response.status !== 200) throw new Error(`screenshot game lookup failed (HTTP ${response.status})`);
  const parsed = facts.safeParse(JSON.parse(response.body));
  if (!parsed.success) throw new Error('operator API did not return serving build facts');
  return {
    gameId: parsed.data.game.id,
    visibility: parsed.data.visibility,
    releaseState: parsed.data.releaseState,
    build: parsed.data.servingBuild,
  };
}

type CaptureTarget = { gameId: string; build: ScreenshotBuild; listed: boolean };

export async function screenshotBuilds(ctx: GmContext, inventory: ScreenshotInventory, additional: string[] = []) {
  const latest = new Map<string, CaptureTarget>();
  const slugs = [...new Set([...screenshotGames(inventory), ...additional])];
  const games = await Promise.all(slugs.map((slug) => screenshotGame(ctx, slug)));
  for (const [index, slug] of slugs.entries()) {
    const game = games[index];
    const listed = game?.visibility === 'listed' && game.releaseState === 'released';
    if (game?.build && (listed || additional.includes(slug)))
      latest.set(slug, { gameId: game.gameId, build: game.build, listed });
  }
  return latest;
}

export function listedScreenshotBuilds(targets: ReadonlyMap<string, CaptureTarget>): Map<string, ScreenshotBuild> {
  const listed = new Map<string, ScreenshotBuild>();
  for (const [slug, target] of targets) {
    if (target.listed) listed.set(slug, target.build);
  }
  return listed;
}
