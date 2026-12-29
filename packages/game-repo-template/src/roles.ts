import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WORKSPACE_ROOT } from './files.js';
import { currentSkills, readSkillAliases, type SkillAliases } from './skill-aliases.js';

export type Role = { label: string; skills: string[] };
export type GameSkills = { slug: string; set?: string };
export type SkillsConfig = { preload_max_bytes: number; by_label: Record<string, string[]> };

// `skills/gm-core/references/roles.md`, relative to a skills root (the platform pack or a game's `.claude/skills`).
export const ROLES_PATH = 'gm-core/references/roles.md';

// Large enough for any role with its game label and set skill; the live Open-Games daemon runs 160 KB (2026-12-09).
export const PRELOAD_MAX_BYTES = 163840;

const ROW = /^\|\s*`(role:[a-z0-9-]+)`\s*\|[^|]*\|([^|]+)\|\s*$/;

/** The role table in roles.md: one `| \`role:x\` | work | skill, skill |` row per role; an old skill name reads as its new one. */
export function parseRoles(markdown: string, aliases: SkillAliases = {}): Role[] {
  const roles: Role[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const match = ROW.exec(line.trim());
    if (!match) continue;
    const skills = match[2]!
      .split(',')
      .map((skill) => skill.trim())
      .filter((skill) => skill !== '');
    if (skills.length === 0) throw new Error(`${match[1]} has no mandatory skills`);
    if (roles.some((role) => role.label === match[1])) throw new Error(`${match[1]} is listed twice`);
    roles.push({ label: match[1]!, skills: currentSkills(skills, aliases) });
  }
  if (roles.length === 0) throw new Error('no role:* rows found');
  return roles;
}

export function readRoles(skillsRoot: string = join(WORKSPACE_ROOT, 'skills')): Role[] {
  return parseRoles(readFileSync(join(skillsRoot, ROLES_PATH), 'utf8'), readSkillAliases(skillsRoot));
}

/**
 * `game:<slug>` carries gm-core, the creator-review contract (every game ticket can owe the creator a round) and the
 * game's set skill; a game with no set gets no set skill.
 */
export function gameLabelSkills(game: GameSkills): string[] {
  return game.set ? ['gm-core', 'gm-design-review', `gm-set-${game.set}`] : ['gm-core', 'gm-design-review'];
}

/** aiur's `agent.skills` block: each game label, then each role label, with its mandatory skills. */
export function skillsConfig(roles: Role[], games: GameSkills[] = [], aliases: SkillAliases = {}): SkillsConfig {
  const byLabel: Record<string, string[]> = {};
  for (const game of [...games].sort((a, b) => a.slug.localeCompare(b.slug)))
    byLabel[`game:${game.slug}`] = gameLabelSkills(game);
  for (const role of roles) byLabel[role.label] = [...role.skills];
  /* gm-design-loop wraps every step and gm-design-review every round; each phase label adds its own step's skill. */
  const ladder = ['gm-design-loop', 'gm-design-review'];
  byLabel['phase:mock'] = [...ladder, 'gm-design-mock', 'gm-image-mock'];
  byLabel['phase:prototype'] = [...ladder, 'gm-design-prototype'];
  for (const phase of ['build', 'polish']) byLabel[`phase:${phase}`] = [...ladder, 'gm-design-implement'];
  byLabel['lane:creative'] = [...ladder];
  byLabel['lane:clone'] = ['gm-sprite-forge', 'gm-verify'];
  byLabel['build-lane:web'] = ['gm-glass'];
  byLabel['bake-off'] = ['gm-bake-off', 'gm-design-review'];
  for (const [label, skills] of Object.entries(byLabel)) byLabel[label] = currentSkills(skills, aliases);
  return { preload_max_bytes: PRELOAD_MAX_BYTES, by_label: byLabel };
}
