import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { deterministicArchive, type ArchiveEntry } from './deterministic-tar.js';
import { ReleaseError, releaseOrder, type Manifest, type Workspace, type WorkspacePackage } from './graph.js';
import type { RegistryProfile } from './profile.js';
import { integrityOf, type ReleaseEntry } from './publish.js';
import type { RunCommand } from './run.js';
import { packTarball, stagePackage } from './stage.js';
import { coreVersion, shortCoreSha } from './version.js';

/** The command line tool. It is released as one package, so installing it needs none of its workspace packages. */
export const GM_CLI = '@ogm/gm-cli';
/** What a game made with it depends on. */
const GAME_ROOTS = ['@gm/sdk', '@ogm/contracts'];
/** Read by `gm` at run time, at the same place relative to `packages/gm-cli` as in a checkout. */
const SHARED = ['skills', 'templates', 'preferences', 'LICENSE', 'NOTICE'];
/** `.command-index.json` holds inode numbers of the machine that built it; without it `gm` scans its commands. */
const BUILD_ONLY = /\.(?:map|d\.ts|tsbuildinfo)$|\/\.command-index\.json$/u;
/** Tracked files of a package that only its own development needs. */
const DEVELOPMENT = /^(?:src|test|scripts|package\.json$|tsconfig[^/]*$|[^/]+\.config\.ts$)/u;

type GmPackageInput = {
  readonly workspace: Workspace;
  readonly profile: RegistryProfile;
  readonly coreSha: string;
  readonly outDir: string;
  readonly run: RunCommand;
  readonly repository?: string;
};

const json = (value: unknown) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

/** Tracked regular files under `paths`, relative to `cwd`: no link and nothing that only lies in the checkout. */
async function trackedFiles(run: RunCommand, cwd: string, paths: readonly string[]): Promise<string[]> {
  const result = await run('git', ['ls-files', '-s', '-z', '--', ...paths], { cwd, env: {} });
  if (result.code !== 0) throw new ReleaseError(`git ls-files failed in ${cwd}: ${result.stderr.trim()}`);
  return result.stdout
    .split('\0')
    .filter((line) => line.startsWith('100'))
    .map((line) => line.slice(line.indexOf('\t') + 1));
}

async function read(dir: string, paths: readonly string[], to: string): Promise<ArchiveEntry[]> {
  return Promise.all(paths.map(async (path) => ({ path: `${to}${path}`, data: await readFile(join(dir, path)) })));
}

/** A package's build and the data files beside it. */
async function packageFiles(pkg: WorkspacePackage, to: string, run: RunCommand): Promise<ArchiveEntry[]> {
  const dist = await readdir(join(pkg.dir, 'dist'), { recursive: true }).catch(() => []);
  if (dist.length === 0) throw new ReleaseError(`${pkg.name}: dist is missing — run the workspace build first`);
  const built: string[] = [];
  for (const path of dist.map((path) => `dist/${path.replaceAll('\\', '/')}`))
    if (!BUILD_ONLY.test(path) && (await stat(join(pkg.dir, path))).isFile()) built.push(path);
  const data = (await trackedFiles(run, pkg.dir, ['.'])).filter((path) => !DEVELOPMENT.test(path));
  return read(pkg.dir, [...built, ...data], to);
}

function thirdParty(packages: readonly WorkspacePackage[]): Record<string, string> {
  const found = new Map<string, { version: string; by: string }>();
  for (const { name: by, manifest } of packages)
    for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
      if (version.startsWith('workspace:')) continue;
      const other = found.get(name);
      if (other && other.version !== version)
        throw new ReleaseError(
          `${name}: ${other.by} needs ${other.version} and ${by} needs ${version}; use one version`,
        );
      found.set(name, { version, by });
    }
  return Object.fromEntries([...found].map(([name, { version }]) => [name, version]));
}

/** The packages a game vendors, under the names, versions and paths `assembleCorePin` gives a game of the studio. */
async function gamePackages(input: GmPackageInput): Promise<ArchiveEntry[]> {
  const { workspace, profile, coreSha, run } = input;
  const order = releaseOrder(workspace, GAME_ROOTS);
  const names = new Map(order.map((pkg) => [pkg.name, pkg.name]));
  const versions = new Map(order.map((pkg) => [pkg.name, coreVersion(pkg.version, coreSha)]));
  const work = await mkdtemp(join(tmpdir(), 'gm-package-'));
  try {
    const entries: ArchiveEntry[] = [];
    const packages: Record<string, unknown> = {};
    for (const pkg of [...order].sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const staged = await stagePackage({ pkg, profile, names, versions, stagingRoot: join(work, 'stage') });
      const tarball = await packTarball({ dir: staged.dir, outDir: join(work, 'pack'), run });
      const data = await readFile(tarball);
      const file = basename(tarball);
      entries.push({ path: `core/${file}`, data });
      packages[pkg.name] = {
        bytes: data.length,
        file: `vendor/core/${shortCoreSha(coreSha)}/${file}`,
        integrity: integrityOf(data),
        version: staged.version,
      };
    }
    return [...entries, { path: 'core/core.json', data: json({ v: 1, core: { sha: coreSha, packages } }) }];
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * `gm` as one installable package. Its files keep their places from the checkout, so `gm` finds its skills, templates
 * and preferences the same way in both; the workspace packages it imports are bundled dependencies, and the packages a
 * game installs lie in `core/`. The same file goes to npm and to a GitHub release.
 */
export async function packGm(input: GmPackageInput): Promise<ReleaseEntry> {
  const { workspace, profile, coreSha, outDir, run, repository } = input;
  const order = releaseOrder(workspace, [GM_CLI]);
  const cli = order.at(-1)!;
  const bundled = order.slice(0, -1);
  const version = coreVersion(cli.version, coreSha);
  const internal = bundled.map((pkg) => pkg.name).sort();
  const dependencies = Object.fromEntries(
    Object.entries({
      ...thirdParty(order),
      ...Object.fromEntries(bundled.map((pkg) => [pkg.name, coreVersion(pkg.version, coreSha)])),
    }).sort(([a], [b]) => (a < b ? -1 : 1)),
  );
  const { type, bin, exports } = cli.manifest;
  const commands = Object.entries((bin ?? {}) as Record<string, string>);
  const name = `${profile.scope}/gm`;
  const manifest = {
    name,
    version,
    description:
      'Open Game Maker: make, check and run web games from the command line, with the skills for your agent.',
    license: 'Apache-2.0',
    type,
    bin: Object.fromEntries(commands.map(([command, path]) => [command, `packages/gm-cli/${path}`])),
    engines: { node: '>=24' },
    ...(repository ? { repository: { type: 'git', url: `git+${repository.replace(/\.git$/u, '')}.git` } } : {}),
    publishConfig: { registry: profile.registry, access: profile.access, tag: profile.tag },
    dependencies,
    bundleDependencies: internal,
  };

  const entries: ArchiveEntry[] = [
    { path: 'package.json', data: json(manifest) },
    { path: 'packages/gm-cli/package.json', data: json({ name: cli.name, version, private: true, type, exports }) },
    ...(await packageFiles(cli, 'packages/gm-cli/', run)),
    ...(await gamePackages(input)),
  ];
  const shared = await trackedFiles(run, workspace.root, SHARED);
  entries.push(
    ...(await read(
      workspace.root,
      shared.filter((path) => !/^skills\/.*\.test\.ts$/u.test(path)),
      '',
    )),
  );
  for (const pkg of bundled) {
    const to = `node_modules/${pkg.name}/`;
    /* Its dependencies are in the manifest above; declared here too, npm would look for the workspace ones. */
    const own = Object.fromEntries(
      (['name', 'type', 'exports', 'main', 'types'] as const).flatMap((key) =>
        pkg.manifest[key] === undefined ? [] : [[key, pkg.manifest[key]]],
      ),
    ) as Partial<Manifest>;
    entries.push({ path: `${to}package.json`, data: json({ ...own, version: coreVersion(pkg.version, coreSha) }) });
    entries.push(...(await packageFiles(pkg, to, run)));
  }

  const bytes = Buffer.from(
    deterministicArchive(entries.map((entry) => ({ ...entry, path: `package/${entry.path}` }))),
  );
  const tarball = join(outDir, 'gm.tgz');
  await writeFile(tarball, bytes);
  return {
    source: GM_CLI,
    name,
    version,
    files: [...new Set(entries.map((entry) => entry.path.split('/')[0]!))].sort(),
    dependencies,
    tarball,
    bytes: bytes.length,
    integrity: integrityOf(bytes),
  };
}
