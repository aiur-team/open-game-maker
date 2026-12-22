import { createHash } from 'node:crypto';
import { constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { lockEntrySchema, type LockEntry } from '@ogm/contracts/assets';
import { githubCheckoutRepository } from '@ogm/contracts/repository-binding';
import { z } from 'zod';

/** A host-trusted grant, derived independently of the game-controlled lock. */
export type PublishBlobGrant = { license: string; rights: LockEntry['rights'] };

const documentSchema = z.strictObject({
  version: z.literal(1),
  gameId: z.string(),
  slug: z.string(),
  repo: z.string(),
  blobs: z
    .array(
      z.strictObject({
        sha256: z.string().regex(/^[a-f0-9]{64}$/u),
        license: z.string().min(1),
        rights: lockEntrySchema.shape.rights,
      }),
    )
    .max(10_000),
});

/** Read host-owned permissions, never grants from the game repository itself. */
export async function standaloneBlobGrants(
  home: string,
  game: { gameId: string; slug: string; repo: { owner: string; name: string } },
): Promise<Map<string, PublishBlobGrant>> {
  const repository = `${game.repo.owner}/${game.repo.name}`.toLowerCase();
  if (
    !/^[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+$/u.test(repository) ||
    !/^[a-zA-Z0-9_-]+$/u.test(game.gameId) ||
    !/^[a-z0-9-]+$/u.test(game.slug)
  ) {
    throw new Error('invalid standalone grant identity');
  }
  const base = join(home, '.config/ogm/blob-grants');
  const dir = join(base, createHash('sha256').update(repository).digest('hex'));
  const path = join(dir, `${game.gameId}.json`);
  let fd: number;
  try {
    for (const item of [base, dir]) {
      const stat = lstatSync(item);
      if (
        !stat.isDirectory() ||
        realpathSync(item) !== resolve(item) ||
        stat.uid !== process.getuid?.() ||
        (stat.mode & 0o077) !== 0
      )
        throw new Error('standalone grant directories must be private and owned by the host');
    }
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o7777) !== 0o600 ||
      stat.size > 1_000_000
    )
      throw new Error('standalone grant file must be host-owned with mode 0600');
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(fd, 'utf8'));
    } catch {
      throw new Error('invalid standalone grant file');
    }
    const parsed = documentSchema.safeParse(raw);
    if (!parsed.success) throw new Error('invalid standalone grant file');
    const data = parsed.data;
    if (data.gameId !== game.gameId || data.slug !== game.slug || data.repo !== repository)
      throw new Error('standalone grant identity does not match the registered game');
    const grants = new Map<string, PublishBlobGrant>();
    for (const { sha256, license, rights } of data.blobs) {
      if (grants.has(sha256)) throw new Error('duplicate standalone blob grant');
      grants.set(sha256, { license, rights });
    }
    return grants;
  } finally {
    closeSync(fd);
  }
}

/** Granted inputs may be staged only from the registered checkout, with the host registry isolated. */
export async function standalonePublishGrants(
  home: string,
  game: Parameters<typeof standaloneBlobGrants>[1] & { checkout: string },
  env: { OGM_DATA_DIR?: string | undefined },
  checkout: string,
  origin: () => string,
): Promise<Map<string, PublishBlobGrant>> {
  const grants = await standaloneBlobGrants(home, game);
  if (!grants.size) return grants;
  if (!env.OGM_DATA_DIR) throw new Error('standalone blob grants require the host game registry');
  try {
    if (
      !game.checkout ||
      realpathSync(game.checkout) !== realpathSync(checkout) ||
      githubCheckoutRepository(origin()) !== `${game.repo.owner}/${game.repo.name}`.toLowerCase()
    )
      throw new Error();
  } catch {
    throw new Error('standalone blob grants require the registered checkout and repository origin');
  }
  return grants;
}
