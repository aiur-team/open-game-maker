import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkLocalBoundary } from '@ogm/commit/local-boundary';
import { renderMovedGame } from '@ogm/game-repo-template';
import { pinDirectory } from '@ogm/game-repo-template/host-pin-record';
import { INSTANCE_PIN } from '@ogm/game-repo-template/instance-pin-record';
import { CommandError, UsageError } from '../command.js';
import { RepoMoveSchema } from '@ogm/game-repo-template/release-commit-map';
import { buildNewLayout, buildOldLayout, pinCore, pinnedCore } from './build.js';
import { compareBuilds, type BuildComparison } from './compare.js';
import { historyFindings, outsideReferences, treeFiles, type Finding } from './findings.js';
import { splitGit, type SplitGit } from './git.js';
import { rewriteHistory } from './history.js';
import { cloneSource, createRepository, releaseCommitMap, type SplitSource } from './source.js';

export type SplitOptions = {
  slug: string;
  gameId: string;
  /** Commit of the game's current release, when the API was asked. */
  publishedSha: string | null;
  /** A listed game of a private instance may use library art its rights keep from the public. */
  privateInstance: boolean;
  source: string;
  newRepo: string;
  core: string;
  out: string;
  assetsRoot: string | null;
  blocklistFile: string;
  build: boolean;
  apply: boolean;
  env: NodeJS.ProcessEnv;
  say: (line: string) => void;
};

export type SplitReport = {
  slug: string;
  oldRepo: string;
  newRepo: string;
  oldMain: string;
  newMain: string;
  core: string;
  /** Files and bytes by top-level path of the new repository, without the vendored core. */
  paths: { path: string; files: number; bytes: number }[];
  historyBytes: number;
  commits: { read: number; written: number };
  releases: { tags: number; mapped: number; unmapped: string[]; published: 'mapped' | 'missing' | 'unknown' };
  added: string[];
  dropped: { files: number; bytes: number };
  outside: Finding[];
  oldPaths: Finding[];
  pulls: { number: number; title: string }[];
  secrets: Finding[];
  packFiles: Finding[] | null;
  gate: { code: string; detail: string; paths: number }[] | null;
  build: (BuildComparison & { stray: string[] }) | null;
};

function openPulls(repo: string, slug: string, env: NodeJS.ProcessEnv) {
  const args = ['pr', 'list', '--repo', repo, '--state', 'open', '--limit', '500', '--json', 'number,title,files'];
  const text = execFileSync('gh', args, { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const pulls = JSON.parse(text) as { number: number; title: string; files: { path: string }[] }[];
  const own = [`games/${slug}/`, `docs/${slug}/`];
  return pulls
    .filter(({ files }) => files.some(({ path }) => own.some((folder) => path.startsWith(folder))))
    .map(({ number, title }) => ({ number, title }));
}

/** Writes the standalone files as one commit. Its bot committer keeps it out of the game's release notes. */
export async function setUp(source: SplitSource, git: SplitGit, options: SplitOptions, work: string) {
  const { slug, core, env } = options;
  const game = join(work, 'repo');
  const reader = (from: SplitGit, tree: string) => (path: string) =>
    from.ok(['cat-file', '-e', `${tree}:${path}`])
      ? from.bytes(['show', `${tree}:${path}`]).toString('utf8')
      : undefined;
  const read = reader(git, 'HEAD');
  const shared = reader(source.git, source.main);
  const pin = pinnedCore(read('package.json')!);
  const code = ['*.ts', '*.tsx', '*.js', '*.mjs', '*.cjs'];
  const files = renderMovedGame({
    slug,
    repo: options.newRepo,
    read,
    uses: (name) => git.ok(['grep', '--quiet', '--fixed-strings', name, 'HEAD', '--', ...code]),
    shared: {
      manifest: shared('package.json') ?? '{}',
      lock: shared('pnpm-lock.yaml') ?? '',
      tsconfig: shared('tsconfig.base.json'),
    },
  });
  for (const { path, content, mode } of files) {
    mkdirSync(dirname(join(game, path)), { recursive: true });
    writeFileSync(join(game, path), content);
    if (mode === '100755') chmodSync(join(game, path), 0o755);
  }
  if (options.build) {
    options.say(`building core ${pin.short} to pin it`);
    const manifest = String(files.find(({ path }) => path === 'package.json')!.content);
    const packages = pin.packages.filter((name) => manifest.includes(`"${name}"`));
    const [records, scratch] = [join(work, 'core-pins'), join(work, 'core')];
    await pinCore({ game, core, short: pin.short, packages, work: scratch, records, env });
  }
  git.bytes(['add', '--all']);
  const bot = [
    '-c',
    'user.name=open-game-maker[bot]',
    '-c',
    'user.email=open-game-maker[bot]@users.noreply.github.com',
  ];
  const message = `Set up ${slug} as its own repository\n\nFrom ${source.repo} games/${slug} at ${source.main}.`;
  git.bytes([...bot, '-c', 'core.hooksPath=/dev/null', 'commit', '--quiet', '--no-gpg-sign', '-m', message]);
  return pin.short;
}

/** What the release gate says about the new repository; many files with one problem become one line. */
async function gateFindings(options: SplitOptions, game: string, records: string) {
  const { verdict, blocklistUnavailable, libraryUnavailable } = await checkLocalBoundary({
    checkout: game,
    ref: 'HEAD',
    gamePath: '',
    visibility: 'private',
    blocklistFile: options.blocklistFile,
    profileNames: [],
    gitSettings: { path: options.env.PATH, home: options.env.HOME },
    assetsRoot: options.assetsRoot,
    corePins: records,
    /* The host recorded these when the game took the packages; a split changes none of them. */
    ...(options.env.HOME ? { instancePins: pinDirectory(INSTANCE_PIN, options.env.HOME) } : {}),
    privateInstance: options.privateInstance,
  });
  const grouped = new Map<string, { code: string; detail: string; paths: number }>();
  for (const { code, detail } of verdict.reasons) {
    const key = `${code}\0${detail}`;
    const entry = grouped.get(key) ?? { code, detail, paths: 0 };
    grouped.set(key, { ...entry, paths: entry.paths + 1 });
  }
  const missing = { 'the blocklist': blocklistUnavailable, 'the asset library': libraryUnavailable };
  const skipped = Object.entries(missing).flatMap(([what, unavailable]) =>
    unavailable ? [{ code: 'not checked', detail: `${what} is not available on this host`, paths: 0 }] : [],
  );
  return [...skipped, ...grouped.values()];
}

function sizes(git: SplitGit) {
  const paths = new Map<string, { path: string; files: number; bytes: number }>();
  for (const { path, size } of treeFiles(git, 'HEAD')) {
    if (path.startsWith('vendor/core')) continue;
    const top = path.split('/')[0]!;
    const entry = paths.get(top) ?? { path: top, files: 0, bytes: 0 };
    paths.set(top, { ...entry, files: entry.files + 1, bytes: entry.bytes + size });
  }
  return [...paths.values()].sort((a, b) => b.bytes - a.bytes);
}

function releaseReport(source: SplitSource, commits: Record<string, string>, publishedSha: string | null) {
  const unmapped = [...source.releases].filter(([, sha]) => !commits[sha]).map(([tag]) => tag);
  const published = !publishedSha ? 'unknown' : commits[publishedSha] ? 'mapped' : 'missing';
  return { tags: source.releases.size, mapped: source.releases.size - unmapped.length, unmapped, published } as const;
}

async function splitInto(work: string, options: SplitOptions): Promise<SplitReport> {
  const { slug, env, say } = options;
  say('cloning the shared repository');
  const source = cloneSource(options.source, slug, join(work, 'source.git'), env);
  if (source.repo === options.newRepo.toLowerCase())
    throw new UsageError('--repo is the shared repository', 'pass --repo');
  say(`rewriting the history of ${slug}`);
  const history = rewriteHistory(source.git, slug, [source.main, ...source.releases.values()]);
  const game = join(work, 'repo');
  const git = createRepository(source, history.commits, game, env);
  const commits = releaseCommitMap(source, history.commits);
  const releases = releaseReport(source, commits, options.publishedSha);
  if (options.apply && releases.published === 'missing')
    throw new CommandError(`the current release was made from ${options.publishedSha}, which is not on main or tagged`);

  say('looking for outside references, secrets and pack files');
  const before = treeFiles(git, 'HEAD');
  const old = [`games/${slug}`, `docs/${slug}`].flatMap((folder) =>
    source.git.ok(['cat-file', '-e', `${source.main}:${folder}`])
      ? treeFiles(source.git, `${source.main}:${folder}`)
      : [],
  );
  const total = (files: { size: number }[]) => files.reduce((sum, { size }) => sum + size, 0);
  const found = await historyFindings(git, options.assetsRoot);
  const historyBytes = Number(git.text(['rev-list', '--objects', '--all', '--disk-usage']));

  const core = await setUp(source, git, options, work);
  const setup = git.text(['rev-parse', 'HEAD']);
  const map = RepoMoveSchema.parse({ oldRepo: source.repo, newRepo: options.newRepo, commits, setup });
  mkdirSync(join(work, 'repo-moves'));
  writeFileSync(join(work, 'repo-moves', `${options.gameId}.json`), `${JSON.stringify(map, null, 2)}\n`);
  const references = outsideReferences(git, 'HEAD', slug);
  const names = new Set(before.map(({ path }) => path));
  const report: SplitReport = {
    ...{ slug, oldRepo: source.repo, newRepo: options.newRepo, oldMain: source.main, core },
    newMain: git.text(['rev-parse', 'HEAD']),
    paths: sizes(git),
    historyBytes,
    commits: { read: history.read, written: history.written },
    releases,
    added: treeFiles(git, 'HEAD').flatMap(({ path }) => (names.has(path) || path.startsWith('vendor/') ? [] : [path])),
    dropped: { files: old.length - before.length, bytes: total(old) - total(before) },
    ...references,
    pulls: openPulls(source.repo, slug, env),
    ...found,
    gate: null,
    build: null,
  };
  if (!options.build) return report;
  report.gate = await gateFindings(options, game, join(work, 'core-pins'));
  say('building the old layout');
  const oldDist = buildOldLayout(source, slug, join(work, 'old'), env);
  say('building the new layout');
  const { dist, stray } = buildNewLayout(git, game, env);
  report.build = { ...compareBuilds(oldDist, dist), stray };
  return report;
}

/**
 * Prepares a game's own repository beside, never in, an existing checkout. A dry run keeps only the report; `apply`
 * also keeps the repository and the release commit map as local files. Nothing is pushed or registered.
 */
export async function splitGame(options: SplitOptions): Promise<{ report: SplitReport; directory: string | null }> {
  const kept = join(options.out, options.slug);
  if (options.apply && !options.build) throw new UsageError('--apply needs the build comparison', 'drop --skip-build');
  if (options.apply && existsSync(kept)) throw new UsageError(`${kept} exists`, 'move it away or pass another --out');
  mkdirSync(options.out, { recursive: true });
  const work = mkdtempSync(join(options.out, `.${options.slug}-`));
  try {
    const report = await splitInto(work, options);
    if (!options.apply) return { report, directory: null };
    splitGit(join(work, 'repo'), options.env).bytes(['clean', '--quiet', '-xdff']);
    mkdirSync(kept);
    for (const name of ['repo', 'repo-moves']) renameSync(join(work, name), join(kept, name));
    return { report, directory: kept };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
