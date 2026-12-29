import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { SkillLayerError, strictSkillName } from '@ogm/game-repo-template/instance-skills';

import { UsageError } from '../command.js';
import { fileSha256, hasCopyMarker } from './managed-tree.js';
import { walkFiles } from './source.js';

/** Where a repository keeps its skills: the installed ones, and a game's own beside them. */
export const INSTALLED = '.claude/skills';

export type OwnSkill = { name: string; folder: string };

/**
 * A game's own skills. `gm-` names belong to core and the instance: the platform replaces every such folder in a
 * workspace, so a game's skill has another name.
 */
export function ownSkills(game: string): OwnSkill[] {
  const root = join(game, INSTALLED);
  if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'vendor' && !entry.name.startsWith('gm-'))
    .map((entry) => ({ entry: entry.name, folder: join(root, entry.name) }))
    .filter(({ folder }) => !isVendoredCopy(root, folder))
    .filter(({ folder }) => lstatSync(join(folder, 'SKILL.md'), { throwIfNoEntry: false }) !== undefined)
    .map(({ entry, folder }) => ({ name: ownName(folder, `${INSTALLED}/${entry}`), folder }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Where links are not possible, the sync keeps a copy of each vendored skill here; it says the same as the skill. */
export function isVendoredCopy(root: string, folder: string): boolean {
  if (dirname(folder) !== root || !hasCopyMarker(folder)) return false;
  const text = join(folder, 'SKILL.md');
  return walkFiles(root, 'vendor')
    .filter((path) => path.endsWith(`/${basename(folder)}/SKILL.md`))
    .some((path) => existsSync(text) && fileSha256(join(root, path)) === fileSha256(text));
}

function ownName(folder: string, shown: string): string {
  try {
    return strictSkillName(folder, shown);
  } catch (error) {
    if (error instanceof SkillLayerError) throw new UsageError(error.message, "fix the game's skill");
    throw error;
  }
}
