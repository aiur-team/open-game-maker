// Where a file's content may already be kept: pushed git, the asset library, or an earlier saved copy.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { git, hashFile, type Candidate } from './scan.ts';

/** Blob ids reachable from the workspace's remote-tracking refs. A stale ref only makes more files count as unsaved. */
export function pushedBlobs(ws: string): Set<string> | string {
  const r = git(ws, ['rev-list', '--objects', '--no-object-names', '--remotes']);
  if (!r.ok) return `git cannot list pushed objects: ${r.err.split('\n')[0]}`;
  return new Set(r.out.split('\n').filter(Boolean));
}

/** Commits only this workspace knows: reachable from a branch, tag, stash or reflog but from no remote-tracking ref. */
export function localCommits(ws: string): string[] | string {
  const r = git(ws, ['rev-list', '--reflog', '--all', '--not', '--remotes']);
  if (!r.ok) return `git cannot list local commits: ${r.err.split('\n')[0]}`;
  return r.out.split('\n').filter(Boolean);
}

const HASH_FROM_BYTES = 1 << 20;

type LibFile = { path: string; ino: number; dev: number };

/** The asset library, walked once (stat only); files of 1 MiB and up are hashed lazily when a candidate has their size. */
export class Library {
  private inodes = new Map<number, Set<number>>(); // device -> inodes; a hard link shares both
  private bySize = new Map<number, LibFile[]>();
  private hashed = new Map<string, string>();
  private loaded = false;
  private root: string;
  constructor(root: string) {
    this.root = root;
  }

  private load(): void {
    this.loaded = true;
    if (!this.root || !existsSync(this.root)) return;
    const todo = [this.root];
    while (todo.length) {
      const dir = todo.pop() as string;
      let names: string[] = [];
      try {
        names = readdirSync(dir);
      } catch {
        continue; // an unreadable library folder only means fewer matches, never a deletion
      }
      for (const name of names) {
        const path = join(dir, name);
        let s;
        try {
          s = lstatSync(path);
        } catch {
          continue;
        }
        if (s.isDirectory()) todo.push(path);
        else if (s.isFile()) {
          const set = this.inodes.get(s.dev) ?? new Set<number>();
          this.inodes.set(s.dev, set.add(s.ino));
          if (s.size < HASH_FROM_BYTES) continue;
          const list = this.bySize.get(s.size) ?? [];
          list.push({ path, ino: s.ino, dev: s.dev });
          this.bySize.set(s.size, list);
        }
      }
    }
  }

  has(c: Candidate): boolean {
    if (!this.loaded) this.load();
    if (this.inodes.get(c.dev)?.has(c.ino)) return true;
    // Small files share sizes with thousands of library files: copying one is cheaper than hashing them all.
    if (c.bytes < HASH_FROM_BYTES) return false;
    for (const f of this.bySize.get(c.bytes) ?? []) {
      const key = `${f.dev}:${f.ino}`;
      let sha = this.hashed.get(key);
      if (sha === undefined) {
        try {
          sha = hashFile(f.path).sha256;
        } catch {
          sha = '';
        }
        this.hashed.set(key, sha);
      }
      if (sha === c.sha256) return true;
    }
    return false;
  }
}

/** Copies listed as verified in a manifest.tsv up to three levels under the saved-files folder. A copy counts only
 * after it is re-read and still matches, so a corrupted or truncated earlier copy never stands in for the original. */
export class SavedCopies {
  private listed = new Map<string, string>(); // sha256 -> copy path
  private checked = new Map<string, boolean>();
  constructor(root: string) {
    this.visit(root, 0);
  }

  private visit(dir: string, depth: number): void {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      if (name === 'manifest.tsv') {
        for (const line of readFileSync(path, 'utf8').split('\n').slice(1)) {
          const [sha, , verified, , copy] = line.split('\t');
          if (sha && verified === 'ok' && copy && !this.listed.has(sha)) this.listed.set(sha, join(dir, copy));
        }
      } else if (depth < 3 && name !== 'files' && name !== 'commits' && lstatSync(path).isDirectory())
        this.visit(path, depth + 1);
    }
  }

  /** Record a copy this run just verified. */
  add(sha256: string): void {
    this.checked.set(sha256, true);
  }

  has(sha256: string): boolean {
    let ok = this.checked.get(sha256);
    if (ok === undefined) {
      const path = this.listed.get(sha256);
      try {
        ok = path !== undefined && existsSync(path) && hashFile(path).sha256 === sha256;
      } catch {
        ok = false;
      }
      this.checked.set(sha256, ok);
    }
    return ok;
  }
}
