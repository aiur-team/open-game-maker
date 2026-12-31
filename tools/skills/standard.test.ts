import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { skillFolders, standardProblems, undiscovered } from './standard.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const skills = join(root, 'skills');

function skill(front: string, files: Record<string, string> = {}, name = 'gm-tide'): string {
  const folder = join(mkdtempSync(join(tmpdir(), 'gm-standard-')), name);
  for (const [path, content] of Object.entries({ 'SKILL.md': `---\n${front}\n---\n# Tide\n`, ...files })) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}
const good = 'name: gm-tide\ndescription: Load when the water moves.';

describe('every skill loads alike in Claude Code, Codex and other clients', () => {
  it('holds for each skill here', () => {
    const wrong = skillFolders(skills).flatMap((folder) => {
      const path = relative(skills, folder);
      return standardProblems(folder, path.startsWith('vendor/')).map((problem) => `${path}: ${problem}`);
    });
    /* The Executor's own skills are folders in `.claude/skills`. */
    const executor = join(root, '.claude/skills');
    for (const folder of skillFolders(executor))
      wrong.push(...standardProblems(folder).map((problem) => `${relative(root, folder)}: ${problem}`));
    expect(wrong).toEqual([]);
  });

  /* Claude Code reads `.claude/skills`, Codex `.agents/skills`; both follow links to the one source in `skills/`. */
  it.each(['.claude/skills', '.agents/skills'])('finds every own skill through %s', (folder) => {
    expect(undiscovered(skills, join(root, folder))).toEqual([]);
  });
});

describe('the check', () => {
  it('passes a skill of the standard', () => {
    expect(standardProblems(skill(`${good}\nlicense: MIT\nmetadata:\n  version: "1"`))).toEqual([]);
  });

  it.each<[string, string, Record<string, string>, RegExp]>([
    ['another name than the folder', good.replace('gm-tide', 'gm-ebb'), {}, /name is gm-ebb/],
    ['no description', 'name: gm-tide', {}, /description needs/],
    ['a long description', `${good} ${'x'.repeat(1024)}`, {}, /description needs/],
    ['a description without when', 'name: gm-tide\ndescription: Water that moves.', {}, /when to load/],
    ['an unquoted colon', 'name: gm-tide\ndescription: Load when wet: always.', {}, /not valid YAML/],
    ['a field of one client', `${good}\nmodel: opus`, {}, /not in the standard: model/],
    ['a number in metadata', `${good}\nmetadata:\n  version: 1`, {}, /strings only/],
    ['a skill inside', good, { 'deep/gm-moon/SKILL.md': '' }, /holds another skill: gm-moon/],
    ["one client's tool", good, { 'references/a.md': 'Ask with AskUserQuestion.' }, /references\/a\.md names/],
    ["one client's tool by its plain name", good, { 'references/a.md': 'Open it with the Read tool.' }, /Read tool/],
  ])('refuses %s', (_name, front, files, reason) => {
    expect(standardProblems(skill(front, files)).join('\n')).toMatch(reason);
  });

  it('leaves the wording of vendored text to its author', () => {
    const folder = skill('name: gm-tide\ndescription: Water.', { 'a.md': 'Use the Bash tool.' });
    expect(standardProblems(folder, true)).toEqual([]);
  });
});
