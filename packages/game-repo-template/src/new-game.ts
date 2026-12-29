import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

import { stringify } from 'yaml';

import { LABELS } from './labels.js';
import { renderMovedGame, type MovedGame } from './moved-game.js';
import {
  parseTemplateRef,
  REQUIRED_CHECKS,
  type StandaloneFile,
  type StandaloneTemplate,
  type TemplateFile,
} from './repo.js';

/** `templates/game-<engine>` of one core commit, and what that commit's workspace gives it from outside. */
export type NewGameTemplate = {
  files: TemplateFile[];
  shared: { manifest: string; tsconfig: string };
};

/** A template with core pinned: everything a new game's own repository is made of, except its name. */
export type NewGameStarter = {
  sha: string;
  template: NewGameTemplate;
  manifest: string;
  lock: string;
  /** `vendor/`, byte for byte as the host recorded it. */
  vendor: { path: string; content: Uint8Array }[];
};

/** The template as one game that moves out of a shared repository. `lock` is that repository's lockfile. */
export function movedTemplate(template: NewGameTemplate, slug: string, repo: string, lock?: string): MovedGame {
  const files = new Map(template.files.map(({ path, content }) => [path, content]));
  const tsconfig = JSON.parse(files.get('tsconfig.json') ?? '{}') as Record<string, unknown>;
  delete tsconfig.references;
  files.set('tsconfig.json', JSON.stringify(tsconfig));
  return {
    slug,
    repo,
    read: (path) => files.get(path),
    uses: () => false,
    shared: { ...template.shared, lock: lock ?? stringify({ importers: { [`games/${slug}`]: {} } }) },
  };
}

/** `game-2d` or `game-3d` as a repository of its own: the template laid out like any standalone game, core pinned. */
export function renderNewGameRepository(
  { template, manifest, lock, vendor }: NewGameStarter,
  { slug, repo }: { slug: string; repo: string },
): StandaloneTemplate {
  const files = new Map<string, StandaloneFile>(template.files.map((file) => [file.path, file]));
  for (const file of renderMovedGame(movedTemplate(template, slug, repo))) files.set(file.path, file);
  const named = `${JSON.stringify({ ...(JSON.parse(manifest) as object), name: slug }, null, 2)}\n`;
  for (const file of [{ path: 'package.json', content: named }, { path: 'pnpm-lock.yaml', content: lock }, ...vendor])
    files.set(file.path, file);
  return {
    files: [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1)),
    labels: LABELS.map((label) => ({ ...label })),
    requiredChecks: [...REQUIRED_CHECKS],
  };
}

/** Beside the host's pin records, which every vendored byte is still checked against. */
export function newGameStarterDirectory(home: string, templateRef: string): string {
  return join(home, '.config', 'ogm', 'new-game-starters', `game-${parseTemplateRef(templateRef)}`);
}

export async function writeNewGameStarter(directory: string, starter: NewGameStarter): Promise<void> {
  const { sha, template, manifest, lock, vendor } = starter;
  const next = `${directory}.${randomUUID()}.new`;
  const old = `${directory}.${randomUUID()}.old`;
  await mkdir(next, { recursive: true, mode: 0o700 });
  try {
    for (const { path, content } of vendor) {
      await mkdir(dirname(join(next, path)), { recursive: true });
      await writeFile(join(next, path), content);
    }
    await writeFile(join(next, 'starter.json'), JSON.stringify({ sha, template, manifest, lock }));
    await rename(directory, old).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rename(next, directory);
  } finally {
    await rm(next, { recursive: true, force: true });
    await rm(old, { recursive: true, force: true });
  }
}

export async function readNewGameStarter(directory: string): Promise<NewGameStarter> {
  let text: string;
  try {
    text = await readFile(join(directory, 'starter.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new Error('no new-game starter on this host; run gm games new-game-starter', { cause: error });
  }
  return { ...(JSON.parse(text) as Omit<NewGameStarter, 'vendor'>), vendor: await vendoredFiles(directory) };
}

/** Every file under `<directory>/vendor`, by its path from `directory`. */
export async function vendoredFiles(directory: string): Promise<NewGameStarter['vendor']> {
  const entries = await readdir(join(directory, 'vendor'), { recursive: true, withFileTypes: true });
  return Promise.all(
    entries
      .filter((entry) => entry.isFile())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        return { path: path.slice(directory.length + 1), content: new Uint8Array(await readFile(path)) };
      }),
  );
}
