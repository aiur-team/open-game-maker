import type { Role } from '@ogm/game-repo-template';

const FORM = 'Roles: used <roles>; added <roles>; dropped <roles>';
const LINE = /^[ \t]*(?:[-*][ \t]*)?Roles:[ \t]*(.*)$/im;
const PARTS = /^used ([^;]+); added ([^;]+); dropped ([^;]+?)\.?$/i;

/** The pull request says which roles the work took (#4682), in the one form that a report can read later. */
export function rolesLineProblems(body: string, roles: Role[]): string[] {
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
  const unknown = [...new Set(named.filter((name) => !known.has(name)))];
  return unknown.length > 0
    ? [`PR Roles line: ${unknown.join(', ')} is not a role; use one of ${[...known].join(', ')}`]
    : [];
}
