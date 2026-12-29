import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseRoles, parseSkillAliases, readSkillAliases, skillPack, skillsConfig } from '../src/index.js';
import { WORKSPACE_ROOT } from '../src/files.js';

const table = (aliases: unknown) => parseSkillAliases(JSON.stringify({ v: 1, aliases }));

describe('the table of old skill names', () => {
  it('gives a role the new skill once, also in the labels that roles.md does not hold', () => {
    const aliases = table({
      'gm-qa-reach': { skill: 'gm-qa', page: 'references/reach.md' },
      'gm-verify': { skill: 'gm-check' },
    });
    const roles = parseRoles('| `role:qa` | play | gm-core, gm-qa, gm-qa-reach |', aliases);
    expect(roles).toMatchObject([{ label: 'role:qa', skills: ['gm-core', 'gm-qa'] }]);
    expect(skillsConfig(roles, [], aliases).by_label['lane:clone']).toEqual(['gm-sprite-forge', 'gm-check']);
  });

  it.each<[string, unknown]>([
    ['no skill', { 'gm-old': {} }],
    ['a name that is a path', { 'gm-old': { skill: '../gm-core' } }],
    ['a page outside the skill', { 'gm-old': { skill: 'gm-core', page: '../gm-qa/SKILL.md' } }],
    ['a page from the root', { 'gm-old': { skill: 'gm-core', page: '/etc/notes.md' } }],
    ['a chain', { 'gm-old': { skill: 'gm-mid' }, 'gm-mid': { skill: 'gm-core' } }],
    ['a misspelled field', { 'gm-old': { skill: 'gm-core', pages: 'references/x.md' } }],
  ])('refuses %s', (_name, aliases) => {
    expect(() => table(aliases)).toThrow('gm-core/references/aliases.json');
  });

  it('is empty for a pack from before the table', () => {
    expect(readSkillAliases(join(WORKSPACE_ROOT, 'no-such-pack'))).toEqual({});
  });

  it('names only skills and pages of this pack, and no skill that still exists', () => {
    const targets = new Map(skillPack().discovery.map(({ name, target }) => [name, target]));
    const wrong = Object.entries(readSkillAliases()).filter(
      ([old, { skill, page }]) =>
        targets.has(old) ||
        !targets.has(skill) ||
        !existsSync(join(WORKSPACE_ROOT, 'skills', targets.get(skill)!, page ?? 'SKILL.md')),
    );
    expect(wrong).toEqual([]);
  });
});
