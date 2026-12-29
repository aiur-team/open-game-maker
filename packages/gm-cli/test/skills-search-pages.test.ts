import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const FILES = {
  'gm-core/references/roles.md': '| `role:qa` | playtests | gm-qa |\n',
  'gm-core/references/capabilities.json': '{"v":1,"kinds":[]}',
  'gm-core/references/concepts.json': '{"concepts":[]}',
  'gm-core/references/mechanics.json': '{"about":"","families":[],"mechanics":[]}',
  'gm-qa/SKILL.md': '---\nname: gm-qa\ndescription: play a build\n---\n# QA\n',
  'gm-qa/references/one-input.md':
    '# One input alone\n\n## Keyboard, then touch\n\nzebra\n\n```sh\n# walrus comment\n```\n',
  'gm-qa/node_modules/x/README.md': '# Keyboard\n',
  'gm-input/SKILL.md': '---\nname: gm-input\ndescription: the keyboard and pads\n---\n# Input\n',
  'vendor/set/inner/SKILL.md': '---\nname: inner\ndescription: an engine\n---\n# Inner\n',
  'vendor/set/README.md': '# Keyboard notes that belong to no skill\n',
};

function search(...words: string[]) {
  const root = tempDir('gm-pages-');
  for (const [path, content] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return gm(['skills', 'search', ...words], { cwd: tempDir('gm-pages-cwd-'), env: { GM_SKILLS_DIR: root } });
}

/* #4684: a skill that became a page of another one must still be found by the words of its title and headings. */
it('finds a page by its title and names the skill and file that hold it', async () => {
  const found = await search('alone');
  expect(found.out).toEqual(['gm-qa/references/one-input.md  page  One input alone']);
});

it('finds a page by a heading, after the skills that match', async () => {
  const found = await search('keyboard');
  expect(found.out).toEqual([
    'gm-input  skill  the keyboard and pads',
    'gm-qa/references/one-input.md  page  One input alone',
  ]);
});

it('names the page in JSON', async () => {
  const found = await search('alone', '--json');
  expect(JSON.parse(found.out[0]!)).toEqual({
    kind: 'page',
    name: 'gm-qa/references/one-input.md',
    skill: 'gm-qa',
    page: 'references/one-input.md',
    description: 'One input alone',
  });
});

it('shows pages alone with --kind page', async () => {
  const found = await search('keyboard', '--kind', 'page');
  expect(found.out).toEqual(['gm-qa/references/one-input.md  page  One input alone']);
});

it('does not match body text or comments in code blocks', async () => {
  expect((await search('zebra')).code).not.toBe(0);
  expect((await search('walrus')).code).not.toBe(0);
});
