// Finds every file in a workspace whose content git does not vouch for, and hashes the ones worth keeping.
// A file git tracks unchanged is vouched for (its blob is checked against the remote by the caller only when changed).
import { createHash } from 'node:crypto';
import { lstatSync, openSync, readSync, closeSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { fileStatus, tryReadGit, type GitResult, type ReadArgs } from '../../packages/config/src/checkout-git.ts';

export type Candidate = {
  rel: string;
  bytes: number;
  dev: number;
  ino: number;
  blob: string; // git blob id (sha1 of "blob <n>\0" + content)
  sha256: string;
  media: boolean;
};

export type Scan = { candidates: Candidate[] } | { keep: string };

export const MEDIA = new Set(
  `fbx obj glb gltf bin blend blend1 dae 3ds stl ply usd usdz usda usdc vrm bvh abc uasset umap ubulk uexp pak
png jpg jpeg webp gif bmp tga tif tiff psd psb exr hdr dds ktx ktx2 basis svg ico avif ase aseprite kra xcf clip ai eps pdf
wav mp3 ogg oga opus flac aif aiff m4a aac mid midi wem xm mod it s3m mp4 webm mov mkv avi
zip 7z rar tar gz tgz bz2 xz zst ttf otf woff woff2 tmx tsx tsj tmj ldtk atlas skel`.split(/\s+/u),
);

// Build output and caches: only media files under these are kept, the rest is regenerable.
const REGEN =
  /(^|\/)(dist|dist-[a-z]+|build|\.turbo|\.vite|__pycache__|\.venv|coverage|\.cache|test-results|playwright-report|\.aiur|\.aiur-runtime)(\/|$)|\.tsbuildinfo$/u;
// The API rewrites this token in every workspace; worker logs/ are archived by ogm-purge before deletion.
const SKIP = /^(logs\/|\.gm\/context\/preview\.json$)/u;

export const GIT_LIMIT = { maxBuffer: 1 << 30 };
type Answer = { ok: boolean; out: string; err: string };
const text = (r: GitResult): Answer => ({ ...r, out: r.out.toString() });
export const git = (cwd: string, args: ReadArgs, input?: string): Answer =>
  text(tryReadGit(cwd, args, { ...GIT_LIMIT, ...(input === undefined ? {} : { input }) }));
export const gitStatus = (ws: string, args: string[]): Answer => text(fileStatus(ws, args, GIT_LIMIT));

// One read buffer for the whole run: a fresh 1 MiB buffer per file makes V8 run a full collection over the library index.
const buf = Buffer.allocUnsafe(1 << 20);

export function hashFile(path: string): { blob: string; sha256: string; bytes: number } {
  const bytes = lstatSync(path).size;
  const a = createHash('sha1').update(`blob ${bytes}\0`);
  const b = createHash('sha256');
  const fd = openSync(path, 'r');
  let total = 0;
  try {
    for (let n = readSync(fd, buf); n > 0; n = readSync(fd, buf)) {
      a.update(buf.subarray(0, n));
      b.update(buf.subarray(0, n));
      total += n;
    }
  } finally {
    closeSync(fd);
  }
  if (total !== bytes) throw new Error(`size changed while reading ${path}`);
  return { blob: a.digest('hex'), sha256: b.digest('hex'), bytes };
}

const ext = (rel: string): string => {
  const base = rel.slice(rel.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
};

type Vouched = { ok: Set<string>; tracked: Set<string> };

/** Tracked paths, and the ones git vouches for: unchanged and not hidden with assume-unchanged/skip-worktree. */
function vouched(ws: string): Vouched | string {
  const top = git(ws, ['rev-parse', '--show-toplevel']);
  if (!top.ok) return `git cannot check it: ${top.err.split('\n')[0]}`;
  if (top.out.trim() !== ws) return `git top level is ${top.out.trim()}, not the workspace`;
  const files = git(ws, ['ls-files', '-v', '-z']);
  const status = gitStatus(ws, ['--porcelain=v1', '-z', '--untracked-files=no', '--no-renames']);
  if (!files.ok || !status.ok) return `git cannot check it: ${(files.err || status.err).split('\n')[0]}`;
  const ok = new Set<string>();
  const tracked = new Set<string>();
  for (const e of files.out.split('\0')) {
    if (!e) continue;
    tracked.add(e.slice(2));
    if (e[0] === 'H') ok.add(e.slice(2));
  }
  for (const e of status.out.split('\0')) if (e) ok.delete(e.slice(3));
  return { ok, tracked };
}

type Walked = { rel: string; bytes: number; dev: number; ino: number };

/** Every regular file outside .git and node_modules, or the reason the folder cannot be judged. */
function walk(ws: string): Walked[] | string {
  const dev = lstatSync(ws).dev;
  const out: Walked[] = [];
  const todo = [''];
  while (todo.length) {
    const dir = todo.pop() as string;
    let names: string[];
    try {
      names = readdirSync(join(ws, dir));
    } catch (e) {
      return `cannot read ${dir || '.'}: ${(e as Error).message}`;
    }
    for (const name of names) {
      const rel = dir ? `${dir}/${name}` : name;
      if (rel === '.git' || name === 'node_modules') continue;
      // Agent scratch (TMPDIR) often holds throwaway fixture repos: their files are judged like any other scratch file.
      if (name === '.git' && !rel.startsWith('.aiur-runtime/')) return `holds another git repository: ${rel}`;
      const s = lstatSync(join(ws, rel));
      if (s.isDirectory()) {
        if (s.dev !== dev) return `a mount is under it: ${rel}`;
        todo.push(rel);
      } else if (s.isFile()) out.push({ rel, bytes: s.size, dev: s.dev, ino: s.ino });
    }
  }
  return out;
}

/** What the workspace step leaves out: build output, and the logs it archives itself. */
const regenerable = (rel: string, media: boolean): boolean => SKIP.test(rel) || (!media && REGEN.test(rel));

/** `leaveOut` names the untracked files that need no proof; every other file is a candidate. */
export function scan(ws: string, hash = hashFile, leaveOut = regenerable): Scan {
  const v = vouched(ws);
  if (typeof v === 'string') return { keep: v };
  const files = walk(ws);
  if (typeof files === 'string') return { keep: files };
  const candidates: Candidate[] = [];
  for (const f of files) {
    if (v.ok.has(f.rel) || f.bytes === 0) continue;
    const media = MEDIA.has(ext(f.rel));
    // A changed tracked file is always judged, even under a build-like folder name.
    if (!v.tracked.has(f.rel) && leaveOut(f.rel, media)) continue;
    try {
      const h = hash(join(ws, f.rel));
      candidates.push({ ...f, ...h, media });
    } catch (e) {
      return { keep: `cannot read ${f.rel}: ${(e as Error).message}` };
    }
  }
  return { candidates };
}
