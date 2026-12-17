import { createHash } from 'node:crypto';
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
} from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { CommandError } from '../command.js';

export const artifactSchema = z.strictObject({
  path: z.string(),
  algorithm: z.enum(['sha256-tree-v1', 'sha256-tree-v2']),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

// Every path component is checked, so an artifact cannot follow a symlink out of the checkout.
export function artifactDigest(checkout: string, artifact: string): string {
  let path = checkout;
  for (const part of artifact.split('/')) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw new CommandError('artifact contains a symlink');
  }
  const hash = createHash('sha256');
  let files = 0;
  let bytes = 0;
  const buffer = Buffer.allocUnsafe(64 * 1024);
  const visit = (absolute: string, relative: string) => {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new CommandError('artifact contains a symlink');
    const name = Buffer.from(relative || '.', 'utf8');
    if (stat.isDirectory()) {
      hash.update(`d:${name.length}:`);
      hash.update(name);
      hash.update(`:${stat.mode & 0o777}:`);
      for (const name of readdirSync(absolute).sort())
        visit(join(absolute, name), relative ? `${relative}/${name}` : name);
      return;
    }
    if (!stat.isFile()) throw new CommandError('artifact contains a non-file entry');
    files += 1;
    hash.update(`f:${name.length}:`);
    hash.update(name);
    hash.update(`:${stat.size}:${stat.mode & 0o777}:`);
    const fd = openSync(absolute, 'r');
    try {
      let read: number;
      while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
        bytes += read;
        hash.update(buffer.subarray(0, read));
      }
    } finally {
      closeSync(fd);
    }
  };
  visit(path, '');
  if (!files) throw new CommandError('artifact contains no files');
  if (!bytes) throw new CommandError('artifact contains no content');
  return hash.digest('hex');
}

/** Copy a verified artifact into a checkout without following existing parent symlinks. */
export function copyArtifact(source: string, checkout: string, artifact: string): void {
  const parts = artifact.split('/');
  let parent = checkout;
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part);
    try {
      const stat = lstatSync(parent);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new CommandError('artifact parent is not a directory');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      mkdirSync(parent, { mode: 0o700 });
    }
  }
  const copy = (from: string, to: string) => {
    const stat = lstatSync(from);
    if (stat.isDirectory()) {
      mkdirSync(to, { mode: 0o700 });
      for (const name of readdirSync(from)) copy(join(from, name), join(to, name));
    } else if (stat.isFile()) {
      copyFileSync(from, to, constants.COPYFILE_EXCL);
    } else {
      throw new CommandError('artifact contains a non-file entry');
    }
    chmodSync(to, stat.mode & 0o777);
  };
  copy(join(source, artifact), join(checkout, artifact));
}
