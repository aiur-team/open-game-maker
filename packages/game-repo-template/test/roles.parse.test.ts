import { expect, it } from 'vitest';

import { parseRoles } from '../src/index.js';

/* roles.md is the one source of the label map: a table the parser cannot read must stop the config, not empty it. */
it('refuses a table with no roles, a duplicate role or a role with no skills', () => {
  expect(() => parseRoles('# nothing here')).toThrow('no role:* rows');
  expect(() => parseRoles('| `role:qa` | a | gm-qa |\n| `role:qa` | b | gm-qa |')).toThrow('listed twice');
  expect(() => parseRoles('| `role:qa` | a | , |')).toThrow('no mandatory skills');
});
