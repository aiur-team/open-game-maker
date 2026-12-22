import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** What a HEAD on the store reports for one object. Providers report the SHA-256 they stored or checked. */
export type ObjectHead = { bytes: number; sha256: string };

/** An immutable object store keyed `<sha256>.<ext>`. A provider adapter (R2 or Bunny) implements the same calls. */
export interface CdnTarget {
  head(key: string): Promise<ObjectHead | null>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
  list(): AsyncIterable<{ key: string; bytes: number }>;
}

export const OBJECT_KEY = /^([0-9a-f]{64})\.([a-z0-9]{1,12})$/u;

export function assertObjectKey(key: string): void {
  if (!OBJECT_KEY.test(key)) throw new TypeError('Invalid CDN object key');
}

/** Marks a folder this store made. The shared blobs of the games root carry the same kind of names, and are originals. */
export const STORE_MARK = '.ogm-cdn-store';

/**
 * A directory standing in for the provider: tests, and a local dry run before an account exists. It deletes only in a
 * folder that was empty when it first wrote there, so a wrong path never costs a local original.
 */
export class FsCdnTarget implements CdnTarget {
  constructor(private readonly root: string) {}

  async head(key: string): Promise<ObjectHead | null> {
    assertObjectKey(key);
    try {
      const bytes = await readFile(join(this.root, key));
      return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    assertObjectKey(key);
    await mkdir(this.root, { recursive: true });
    if (!(await readdir(this.root)).length) await writeFile(join(this.root, STORE_MARK), '');
    const temporary = join(this.root, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, bytes, { flag: 'wx' });
      await rename(temporary, join(this.root, key));
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async delete(key: string): Promise<void> {
    assertObjectKey(key);
    await access(join(this.root, STORE_MARK)).catch(() => {
      throw new Error(`${this.root} is not a CDN store this command made; nothing deleted`);
    });
    await rm(join(this.root, key), { force: true });
  }

  async *list(): AsyncIterable<{ key: string; bytes: number }> {
    const names = await readdir(this.root).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    for (const key of names.sort()) {
      if (!OBJECT_KEY.test(key)) continue;
      yield { key, bytes: (await stat(join(this.root, key))).size };
    }
  }
}
