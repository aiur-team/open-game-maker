import { existsSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';

import { instanceSkillNames, SkillLayerError } from '@ogm/game-repo-template/instance-skills';

import { UsageError } from '../command.js';
import type { SkillsLock } from './lock.js';
import { fileSha256 } from './managed-tree.js';

/** A file to install. `source` is null for an installed file of the instance's while its repository is not at hand. */
export type SourceFile = { path: string; source: string | null; sha256: string };
export type DiscoverySkill = { name: string; target: string };

export function slash(path: string): string {
  return path.split(sep).join('/');
}

export function walkFiles(root: string, prefix = ''): string[] {
  const dir = join(root, prefix);
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = slash(join(prefix, entry.name));
    if (entry.isDirectory()) files.push(...walkFiles(root, path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function isRuntimeSkillFile(path: string): boolean {
  const parts = path.split('/');
  const name = parts.at(-1) ?? '';
  return (
    !parts.includes('dist') &&
    name !== 'package.json' &&
    !name.startsWith('tsconfig') &&
    !name.endsWith('.test.ts') &&
    name !== 'test-support.ts'
  );
}

/** The names core's pack takes: its skill folders and the skills vendored in it. */
export function coreSkillNames(packDir: string): Set<string> {
  const folders = readdirSync(packDir, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  const vendored = walkFiles(packDir, 'vendor').filter((path) => path.endsWith('/SKILL.md'));
  return new Set([...folders.map(({ name }) => name), ...vendored.map((path) => path.split('/').at(-2)!)]);
}

/** As the shared code reports them, with the way out a command prints. */
export function sharedSkillNames(directory: string, core: ReadonlySet<string>): string[] {
  try {
    return instanceSkillNames(directory, core);
  } catch (error) {
    if (error instanceof SkillLayerError) throw new UsageError(error.message, "fix it in the instance's repository");
    throw error;
  }
}

function skillFiles(root: string, names: readonly string[]): SourceFile[] {
  return names.flatMap((name) =>
    walkFiles(root, name)
      .filter(isRuntimeSkillFile)
      .map((path) => ({ path, source: join(root, path), sha256: fileSha256(join(root, path)) })),
  );
}

/** What an earlier sync installed from the instance's repository, kept while that repository is not at hand. */
function keptSkills(lock: SkillsLock | null, core: ReadonlySet<string>): { names: string[]; files: SourceFile[] } {
  const names = lock?.shared ?? [];
  const taken = names.find((name) => core.has(name));
  if (taken)
    throw new UsageError(
      `two skills are named ${taken}: core's and the installed one of the instance's repository`,
      "rename the instance's and sync with OGM_SHARED_DIR set",
    );
  const files = Object.entries(lock?.skills ?? {})
    .filter(([path]) => names.includes(path.split('/')[0]!))
    .map(([path, { sha256 }]) => ({ path, source: null, sha256 }));
  return { names: [...names], files };
}

/** What to install: core's skills, then the instance's. Only the set skill the game chose is taken from either. */
export function sourcePack(
  packDir: string,
  set: string | undefined,
  shared: string | null,
  lock: SkillsLock | null,
): { files: SourceFile[]; discovery: DiscoverySkill[]; shared: string[] } {
  const chosen = (name: string) => !name.startsWith('gm-set-') || name === `gm-set-${set}`;
  const core = coreSkillNames(packDir);
  const roots = [...core].filter(
    (name) => (name === 'vendor' || name.startsWith('gm-')) && existsSync(join(packDir, name)),
  );
  const names = shared === null ? [] : sharedSkillNames(shared, core).filter(chosen);
  const instance = shared === null ? keptSkills(lock, core) : { names, files: skillFiles(shared, names) };
  if (set && ![...core, ...instance.names].includes(`gm-set-${set}`))
    throw new UsageError(
      `style set "${set}" has no installed skill`,
      'choose a set supported by this Game Maker installation',
    );
  const files = [...skillFiles(packDir, roots.filter(chosen).sort()), ...instance.files];
  const discovery: DiscoverySkill[] = [];
  for (const file of files.filter(({ path }) => path.endsWith('/SKILL.md'))) {
    const target = file.path.slice(0, -'/SKILL.md'.length);
    const name = target.startsWith('vendor/') ? target.split('/').at(-1) : target;
    if (!name) continue;
    const collision = discovery.find((skill) => skill.name === name);
    if (collision) throw new Error(`skill discovery name "${name}" is shared by ${collision.target} and ${target}`);
    discovery.push({ name, target });
  }
  return { files, discovery: discovery.sort((a, b) => a.name.localeCompare(b.name)), shared: instance.names };
}
