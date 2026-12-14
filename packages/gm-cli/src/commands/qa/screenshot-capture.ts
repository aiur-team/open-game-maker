import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { withBrowser } from '../../qa.js';
import { hostEnv, request } from '../publish/index.js';
import { hostedBuild } from '../../qa-hosted.js';
import { captureScreenshots, validateIdentity, withoutUrls } from '../../screenshot-freshness.js';

export const command: GmCommand = {
  name: 'qa screenshot-capture',
  summary: 'capture private screenshot evidence from a published build',
  usage: '<slug> <build-id> <sha> --out <private directory>',
  flags: { out: { type: 'string', help: 'private screenshot root' } },
  async run(ctx, args, flags) {
    if (args.length !== 3 || typeof flags.out !== 'string')
      throw new UsageError('slug, build id, sha and out are required', 'gm help qa screenshot-capture');
    const [slug, buildId, sha] = args as [string, string, string];
    validateIdentity(slug, buildId, sha);
    const env = hostEnv(ctx, ctx.home ?? '');
    if (!env.OGM_INTERNAL_TOKEN || !env.OGM_API_PORT)
      throw new UsageError('capture needs API credentials', 'configure api.env');
    const api = `http://127.0.0.1:${env.OGM_API_PORT}`;
    const headers = { 'x-ogm-internal': env.OGM_INTERNAL_TOKEN };
    const factsResponse = await request(`${api}/internal/operator/games/${encodeURIComponent(slug)}`, {
      headers,
      signal: AbortSignal.timeout(20_000),
    });
    if (factsResponse.status !== 200) throw new Error(`game lookup failed (HTTP ${factsResponse.status})`);
    const facts = JSON.parse(factsResponse.body) as { build?: { id?: string; gitSha?: string } };
    if (facts.build?.id !== buildId || facts.build.gitSha !== sha)
      throw new Error('requested build and SHA do not match the latest registered build');
    /* The games host sandboxes a build opened on its own, so it never boots: go through the signed-in app shell. */
    const url = `${(ctx.env?.OGM_GAMES_ORIGIN ?? env.OGM_GAMES_ORIGIN ?? '').replace(/\/$/, '')}/g/${slug}/${buildId}/`;
    const app = URL.canParse(url) ? hostedBuild(ctx, url) : undefined;
    if (!app) throw new UsageError('capture needs the games origin', 'set OGM_GAMES_ORIGIN in api.env');
    await captureScreenshots(resolve(ctx.cwd, flags.out), slug, buildId, sha, async (dir, views) => {
      const { qaOpen } = await import('@ogm/gm-verify');
      try {
        return await withBrowser(ctx, (browser) =>
          qaOpen(browser, url, { outDir: dir, viewports: views, timeoutMs: 180_000, app }),
        );
      } catch (error) {
        // eslint-disable-next-line preserve-caught-error -- a cause would print granted frame URLs
        throw new Error(`hosted screenshot capture failed: ${withoutUrls(String(error))}`);
      } finally {
        // The report can name granted frame URLs; never retain it alongside the images.
        rmSync(join(dir, 'qa-open.json'), { force: true });
      }
    });
    ctx.out(`captured ${slug} ${buildId}`);
    return EXIT.ok;
  },
};
