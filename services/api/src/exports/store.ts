import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  comparePlayerVersions,
  exportResponseSchema,
  playerReleaseSchema,
  playerVersionSchema,
  Sha256Schema,
  type PlayerRelease,
} from '@ogm/contracts';
import { schema, type Db } from '@ogm/db';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { BadArchive, untarGz } from '../builds/untar.js';
import { createGmRunner, gmBin, RightsCheckUnavailable, type RightsRunner } from '../releases/rights.js';

export const PLAYER_UPLOAD_LIMIT = 64 * 1024 * 1024;
const playerArchiveLimits = { compressedBytes: PLAYER_UPLOAD_LIMIT, unpackedBytes: PLAYER_UPLOAD_LIMIT, entries: 4 };
const runGm = createGmRunner(gmBin);
const exportIdSchema = z.string().regex(/^exp_[0-7][0-9A-HJKMNP-TV-Z]{25}$/u);
const exportRecordSchema = z.strictObject({
  response: exportResponseSchema,
  userId: z.string().min(1).max(200),
  layoutKey: Sha256Schema,
});
export const layoutSourceSchema = z.strictObject({ gameId: z.string().min(1), buildId: z.string().min(1) });
export const personalSourceSchema = z.strictObject({ exportId: exportIdSchema, userId: z.string().min(1).max(200) });

export type ExportRecord = z.infer<typeof exportRecordSchema>;
export type InstalledPlayer = { release: PlayerRelease; archive: string; directory: string };

export const exportsRoot = (gamesRoot: string): string => join(gamesRoot, '.exports');
export const playerReleasesRoot = (gamesRoot: string): string => join(gamesRoot, '.handheld', 'player');

export function playerArchiveName(version: string): string {
  return `ogm-player-miyoo-mini-${playerVersionSchema.parse(version)}.zip`;
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

async function missing<T>(operation: Promise<T>): Promise<T | undefined> {
  try {
    return await operation;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function readJson(file: string): Promise<unknown> {
  const info = await missing(lstat(file));
  if (!info?.isFile()) return undefined;
  const raw = await missing(readFile(file, 'utf8'));
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export async function installedPlayer(gamesRoot: string, version: string): Promise<InstalledPlayer | undefined> {
  const expectedArchive = playerArchiveName(version);
  const root = join(playerReleasesRoot(gamesRoot), version);
  if (!(await missing(lstat(root)))?.isDirectory()) return undefined;

  const parsed = playerReleaseSchema.safeParse(await readJson(join(root, 'release.json')));
  if (!parsed.success) return undefined;
  const release = parsed.data;
  if (release.target !== 'miyoo-mini' || release.version !== version || release.file !== expectedArchive) {
    return undefined;
  }

  const archive = join(root, expectedArchive);
  const directory = join(root, 'pkg');
  const [archiveInfo, packageInfo] = await Promise.all([missing(lstat(archive)), missing(lstat(directory))]);
  if (!archiveInfo?.isFile() || archiveInfo.size !== release.sizeBytes || !packageInfo?.isDirectory()) {
    return undefined;
  }
  return { release, archive, directory };
}

export async function playerRelease(gamesRoot: string): Promise<InstalledPlayer | undefined> {
  const entries = (await missing(readdir(playerReleasesRoot(gamesRoot), { withFileTypes: true }))) ?? [];
  const versions = entries
    .filter((entry) => entry.isDirectory() && playerVersionSchema.safeParse(entry.name).success)
    .map((entry) => entry.name)
    .sort((left, right) => comparePlayerVersions(right, left));
  for (const version of versions) {
    const installed = await installedPlayer(gamesRoot, version);
    if (installed) return installed;
  }
  return undefined;
}

export async function putPlayerRelease(
  gamesRoot: string,
  version: string,
  archive: Buffer,
  expectedDigest: string | undefined,
  run: RightsRunner = runGm,
): Promise<{ release: PlayerRelease; reused: boolean }> {
  if (!playerVersionSchema.safeParse(version).success) throw new HttpError(400, 'invalid_player_version');
  if (archive.length > PLAYER_UPLOAD_LIMIT) throw new HttpError(413, 'player_upload_too_large');
  if (!expectedDigest || !Sha256Schema.safeParse(expectedDigest).success || sha256(archive) !== expectedDigest) {
    throw new HttpError(400, 'player_upload_digest_mismatch');
  }

  const root = playerReleasesRoot(gamesRoot);
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(root, '.upload-'));
  try {
    const incoming = join(stage, 'incoming');
    const validated = join(stage, 'validated');
    await mkdir(incoming);
    const { release, zip } = await unpackPlayerUpload(incoming, version, archive);
    const existing = await installedPlayer(gamesRoot, version);
    if (existing) return samePlayerRelease(existing, release);

    await mkdir(validated);
    await validatePlayerArchive(validated, zip, release.version, run);
    await rename(zip, join(validated, release.file));
    await writeFile(join(validated, 'release.json'), `${JSON.stringify(release)}\n`, { flush: true });
    try {
      await rename(validated, join(root, version));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error;
      const winner = await installedPlayer(gamesRoot, version);
      if (!winner) throw new HttpError(409, 'player_version_exists');
      return samePlayerRelease(winner, release);
    }
    return { release, reused: false };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

async function unpackPlayerUpload(directory: string, version: string, archive: Buffer) {
  try {
    await untarGz(archive, directory, playerArchiveLimits);
  } catch (error) {
    if (error instanceof BadArchive) throw new HttpError(400, 'invalid_player_upload', error.message);
    throw error;
  }

  const fileName = playerArchiveName(version);
  const names = await readdir(directory);
  if (names.length !== 2 || !names.includes('release.json') || !names.includes(fileName)) {
    throw new HttpError(400, 'invalid_player_upload');
  }
  const parsed = playerReleaseSchema.safeParse(await readJson(join(directory, 'release.json')));
  if (!parsed.success) throw new HttpError(400, 'invalid_player_release');
  const release = parsed.data;
  const zip = join(directory, fileName);
  const info = await missing(lstat(zip));
  if (release.target !== 'miyoo-mini' || release.version !== version || release.file !== fileName || !info?.isFile()) {
    throw new HttpError(400, 'invalid_player_release');
  }
  if (info.size !== release.sizeBytes || sha256(await readFile(zip)) !== release.sha256) {
    throw new HttpError(400, 'player_archive_digest_mismatch');
  }
  return { release, zip };
}

async function validatePlayerArchive(
  directory: string,
  zip: string,
  version: string,
  run: RightsRunner,
): Promise<void> {
  const pkg = join(directory, 'pkg');
  try {
    const result = await run({
      cwd: directory,
      args: [
        'export',
        'handheld',
        'validate-player',
        '--fw',
        'spruce',
        zip,
        '--version',
        version,
        '--out',
        pkg,
        '--json',
      ],
    });
    if (result.code !== 0 || !(await missing(lstat(pkg)))?.isDirectory()) {
      throw new HttpError(400, 'invalid_player_package');
    }
  } catch (error) {
    if (error instanceof RightsCheckUnavailable) throw new HttpError(503, 'player_validation_unavailable');
    throw error;
  }
}

function samePlayerRelease(
  installed: InstalledPlayer,
  release: PlayerRelease,
): { release: PlayerRelease; reused: true } {
  if (JSON.stringify(installed.release) !== JSON.stringify(release)) {
    throw new HttpError(409, 'player_version_exists');
  }
  return { release: installed.release, reused: true };
}

export function layoutDirectory(gamesRoot: string, layoutKey: string): string {
  return join(exportsRoot(gamesRoot), 'layouts', Sha256Schema.parse(layoutKey));
}

export function exportDirectory(gamesRoot: string, exportId: string): string {
  return join(exportsRoot(gamesRoot), 'personal', exportIdSchema.parse(exportId));
}

export function discardExportPairing(db: Db, exportId: string, userId: string): void {
  const pairings = schema.devicePairings;
  db.delete(pairings)
    .where(and(eq(pairings.exportId, exportId), eq(pairings.userId, userId), isNull(pairings.consumedAt)))
    .run();
}

function recordsDirectory(gamesRoot: string): string {
  return join(exportsRoot(gamesRoot), 'records');
}

export async function writeRecord(gamesRoot: string, entry: ExportRecord): Promise<void> {
  const record = exportRecordSchema.parse(entry);
  const id = exportIdSchema.parse(record.response.exportId);
  const directory = recordsDirectory(gamesRoot);
  const pending = join(directory, `.${id}.${randomUUID()}.tmp`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await writeFile(pending, `${JSON.stringify(record)}\n`, { flag: 'wx', mode: 0o600, flush: true });
    await link(pending, join(directory, `${id}.json`));
  } finally {
    await rm(pending, { force: true });
  }
}

export async function readRecord(gamesRoot: string, requestedId: string): Promise<ExportRecord | undefined> {
  const id = exportIdSchema.safeParse(requestedId);
  if (!id.success) return undefined;
  const file = join(recordsDirectory(gamesRoot), `${id.data}.json`);
  const parsed = exportRecordSchema.safeParse(await readJson(file));
  if (!parsed.success || parsed.data.response.exportId !== id.data) return undefined;
  return parsed.data;
}
