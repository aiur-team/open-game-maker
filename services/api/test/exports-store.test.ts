import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  exportsRoot,
  exportDirectory,
  installedPlayer,
  layoutDirectory,
  playerArchiveName,
  playerRelease,
  playerReleasesRoot,
  putPlayerRelease,
  readRecord,
  writeRecord,
  type ExportRecord,
} from '../src/exports/store.js';
import { sweepExports } from '../src/exports/retention.js';
import type { RightsRunner } from '../src/releases/rights.js';

const gameId = 'g_00000000-0000-4000-8000-000000000001';
const userId = 'u_00000000-0000-4000-8000-000000000001';
const exportId = 'exp_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const buildId = 'build_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const digest = 'a'.repeat(64);
const createdAt = '2026-12-12T12:00:00.000Z';
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function record(): ExportRecord {
  return {
    userId,
    layoutKey: digest,
    response: {
      exportId,
      gameId,
      buildId,
      target: 'miyoo-mini',
      mode: 'personal',
      firmware: 'spruce',
      playerVersion: '1.0.0',
      url: `/api/v1/games/${gameId}/exports/${exportId}/download`,
      fileName: 'sample-spruce-personal.zip',
      sha256: digest,
      sizeBytes: 650,
      includesPairing: true,
      reused: false,
      createdAt,
      expiresAt: '2026-12-13T12:00:00.000Z',
    },
  };
}

describe('handheld export storage', () => {
  let gamesRoot: string;

  beforeEach(async () => {
    gamesRoot = await mkdtemp(join(tmpdir(), 'ogm-export-store-'));
  });

  afterEach(async () => {
    await rm(gamesRoot, { recursive: true, force: true });
  });

  async function writePlayer(version: string, overrides: Record<string, unknown> = {}): Promise<string> {
    const root = join(playerReleasesRoot(gamesRoot), version);
    const file = playerArchiveName(version);
    await mkdir(join(root, 'pkg'), { recursive: true });
    await writeFile(join(root, file), 'test archive bytes');
    await writeFile(
      join(root, 'release.json'),
      JSON.stringify({
        v: 1,
        target: 'miyoo-mini',
        version,
        file,
        sha256: digest,
        sizeBytes: 18,
        builtAt: createdAt,
        sources: { quickjsNg: 'a1234567', minimp3: 'b1234567' },
        ...overrides,
      }),
    );
    return root;
  }

  async function playerUpload(version: string, bytes: Buffer, overrides: Record<string, unknown> = {}) {
    const root = await mkdtemp(join(gamesRoot, 'fixture-'));
    const file = playerArchiveName(version);
    await writeFile(join(root, file), bytes);
    await writeFile(
      join(root, 'release.json'),
      JSON.stringify({
        v: 1,
        target: 'miyoo-mini',
        version,
        file,
        sha256: sha256(bytes),
        sizeBytes: bytes.length,
        builtAt: createdAt,
        sources: { quickjsNg: 'a1234567', minimp3: 'b1234567' },
        ...overrides,
      }),
    );
    return execFileSync('tar', ['--format=ustar', '-czf', '-', '-C', root, '.']);
  }

  const validateTestPackage = vi.fn<RightsRunner>(async ({ args }) => {
    const out = args[args.indexOf('--out') + 1]!;
    await mkdir(out);
    await writeFile(join(out, 'compiled-player'), 'validator fixture only');
    return { code: 0, stdout: '{}', stderr: '' };
  });

  it('selects the greatest complete Miyoo version numerically', async () => {
    await writePlayer('1.2.0');
    const current = await writePlayer('1.10.0');
    await writePlayer('2.0.0', { version: '3.0.0' });
    await writePlayer('2.1.0', { target: 'steam-deck' });
    await writePlayer('2.2.0', { file: playerArchiveName('2.1.0') });
    await writePlayer('2.3.0', { sizeBytes: 19 });
    const incomplete = await writePlayer('3.0.0');
    await rm(join(incomplete, 'pkg'), { recursive: true });

    await expect(playerRelease(gamesRoot)).resolves.toMatchObject({
      release: { version: '1.10.0' },
      archive: join(current, playerArchiveName('1.10.0')),
      directory: join(current, 'pkg'),
    });
    await expect(installedPlayer(gamesRoot, '3.0.0')).resolves.toBeUndefined();
  });

  it('reports no available player or record before anything is published', async () => {
    await expect(playerRelease(gamesRoot)).resolves.toBeUndefined();
    await expect(readRecord(gamesRoot, exportId)).resolves.toBeUndefined();
    await expect(readRecord(gamesRoot, 'not-an-export-id')).resolves.toBeUndefined();
  });

  it('validates the inner package and converges on one immutable installation for repeated uploads', async () => {
    const payload = Buffer.from('validator input fixture');
    const release = await playerUpload('2.1.0', payload);
    const winner = await putPlayerRelease(gamesRoot, '2.1.0', release, sha256(release), validateTestPackage);
    expect(winner).toMatchObject({ release: { version: '2.1.0', sha256: sha256(payload) }, reused: false });
    expect(validateTestPackage).toHaveBeenCalledWith(
      expect.objectContaining({
        args: [
          'export',
          'handheld',
          'validate-player',
          '--fw',
          'spruce',
          expect.any(String),
          '--version',
          '2.1.0',
          '--out',
          expect.any(String),
          '--json',
        ],
      }),
    );
    const installed = await playerRelease(gamesRoot);
    expect(installed).toBeDefined();
    await expect(readFile(installed!.archive)).resolves.toEqual(payload);
    await expect(
      putPlayerRelease(gamesRoot, '2.1.0', release, sha256(release), validateTestPackage),
    ).resolves.toMatchObject({ reused: true });
    const replacement = await playerUpload('2.1.0', Buffer.from('different bytes'));
    await expect(
      putPlayerRelease(gamesRoot, '2.1.0', replacement, sha256(replacement), validateTestPackage),
    ).rejects.toMatchObject({ status: 409, code: 'player_version_exists' });
    expect(await readdir(playerReleasesRoot(gamesRoot))).toEqual(['2.1.0']);
  });

  it('leaves no release after an outer digest, inner digest or validation failure', async () => {
    const bytes = Buffer.from('test package');
    const invalid = await playerUpload('3.0.0', bytes, { sha256: digest });
    const good = await playerUpload('3.0.0', bytes);
    const rejectPlayer: RightsRunner = async () => ({ code: 1, stdout: '{}', stderr: '' });
    await expect(putPlayerRelease(gamesRoot, '3.0.0', good, digest, validateTestPackage)).rejects.toMatchObject({
      code: 'player_upload_digest_mismatch',
    });
    await expect(
      putPlayerRelease(gamesRoot, '3.0.0', invalid, sha256(invalid), validateTestPackage),
    ).rejects.toMatchObject({ code: 'player_archive_digest_mismatch' });
    await expect(putPlayerRelease(gamesRoot, '3.0.0', good, sha256(good), rejectPlayer)).rejects.toMatchObject({
      code: 'invalid_player_package',
    });
    await expect(playerRelease(gamesRoot)).resolves.toBeUndefined();
    expect(await readdir(playerReleasesRoot(gamesRoot))).toHaveLength(0);
  });

  it('publishes one complete record and preserves it when another writer uses the same ID', async () => {
    const first = record();
    const second = record();
    second.response.fileName = 'different-spruce-personal.zip';
    const writes = await Promise.allSettled([writeRecord(gamesRoot, first), writeRecord(gamesRoot, second)]);
    expect(writes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const directory = join(exportsRoot(gamesRoot), 'records');
    expect(await readdir(directory)).toEqual([`${exportId}.json`]);
    const stored = JSON.parse(await readFile(join(directory, `${exportId}.json`), 'utf8')) as ExportRecord;
    expect([first, second]).toContainEqual(stored);
    await expect(readRecord(gamesRoot, exportId)).resolves.toEqual(stored);
  });

  it('treats an invalid stored record as unavailable', async () => {
    await writeRecord(gamesRoot, record());
    await writeFile(join(exportsRoot(gamesRoot), 'records', `${exportId}.json`), '{}');
    await expect(readRecord(gamesRoot, exportId)).resolves.toBeUndefined();
  });

  it('expires personal files while retaining shared layouts for builds that are still present', async () => {
    const exported = record();
    const personal = exportDirectory(gamesRoot, exportId);
    const layout = layoutDirectory(gamesRoot, digest);
    const build = join(gamesRoot, gameId, buildId);
    await mkdir(personal, { recursive: true });
    await mkdir(layout, { recursive: true });
    await mkdir(build, { recursive: true });
    await writeFile(join(personal, 'personal.zip'), 'private fixture');
    await writeFile(join(layout, 'source.json'), JSON.stringify({ gameId, buildId }));
    await writeFile(join(layout, 'shareable.zip'), 'shared fixture');
    await writeRecord(gamesRoot, exported);

    const expiry = Date.parse(exported.response.expiresAt);
    await expect(sweepExports(gamesRoot, expiry - 1)).resolves.toBe(0);
    await expect(sweepExports(gamesRoot, expiry)).resolves.toBe(1);
    await expect(readRecord(gamesRoot, exportId)).resolves.toBeUndefined();
    await expect(readdir(personal)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(join(layout, 'shareable.zip'), 'utf8')).resolves.toBe('shared fixture');

    await rm(build, { recursive: true });
    await expect(sweepExports(gamesRoot, expiry + 1)).resolves.toBe(1);
    await expect(readdir(layout)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('recovers aged personal directories left before record publication', async () => {
    const orphan = exportDirectory(gamesRoot, exportId);
    await mkdir(orphan, { recursive: true });
    await writeFile(join(orphan, 'source.json'), JSON.stringify({ exportId, userId }));
    await writeFile(join(orphan, 'personal.zip'), 'private fixture');
    const restorePairingScope = vi.fn();
    const now = Date.now();

    await expect(sweepExports(gamesRoot, now, restorePairingScope)).resolves.toBe(0);
    expect(restorePairingScope).not.toHaveBeenCalled();
    await expect(sweepExports(gamesRoot, now + 25 * 60 * 60_000, restorePairingScope)).resolves.toBe(1);
    expect(restorePairingScope).toHaveBeenCalledExactlyOnceWith({ exportId, userId });
    await expect(readdir(orphan)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
