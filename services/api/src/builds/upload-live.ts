import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { argv } from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { loadEnv } from '@ogm/config';
import { buildDir } from '@ogm/games-host/layout';

import { releaseCheckPrefix } from '../releases/release-check-store.js';
import { privateCdnGames } from './cdn-games.js';
import { PublishFailure, uploadBuildObjects } from './publish-failure.js';

/*
 * Puts what players can get on the asset CDN (ops/bin/ogm-games-upload, docs/ops/asset-cdn.md): the live version of
 * every listed game and of the private ones that OGM_ASSET_CDN_PRIVATE_GAMES names, then the versions its makers can go
 * back to. No other private game and no coming one is ever sent. It only
 * copies: the games root on this host stays the one true copy, nothing is read back from the CDN and nothing is
 * deleted. Run it again to upload what is missing, or after a deploy that changes the frame runtime or the host's
 * scripts, which a build gets with its upload.
 */

type Row = { gameId: string; slug: string; buildId: string; artifactPath: string; live: number };

const PLAYABLE = `
  SELECT g.id AS gameId, COALESCE(g.slug, g.id) AS slug, b.id AS buildId, b.artifact_path AS artifactPath,
         (b.id = br.latest_build_id OR b.id IS live.build_id) AS live
    FROM games g
    JOIN branches br ON br.game_id = g.id AND br.name = 'main'
    JOIN builds b ON b.game_id = g.id AND b.status = 'tested' AND b.artifact = 'present'
    LEFT JOIN releases live ON live.id = g.published_release_id
   WHERE (g.visibility = 'listed' OR g.id IN (SELECT value FROM json_each(?))) AND g.release_state = 'released' AND g.delisted_at IS NULL AND g.test = 0
     AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
     AND (b.id = br.latest_build_id OR EXISTS (SELECT 1 FROM releases r WHERE r.game_id = g.id AND r.build_id = b.id))
   ORDER BY live DESC, b.created_at DESC, b.id`;

// As costs/stops.ts, for the read-only connection of this command.
const STOPPED = `SELECT 1 FROM cost_controls WHERE provider IN ('cloudflare', 'total') AND stopped_at IS NOT NULL`;

export async function uploadLive(
  deps: Parameters<typeof uploadBuildObjects>[0],
  db: { prepare(sql: string): { all(...values: string[]): unknown[] } },
  options: { liveOnly?: boolean; dryRun?: boolean },
  print: (line: string) => void,
): Promise<{ uploaded: number; failed: number }> {
  if (!options.dryRun && db.prepare(STOPPED).all().length) {
    print('Uploads are paused by an admin (Settings > Budget, Cloudflare); nothing was sent.');
    return { uploaded: 0, failed: 1 };
  }
  const total = { uploaded: 0, failed: 0 };
  const held = new Map<string, number>();
  for (const row of db.prepare(PLAYABLE).all(JSON.stringify(privateCdnGames()), releaseCheckPrefix) as Row[]) {
    if (options.liveOnly && !row.live) continue;
    const name = `${row.live ? 'live' : 'earlier'} ${row.slug} ${row.gameId}/${row.buildId}`;
    const directory = buildDir(deps.config.gamesRoot, row.gameId, row.buildId);
    const plan = await readFile(join(directory, 'assets', 'cache-plan.json'), 'utf8').catch(() => undefined);
    for (const { sha256, bytes } of (plan ? JSON.parse(plan) : { entries: [] }).entries) held.set(sha256, bytes);
    // Both play from the games host: a new fork until its first build, and a build from before cache plans.
    if (resolve(row.artifactPath) !== resolve(directory)) print(`skipped ${name}: a fork of another build`);
    else if (!plan) print(`skipped ${name}: it has no cache plan`);
    else if (options.dryRun) print(`would upload ${name}`);
    else {
      try {
        const result = await uploadBuildObjects(deps, directory, row.gameId, row.buildId);
        if (!result) throw new PublishFailure('cdn_not_configured');
        total.uploaded += 1;
        print(`ok ${name}: ${result.uploaded.length} files sent, ${result.present.length} already there`);
      } catch (error) {
        if (!(error instanceof PublishFailure)) throw error;
        total.failed += 1;
        print(`FAILED ${name}: ${error.message}`);
      }
    }
  }
  const gigabytes = [...held.values()].reduce((sum, bytes) => sum + bytes, 0) / 1e9;
  print(
    `${total.uploaded} versions uploaded, ${total.failed} failed; ${held.size} files, ${gigabytes.toFixed(2)} GB in all`,
  );
  return total;
}

if (argv[1] !== undefined && pathToFileURL(resolve(argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { live: { type: 'boolean' }, 'dry-run': { type: 'boolean' } } });
  const env = loadEnv('api', {
    OGM_DATA_DIR: { kind: 'path' },
    OGM_GAMES_ROOT: { kind: 'path', required: false },
  });
  const { DatabaseSync } = await import('node:sqlite');
  const { failed } = await uploadLive(
    {
      config: { gamesRoot: env.OGM_GAMES_ROOT ?? join(env.OGM_DATA_DIR, '..', 'games') },
      log: (line) => console.error(JSON.stringify(line)),
    },
    new DatabaseSync(join(env.OGM_DATA_DIR, 'ogm.sqlite3'), { readOnly: true }),
    { liveOnly: values.live === true, dryRun: values['dry-run'] === true },
    (line) => console.log(line),
  );
  process.exitCode = failed ? 1 : 0;
}
