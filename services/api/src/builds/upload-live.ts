import { join, resolve } from 'node:path';
import { argv } from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { loadEnv } from '@ogm/config';
import { buildDir } from '@ogm/games-host/layout';

import { releaseCheckPrefix } from '../releases/release-check-store.js';
import { PublishFailure, uploadBuildObjects } from './publish-failure.js';

/*
 * Puts what players can get on the asset CDN (ops/bin/ogm-games-upload, docs/ops/asset-cdn.md): the live version of
 * every game, then the versions its makers can go back to. It only copies: the games root on this host stays the one
 * true copy, nothing is read back from the CDN and nothing is deleted. Run it again to upload what is missing, or after
 * a deploy that changes the frame runtime or the host's scripts, which a build gets with its upload.
 */

type Row = { gameId: string; slug: string; buildId: string; artifactPath: string; live: number };

const PLAYABLE = `
  SELECT g.id AS gameId, COALESCE(g.slug, g.id) AS slug, b.id AS buildId, b.artifact_path AS artifactPath,
         (b.id = br.latest_build_id OR b.id IS live.build_id) AS live
    FROM games g
    JOIN branches br ON br.game_id = g.id AND br.name = 'main'
    JOIN builds b ON b.game_id = g.id AND b.status = 'tested' AND b.artifact = 'present'
    LEFT JOIN releases live ON live.id = g.published_release_id
   WHERE g.delisted_at IS NULL AND g.test = 0
     AND NOT EXISTS (SELECT 1 FROM app_meta m WHERE m.key = ? || b.id AND m.value = 'failed')
     AND (b.id = br.latest_build_id OR EXISTS (SELECT 1 FROM releases r WHERE r.game_id = g.id AND r.build_id = b.id))
   ORDER BY live DESC, b.created_at DESC, b.id`;

export async function uploadLive(
  deps: Parameters<typeof uploadBuildObjects>[0],
  db: { prepare(sql: string): { all(...values: string[]): unknown[] } },
  options: { liveOnly?: boolean; dryRun?: boolean },
  print: (line: string) => void,
): Promise<{ uploaded: number; failed: number }> {
  const total = { uploaded: 0, failed: 0 };
  for (const row of db.prepare(PLAYABLE).all(releaseCheckPrefix) as Row[]) {
    if (options.liveOnly && !row.live) continue;
    const name = `${row.live ? 'live' : 'earlier'} ${row.slug} ${row.gameId}/${row.buildId}`;
    const directory = buildDir(deps.config.gamesRoot, row.gameId, row.buildId);
    // A new fork has no files of its own yet; it plays from the games host until its first build.
    if (resolve(row.artifactPath) !== resolve(directory)) print(`skipped ${name}: a fork of another build`);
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
  print(`${total.uploaded} versions uploaded, ${total.failed} failed`);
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
