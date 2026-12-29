// Finds a proved second copy of a file: pushed git, the library or its checksum list, or a saved copy. Every copy on a
// disk is read again before it counts, and it must be another file than the one judged.
import { createReadStream, existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';

import { SavedCopies } from './known.ts';
import type { Remotes } from './remote.ts';
import { hashFile, type Candidate } from './scan.ts';

type Hash = ReturnType<typeof hashFile>;

/** Checksums by file identity, so judging a folder twice reads it once. */
export class Hashes {
  private done = new Map<string, Hash>();
  of(path: string): Hash {
    const s = lstatSync(path);
    const key = [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
    let h = this.done.get(key);
    if (!h) this.done.set(key, (h = hashFile(path)));
    return h;
  }
}

export class Evidence {
  private copies = new Map<string, string[]>(); // sha256 -> files the checksum lists name
  private good = new Map<string, boolean>();
  private lists: string[];
  private repos: string[];
  private saved: SavedCopies;
  private remotes: Remotes;
  constructor(o: { lists: string[]; repos: string[]; saved: string; remotes: Remotes }) {
    this.lists = o.lists;
    this.repos = o.repos;
    this.saved = new SavedCopies(o.saved);
    this.remotes = o.remotes;
  }

  /** Read the library's checksum lists (`path kind size mtime sha256`, tab separated) once for all wanted files. */
  async load(wanted: Set<string>): Promise<void> {
    for (const list of this.lists) {
      if (!existsSync(list)) continue;
      for await (const line of createInterface({ input: createReadStream(list), crlfDelay: Infinity })) {
        const sha = line.slice(line.lastIndexOf('\t') + 1);
        if (!wanted.has(sha)) continue;
        const rel = (line.split('\t')[0] as string).replace(/\\([tn\\])/gu, (_, c: string) =>
          c === 't' ? '\t' : c === 'n' ? '\n' : '\\',
        );
        const known = this.copies.get(sha) ?? [];
        if (known.length < 5) this.copies.set(sha, [...known, isAbsolute(rel) ? rel : join(dirname(list), rel)]);
      }
    }
  }

  private holds(path: string, c: Candidate): boolean {
    try {
      const s = lstatSync(path);
      if (!s.isFile() || (s.dev === c.dev && s.ino === c.ino) || realpathSync(path) !== path) return false;
      let ok = this.good.get(path);
      if (ok === undefined) this.good.set(path, (ok = hashFile(path).sha256 === c.sha256));
      return ok;
    } catch {
      return false;
    }
  }

  add(sha256: string): void {
    this.saved.add(sha256);
  }

  /** Where the second copy is, or undefined. `checkout` is the repository the file lies in, if any. */
  find(c: Candidate, checkout?: string): string | undefined {
    if (this.saved.has(c.sha256)) return 'saved copy';
    for (const repo of checkout ? [checkout, ...this.repos] : this.repos) {
      const blobs = this.remotes.blobs(repo);
      if (typeof blobs !== 'string' && blobs.has(c.blob)) return 'pushed git';
    }
    return (this.copies.get(c.sha256) ?? []).some((p) => this.holds(p, c)) ? 'library' : undefined;
  }
}
