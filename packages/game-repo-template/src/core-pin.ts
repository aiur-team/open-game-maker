import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import {
  coreVersion,
  DEFAULT_SCOPE,
  integrityOf,
  isCorePackageName,
  loadWorkspace,
  packTarball,
  registryProfile,
  releaseOrder,
  runCommand,
  shortCoreSha,
  stagePackage,
  type RunCommand,
} from '@ogm/core-release';

import { cleanBuild } from './clean-build.js';
import { INSTANCE_PIN } from './instance-pin-record.js';

const ROOTS = ['@gm/sdk', '@ogm/contracts'];
const KIT = 'packages/gm-verify/src/shims/conformance.ts';
// The #2694 conformance kit imports nothing, so its one source file is the package; it moves with the core pin.
const KIT_PACKAGE = 'ogm-shim-kit';
const UPSTREAM = 'packages/game-repo-template/templates/standalone/upstream/engine.ts';
const SECTIONS = ['dependencies', 'devDependencies'] as const;

type Dependencies = Record<string, string>;
export type PinnedManifest = Record<string, unknown> & {
  dependencies?: Dependencies;
  devDependencies?: Dependencies;
  pnpm?: { overrides?: Dependencies };
};

/** A standalone game's exact core pin: the vendored tarballs, the manifest naming them and the lock hashing them. */
export type CorePinBundle = {
  sha: string;
  manifest: PinnedManifest;
  lock: string;
  files: { path: string; content: string | Uint8Array }[];
  // The CC0 fixture engine at the same commit.
  upstream: { path: string; content: string };
};

async function must(run: RunCommand, file: string, args: string[], cwd: string): Promise<string> {
  const result = await run(file, args, { cwd, env: {} });
  if (result.code !== 0) throw new Error(`${file} ${args[0]} failed (exit ${result.code}): ${result.stderr.trim()}`);
  return result.stdout;
}

function pinManifest(manifest: PinnedManifest, specifiers: Map<string, string>, kit: string): PinnedManifest {
  const next = structuredClone(manifest);
  next.devDependencies = { ...next.devDependencies, [KIT_PACKAGE]: kit };
  for (const section of SECTIONS) {
    for (const name of Object.keys(next[section] ?? {})) {
      if (specifiers.has(name)) next[section]![name] = specifiers.get(name)!;
    }
  }
  for (const name of ROOTS) {
    if (!next.devDependencies?.[name]) next.dependencies = { ...next.dependencies, [name]: specifiers.get(name)! };
  }
  // The tarballs name each other by version; the overrides resolve those to the vendored bytes.
  next.pnpm = { ...next.pnpm, overrides: { ...next.pnpm?.overrides, ...Object.fromEntries(specifiers) } };
  return next;
}

/**
 * Packs the core closure of a built core checkout at `HEAD` and resolves the game's lockfile against it. Pass the
 * game's current manifest and lock to move an existing game to this commit.
 */
export async function assembleCorePin(input: {
  coreRoot: string;
  manifest: PinnedManifest;
  lock?: string;
  /** The game's vendored instance packages. They stay as they are; the lockfile needs their bytes. */
  instance?: readonly { path: string; content: Uint8Array }[];
  run?: RunCommand;
}): Promise<CorePinBundle> {
  const { coreRoot, run = runCommand } = input;
  const sha = (await must(run, 'git', ['rev-parse', 'HEAD'], coreRoot)).trim();
  const folder = `vendor/core/${shortCoreSha(sha)}`;
  const declared = SECTIONS.flatMap((section) =>
    Object.entries(input.manifest[section] ?? {}).flatMap(([name, value]) =>
      value.startsWith(`file:${INSTANCE_PIN.folder}/`) ? [] : [name],
    ),
  );
  const workspace = await loadWorkspace(coreRoot, run);
  const order = releaseOrder(workspace, [...ROOTS, ...declared.filter(isCorePackageName)]);
  // These paths are vendored under `sha`'s name, so none of them may differ from the commit.
  const sources = [...order.map((pkg) => pkg.dir), 'third_party', KIT, UPSTREAM];
  const dirty = await must(run, 'git', ['status', '--porcelain', '--', ...sources], coreRoot);
  if (dirty.trim() !== '') throw new Error(`the core checkout has local changes:\n${dirty}`);
  // Stale `dist/` output would be vendored under this commit's name.
  const filters = order.flatMap((pkg) => ['--filter', pkg.name]);
  await cleanBuild(order, () => must(run, 'pnpm', [...filters, 'run', 'build'], coreRoot));
  const names = new Map(order.map((pkg) => [pkg.name, pkg.name]));
  const versions = new Map(order.map((pkg) => [pkg.name, coreVersion(pkg.version, sha)]));
  const work = await mkdtemp(join(tmpdir(), 'ogm-core-pin-'));
  try {
    const files: CorePinBundle['files'] = [];
    const specifiers = new Map<string, string>();
    const packages: Record<string, unknown> = {};
    for (const pkg of [...order].sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const staged = await stagePackage({
        pkg,
        profile: registryProfile({ scope: DEFAULT_SCOPE }),
        names,
        versions,
        stagingRoot: join(work, 'stage'),
      });
      const tarball = await packTarball({ dir: staged.dir, outDir: join(work, 'pack', staged.version), run });
      const bytes = await readFile(tarball);
      // The tarball is committed to the game repository. A leftover `dist/` file can still name this checkout.
      if (gunzipSync(bytes).includes(resolve(coreRoot))) {
        throw new Error(`${pkg.name} names the core checkout; remove its dist/ and pin again`);
      }
      const file = `${folder}/${basename(tarball)}`;
      files.push({ path: file, content: bytes });
      specifiers.set(pkg.name, `file:${file}`);
      packages[pkg.name] = { bytes: bytes.length, file, integrity: integrityOf(bytes), version: staged.version };
    }
    const kit = join(work, 'kit');
    await mkdir(kit);
    await writeFile(join(kit, 'conformance.ts'), await readFile(join(coreRoot, KIT), 'utf8'));
    const version = coreVersion('0.0.0', sha);
    await writeFile(
      join(kit, 'package.json'),
      JSON.stringify({ name: KIT_PACKAGE, version, type: 'module', exports: './conformance.ts' }),
    );
    const archive = await packTarball({ dir: kit, outDir: join(work, 'pack', KIT_PACKAGE), run });
    const kitFile = `${folder}/${basename(archive)}`;
    files.push({ path: kitFile, content: await readFile(archive) });
    const inventory = `${JSON.stringify({ v: 1, core: { sha, packages } }, null, 2)}\n`;
    files.push({ path: `${folder}/core.json`, content: inventory }, { path: 'vendor/core.json', content: inventory });

    const manifest = pinManifest(input.manifest, specifiers, `file:${kitFile}`);
    const project = join(work, 'project');
    for (const file of [...files, ...(input.instance ?? [])]) {
      await mkdir(dirname(join(project, file.path)), { recursive: true });
      await writeFile(join(project, file.path), file.content);
    }
    await writeFile(join(project, 'package.json'), JSON.stringify(manifest));
    if (input.lock !== undefined) await writeFile(join(project, 'pnpm-lock.yaml'), input.lock);
    await must(
      run,
      'pnpm',
      ['install', '--lockfile-only', '--ignore-workspace', '--ignore-scripts', '--ignore-pnpmfile'],
      project,
    );
    return {
      sha,
      manifest,
      lock: await readFile(join(project, 'pnpm-lock.yaml'), 'utf8'),
      files,
      upstream: { path: UPSTREAM, content: await readFile(join(coreRoot, UPSTREAM), 'utf8') },
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
