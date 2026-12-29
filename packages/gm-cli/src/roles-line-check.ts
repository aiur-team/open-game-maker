import { readLabelAliases, type LabelAliases, type Role } from '@ogm/game-repo-template';

import { rolesFor } from './skills/catalog.js';
import { locateSkillPack } from './skills/pack.js';

const FORM = 'Roles: used <roles>; added <roles>; dropped <roles>';
const LINE = /^[ \t]*(?:[-*][ \t]*)?Roles:[ \t]*(.*)$/im;
const PARTS = /^used ([^;]+); added ([^;]+); dropped ([^;]+?)\.?$/i;

/**
 * The pull request says which roles the work took (#4682), in the one form that a report can read later. A name a role
 * had before (`old`) still passes.
 */
export function rolesLineProblems(body: string, roles: Role[], old: LabelAliases = {}): string[] {
  const parts = PARTS.exec(LINE.exec(body)?.[1]?.replaceAll('`', '').trim() ?? '');
  if (!parts)
    return [`PR needs one line \`${FORM}\`, each a list with commas or \`none\` (gm-core/references/roles.md)`];
  const named = parts
    .slice(1)
    .flatMap((part) => part.split(','))
    .map((name) => name.trim())
    .filter((name) => name !== '' && name.toLowerCase() !== 'none')
    .map((name) => (name.startsWith('role:') ? name : `role:${name}`));
  const known = new Set(roles.map(({ label }) => label));
  const unknown = [...new Set(named.filter((name) => !known.has(name) && !Object.hasOwn(old, name)))];
  return unknown.length > 0
    ? [`PR Roles line: ${unknown.join(', ')} is not a role; use one of ${[...known].join(', ')}`]
    : [];
}

/** The same, against the skill pack that `cwd` uses. */
export const packRolesLineProblems = (body: string, cwd: string, skillsDir: string | null): string[] =>
  rolesLineProblems(body, rolesFor(cwd, skillsDir), readLabelAliases(locateSkillPack(cwd, skillsDir)));
