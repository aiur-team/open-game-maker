import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
  artifactExportRightsSchema,
  gameManifestSchema,
  ogmPakManifestSchema,
  PROFILES,
  Sha256Schema,
  type ExportBlocker,
  type ExportMode,
  type OgmPakManifest,
} from '@ogm/contracts';
import { schema } from '@ogm/db';
import { buildDir, resolveFile } from '@ogm/games-host/layout';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import type { AppDeps } from '../app/types.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import type { GameRow } from '../games/games.js';
import { createGmRunner, gmBin, type RightsRunner } from '../releases/rights.js';
import { readJson } from './store.js';

const pakReceipt = z.looseObject({ pakSha256: Sha256Schema, pakBytes: z.number().int().positive() });
const miniReceiptName = /^[a-z0-9]+(?:-[a-z0-9]+)*-mini\.ogmpak\.json$/u;
const runExportRights = createGmRunner(gmBin);

export type PublishedExport = {
  root: string;
  buildId: string;
  builtAt: string;
  release: { releaseId: string; releaseSeq: number; version: string } | undefined;
};

export type MiniBundle = { path: string; manifest: OgmPakManifest; sha256: string; bytes: number };

export function publishedExport(deps: AppDeps, game: GameRow): PublishedExport {
  const buildId = currentPublishedBuild(deps, game.id);
  if (!buildId) throw new HttpError(404, 'no_playable_build');
  const builds = schema.builds;
  const build = deps.db
    .select({ builtAt: builds.createdAt })
    .from(builds)
    .where(
      and(
        eq(builds.gameId, game.id),
        eq(builds.id, buildId),
        eq(builds.status, 'tested'),
        eq(builds.artifact, 'present'),
      ),
    )
    .get();
  if (!build) throw new HttpError(404, 'no_playable_build');

  const releases = schema.releases;
  const snapshots = schema.overrideSnapshots;
  const release = deps.db
    .select({ releaseId: releases.id, releaseSeq: releases.seq, version: releases.version })
    .from(schema.games)
    .innerJoin(releases, and(eq(releases.id, schema.games.publishedReleaseId), eq(releases.gameId, game.id)))
    .innerJoin(
      snapshots,
      and(eq(snapshots.id, releases.snapshotId), eq(snapshots.gameId, game.id), eq(snapshots.buildId, buildId)),
    )
    .where(and(eq(schema.games.id, game.id), eq(releases.buildId, buildId)))
    .get();
  return { root: buildDir(deps.config.gamesRoot, game.id, buildId), buildId, builtAt: build.builtAt, release };
}

export async function fileReceipt(path: string): Promise<{ sha256: string; bytes: number }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

export async function miniBundle(root: string, slug: string | null): Promise<MiniBundle | undefined> {
  const directory = join(root, 'handheld');
  let candidates: string[];
  try {
    candidates = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && miniReceiptName.test(entry.name))
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const registered = slug && `${slug}-mini.ogmpak.json`;
  const name =
    candidates.find((candidate) => candidate === registered) ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!name) return undefined;

  const receiptPath = await resolveFile(root, `handheld/${name}`);
  const path = await resolveFile(root, `handheld/${name.slice(0, -'.json'.length)}`);
  if (!receiptPath || !path) return undefined;
  const parsed = pakReceipt.safeParse(await readJson(receiptPath));
  if (!parsed.success) return undefined;
  const { pakSha256, pakBytes, ...manifestFields } = parsed.data;
  const manifest = ogmPakManifestSchema.safeParse(manifestFields);
  if (!manifest.success || name !== `${manifest.data.slug}-mini.ogmpak.json`) {
    return undefined;
  }
  const info = await lstat(path);
  if (!info.isFile() || info.size !== pakBytes) return undefined;
  return { path, manifest: manifest.data, sha256: pakSha256, bytes: pakBytes };
}

export async function miniIncompatibility(build: PublishedExport): Promise<string> {
  const parsed = gameManifestSchema.safeParse(await readJson(join(build.root, 'manifest.json')));
  if (!parsed.success || !parsed.data.portable) return 'No published Mini package';
  const portable = parsed.data.portable;
  if (portable.kind === 'rom') return 'No published Mini package';
  const requires = portable.entries?.mini?.requires ?? portable.requires;
  const { capabilities } = PROFILES.mini;
  const unsupported = requires.find((capability) => !capabilities.includes(capability));
  if (unsupported) return `Requires ${unsupported}`;
  const render = portable.render.mini ?? portable.render.default;
  if (!capabilities.includes(render.api)) return `Requires ${render.api}`;
  return 'No published Mini package';
}

export async function exportGameMetadata(deps: AppDeps, gameId: string, buildId: string) {
  const root = buildDir(deps.config.gamesRoot, gameId, buildId);
  const parsed = gameManifestSchema.safeParse(await readJson(join(root, 'manifest.json')));
  if (!parsed.success) return undefined;
  const { dimension, wasmRuntime, portable } = parsed.data;
  return {
    requires3d: dimension === '3d' || wasmRuntime?.webgl2 === true,
    deckRequirements: portable?.kind === 'rom' ? undefined : (portable?.entries?.deck?.requires ?? portable?.requires),
    isGbaRom: portable?.kind === 'rom',
  };
}

export async function checkExportRights(
  build: Pick<PublishedExport, 'root'>,
  mode: ExportMode,
  run: RightsRunner = runExportRights,
): Promise<ExportBlocker[]> {
  try {
    const result = await run({ cwd: build.root, args: ['check', 'assets', '--artifact', '--export', mode, '--json'] });
    if (result.code === 0 || result.code === 1) {
      const verdict = artifactExportRightsSchema.parse(JSON.parse(result.stdout) as unknown);
      if (verdict.allowed === (result.code === 0)) return verdict.blockers.slice(0, 100);
    }
  } catch {
    // The API serves an archive only after an authoritative, well-formed rights decision.
  }
  throw new HttpError(503, 'rights_check_unavailable');
}
