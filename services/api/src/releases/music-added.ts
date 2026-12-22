import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { readPublishedCards } from '@ogm/asset-cards/id-lookup';
import { SLOT_MUSIC_PHASE, type DesignDoc } from '@ogm/contracts';
import { assetManifestSchema } from '@ogm/contracts/assets';
import { schema } from '@ogm/db';
import { fold } from '@ogm/design-log';
import { buildDir } from '@ogm/games-host/layout';
import { eq } from 'drizzle-orm';

import type { AppDeps } from '../app/types.js';
import { ARCHIVE_LIMITS } from '../builds/untar.js';
import { pickedIds } from '../design/slot-assets.js';
import { requireMainBuild } from './preview.js';
import { releaseWorkingSet, type ReleaseRuntime } from './service.js';

/** The songs picked in the editor, in bytes: new since the live release, all of them, and what one upload can hold. */
export type MusicAdded = { added: number; total: number; limit: number; estimated: boolean };

/* What `gm build assets` makes of a song (libmp3lame -q:a 4), measured on synthetic songs: about 171 kbps. */
const BYTES_PER_SECOND = 171_000 / 8;

type BuildSongs = { held: ReadonlySet<string>; songs: ReadonlyMap<string, number> };

/** Every asset a build holds, and the size of each song that was picked for a slot. */
async function songsOf(deps: AppDeps, gameId: string, buildId: string): Promise<BuildSongs> {
  let json: string;
  try {
    json = await readFile(join(buildDir(deps.config.gamesRoot, gameId, buildId), 'assets', 'manifest.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { held: new Set(), songs: new Map() };
    throw error;
  }
  const { assets, files } = assetManifestSchema.parse(JSON.parse(json));
  const songs = Object.entries(assets).flatMap(([id, asset]): [string, number][] => {
    if (asset.phase !== SLOT_MUSIC_PHASE) return [];
    const urls = new Set(Object.values(asset.file).filter((url) => url !== undefined));
    return [[id, [...urls].reduce((sum, url) => sum + files[url]!.bytes, 0)]];
  });
  return { held: new Set(Object.keys(assets)), songs: new Map(songs) };
}

/** Songs the draft plays that its build doesn't hold yet, at the size their length gives. */
async function estimated(deps: AppDeps, doc: DesignDoc, held: ReadonlySet<string>): Promise<Map<string, number>> {
  const values = [doc.globals, ...Object.values(doc.entities).map(({ props }) => props ?? {})].flatMap(Object.values);
  const ids = [...new Set(values.flatMap(pickedIds))].filter((id) => !held.has(id));
  if (!ids.length) return new Map();
  const { assetsRoot } = deps.config;
  const index = assetsRoot === undefined ? undefined : await readPublishedCards(assetsRoot, { ids });
  if (!index) throw new Error('asset index unavailable');
  return new Map(
    index.cards
      .filter(({ kind, subkind }) => kind === 'audio' && /^music(?:\/|$)/u.test(subkind ?? ''))
      .map(({ id, audio }) => {
        if (!audio) throw new Error(`no length for ${id}`);
        return [id, audio.duration_s * BYTES_PER_SECOND];
      }),
  );
}

/** For the publish step. It is a note beside the changelog, so a size that can't be read leaves it out. */
export async function musicAdded(
  deps: AppDeps,
  runtime: ReleaseRuntime,
  input: { gameId: string; buildId: string },
): Promise<MusicAdded | undefined> {
  const { gameId, buildId } = input;
  const { build, game } = requireMainBuild(deps, gameId, buildId);
  try {
    const live =
      game.publishedReleaseId &&
      deps.db
        .select({ buildId: schema.releases.buildId })
        .from(schema.releases)
        .where(eq(schema.releases.id, game.publishedReleaseId))
        .get();
    const { baseDoc, workingSet } = await releaseWorkingSet(deps, runtime, build);
    const [draft, released] = await Promise.all([
      songsOf(deps, gameId, buildId),
      live ? songsOf(deps, gameId, live.buildId) : undefined,
    ]);
    const coming = await estimated(deps, fold(baseDoc, workingSet).doc, draft.held);
    const sum = (songs: Iterable<readonly [string, number]>) =>
      Math.round([...songs].reduce((all, [, n]) => all + n, 0));
    const all = [...draft.songs, ...coming];
    const added = sum(all.filter(([id]) => !released?.songs.has(id)));
    if (!added) return undefined;
    return { added, total: sum(all), limit: ARCHIVE_LIMITS.compressedBytes, estimated: coming.size > 0 };
  } catch (error) {
    deps.log({
      event: 'release.music_size_unavailable',
      gameId,
      buildId,
      reason: error instanceof Error ? error.message : 'unknown',
    });
    return undefined;
  }
}
