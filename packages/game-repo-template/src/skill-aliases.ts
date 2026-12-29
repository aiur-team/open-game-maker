import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WORKSPACE_ROOT } from './files.js';

/** Where an old skill name leads: the skill that took it over and, when it became a page of that skill, the page. */
export type SkillAlias = { skill: string; page?: string };
export type SkillAliases = Record<string, SkillAlias>;
/** Where an old ticket label leads: the role or area that took its work over. */
export type LabelAliases = Record<string, string>;

/* Lives beside roles.md, so a pack and its old names always travel together. */
export const ALIASES_PATH = 'gm-core/references/aliases.json';

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const LABEL = /^(?:role|area):[a-z0-9-]+$/u;
const PAGE = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*\.md$/u;

export function parseSkillAliases(content: string): SkillAliases {
  const doc = JSON.parse(content) as { v?: unknown; aliases?: unknown };
  if (doc.v !== 1 || typeof doc.aliases !== 'object' || doc.aliases === null || Array.isArray(doc.aliases))
    throw new Error(`${ALIASES_PATH}: expected { v: 1, aliases: { "<old>": { skill, page? } } }`);
  const aliases = doc.aliases as Record<string, Partial<SkillAlias> | null>;
  for (const [old, target] of Object.entries(aliases)) {
    const { skill, page, ...rest } = target ?? {};
    const valid =
      NAME.test(old) &&
      typeof skill === 'string' &&
      NAME.test(skill) &&
      (page === undefined || (typeof page === 'string' && PAGE.test(page))) &&
      Object.keys(rest).length === 0;
    if (!valid) throw new Error(`${ALIASES_PATH}: ${old} needs { "skill": "<name>", "page"?: "<path>.md" }`);
    if (Object.hasOwn(aliases, skill)) throw new Error(`${ALIASES_PATH}: ${old} leads to ${skill}, an old name too`);
  }
  return aliases as SkillAliases;
}

/** The table's `labels`: open tickets keep an old label, and it reads as the one it leads to. */
export function parseLabelAliases(content: string): LabelAliases {
  const { labels = {} } = JSON.parse(content) as { labels?: unknown };
  if (typeof labels !== 'object' || labels === null || Array.isArray(labels))
    throw new Error(`${ALIASES_PATH}: labels must be { "<old label>": "<label>" }`);
  for (const [old, label] of Object.entries(labels))
    if (!LABEL.test(old) || typeof label !== 'string' || !LABEL.test(label) || Object.hasOwn(labels, label))
      throw new Error(`${ALIASES_PATH}: ${old} needs a role or area of today`);
  return labels as LabelAliases;
}

/** A pack from before the table has no old labels. */
export function readLabelAliases(skillsRoot: string = join(WORKSPACE_ROOT, 'skills')): LabelAliases {
  const file = join(skillsRoot, ALIASES_PATH);
  return existsSync(file) ? parseLabelAliases(readFileSync(file, 'utf8')) : {};
}

/** Today's labels, each once. */
export function currentLabels(labels: readonly string[], aliases: LabelAliases): string[] {
  return [...new Set(labels.map((label) => (Object.hasOwn(aliases, label) ? aliases[label]! : label)))];
}

/** A pack from before the table has no old names. */
export function readSkillAliases(skillsRoot: string = join(WORKSPACE_ROOT, 'skills')): SkillAliases {
  const file = join(skillsRoot, ALIASES_PATH);
  return existsSync(file) ? parseSkillAliases(readFileSync(file, 'utf8')) : {};
}

export function skillAlias(name: string, aliases: SkillAliases): SkillAlias | undefined {
  return Object.hasOwn(aliases, name) ? aliases[name] : undefined;
}

/** Today's names, each once: two old skills can have become one. */
export function currentSkills(names: readonly string[], aliases: SkillAliases): string[] {
  return [...new Set(names.map((name) => skillAlias(name, aliases)?.skill ?? name))];
}
