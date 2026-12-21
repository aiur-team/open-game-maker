// Copies unsaved files and local-only commits out of a workspace, then re-reads every copy and checks its checksum.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { hashFile, type Candidate } from './scan.ts';

const MANIFEST_HEAD = 'sha256\tbytes\tverified\toriginal\tcopy\n';

const fsyncFile = (path: string): void => {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
};

/** Copies of this run by sha256, so the same content is stored once and hard-linked after. */
export class SaveRun {
  private first = new Map<string, string>();
  private manifest: string;
  readonly root: string;
  constructor(root: string) {
    this.root = root;
    this.manifest = join(root, 'manifest.tsv');
  }

  private row(c: { sha256: string; bytes: number }, original: string, copy: string): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    if (!existsSync(this.manifest)) writeFileSync(this.manifest, MANIFEST_HEAD, { mode: 0o600 });
    appendFileSync(this.manifest, `${c.sha256}\t${c.bytes}\tok\t${original}\t${relative(this.root, copy)}\n`);
  }

  /** Copy one file and verify it; throws with the reason on any failure. */
  saveFile(ws: string, label: string, c: Candidate): void {
    const src = join(ws, c.rel);
    const dest = join(this.root, label, 'files', c.rel);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    const prior = this.first.get(c.sha256);
    if (prior) linkSync(prior, dest);
    else {
      copyFileSync(src, dest);
      fsyncFile(dest);
    }
    const now = hashFile(src);
    if (now.sha256 !== c.sha256) throw new Error(`${c.rel} changed during the save`);
    const copy = hashFile(dest);
    if (copy.sha256 !== c.sha256 || copy.bytes !== c.bytes) throw new Error(`copy of ${c.rel} does not match`);
    if (!prior) this.first.set(c.sha256, dest);
    this.row(c, src, dest);
  }

  /** Save one commit as a full binary patch and verify it; throws with the reason on any failure. */
  savePatch(ws: string, label: string, commit: string): void {
    const args = ['-C', ws, 'show', '--binary', '--full-index', '-m', '--first-parent', '--format=raw', commit];
    const r = spawnSync('git', args, { maxBuffer: 1 << 30, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    if (r.status !== 0) throw new Error(`git cannot show ${commit}: ${String(r.stderr).split('\n')[0]}`);
    const dest = join(this.root, label, 'commits', `${commit}.patch`);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    const body = r.stdout;
    writeFileSync(dest, body, { mode: 0o600 });
    fsyncFile(dest);
    const sha256 = createHash('sha256').update(body).digest('hex');
    if (createHash('sha256').update(readFileSync(dest)).digest('hex') !== sha256)
      throw new Error(`patch ${commit} does not match`);
    this.row({ sha256, bytes: body.length }, `${ws}@${commit}`, dest);
  }
}
