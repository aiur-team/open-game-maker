import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { areaText, readAreas, readRoles, skillsConfig } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';

import { gm, tempDir } from './helpers.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SKILLS = join(ROOT, 'skills');

/* #4677: an ask names its area; a role is only a hint. The asks are the creator's own words: preferences/, the notes the
   skills quote, and real ticket titles. Each has the area it must get and the roles it may get. */
const ASKS: [ask: string, area: string, roles: string[]][] = [
  ['camera follows the player badly', 'play', ['gameplay']],
  ['hits feel weak', 'play', ['combat', 'gameplay']],
  ['the button does nothing on my iPad', 'play', ['controls', 'ui']],
  ['make it prettier', 'look', []],
  ['attacks feel slow', 'play', ['combat', 'gameplay']],
  ['that hit was unfair', 'play', ['combat']],
  ['the boss is too hard', 'play', ['combat', 'progression']],
  ['enemies swarm me', 'play', ['combat']],
  ['make combat feel weighty', 'play', ['combat', 'gameplay']],
  ['feels floaty', 'play', ['gameplay']],
  ['controls feel slippery', 'play', ['controls', 'gameplay']],
  ['make it punchier', 'play', ['gameplay', 'combat']],
  ['it gets boring', 'play', ['progression']],
  ['too grindy', 'play', ['progression']],
  ['too hard after level 3', 'play', ['progression', 'setting']],
  ['nothing to work toward', 'play', ['progression']],
  ['runs feel the same', 'play', ['progression']],
  ['online is broken', 'play', ['multiplayer']],
  ["doesn't work on my phone", 'check', []],
  ['the walk looks stiff', 'look', ['sprite']],
  ['the sprite looks blurry or fuzzy', 'look', ['sprite', 'visual']],
  ['effects look weak', 'look', ['vfx']],
  ['cellar entrance should always be inside cave opening', 'world', ['setting']],
  [
    "there's no menu button in goblin for me to test it. every game should have the menu button",
    'look',
    ['ui', 'controls'],
  ],
  ['controller buttons on screen should always use icons. not letters', 'play', ['controls', 'ui']],
  ['left side buttons are left and right only', 'play', ['controls']],
  ['NEW pill moves logo down, don’t do that', 'look', ['visual', 'ui']],
  ['this is duplicate, we already had a trailer for this game which was better, find it', 'look', ['visual', 'audio']],
  ['i already code our goblin cellar songs', 'sound', ['audio']],
  ['Blobs: block clears get their own sound', 'sound', ['audio']],
  ['find more packs', 'world', ['assets']],
  ['Import an external game from GitHub', 'plan', ['import-game']],
];

describe('gm skills route with areas', () => {
  it.each(ASKS)('%s → area:%s', async (ask, area, allowed) => {
    const result = await gm(['skills', 'route', '--json', ask]);
    const { area: found, labels } = JSON.parse(result.out[0]!) as { area: string; labels: string[] };
    expect(found).toBe(`area:${area}`);
    expect(labels[0]).toBe(found);
    const roles = labels.filter((label) => label.startsWith('role:'));
    expect(roles.length).toBeLessThanOrEqual(3);
    expect(allowed.map((role) => `role:${role}`)).toEqual(expect.arrayContaining(roles));
    /* A row that allows roles names a clear ask, so it gets at least one of them. */
    if (allowed.length > 0) expect(roles.length).toBeGreaterThan(0);
  });

  it('covers at least 25 asks', () => expect(ASKS.length).toBeGreaterThanOrEqual(25));

  it('stops at three roles and shows the words behind each', async () => {
    const result = await gm(['skills', 'route', 'music, sprite, map, boss and menu']);
    expect(result.out[0]!.split(' ').filter((label) => label.startsWith('role:'))).toHaveLength(3);
    expect(result.out).toHaveLength(4);
    expect(result.out.slice(1).every((line) => /\(.+\)$/u.test(line))).toBe(true);
  });
});

describe('areas in roles.md', () => {
  const areas = readAreas(SKILLS);

  it('puts every role in one area, and an area loads gm-core only', () => {
    expect(areas.map(({ label }) => label)).toEqual(
      ['play', 'world', 'look', 'sound', 'plan', 'check'].map((name) => `area:${name}`),
    );
    const grouped = areas.flatMap(({ roles }) => roles.map(({ label }) => label));
    expect(grouped.sort()).toEqual(
      readRoles(SKILLS)
        .map(({ label }) => label)
        .sort(),
    );
    expect(grouped).toHaveLength(18);
    const { by_label: byLabel } = skillsConfig(readRoles(SKILLS));
    for (const { label } of areas) expect(byLabel[label]).toEqual(['gm-core']);
  });

  it('starts an area with one line per role in under 2 KB', () => {
    for (const area of areas) {
      const text = areaText(area).join('\n');
      expect(Buffer.byteLength(text), area.label).toBeLessThan(2048);
      expect(area.often.length, area.label).toBeGreaterThan(0);
      for (const role of [...area.roles, ...area.often]) expect(text).toContain(`- \`${role.label}\`: ${role.work}`);
    }
  });
});

describe('gm context', () => {
  it("starts an area ticket with the area's roles, through gm-core", async () => {
    const cwd = tempDir('gm-context-area-');
    execFileSync('git', ['init', '-q'], { cwd });
    const issue = { number: 82, title: 'Camera lags', body: '', labels: ['game:dusk', 'area:play'], repo: 'r' };
    mkdirSync(join(cwd, 'bin'));
    writeFileSync(
      join(cwd, 'bin/gh'),
      `#!/bin/sh\ncase "$3" in */issues/82) echo '${JSON.stringify(issue)}' ;; esac\n`,
      { mode: 0o755 },
    );
    const skill = join(cwd, '.claude/skills/gm-core/SKILL.md');
    mkdirSync(join(skill, '..'), { recursive: true });
    writeFileSync(skill, '# Game Maker core\n');
    const env = { PATH: `${join(cwd, 'bin')}:${process.env.PATH}` };

    expect((await gm(['context', '82', '--inject', '.claude/skills'], { cwd, env })).code).toBe(0);
    expect(readFileSync(skill, 'utf8')).toContain(areaText(readAreas(SKILLS)[0]!).join('\n'));
    const json = await gm(['context', '82', '--json'], { cwd, env });
    expect(JSON.parse(json.out.at(-1)!)).toMatchObject({ kind: 'area', area: 'area:play' });
  });
});

describe('gm skills role', () => {
  it("prints a role's skills with the file to read", async () => {
    const result = await gm(['skills', 'role', 'combat']);
    expect(result.code).toBe(0);
    expect(result.out[0]).toMatch(/^role:combat {2}area:play {2}attacks/u);
    expect(result.out.slice(1).map((line) => line.split('  ')[0])).toEqual(
      readRoles(SKILLS).find(({ label }) => label === 'role:combat')!.skills,
    );
    expect(result.out[1]).toBe(`gm-core  ${join(SKILLS, 'gm-core/SKILL.md')}`);
    expect((await gm(['skills', 'role', 'role:combat'])).out).toEqual(result.out);
    const json = JSON.parse((await gm(['skills', 'role', 'combat', '--json'])).out[0]!);
    expect(json).toMatchObject({ label: 'role:combat', area: 'area:play', skills: expect.any(Array) });
  });

  it('leads an old label to the role or area that took it over', async () => {
    const design = await gm(['skills', 'role', 'design']);
    expect(design.err.join('\n')).toContain('role:design is now role:ui');
    expect(design.out).toEqual((await gm(['skills', 'role', 'ui'])).out);
    expect((await gm(['skills', 'role', 'role:visual'])).out).toEqual((await gm(['skills', 'role', 'area:look'])).out);
  });

  it('prints an area as its short list, and refuses an unknown name', async () => {
    const area = readAreas(SKILLS)[0]!;
    expect((await gm(['skills', 'role', 'area:play'])).out).toEqual(areaText(area));
    const unknown = await gm(['skills', 'role', 'painter']);
    expect(unknown.code).toBe(2);
    expect(unknown.err.join('\n')).toContain('role:combat');
  });
});

describe('gm skills search with roles', () => {
  it('finds roles by their own words and by the words a creator uses', async () => {
    const names = async (...words: string[]) =>
      (await gm(['skills', 'search', ...words, '--limit', '100'])).out.map((line) => line.split('  ')[0]);
    expect((await names('camera'))[0]).toBe('role:gameplay');
    expect(await names('camera')).toContain('camera-systems');
    expect((await names('floaty'))[0]).toBe('role:gameplay');
    expect((await names('boss'))[0]).toBe('role:combat');
  });

  it('works in a checkout whose .claude/skills links to its own skills folder', async () => {
    const root = tempDir('gm-skills-linked-');
    mkdirSync(join(root, '.claude/skills'), { recursive: true });
    mkdirSync(join(root, 'skills/gm-core'), { recursive: true });
    writeFileSync(join(root, 'skills/gm-core/SKILL.md'), '---\nname: gm-core\ndescription: lighthouse\n---\n');
    symlinkSync('../../skills/gm-core', join(root, '.claude/skills/gm-core'));
    const result = await gm(['skills', 'search', 'lighthouse'], { cwd: root });
    expect(result.out).toEqual(['gm-core  lighthouse']);
  });

  it('works in this repository', async () => {
    const result = await gm(['skills', 'search', 'camera'], { cwd: ROOT });
    expect(result.out.join('\n')).toContain('camera-systems');
  });
});

describe('gm plan check with areas', () => {
  it.each([
    [['area:play'], []],
    [['role:qa'], []],
    [['role:design', 'role:visual'], []],
    [['area:kitchen', 'role:qa'], ['#1: area:kitchen is not in gm-core/references/roles.md']],
    [['area:play', 'role:painter'], ['#1: role:painter is not in gm-core/references/roles.md']],
  ])('%j', async (labels, problems) => {
    const cwd = tempDir('gm-plan-areas-');
    writeFileSync(join(cwd, 'issues.json'), JSON.stringify([{ number: 1, labels: ['game:blobs', ...labels] }]));
    const result = await gm(['plan', 'check', '--tickets', 'issues.json'], { cwd });
    expect(result.code).toBe(problems.length > 0 ? 1 : 0);
    if (problems.length > 0) expect(result.out).toEqual(problems);
  });
});

/* The rule is one sentence wherever a ticket is written, planned or started. */
const RULE =
  'A ticket needs an area (`area:<name>`); a role (`role:<name>`) is the writer’s hint. The implementer decides: first, and again when the problem turns out to be another one, compare the hint with the problem, then take, add or drop roles.';

describe('one wording', () => {
  const plain = (path: string) => readFileSync(join(ROOT, path), 'utf8').replaceAll("'", '’').replace(/\s+/gu, ' ');

  it.each([
    'AGENTS.md',
    'skills/gm-core/SKILL.md',
    'skills/gm-core/references/roles.md',
    'skills/gm-new-game/references/planning.md',
    'skills/gm-build-order/SKILL.md',
    'skills/gm-research/SKILL.md',
    'apps/site/content/docs/agent/skills.md',
  ])('%s says it, and no longer that labels decide', (path) => {
    expect(plain(path)).toContain(RULE);
    expect(plain(path)).not.toMatch(/labels decide/u);
  });

  it('gives the pull request line one fixed form', () => {
    for (const path of ['skills/gm-core/SKILL.md', 'skills/gm-core/references/roles.md'])
      expect(plain(path)).toContain('`Roles: used <roles>; added <roles>; dropped <roles>`');
  });
});
