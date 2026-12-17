import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { CommandError } from '../command.js';
import { tryImportFlock } from './flock.js';
import type { ImportBuildReceipt, StandaloneImportSource } from './guarded-build.js';
import type { ImportRecipe } from './recipe.js';

const MAX_BYTES = 4096;
const sha = z.string().regex(/^[a-f0-9]{40}$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const receiptSchema = z.strictObject({
  version: z.literal(1),
  repository: z.string(),
  revision: sha,
  recipeDigest: digest,
  build: z.strictObject({
    sourceRevision: sha,
    artifact: z.strictObject({ path: z.string(), algorithm: z.literal('sha256-tree-v2'), sha256: digest }),
  }),
});

const recipeDigest = (recipe: ImportRecipe) => createHash('sha256').update(JSON.stringify(recipe)).digest('hex');
const receiptFile = (checkout: string) => join(checkout, '.git', 'ogm-standalone-import-build.json');

export async function withStandaloneBuildLock<T>(checkout: string, work: () => Promise<T>): Promise<T> {
  const path = join(checkout, '.git', 'ogm-standalone-import-build.lock');
  const file = openSync(
    path,
    constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  );
  try {
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0)
      throw new CommandError('expected a private standalone build lock');
    if (!tryImportFlock(file)) throw new CommandError('standalone import build is already running');
    return await work();
  } finally {
    closeSync(file);
  }
}

export function readStandaloneBuildReceipt(
  checkout: string,
  source: StandaloneImportSource,
  recipe: ImportRecipe,
): ImportBuildReceipt {
  try {
    const file = openSync(receiptFile(checkout), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(file);
      if (
        !stat.isFile() ||
        stat.uid !== process.getuid?.() ||
        stat.nlink !== 1 ||
        (stat.mode & 0o077) !== 0 ||
        stat.size < 1 ||
        stat.size > MAX_BYTES
      )
        throw new Error();
      const bytes = Buffer.alloc(stat.size);
      if (readSync(file, bytes) !== bytes.length) throw new Error();
      const record = receiptSchema.parse(JSON.parse(bytes.toString('utf8')));
      if (
        record.repository !== source.repository ||
        record.revision !== source.revision ||
        record.recipeDigest !== recipeDigest(recipe)
      )
        throw new Error();
      return record.build;
    } finally {
      closeSync(file);
    }
  } catch {
    throw new CommandError('existing artifact lacks a private build receipt for this candidate and recipe');
  }
}

/** Record the verified source and output before copying. A partial copy still fails artifact verification. */
export function writeStandaloneBuildReceipt(
  checkout: string,
  source: StandaloneImportSource,
  recipe: ImportRecipe,
  build: ImportBuildReceipt,
): void {
  const body = JSON.stringify(
    receiptSchema.parse({
      version: 1,
      repository: source.repository,
      revision: source.revision,
      recipeDigest: recipeDigest(recipe),
      build,
    }),
  );
  if (Buffer.byteLength(body) > MAX_BYTES) throw new CommandError('standalone build receipt is too large');
  const path = receiptFile(checkout);
  const pending = `${path}.${randomUUID()}.tmp`;
  try {
    const file = openSync(pending, 'wx', 0o600);
    try {
      fchmodSync(file, 0o600);
      writeFileSync(file, body);
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(pending, path);
    const directory = openSync(
      join(checkout, '.git'),
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
    );
    try {
      fsyncSync(directory);
    } finally {
      closeSync(directory);
    }
  } finally {
    rmSync(pending, { force: true });
  }
}
