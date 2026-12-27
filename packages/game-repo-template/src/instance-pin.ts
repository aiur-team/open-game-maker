import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import type { PinnedManifest } from './core-pin.js';
import { CORE_PIN } from './core-pin-record.js';
import { instancePinFiles, type BuiltInstance } from './instance-pin-build.js';
import { INSTANCE_PIN } from './instance-pin-record.js';

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
type Sections = Partial<Record<(typeof SECTIONS)[number], Record<string, string>>>;

/** Points a game's manifest at the vendored packages. A package it already names stays in its section. */
export function pinInstanceManifest(
  manifest: PinnedManifest,
  built: BuiltInstance,
  names: readonly string[],
): PinnedManifest {
  const next = structuredClone(manifest) as PinnedManifest & Sections;
  const declared = (name: string) => SECTIONS.find((section) => next[section]?.[name] !== undefined);
  for (const name of names) {
    const { file, peers } = built.packages.get(name)!;
    /* A peer the game lacks would come from the public registry, where core's names belong to other people. */
    const missing = Object.keys(peers).find((peer) => !declared(peer));
    if (missing) throw new Error(`${name} needs ${missing} (${peers[missing]}) in the game's own dependencies`);
    const section = declared(name) ?? 'dependencies';
    next[section] = { ...next[section], [name]: `file:${file}` };
    /* An own-repository game overrides core's packages with core's archives; this one no longer comes from core. */
    const overrides = next.pnpm?.overrides;
    if (overrides?.[name]?.startsWith(`file:${CORE_PIN.folder}/`)) delete overrides[name];
  }
  return next;
}

/** Replaces a game's vendored instance packages, its manifest entries and the lockfile that covers them. */
export async function writeInstancePin(input: {
  /** The folder that holds the game's package.json. */
  game: string;
  /** The folder that holds pnpm-lock.yaml: the same one, or the root of a shared repository. */
  lockRoot: string;
  built: BuiltInstance;
  names: readonly string[];
  /** All pnpm gets: the game's own .npmrc can send any variable it is given to a registry it names. */
  env: Record<string, string>;
}): Promise<void> {
  const { game, lockRoot, built, names, env } = input;
  const manifestFile = join(game, 'package.json');
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as PinnedManifest;
  const next = pinInstanceManifest(manifest, built, names);
  await rm(join(game, INSTANCE_PIN.folder), { recursive: true, force: true });
  for (const { path, content } of instancePinFiles(built, names)) {
    await mkdir(dirname(join(game, path)), { recursive: true });
    await writeFile(join(game, path), content);
  }
  await writeFile(manifestFile, `${JSON.stringify(next, null, 2)}\n`);
  const args = ['install', '--lockfile-only', '--ignore-scripts', '--ignore-pnpmfile', '--prefer-offline'];
  if (game === lockRoot) args.push('--ignore-workspace');
  await promisify(execFile)('pnpm', args, { cwd: lockRoot, env: { ...env, CI: 'true' } }).catch(
    (error: Error & { stdout?: string }) => {
      throw new Error(`pnpm could not lock the instance packages: ${(error.stdout || error.message).slice(-800)}`);
    },
  );
}
