// What a repository's own remote holds right now: branches, tags and pull request heads, never a stale local ref.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

import { git } from './scan.ts';

const gitIn = (cwd: string, args: string[], input: string): { ok: boolean; out: string } => {
  const r = spawnSync('git', ['-C', cwd, ...args], {
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' },
  });
  return { ok: r.status === 0, out: r.stdout ?? '' };
};
const lines = (s: string): string[] => s.split('\n').filter(Boolean);

export class Remotes {
  private tipsOf = new Map<string, string[] | string>(); // shared git folder -> commits, or why they are unknown
  private blobsOf = new Map<string, Set<string>>();
  private listed = new Map<string, string[] | string>(); // remote url -> all its refs' commits
  private localRemotes: boolean;
  constructor(localRemotes = false) {
    this.localRemotes = localRemotes; // tests only: a folder on this machine is not a second copy
  }

  static common(ws: string): string | undefined {
    const r = git(ws, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    return r.ok ? realpathSync(r.out.trim()) : undefined;
  }

  private list(ws: string, url: string): string[] | string {
    let l = this.listed.get(url);
    if (l === undefined) {
      const r = git(ws, ['ls-remote', url]);
      l = r.ok ? [...new Set(lines(r.out).map((x) => x.split('\t')[0] as string))] : 'its remote does not answer';
      this.listed.set(url, l);
    }
    return l;
  }

  /** Commits on the remote that this repository also has, or the reason nothing counts as pushed. */
  tips(ws: string): string[] | string {
    const common = Remotes.common(ws);
    if (!common) return 'git cannot read it';
    let t = this.tipsOf.get(common);
    if (t === undefined) {
      let url = git(ws, ['remote', 'get-url', 'origin']).out.trim();
      // Cloned from a checkout on this machine: what counts is the remote of that checkout.
      if (!this.localRemotes && url.startsWith('/')) url = git(url, ['remote', 'get-url', 'origin']).out.trim() || url;
      if (!url) t = 'it has no remote';
      else if (!this.localRemotes && !/^(https:\/\/|ssh:\/\/|git@)/u.test(url))
        t = 'its remote is a folder on this machine';
      else {
        const all = this.list(ws, url);
        t =
          typeof all === 'string'
            ? all
            : lines(gitIn(ws, ['cat-file', '--batch-check'], all.join('\n')).out)
                .filter((x) => /^[0-9a-f]+ (commit|tag) /u.test(x))
                .map((x) => x.split(' ')[0] as string);
      }
      this.tipsOf.set(common, t);
    }
    return t;
  }

  /** Commits reachable from `revs` that the remote does not have. */
  unpushed(ws: string, revs: string[]): string[] | string {
    const tips = this.tips(ws);
    if (typeof tips === 'string') return tips;
    if (tips.length === 0) return 'its remote holds nothing it knows';
    const r = gitIn(
      ws,
      ['rev-list', '--stdin', ...revs.filter((x) => x.startsWith('--'))],
      [...revs.filter((x) => !x.startsWith('--')), ...tips.map((x) => `^${x}`)].join('\n'),
    );
    return r.ok ? lines(r.out) : 'git cannot list its commits';
  }

  /** Blob ids of every file in every commit the remote has. */
  blobs(ws: string): Set<string> | string {
    const tips = this.tips(ws);
    if (typeof tips === 'string') return tips;
    const common = Remotes.common(ws) as string;
    let b = this.blobsOf.get(common);
    if (!b) {
      const r = gitIn(ws, ['rev-list', '--objects', '--no-object-names', '--stdin'], tips.join('\n'));
      if (!r.ok) return 'git cannot list pushed objects';
      b = new Set(lines(r.out));
      this.blobsOf.set(common, b);
    }
    return b;
  }
}
