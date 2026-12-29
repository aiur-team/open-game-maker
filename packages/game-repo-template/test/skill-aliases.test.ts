import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  currentLabels,
  parseLabelAliases,
  parseRoles,
  parseSkillAliases,
  readLabelAliases,
  readRoles,
  readSkillAliases,
  skillPack,
  skillsConfig,
} from '../src/index.js';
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

describe('the table of old ticket labels', () => {
  const labels = (table: unknown) => parseLabelAliases(JSON.stringify({ v: 1, aliases: {}, labels: table }));

  it('loads for an old label what the new one loads', () => {
    const roles = parseRoles('### area:look\n| `role:ui` | screens | gm-core, gm-ui-hud |');
    const config = skillsConfig(roles, [], {}, labels({ 'role:design': 'role:ui', 'role:visual': 'area:look' }));
    expect(config.by_label).toMatchObject({ 'role:design': ['gm-core', 'gm-ui-hud'], 'role:visual': ['gm-core'] });
    expect(currentLabels(['game:x', 'role:design', 'role:ui'], { 'role:design': 'role:ui' })).toEqual([
      'game:x',
      'role:ui',
    ]);
  });

  it.each<[string, unknown]>([
    ['a chain', { 'role:a': 'role:b', 'role:b': 'role:c' }],
    ['another kind of label', { 'role:a': 'phase:mock' }],
    ['a list', ['role:a']],
  ])('refuses %s', (_name, table) => {
    expect(() => labels(table)).toThrow('gm-core/references/aliases.json');
  });

  it('leads only from labels that went to roles and areas of today', () => {
    const today = new Set(readRoles().flatMap(({ label, area }) => [label, area]));
    const table = readLabelAliases();
    expect(Object.keys(table)).toEqual(['role:design', 'role:visual']);
    for (const [old, label] of Object.entries(table)) {
      expect(today.has(old), old).toBe(false);
      expect(today.has(label), label).toBe(true);
    }
  });
});
