// Cleans the folders agents create (#4760). A folder goes only when it has a rule, lies idle past its limit, nothing uses
// it, its checkouts are clean with every commit on the remote, and each other file has a proved second copy or is copied
// to the saved-files folder and verified first. Anything else stays, with the reason. The library is never reachable.
// usage: folders.ts --mode dry|run --home <dir> --saved <dir> --library <dir>... [--list <manifest.tsv>]...
//        [--folder <extra pattern under home>]... [--only <file with one folder path per line>] [--missing <list to write>] [--not-needed <file>]... [--skip-rule <id>]... [--repo <checkout>]... [--used-in <dir>]... [--max-save-mb <n per folder>] [--max-total-mb <n per run>]
// Prints one line per folder: DEL|WOULD|KEEP|NORULE <KB> <rule> <path> <why>, then SUM lines.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';

import { Evidence, Hashes } from './evidence.ts';
import { inUse, mentions } from './in-use.ts';
import { refuse } from './library-guard.ts';
import { Remotes } from './remote.ts';
import { extra, folders, PACKED, RULES, type Folder } from './rules.ts';
import { SaveRun } from './save.ts';
import { secret, secretText } from './secrets.ts';
import { removeWorktree, type ReadArgs } from '../../packages/config/src/checkout-git.ts';
import { git, GIT_LIMIT, gitStatus, scan, type Candidate } from './scan.ts';

type Opts = {
  run: boolean;
  home: string;
  libraries: string[];
  repos: string[];
  usedIn: string[];
  maxSave: number;
  notNeeded: string[]; // files a person looked at and gave up
  missing?: string | undefined; // where to list the files without a second copy
  budget: number; // bytes all folders of one run may still add to the saved copies
  evidence: Evidence;
  remotes: Remotes;
  hashes: Hashes;
  save: SaveRun;
};
type File = { c: Candidate; from: string; checkout?: string };
/** Untracked output that the checkout's own build writes again. Logs, notes and media are never in it. */
const BUILT = /(^|\/)(dist|\.turbo|\.vite|__pycache__)\/|\.tsbuildinfo$/u;
/** Work of a checkout that only it holds: edits (`dirty`), and refs with commits the remote does not have. */
type Work = { ws: string; dirty: string; refs: string[]; commits: string[] };
type Found = { files: File[]; checkouts: string[]; patches: { ws: string; commit: string }[]; work: Work[] };
const say = (line: string): void => void process.stdout.write(`${line.replace(/[\r\n]+/gu, ' ')}\n`);
const kb = (path: string): number =>
  Number(spawnSync('du', ['-skx', path], { encoding: 'utf8' }).stdout.split('\t')[0]) || 0;

/** A worktree whose repository is gone: git cannot vouch for anything in it, so every file is judged by itself. */
function orphan(dotGit: string): boolean {
  if (!lstatSync(dotGit).isFile()) return false;
  const at = /^gitdir: (.+)$/mu.exec(readFileSync(dotGit, 'utf8'))?.[1];
  return at !== undefined && isAbsolute(at) && !existsSync(at);
}

type Walk = { checkouts: string[]; plain: string[]; newest: number; bad?: string };

/** Checkouts, files outside them, and the newest change. `node_modules` beside a package.json is what pnpm installs. */
function walk(top: string): Walk {
  const w: Walk = { checkouts: [], plain: [], newest: 0 };
  const dev = lstatSync(top).dev;
  const todo: { dir: string; checkout: boolean }[] = [{ dir: top, checkout: false }];
  while (todo.length) {
    const { dir, checkout } = todo.pop() as { dir: string; checkout: boolean };
    const names = readdirSync(dir);
    const own = names.includes('.git') && !orphan(join(dir, '.git'));
    if (own && !checkout) w.checkouts.push(dir);
    for (const name of names) {
      const path = join(dir, name);
      if (name === '.git' && (own || lstatSync(path).isFile())) continue;
      const s = lstatSync(path);
      w.newest = Math.max(w.newest, s.mtimeMs);
      if (s.isDirectory()) {
        if (s.dev !== dev) w.bad = `another drive is mounted at ${path}`;
        if (name === 'node_modules') {
          if (names.includes('package.json')) continue;
          if (checkout || own) w.bad = `${path} has no package.json beside it, so nothing rebuilds it`;
        }
        todo.push({ dir: path, checkout: checkout || own });
      } else if (!checkout && !own && !s.isSymbolicLink()) {
        if (s.isFile()) w.plain.push(path);
        else w.bad = `${path} is a socket, pipe or device`;
      }
    }
  }
  return w;
}

/** What a checkout holds that git does not vouch for, or why it must stay. */
function checkoutFiles(ws: string, o: Opts): Found | string {
  const status = gitStatus(ws, ['--porcelain', '--untracked-files=normal']);
  if (!status.ok) return `git cannot check ${ws}`;
  if (status.out.trim() && !o.maxSave)
    return `not committed in ${ws}: ${status.out.trim().split('\n').slice(0, 3).join(', ')}`;
  const linked = lstatSync(join(ws, '.git')).isFile();
  const refs = linked ? ['HEAD'] : ['HEAD', '--branches', '--tags'];
  const head = o.remotes.unpushed(ws, refs);
  if (typeof head === 'string') return `${ws}: ${head}`;
  if (head.length && !o.maxSave) return `${ws} has ${head.length} commit(s) that are not on the remote`;
  if (!linked && git(ws, ['worktree', 'list', '--porcelain']).out.split('\nworktree ').length > 1)
    return `other worktrees hang on ${ws}`;
  if (!linked && git(ws, ['stash', 'list']).out.trim()) return `${ws} has a stash`;
  // Commits a rebase or reset left behind are only in the reflog, which goes with the folder: they become patches.
  const log = git(ws, ['log', '-g', '--format=%H', 'HEAD']).out.split('\n').filter(Boolean);
  const reflog = log.length ? o.remotes.unpushed(ws, [...new Set(log)]) : [];
  if (typeof reflog === 'string') return `${ws}: ${reflog}`;
  const left = reflog.filter((c) => !head.includes(c));
  const s = scan(
    ws,
    (p) => o.hashes.of(p),
    (rel, media) => !media && BUILT.test(rel),
  );
  if ('keep' in s) return `${ws}: ${s.keep}`;
  const work = status.out.trim() || head.length ? [{ ws, dirty: status.out, refs, commits: head }] : [];
  const files = s.candidates.map((c) => ({ c, from: ws, checkout: ws }));
  return { files, checkouts: [ws], patches: left.map((commit) => ({ ws, commit })), work };
}

function find(f: Folder, o: Opts): Found | string {
  const no = refuse(f.path, o.libraries);
  if (no) return no;
  const w = walk(f.path);
  if (w.bad) return w.bad;
  const idle = (Date.now() - Math.max(w.newest, lstatSync(f.path).mtimeMs)) / 86400e3;
  const limit = (f.rule as { idleDays: number }).idleDays;
  if (idle < limit) return `changed ${idle.toFixed(1)} days ago, limit ${limit}`;
  const used = inUse(f.path) ?? mentions(f.path, o.usedIn);
  if (used) return used;
  const out: Found = { files: [], checkouts: [], patches: [], work: [] };
  for (const ws of w.checkouts) {
    const r = checkoutFiles(ws, o);
    if (typeof r === 'string') return r;
    out.files.push(...r.files);
    out.checkouts.push(ws);
    out.patches.push(...r.patches);
    out.work.push(...r.work);
  }
  // Its pushed commit is what the program rebuilds the rest from. Without one, every file needs its own proof.
  if (f.rule?.rebuiltBy && out.checkouts.length) return { ...out, files: [] };
  for (const path of w.plain) {
    const { dev, ino, size } = lstatSync(path);
    if (size === 0) continue;
    out.files.push({ c: { rel: basename(path), dev, ino, media: false, ...o.hashes.of(path) }, from: dirname(path) });
  }
  return out;
}

/** A packed build goes when its commit is on a remote and a newer one of the same game exists. */
function packed(path: string, o: Opts): string | undefined {
  const [, game, sha] = PACKED.exec(basename(path)) as unknown as [string, string, string];
  const no = refuse(path, o.libraries);
  if (no) return no;
  const own = lstatSync(path).mtimeMs;
  const newer = readdirSync(dirname(path)).some(
    (n) => PACKED.exec(n)?.[1] === game && lstatSync(join(dirname(path), n)).mtimeMs > own,
  );
  if (!newer) return 'the newest build of its game';
  if (Date.now() - own < 2 * 86400e3) return 'younger than 2 days';
  const pushed = o.repos.some((r) => {
    if (!git(r, ['cat-file', '-e', `${sha}^{commit}`]).ok) return false;
    const left = o.remotes.unpushed(r, [sha]);
    return typeof left !== 'string' && left.length === 0;
  });
  return pushed ? undefined : 'its commit is not on a known remote';
}

/** The commits as a bundle, the staged state as a diff, and a note of what the checkout looked like. */
function saveWork(f: Folder, w: Work, label: string, o: Opts): void {
  const name = w.ws === f.path ? 'checkout' : w.ws.slice(f.path.length + 1).replaceAll('/', '_');
  const tips = o.remotes.tips(w.ws);
  if (w.commits.length && Array.isArray(tips)) o.save.saveBundle(w.ws, label, name, w.refs, tips);
  const asked: ReadArgs[] = [
    ['rev-parse', 'HEAD'],
    ['branch', '--show-current'],
    ['remote', 'get-url', 'origin'],
  ];
  const [head, branch, url] = asked.map((a) => git(w.ws, a).out.trim());
  const note = `remote ${url}\nbranch ${branch || 'none'}\nHEAD ${head}\ncommits not on the remote ${w.commits.length}\n\n${w.dirty}`;
  o.save.saveText(label, `${name}.status.txt`, w.ws, Buffer.from(note));
  const staged = git(w.ws, ['diff', '--cached', '--binary', '--full-index']);
  if (!staged.ok) throw new Error(`git cannot read what is staged in ${w.ws}`);
  if (secretText(staged.out)) throw new Error(`what is staged in ${w.ws} may hold a key`);
  if (staged.out) o.save.saveText(label, `${name}.staged.patch`, w.ws, Buffer.from(staged.out));
}

/** Copy what has no second copy yet; the reason to keep the folder when that is too much or fails. */
function secure(f: Folder, found: Found, o: Opts): string {
  const missing = found.files.filter(
    (x) => !o.notNeeded.includes(join(x.from, x.c.rel)) && !o.evidence.find(x.c, x.checkout),
  );
  if (o.missing)
    for (const x of missing) appendFileSync(o.missing, `${f.path}\t${x.c.bytes}\t${join(x.from, x.c.rel)}\n`);
  const bytes = missing.reduce((n, x) => n + x.c.bytes, 0);
  if (bytes > Math.min(o.maxSave, o.budget)) {
    const big = missing.sort((a, b) => b.c.bytes - a.c.bytes).slice(0, 3);
    throw new Error(
      `unproven: ${missing.length} files, ${(bytes / 1e6).toFixed(0)} MB have no second copy, such as ${big.map((x) => join(x.from, x.c.rel)).join(', ')}`,
    );
  }
  if (o.maxSave === 0 && found.patches.length)
    throw new Error(
      `unproven: ${found.patches.length} commit(s) only in its reflog, such as ${found.patches[0]?.commit}`,
    );
  for (const x of missing) {
    const why = secret(join(x.from, x.c.rel), x.c.media);
    if (why) throw new Error(why);
  }
  for (const { ws, commit } of [
    ...found.patches,
    ...found.work.flatMap((w) => w.commits.map((c) => ({ ws: w.ws, commit: c }))),
  ]) {
    const r = git(ws, ['show', '--format=%B', commit]);
    if (!r.ok || secretText(r.out)) throw new Error(`commit ${commit} in ${ws} may hold a key`);
  }
  o.budget -= bytes;
  const label = f.rel.replaceAll('/', '_');
  if (o.run) {
    for (const x of missing) {
      o.save.saveFile(x.from, join(label, x.from.slice(f.path.length)), x.c);
      o.evidence.add(x.c.sha256);
    }
    for (const p of found.patches) o.save.savePatch(p.ws, label, p.commit);
    for (const w of found.work) saveWork(f, w, label, o);
  }
  return `rebuildable ${rebuildable(f.path)} MB by pnpm install and pnpm build, files ${found.files.length}, copied first ${missing.length} (${(bytes / 1e6).toFixed(1)} MB), patches ${found.patches.length}, saved work ${found.work.length}`;
}

/** MB in node_modules and build output, which go without a second copy because the checkout's tools write them again. */
function rebuildable(top: string): number {
  const kinds = ['node_modules', 'dist', '.turbo', '.vite', '__pycache__'];
  const names = kinds.flatMap((n, i) => (i ? ['-o', '-name', n] : ['-name', n]));
  const r = spawnSync('find', [top, '-type', 'd', '(', ...names, ')', '-prune', '-print0'], { encoding: 'utf8' });
  if (!r.stdout) return 0;
  const du = spawnSync('du', ['-skxc', '--files0-from=-'], { input: r.stdout, encoding: 'utf8', maxBuffer: 1 << 28 });
  return Math.round((Number(du.stdout.trimEnd().split('\n').at(-1)?.split('\t')[0]) || 0) / 1024);
}

function remove(f: Folder, found: Found, o: Opts): void {
  for (const ws of found.checkouts)
    if (lstatSync(join(ws, '.git')).isFile()) {
      const main = Remotes.common(ws) as string;
      // Edits are saved and read back by now, so git may drop them; a clean checkout still goes without force.
      const force = found.work.some((w) => w.ws === ws && w.dirty !== '');
      const r = removeWorktree(main, ws, force, GIT_LIMIT);
      if (!r.ok) throw new Error(`git worktree remove: ${r.err.split('\n')[0]}`);
    }
  if (lstatSync(f.path, { throwIfNoEntry: false })) {
    const no = refuse(f.path, o.libraries);
    if (no) throw new Error(no);
    const r = spawnSync('rm', ['-rf', '--one-file-system', '--', f.path], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`rm: ${r.stderr.split('\n')[0]}`);
  }
}

function one(f: Folder, o: Opts, first?: Found | string): [string, string] {
  try {
    if (!lstatSync(f.path).isDirectory()) {
      const why = packed(f.path, o);
      if (why) return ['KEEP', why];
      if (o.run) rmSync(f.path);
      return [o.run ? 'DEL' : 'WOULD', `rebuilt by ${f.rule?.rebuiltBy}`];
    }
    // A real run judges the folder again right before it goes; a report needs to look only once.
    const found = o.run ? find(f, o) : (first ?? find(f, o));
    if (typeof found === 'string') return ['KEEP', found];
    const how = secure(f, found, o);
    if (o.run) remove(f, found, o);
    const rebuilt = f.rule?.rebuiltBy && found.checkouts.length;
    return [o.run ? 'DEL' : 'WOULD', rebuilt ? `rebuilt by ${f.rule?.rebuiltBy}` : how];
  } catch (e) {
    return ['KEEP', (e as Error).message];
  }
}

async function main(): Promise<void> {
  const list = { type: 'string', multiple: true, default: [] as string[] } as const;
  const { values: v } = parseArgs({
    options: {
      mode: { type: 'string' },
      home: { type: 'string' },
      saved: { type: 'string' },
      library: list,
      list,
      repo: list,
      folder: list,
      'used-in': list,
      'max-save-mb': { type: 'string', default: '200' },
      'max-total-mb': { type: 'string', default: '5000' },
      only: { type: 'string' },
      missing: { type: 'string' },
      'not-needed': list,
      'skip-rule': list,
      'local-remotes': { type: 'boolean', default: false },
    },
  });
  if ((v.mode !== 'dry' && v.mode !== 'run') || !v.home || !v.saved || !v.library.length) {
    process.stderr.write('usage: folders.ts --mode dry|run --home <dir> --saved <dir> --library <dir>...\n');
    process.exitCode = 64;
    return;
  }
  const remotes = new Remotes(v['local-remotes']);
  const evidence = new Evidence({ lists: v.list, repos: v.repo, saved: v.saved, remotes });
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/gu, '');
  const o: Opts = {
    run: v.mode === 'run',
    home: v.home,
    libraries: [...v.library, v.saved],
    repos: v.repo,
    usedIn: v['used-in'],
    missing: v.missing,
    notNeeded: v['not-needed'],
    maxSave: Number(v['max-save-mb']) * 1e6,
    budget: Number(v['max-total-mb']) * 1e6,
    evidence,
    remotes,
    hashes: new Hashes(),
    save: new SaveRun(`${v.saved}/purge-folders-${stamp}`),
  };
  const only = v.only === undefined ? undefined : new Set(readFileSync(v.only, 'utf8').split('\n').filter(Boolean));
  const all = folders(v.home, [...extra(v.folder), ...RULES]).filter(
    (f) => (!only || only.has(f.path)) && !v['skip-rule'].includes(f.rule?.id ?? '-'),
  );
  const wanted = new Set<string>();
  const first = new Map<string, Found | string>();
  for (const f of all.filter((x) => x.rule && lstatSync(x.path).isDirectory())) {
    try {
      const found = find(f, o);
      first.set(f.path, found);
      if (typeof found !== 'string') for (const x of found.files) wanted.add(x.c.sha256);
    } catch {
      /* judged again below, where the reason is printed */
    }
  }
  await evidence.load(wanted);
  const sum = new Map<string, number>();
  for (const f of all) {
    const size = kb(f.path);
    const [verdict, why] = f.rule
      ? one(f, o, first.get(f.path))
      : ['NORULE', 'no rule names it, so it is never deleted'];
    say(`${verdict} ${size}K ${f.rule?.id ?? '-'} ${f.path} ${why}`);
    sum.set(verdict, (sum.get(verdict) ?? 0) + size);
  }
  for (const [k, n] of sum) say(`SUM ${k} ${(n / 1048576).toFixed(1)} GB`);
}

await main();
