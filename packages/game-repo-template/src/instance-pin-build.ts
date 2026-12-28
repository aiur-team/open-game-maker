import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import {
  coreIdentifier,
  DEFAULT_SCOPE,
  integrityOf,
  isInstancePackageName,
  loadWorkspace,
  packTarball,
  registryProfile,
  runCommand,
  shortCoreSha,
  stagePackage,
  type Manifest,
  type RunCommand,
} from '@ogm/core-release';

import { hostPinRecord, type BuiltHostPin } from './host-pin-record.js';
import { INSTANCE_PIN, type InstancePinPackage } from './instance-pin-record.js';

const MAIN = 'refs/ogm/instance-main';
/** What a compiled package holds. Everything else could be a pack's own bytes, which belong in no repository. */
const CODE_FILE = /(?:\.(?:js|d\.ts|js\.map|d\.ts\.map|json|css|md)|^LICENSE)$/u;
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

export type BuiltInstancePackage = InstancePinPackage & {
  tarball: Uint8Array;
  /** Packages the game itself has to declare. */
  peers: Record<string, string>;
};
export type BuiltInstance = { sha: string; packages: Map<string, BuiltInstancePackage> };
export type PinnedFile = { path: string; content: string | Uint8Array };

/** The instance's main offers no such package; the caller may know another source for it. */
export class NoInstancePackage extends Error {
  override name = 'NoInstancePackage';
}

export type InstanceBuild = {
  /** Clone address of the instance's repository. The host names it, never a game. */
  repository: string;
  /** A commit on its main; without one, main itself. */
  sha?: string;
  /** Without names, every package the repository offers. */
  packages?: readonly string[];
  /** An empty private directory for the clone. */
  scratch: string;
  run?: RunCommand;
};

/** A game installs an archive without the instance repository, so nothing in it may lead back there. */
function assertInstallable(name: string, { dependencies, optionalDependencies, peerDependencies }: Manifest): void {
  for (const [dependency, version] of Object.entries({ ...dependencies, ...optionalDependencies }))
    if (!EXACT.test(version) || dependency.startsWith('@gm/') || dependency.startsWith('@ogm/'))
      throw new Error(`${name} depends on ${dependency}@${version}; use an exact npm version, or a peer dependency`);
  for (const [peer, range] of Object.entries(peerDependencies ?? {}))
    if (/[:/]/u.test(range)) throw new Error(`${name} has the peer ${peer}@${range}; use a version range`);
}

async function packedContent(name: string, dir: string, id: string, checkout: string): Promise<string> {
  const hash = createHash('sha256');
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
  for (const file of files.sort()) {
    const path = file.slice(dir.length + 1);
    const content = await readFile(file);
    if (!CODE_FILE.test(basename(path)) || content.includes(0))
      throw new Error(`${name} would pack ${path}, which is not code; pack files stay on the host`);
    if (content.includes(checkout)) throw new Error(`${name} names the build folder in ${path}`);
    /* Words about the package are no reason to test a game again. */
    if (path.endsWith('.md')) continue;
    const text = content.toString('utf8');
    hash.update(`${path}\0${path === 'package.json' ? text.replace(id, '') : text}\0`);
  }
  return hash.digest('hex');
}

/**
 * Builds the instance's shared packages from its own main in a clone of its own, and packs each one. No byte of a game
 * is read here, so a game cannot influence the record it is checked against.
 */
export async function buildInstance(input: InstanceBuild): Promise<BuiltInstance> {
  const { repository, scratch, run = runCommand } = input;
  if (input.sha !== undefined && !/^[0-9a-f]{40}$/u.test(input.sha))
    throw new Error('an instance pin names a full lowercase commit id');
  const checkout = join(scratch, 'instance');
  // Replacement refs could make another commit answer to this id.
  const env = { CI: 'true', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0' };
  const must = async (file: string, args: string[], cwd = checkout) => {
    const result = await run(file, args, { cwd, env });
    if (result.code === 0) return result.stdout.trim();
    const detail = `${result.stdout}\n${result.stderr}`.trim().split('\n').slice(-5).join('\n');
    throw new Error(`${file} ${args[0]} failed (exit ${result.code}): ${detail}`);
  };
  await must('git', ['clone', '--quiet', '--no-checkout', '--no-tags', '--', repository, checkout], scratch);
  await must('git', ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/main:${MAIN}`]);
  const sha = input.sha ?? (await must('git', ['rev-parse', MAIN]));
  const short = shortCoreSha(sha);
  if ((await run('git', ['merge-base', '--is-ancestor', sha, MAIN], { cwd: checkout, env })).code !== 0)
    throw new Error(`instance ${short} is not on the main of its repository`);
  await must('git', ['-c', 'core.hooksPath=/dev/null', 'checkout', '--quiet', '--detach', sha]);
  await must('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts']);

  const workspace = await loadWorkspace(checkout, run);
  const offered = [...workspace.packages.keys()].filter(isInstancePackageName);
  const names = [...new Set(input.packages ?? offered)].sort();
  if (names.length === 0) throw new Error(`instance ${short} offers no package`);
  const id = `instance.${coreIdentifier(sha)}`;
  const packages: BuiltInstance['packages'] = new Map();
  for (const name of names) {
    const pkg = workspace.packages.get(name);
    if (!pkg || !isInstancePackageName(name))
      throw new NoInstancePackage(`${name} is not a package of instance ${short}`);
    assertInstallable(name, pkg.manifest);
    await must('pnpm', ['--filter', name, 'run', 'build']);
    const staged = await stagePackage({
      pkg,
      profile: registryProfile({ scope: DEFAULT_SCOPE }),
      names: new Map([[name, name]]),
      versions: new Map([[name, `${pkg.version.split(/[-+]/u)[0]}-${id}`]]),
      stagingRoot: join(scratch, 'stage'),
    });
    const content = await packedContent(name, staged.dir, id, checkout);
    const packed = await packTarball({ dir: staged.dir, outDir: join(scratch, 'pack', basename(staged.dir)), run });
    const tarball = await readFile(packed);
    const file = `${INSTANCE_PIN.folder}/${short}/${name.slice(1).replace('/', '-')}.tgz`;
    const peers = { ...pkg.manifest.peerDependencies };
    const facts = { version: staged.version, file, integrity: integrityOf(tarball), bytes: tarball.length, content };
    packages.set(name, { ...facts, tarball, peers });
  }
  return { sha, packages };
}

/** The exact files a game vendors for some of the built packages. */
export function instancePinFiles({ sha, packages }: BuiltInstance, names: readonly string[]): PinnedFile[] {
  const chosen = [...new Set(names)].sort().map((name) => {
    const built = packages.get(name);
    if (!built) throw new Error(`${name} was not built from instance ${shortCoreSha(sha)}`);
    return [name, built] as const;
  });
  const entries = chosen.map(([name, { version, file, integrity, bytes, content }]) => [
    name,
    { version, file, integrity, bytes, content } satisfies InstancePinPackage,
  ]);
  const pin = { v: 1, instance: { sha, packages: Object.fromEntries(entries) as Record<string, InstancePinPackage> } };
  return [
    { path: INSTANCE_PIN.path, content: `${JSON.stringify(pin, null, 2)}\n` },
    ...chosen.map(([, { file, tarball }]) => ({ path: file, content: tarball })),
  ];
}

export const instancePinRecord = (built: BuiltInstance, names: readonly string[]): BuiltHostPin =>
  hostPinRecord(INSTANCE_PIN, built.sha, instancePinFiles(built, names));
