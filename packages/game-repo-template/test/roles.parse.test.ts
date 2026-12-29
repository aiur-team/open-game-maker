import { expect, it } from 'vitest';

import { parseAreas, parseRoles } from '../src/index.js';

/* roles.md is the one source of the label map: a table the parser cannot read must stop the config, not empty it. */
it('refuses a table with no roles, a duplicate role or a role with no skills', () => {
  expect(() => parseRoles('# nothing here')).toThrow('no role:* rows');
  expect(() => parseRoles('| `role:qa` | a | gm-qa |\n| `role:qa` | b | gm-qa |')).toThrow('listed twice');
  expect(() => parseRoles('| `role:qa` | a | , |')).toThrow('no mandatory skills');
});

it('reads each area heading with its roles, and refuses an empty area or an unknown neighbour', () => {
  const table = '### area:play\n\nOften with: `role:art`\n\n| `role:qa` | a | gm-qa |\n';
  const look = '### area:look\n\n| `role:art` | b | gm-art |\n## Next\n| `role:loose` | c | gm-core |';
  expect(parseAreas(`${table}${look}`)).toEqual([
    {
      label: 'area:play',
      roles: [{ label: 'role:qa', area: 'area:play', work: 'a', skills: ['gm-qa'] }],
      often: [{ label: 'role:art', area: 'area:look', work: 'b', skills: ['gm-art'] }],
    },
    { label: 'area:look', roles: [{ label: 'role:art', area: 'area:look', work: 'b', skills: ['gm-art'] }], often: [] },
  ]);
  expect(() => parseAreas(table)).toThrow('area:play names role:art');
  expect(() => parseAreas(`${look}\n### area:empty\n`)).toThrow('area:empty has no roles');
});
