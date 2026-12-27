import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';

import type { PinnedManifest } from './core-pin.js';
import { CORE_PIN } from './core-pin-record.js';
import { instancePinFiles, type BuiltInstance } from './instance-pin-build.js';
import { INSTANCE_PIN } from './instance-pin-record.js';
import { assertOwnPath, ownText, resolveLock } from './instance-lock.js';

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
  /** The repository's checkout, and the game's folder in it: games/<slug>, or empty when it owns the repository. */
  checkout: string;
  game: string;
  built: BuiltInstance;
  names: readonly string[];
  /** An empty private folder. */
  work: string;
  env: Readonly<Record<string, string | undefined>>;
}): Promise<void> {
  const { checkout, built, names, work, env } = input;
  const overlay = !input.game && existsSync(join(checkout, 'ogm', 'gm.manifest.json'));
  const game = overlay ? 'ogm' : input.game;
  const lockFolder = overlay ? 'ogm' : '';
  const at = (path: string) => posix.join(game, path);
  const manifest = JSON.parse(await ownText(checkout, at('package.json'))) as PinnedManifest;
  const next = pinInstanceManifest(manifest, built, names);
  const files = instancePinFiles(built, names);
  for (const path of [INSTANCE_PIN.path, INSTANCE_PIN.folder]) await assertOwnPath(checkout, at(path));
  /* Nothing in the checkout changes until the lockfile is known. */
  const lock = await resolveLock({ checkout, lockFolder, game, manifest: next, names, files, work, env });
  await rm(join(checkout, at(INSTANCE_PIN.folder)), { recursive: true, force: true });
  for (const { path, content } of files) {
    await mkdir(dirname(join(checkout, at(path))), { recursive: true });
    await writeFile(join(checkout, at(path)), content);
  }
  await writeFile(join(checkout, at('package.json')), `${JSON.stringify(next, null, 2)}\n`);
  await writeFile(join(checkout, lockFolder, 'pnpm-lock.yaml'), lock);
}
