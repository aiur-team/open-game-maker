import { constants } from 'node:fs';
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { z } from 'zod';

/**
 * Rights grants for agent-made assets (#3215). A receipt in a game's lock is only an assertion; an instance rights
 * reviewer clears it by writing a grant into the host asset library, outside every game repository. Each grant binds
 * one game, asset, output sha256, canonical record digest, the operations it covers and the widest audience.
 */
export const PROVENANCE_GRANTS_DIR = 'provenance-grants';
export const PROVENANCE_GRANTS_SCHEMA = 'ogm.asset-rights-grants/1';
const MAX_GRANT_BYTES = 1024 * 1024;
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const provenanceOperationSchema = z.enum(['embed', 'export', 'catalogue']);
export type ProvenanceOperation = z.infer<typeof provenanceOperationSchema>;

export const provenanceGrantSchema = z.strictObject({
  game: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  asset: z.string().regex(/^t3:\S+$/),
  output_sha256: sha256,
  record_digest: sha256,
  operations: z.array(provenanceOperationSchema).min(1),
  /** `public` also covers a private audience; `private` covers only private delivery. */
  audience: z.enum(['private', 'public']),
  /** Opaque reference to the review evidence, never a path. */
  evidence: z.string().regex(/^[a-z][a-z0-9-]*:[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
});
export type ProvenanceGrant = z.infer<typeof provenanceGrantSchema>;

const grantsFileSchema = z.strictObject({
  schema: z.literal(PROVENANCE_GRANTS_SCHEMA),
  grants: z.array(provenanceGrantSchema).max(5000),
});

/** The grants file of one game: `<assets-root>/provenance-grants/<game>.json`. */
export function provenanceGrantsPath(assetsRoot: string, game: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(game)) throw new Error(`invalid game id ${game}`);
  return join(assetsRoot, PROVENANCE_GRANTS_DIR, `${game}.json`);
}

/** Read one game's grants with a bounded, no-follow read. A missing file means no grants. */
export async function readProvenanceGrants(assetsRoot: string, game: string): Promise<ProvenanceGrant[]> {
  const path = provenanceGrantsPath(assetsRoot, game);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      if (error.code === 'ELOOP') throw new Error(`${PROVENANCE_GRANTS_DIR}/${game}.json must be a regular file`);
      throw error;
    },
  );
  if (!file) return [];
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_GRANT_BYTES) {
      throw new Error(`${PROVENANCE_GRANTS_DIR}/${game}.json must be a regular file of at most 1 MiB`);
    }
    return grantsFileSchema.parse(JSON.parse(await file.readFile('utf8'))).grants;
  } finally {
    await file.close();
  }
}

/**
 * Gives a copy's new folder the grants its original has now, and nothing wider: each keeps its file, record, operations
 * and audience, and `evidence` names the game and commit it came from. The folder is new, so a grants file found under
 * its name belongs to no game and is set aside. Returns how to take the grants back when the copy fails.
 */
export async function inheritProvenanceGrants(
  assetsRoot: string,
  { from, to, sha }: { from: string; to: string; sha: string },
): Promise<() => Promise<void>> {
  const grants = (await readProvenanceGrants(assetsRoot, from))
    .filter(({ game }) => game === from)
    .map((grant) => ({ ...grant, game: to, evidence: `copy:${from}.${sha.slice(0, 12)}` }));
  const path = provenanceGrantsPath(assetsRoot, to);
  await rename(path, `${path}.replaced-${Date.now()}`).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (grants.length === 0) return async () => undefined;
  const document = grantsFileSchema.parse({ schema: PROVENANCE_GRANTS_SCHEMA, grants });
  await mkdir(join(assetsRoot, PROVENANCE_GRANTS_DIR), { recursive: true });
  await writeFile(path, `${JSON.stringify(document, null, 2)}\n`, { flag: 'wx' });
  return () => rm(path, { force: true });
}
