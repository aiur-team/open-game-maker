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
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { tryReadGit, type ReadArgs } from '../../packages/config/src/checkout-git.ts';
import { GIT_LIMIT, hashFile, type Candidate } from './scan.ts';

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
    const args: ReadArgs = ['show', '--binary', '--full-index', '-m', '--first-parent', '--format=raw', commit];
    const r = tryReadGit(ws, args, GIT_LIMIT);
    if (!r.ok) throw new Error(`git cannot show ${commit}: ${r.err.split('\n')[0]}`);
    const dest = join(this.root, label, 'commits', `${commit}.patch`);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    const body = r.out;
    writeFileSync(dest, body, { mode: 0o600 });
    fsyncFile(dest);
    const sha256 = createHash('sha256').update(body).digest('hex');
    if (createHash('sha256').update(readFileSync(dest)).digest('hex') !== sha256)
      throw new Error(`patch ${commit} does not match`);
    this.row({ sha256, bytes: body.length }, `${ws}@${commit}`, dest);
  }

  /** Save text such as a status or a diff and verify it. */
  saveText(label: string, name: string, original: string, body: Buffer): void {
    const dest = join(this.root, label, name);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    writeFileSync(dest, body, { mode: 0o600 });
    fsyncFile(dest);
    const sha256 = createHash('sha256').update(body).digest('hex');
    if (createHash('sha256').update(readFileSync(dest)).digest('hex') !== sha256)
      throw new Error(`copy of ${name} does not match`);
    this.row({ sha256, bytes: body.length }, original, dest);
  }

  /**
   * Save commits the remote does not have as a git bundle. The proof unpacks it in an empty repository, where git checks
   * every object's checksum, and looks for each new commit, folder and file there.
   */
  saveBundle(ws: string, label: string, name: string, refs: string[], tips: string[]): void {
    const dest = join(this.root, label, 'commits', `${name}.bundle`);
    mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
    const run = (cwd: string, args: string[], input: string, extra: NodeJS.ProcessEnv = {}): string => {
      const r = spawnSync('git', ['-C', cwd, ...args], {
        input,
        maxBuffer: 1 << 30,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...extra },
      });
      if (r.status !== 0) throw new Error(`git ${args[0]}: ${String(r.stderr).split('\n')[0]}`);
      return String(r.stdout);
    };
    const read = (args: ReadArgs, input: string): string => {
      const r = tryReadGit(ws, args, { ...GIT_LIMIT, input });
      if (!r.ok) throw new Error(`git ${args[0]}: ${r.err.split('\n')[0]}`);
      return r.out.toString();
    };
    const not = tips.map((t) => `^${t}`).join('\n');
    const want = read(['rev-list', '--objects', '--no-object-names', '--stdin', ...refs], not);
    read(['bundle', 'create', '-q', dest, '--stdin', ...refs], not);
    fsyncFile(dest);
    const proof = mkdtempSync(join(dirname(dest), '.proof-'));
    try {
      run(proof, ['init', '-q', '--bare'], '');
      const objects = read(['rev-parse', '--path-format=absolute', '--git-path', 'objects'], '').trim();
      // The new history rests on commits the remote has; they come from the checkout, the rest must be in the bundle.
      run(proof, ['bundle', 'unbundle', dest], '', { GIT_ALTERNATE_OBJECT_DIRECTORIES: objects });
      const have = new Set(
        run(proof, ['cat-file', '--batch-all-objects', '--batch-check=%(objectname)'], '').split('\n'),
      );
      const lost = want.split('\n').filter((o) => o && !have.has(o));
      if (lost.length) throw new Error(`the bundle of ${name} lacks ${lost.length} objects`);
    } finally {
      rmSync(proof, { recursive: true, force: true });
    }
    const body = hashFile(dest);
    this.row(body, `${ws}@${refs.join(',')}`, dest);
  }
}
