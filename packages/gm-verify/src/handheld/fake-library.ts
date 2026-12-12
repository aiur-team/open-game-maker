import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';

import { handheldLibrarySchema, type HandheldLibrary, type HandheldLibraryGame } from '@ogm/contracts';

export const API_PREFIX = '/api/v1';
export const DEVICE_PREFIX = `${API_PREFIX}/devices/me`;
export const DEFAULT_DEVICE_ID = 'dev_01JF0000000000000000000000';

export interface FakeLibraryInput extends Partial<Omit<HandheldLibrary, 'v' | 'games' | 'runtime'>> {
  games: Array<Omit<HandheldLibraryGame, 'url' | 'sha256' | 'sizeBytes'> & { path: string }>;
  runtime: { path: string; version: string } | null;
}

export interface FixtureFile {
  path: string;
  sha256: string;
  sizeBytes: number;
  stats: BigIntStats;
  gameId?: string;
}

export function sameArchive(left: BigIntStats, right: BigIntStats): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

export async function buildLibrary(
  base: string,
  input: FakeLibraryInput,
): Promise<{ library: HandheldLibrary; files: Map<string, FixtureFile> }> {
  const files = new Map<string, FixtureFile>();

  async function registerFile(route: string, file: string, gameId?: string) {
    const path = resolve(file);
    await using handle = await open(path, 'r');
    const stats = await handle.stat({ bigint: true });
    const hash = createHash('sha256');
    let sizeBytes = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
      hash.update(chunk);
      sizeBytes += chunk.length;
    }
    if (!sameArchive(stats, await handle.stat({ bigint: true }))) {
      throw new Error(`Fixture archive changed while reading: ${path}`);
    }
    const sha256 = hash.digest('hex');
    const pathname = `${DEVICE_PREFIX}/files/${route}`;
    files.set(pathname, { path, sha256, sizeBytes, stats, gameId });
    return { url: new URL(pathname, base).href, sha256, sizeBytes };
  }

  const runtime = input.runtime && {
    version: input.runtime.version,
    ...(await registerFile(`runtime/${input.runtime.version}`, input.runtime.path)),
  };
  const games = await Promise.all(
    input.games.map(async ({ path, ...game }) => ({
      ...game,
      ...(await registerFile(`games/${game.gameId}/${game.buildId}`, path, game.gameId)),
    })),
  );
  const library = handheldLibrarySchema.parse({
    v: 1,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    target: input.target ?? 'miyoo-mini',
    device: input.device ?? { deviceId: DEFAULT_DEVICE_ID, name: 'Miyoo Mini Flip' },
    account: input.account ?? { displayName: 'Kevin' },
    checkAfterSec: input.checkAfterSec ?? 21_600,
    runtime,
    games,
  });
  return { library, files };
}
