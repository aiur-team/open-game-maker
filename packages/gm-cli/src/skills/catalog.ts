import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

import {
  currentLabels,
  readAreas,
  readCapabilities,
  readLabelAliases,
  readRoles,
  routeAsk,
  type Area,
  type Role,
} from '@ogm/game-repo-template';
import { possibleSkillNames } from '@ogm/game-repo-template/instance-skills';

import { UsageError, type GmContext } from '../command.js';
import { enclosingGame, sharedFolder } from '../layers.js';
import { INSTALLED, isVendoredCopy, ownSkills } from './own.js';
import { locateSkillPack } from './pack.js';
import { coreSkillNames, sharedSkillNames } from './source.js';

export type SkillEntry = { name: string; description: string; file: string };

/** A core checkout installs nothing: its `.claude/skills/gm-core` links to the `skills/` folder beside it. */
function linkedPack(root: string): string | null {
  const core = join(root, 'gm-core');
  return lstatSync(core, { throwIfNoEntry: false })?.isSymbolicLink() && existsSync(core)
    ? dirname(realpathSync(core))
    : null;
}

/** A game repo's installed `.claude/skills` when it has one, a core checkout's own pack, else the platform's. */
export function catalogRoot(cwd: string, skillsDir: string | null): string {
  const installed = join(cwd, INSTALLED);
  const linked = linkedPack(installed);
  if (linked) return linked;
  return existsSync(installed) ? installed : locateSkillPack(cwd, skillsDir);
}

/**
 * The role table from the platform skill pack: the same table the builder writes into game daemons' configs, so a
 * game repo's older installed copy can never pass a role that dispatch does not know.
 */
export function rolesFor(cwd: string, skillsDir: string | null): Role[] {
  return readRoles(locateSkillPack(cwd, skillsDir));
}

/** The areas of the same table. */
export function areasFor(cwd: string, skillsDir: string | null): Area[] {
  return readAreas(locateSkillPack(cwd, skillsDir));
}

/** A ticket's labels by today's names: open tickets keep the ones they were filed with. */
export function labelsFor(cwd: string, skillsDir: string | null, labels: readonly string[]): string[] {
  return currentLabels(labels, readLabelAliases(locateSkillPack(cwd, skillsDir)));
}

function skillFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules') return skillFiles(path);
    return entry.isFile() && entry.name === 'SKILL.md' ? [path] : [];
  });
}

// `key: value`, a quoted value, or a folded/literal block (`key: >`) whose indented lines follow.
function frontMatterValue(lines: string[], key: string): string {
  const index = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (index < 0) return '';
  const value = lines[index]!.slice(key.length + 1).trim();
  if (!/^[>|][+-]?$/.test(value)) return value.replace(/^(['"])(.*)\1$/, '$2');
  const block: string[] = [];
  for (const line of lines.slice(index + 1)) {
    if (!/^\s+\S/.test(line)) break;
    block.push(line.trim());
  }
  return block.join(' ');
}

export function readCatalog(root: string): SkillEntry[] {
  const entries = skillFiles(root).map((file) => {
    const text = readFileSync(file, 'utf8');
    const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    const lines = head.split(/\r?\n/);
    const name = frontMatterValue(lines, 'name') || (file.split(/[\\/]/).at(-2) ?? '');
    return { name, description: frontMatterValue(lines, 'description'), file };
  });
  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

/** Refuses an installed skill that a reader could take for another one of core's or the instance's: each has one place. */
function assertInPlace(entries: SkillEntry[], root: string, pack: string, instance: string[]): void {
  const place = new Map(readCatalog(pack).map(({ file }) => [file.split(sep).at(-2)!, relative(pack, file)]));
  for (const name of instance) place.set(name, join(name, 'SKILL.md'));
  for (const { name: shown, file } of entries) {
    const at = relative(root, file);
    for (const name of new Set([shown, file.split(sep).at(-2)!, ...possibleSkillNames(readFileSync(file, 'utf8'))]))
      if (place.has(name) && place.get(name) !== at)
        throw new UsageError(
          `two skills are named ${name}: ${instance.includes(name) ? "the instance's" : "core's"} and the one in ${file}`,
          'rename or remove that one; if core moved it, gm skills sync',
        );
  }
}

/**
 * Every skill an agent in `cwd` can load: core's, then the instance's, then the game's own. No name is in two layers,
 * so a skill is never replaced; where two skills disagree, the later layer is the more specific one and wins.
 */
export function layeredCatalog(ctx: GmContext): SkillEntry[] {
  const cwd = realpathSync(ctx.cwd);
  const root = join(cwd, INSTALLED);
  const game = enclosingGame(cwd);
  const own = game ? [...new Set([cwd, game])].flatMap(ownSkills) : [];
  const shared = sharedFolder(ctx, 'skills');
  const linked = linkedPack(root) !== null;
  if (own.length === 0 && shared === null && (linked || !existsSync(root)))
    return readCatalog(catalogRoot(cwd, ctx.skillsDir));

  const pack = locateSkillPack(cwd, ctx.skillsDir);
  const taken = new Map([...coreSkillNames(pack)].map((name) => [name, "core's"]));
  const instance = shared === null ? [] : sharedSkillNames(shared, new Set(taken.keys()));
  for (const name of instance) taken.set(name, "the instance's");
  for (const { name, folder } of own) {
    const first = taken.get(name);
    if (first || name.startsWith('gm-'))
      throw new UsageError(
        first
          ? `two skills are named ${name}: ${first} and the game's in ${folder}`
          : `the game's skill in ${folder} is named ${name}; gm- names belong to core and the instance`,
        "rename the game's; it cannot replace another",
      );
    taken.set(name, "the game's");
  }
  /* A game that only holds its own skills reads core's from the platform. */
  const installed = !linked && existsSync(root) && (own.length === 0 || existsSync(join(root, 'gm-core')));
  const core = (installed ? readCatalog(root) : readCatalog(pack)).filter(
    ({ file }) => !own.some(({ folder }) => file.startsWith(folder + sep)) && !isVendoredCopy(root, dirname(file)),
  );
  if (installed) assertInPlace(core, root, pack, instance);
  const named = (folder: string, name: string) => readCatalog(folder).map((entry) => ({ ...entry, name }));
  return [
    ...core.filter(({ name }) => !instance.includes(name)),
    ...instance.flatMap((name) => named(join(shared!, name), name)),
    ...own.flatMap(({ folder, name }) => named(folder, name)),
  ];
}

type Named = { name: string; description: string };

function wordScore(entry: Named, words: string[]): number {
  const terms = words.map((word) => word.toLowerCase()).filter((word) => word !== '');
  const name = entry.name.toLowerCase();
  const description = entry.description.toLowerCase();
  return terms.reduce((sum, term) => sum + (name.includes(term) ? 2 : 0) + (description.includes(term) ? 1 : 0), 0);
}

/** Roles that fit the words: by name and work like a skill, and by the words creators use (capabilities.json). */
export function searchRoles(ctx: Pick<GmContext, 'cwd' | 'skillsDir'>, words: string[]): Named[] {
  const routes = routeAsk(words.join(' '), readCapabilities(locateSkillPack(ctx.cwd, ctx.skillsDir)));
  return rolesFor(ctx.cwd, ctx.skillsDir)
    .map(({ label, work, area }) => {
      const entry = { name: label, description: area ? `${work} (${area})` : work };
      const asked = routes.filter(({ labels }) => labels.includes(label)).flatMap(({ hits }) => hits);
      return { entry, score: wordScore({ name: label, description: work }, words) + 2 * asked.length };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ entry }) => entry);
}

/** Skills naming any of the words, most hits first; a hit in the name counts twice. */
export function searchCatalog(entries: SkillEntry[], words: string[]): SkillEntry[] {
  return entries
    .map((entry) => ({ entry, score: wordScore(entry, words) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .map(({ entry }) => entry);
}

/** The role labels whose mandatory set includes `skill`. */
export function mandatoryFor(roles: Role[], skill: string): string[] {
  return roles.filter((role) => role.skills.includes(skill)).map((role) => role.label);
}
