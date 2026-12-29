import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const skill = (name: string) => `---\nname: ${name}\ndescription: about ${name}\n---\n${name} text\n`;

function pack(aliases: Record<string, unknown>): string {
  const root = tempDir('gm-alias-');
  const files = {
    'gm-core/SKILL.md': skill('gm-core'),
    'gm-core/references/roles.md': '### area:qa\n\n| `role:qa` | play | gm-core, gm-verify, gm-qa-reach |\n',
    'gm-core/references/aliases.json': JSON.stringify({ v: 1, aliases }),
    'gm-qa/SKILL.md': skill('gm-qa'),
    'gm-qa/references/reach.md': '# Reach\n\nreach text\n',
    'gm-sprite-forge/SKILL.md': skill('gm-sprite-forge'),
    'gm-check/SKILL.md': skill('gm-check'),
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}
const ALIASES = {
  'gm-verify': { skill: 'gm-check' },
  'gm-qa-reach': { skill: 'gm-qa', page: 'references/reach.md' },
};
const run = (args: string[], aliases: Record<string, unknown> = ALIASES) =>
  gm(['skills', ...args], { cwd: tempDir('gm-alias-cwd-'), env: { GM_SKILLS_DIR: pack(aliases) } });

it('shows the skill that took over an old name', async () => {
  const shown = await run(['show', 'gm-verify']);
  expect(shown.code).toBe(0);
  expect(shown.out[0]).toBe('gm-verify is now gm-check');
  expect(shown.out.join('\n')).toContain('mandatory for: role:qa');
  expect(shown.out.join('\n')).toContain('gm-check text');
  expect(JSON.parse((await run(['show', 'gm-verify', '--json'])).out[0]!)).toMatchObject({
    name: 'gm-check',
    alias: 'gm-verify',
  });
});

it('shows the page that took over an old name', async () => {
  const shown = await run(['show', 'gm-qa-reach']);
  expect(shown.out[0]).toBe('gm-qa-reach is now gm-qa, page references/reach.md');
  expect(shown.out.join('\n')).toContain('reach text');
  expect(shown.out.join('\n')).not.toContain('gm-qa text');
});

it('still shows a skill that exists under its own name, and refuses an unknown one', async () => {
  const shown = await run(['show', 'gm-qa'], { 'gm-qa': { skill: 'gm-check' } });
  expect(shown.out.join('\n')).toContain('gm-qa text');
  expect((await run(['show', 'gm-nothing'])).code).not.toBe(0);
  expect((await run(['show', 'constructor'])).code).not.toBe(0);
});

it('gives daemons the new names', async () => {
  const config = JSON.parse((await run(['config', '--json'])).out[0]!);
  expect(config.by_label['role:qa']).toEqual(['gm-core', 'gm-check', 'gm-qa']);
  expect(config.by_label['lane:clone']).toEqual(['gm-sprite-forge', 'gm-check']);
});

it('preloads the new skills, also for a label that roles.md does not hold', async () => {
  const text = (await run(['preload', '--labels', 'role:qa,lane:clone'])).out.join('\n');
  expect([...text.matchAll(/<skill name="([^"]+)"/g)].map(([, name]) => name)).toEqual([
    'gm-core',
    'gm-check',
    'gm-qa',
    'gm-sprite-forge',
  ]);
});
