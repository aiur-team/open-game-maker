import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WORKSPACE_ROOT } from './files.js';
import { currentSkills, readSkillAliases, type LabelAliases, type SkillAliases } from './skill-aliases.js';

export type Role = { label: string; area?: string; work: string; skills: string[] };
/** A group of roles, and the roles of other areas that often go with it. */
export type Area = { label: string; roles: Role[]; often: Role[] };
export type GameSkills = { slug: string; set?: string };
export type SkillsConfig = { preload_max_bytes: number; by_label: Record<string, string[]> };

// `skills/gm-core/references/roles.md`, relative to a skills root (the platform pack or a game's `.claude/skills`).
export const ROLES_PATH = 'gm-core/references/roles.md';

// Large enough for any role with its game label and set skill; the live Open-Games daemon runs 160 KB (2026-12-09).
export const PRELOAD_MAX_BYTES = 163840;

const ROW = /^\|\s*`(role:[a-z0-9-]+)`\s*\|([^|]*)\|([^|]+)\|\s*$/;
const HEADING = /^#+\s+(area:[a-z0-9-]+)?/;

/** The roles in roles.md: one `| \`role:x\` | work | skill, skill |` row each, under its `### area:x` heading; an old skill name reads as its new one. */
export function parseRoles(markdown: string, aliases: SkillAliases = {}): Role[] {
  const roles: Role[] = [];
  let area: string | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) area = heading[1];
    const match = ROW.exec(line.trim());
    if (!match) continue;
    const skills = match[3]!
      .split(',')
      .map((skill) => skill.trim())
      .filter((skill) => skill !== '');
    if (skills.length === 0) throw new Error(`${match[1]} has no mandatory skills`);
    if (roles.some((role) => role.label === match[1])) throw new Error(`${match[1]} is listed twice`);
    roles.push({
      label: match[1]!,
      ...(area ? { area } : {}),
      work: match[2]!.trim(),
      skills: currentSkills(skills, aliases),
    });
  }
  if (roles.length === 0) throw new Error('no role:* rows found');
  return roles;
}

export function readRoles(skillsRoot: string = join(WORKSPACE_ROOT, 'skills')): Role[] {
  return parseRoles(readFileSync(join(skillsRoot, ROLES_PATH), 'utf8'), readSkillAliases(skillsRoot));
}

/** The areas in roles.md: each `### area:x` heading, its `Often with:` line and its roles. */
export function parseAreas(markdown: string, aliases: SkillAliases = {}): Area[] {
  const roles = parseRoles(markdown, aliases);
  const areas: Area[] = [];
  let current: Area | undefined;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = HEADING.exec(line);
    if (heading) {
      const label = heading[1];
      current = label ? { label, roles: roles.filter((role) => role.area === label), often: [] } : undefined;
      if (!current) continue;
      if (current.roles.length === 0) throw new Error(`${label} has no roles`);
      areas.push(current);
    } else if (current && line.startsWith('Often with:')) {
      for (const [, label] of line.matchAll(/`(role:[a-z0-9-]+)`/g)) {
        const role = roles.find((candidate) => candidate.label === label);
        if (!role) throw new Error(`${current.label} names ${label}, which is not a role`);
        current.often.push(role);
      }
    }
  }
  return areas;
}

export function readAreas(skillsRoot: string = join(WORKSPACE_ROOT, 'skills')): Area[] {
  return parseAreas(readFileSync(join(skillsRoot, ROLES_PATH), 'utf8'), readSkillAliases(skillsRoot));
}

/** What a ticket with an area label starts with besides gm-core: which roles there are, and when to take each. */
export function areaText({ label, roles, often }: Area, how = true): string[] {
  const list = (items: Role[]) => items.map((role) => `- \`${role.label}\`: ${role.work}`);
  return [
    `## ${label}`,
    '',
    ...(how
      ? [
          'Compare the ticket with these roles and take each that fits; `gm skills role <name>` prints the skills to load.',
          '',
        ]
      : []),
    ...list(roles),
    ...(often.length > 0 ? ['', 'Often with it:', '', ...list(often)] : []),
  ];
}

/**
 * `game:<slug>` carries gm-core, the creator-review contract (every game ticket can owe the creator a round) and the
 * game's set skill; a game with no set gets no set skill.
 */
export function gameLabelSkills(game: GameSkills): string[] {
  return game.set ? ['gm-core', 'gm-design-review', `gm-set-${game.set}`] : ['gm-core', 'gm-design-review'];
}

/**
 * aiur's `agent.skills` block: each game label, each area (gm-core only), then each role with its mandatory skills. An
 * old label loads what the label it leads to loads.
 */
export function skillsConfig(
  roles: Role[],
  games: GameSkills[] = [],
  aliases: SkillAliases = {},
  labels: LabelAliases = {},
): SkillsConfig {
  const byLabel: Record<string, string[]> = {};
  for (const game of [...games].sort((a, b) => a.slug.localeCompare(b.slug)))
    byLabel[`game:${game.slug}`] = gameLabelSkills(game);
  for (const { area } of roles) if (area) byLabel[area] = ['gm-core'];
  byLabel['area:unsure'] = ['gm-core'];
  for (const role of roles) byLabel[role.label] = [...role.skills];
  for (const [old, label] of Object.entries(labels)) if (byLabel[label]) byLabel[old] = [...byLabel[label]];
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
