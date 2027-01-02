import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readAreas, readRoles } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';

import { layeredCatalog } from '../src/skills/catalog.js';
import { readConcepts, readMechanics } from '../src/skills/design.js';
import { gm, tempDir } from './helpers.js';

const SKILLS = fileURLToPath(new URL('../../../skills', import.meta.url));
const { about, families, mechanics } = readMechanics(SKILLS);
const concepts = readConcepts(SKILLS);

const search = async (...args: string[]) => (await gm(['skills', 'search', ...args])).out;
const names = (lines: string[]) => lines.filter((line) => !line.startsWith('+')).map((line) => line.split('  ')[0]!);
const kinds = (lines: string[]) => lines.filter((line) => !line.startsWith('+')).map((line) => line.split('  ')[1]!);

describe('mechanics.json and concepts.json (#4729)', () => {
  it('has 500 mechanics with one name, a source, one to three roles and a line of our own', () => {
    expect(mechanics).toHaveLength(500);
    expect(new Set(mechanics.map(({ name }) => name.toLowerCase())).size).toBe(500);
    expect(new Set(mechanics.map(({ id }) => id)).size).toBe(500);
    for (const { id, family, game, source, roles, line } of mechanics) {
      expect(families[family - 1], id).toBeDefined();
      expect(game, id).not.toBe('');
      expect(source, id).toMatch(/^https:\/\/\S+$/u);
      expect(roles.length, id).toBeGreaterThanOrEqual(1);
      expect(roles.length, id).toBeLessThanOrEqual(3);
      expect(line.split(/\s+/u).length, id).toBeLessThanOrEqual(15);
      expect(line, id).toMatch(/^\p{Lu}.+\.$/u);
    }
  });

  it('credits the list and the compendium, with the licence', () => {
    for (const part of ['David Norman', 'https://davidnorman.dev/game-mixer/', 'James West Jr.', 'CC BY 4.0'])
      expect(about).toContain(part);
  });

  it('uses only roles that exist, and only areas, roles, concepts and families as tags', () => {
    const roles = readRoles(SKILLS).map(({ label }) => label);
    const vocabulary = [
      ...readAreas(SKILLS).map(({ label }) => label),
      ...roles,
      ...concepts.map(({ name }) => name),
      ...families,
    ];
    expect(new Set(vocabulary).size).toBe(vocabulary.length);
    for (const mechanic of mechanics) {
      expect(roles, mechanic.id).toEqual(expect.arrayContaining(mechanic.roles));
      expect(vocabulary, mechanic.id).toEqual(expect.arrayContaining(mechanic.tags));
      expect(new Set(mechanic.tags).size, mechanic.id).toBe(mechanic.tags.length);
      expect(mechanic.tags.length, mechanic.id).toBeGreaterThanOrEqual(2);
      expect(mechanic.tags.length, mechanic.id).toBeLessThanOrEqual(5);
      /* A tag adds something the row does not say already. */
      expect([...mechanic.roles, families[mechanic.family - 1]], mechanic.id).not.toEqual(
        expect.arrayContaining([expect.toBeOneOf(mechanic.tags)]),
      );
    }
  });

  it('points every concept at a skill, a file and a heading that exist', () => {
    expect(concepts.length).toBeGreaterThanOrEqual(40);
    expect(concepts.length).toBeLessThanOrEqual(60);
    const catalog = layeredCatalog({ cwd: SKILLS, skillsDir: SKILLS } as Parameters<typeof layeredCatalog>[0]);
    for (const { name, words, skill, page, heading } of concepts) {
      expect(words.length, name).toBeGreaterThan(0);
      const entry = catalog.find((candidate) => candidate.name === skill);
      expect(entry, `${name}: ${skill}`).toBeDefined();
      const headings = readFileSync(join(dirname(entry!.file), page ?? 'SKILL.md'), 'utf8')
        .split('\n')
        .filter((line) => /^#+ /u.test(line))
        .map((line) => line.replace(/^#+ /u, ''));
      expect(headings, name).toContain(heading);
    }
  });
});

/* Real questions, and what must be among the first five lines. */
const QUESTIONS: [question: string, ...expected: string[]][] = [
  ['rewind time', 'Selective rewind', 'Limited rewind'],
  ['random loot', 'loot and drops'],
  ['risk and reward', 'risk and reward'],
  ['enemies feel unfair', 'gm-combat', 'fairness'],
  ['what else can the player spend', 'economy'],
  ['hidden information', 'hidden information'],
  ['hits feel weak', 'gm-game-feel'],
  ['push your luck', 'risk and reward', 'Push your luck'],
  ['the boss is too hard', 'gm-combat'],
  ['it gets boring', 'gm-progression', 'pacing'],
  ['too grindy', 'gm-progression', 'reward timing'],
  ['nothing to work toward', 'gm-progression', 'meta progression'],
  ['players get lost in the level', 'guidance'],
  ['locked door and key', 'locks and gates'],
  ['how do we teach a new mechanic', 'teaching a mechanic'],
  ['tutorial for the first minutes', 'onboarding'],
  ['the camera makes me dizzy', 'gm-game-feel', 'camera'],
  ['jump feels floaty', 'gm-game-feel', 'jump feel'],
  ['bluff the other players', 'hidden information'],
  ['comeback when a player is behind', 'catch-up'],
  ['crafting recipes', 'Alternate recipes'],
  ['gravity flip', 'Gravity flip'],
  ['stealth: guards hear footsteps', 'Quiet footing', 'Weather masks footsteps'],
  ['choices that change the story', 'Cutscene reflex'],
  ['pick one of three upgrades', 'gm-progression', 'drafts and builds'],
  ['dodge and parry', 'gm-combat', 'defence'],
  ['music follows the action', 'adaptive music'],
  ['swap gems to match three', 'Match or cancel'],
  ['reroll the shop', 'Rising refresh cost'],
  ['enemies swarm me', 'gm-combat', 'enemy pressure'],
  ['a boss with a weak point', 'encounter design'],
  ['vote out the traitor', 'Tie spares the accused'],
];

describe('gm skills search', () => {
  it.each(QUESTIONS)('%s', async (question, ...expected) => {
    expect(names(await search(...question.split(' '))).slice(0, 5)).toEqual(expect.arrayContaining(expected));
  });

  it('says what each line is, roles and skills first, and never more than five mechanics', async () => {
    const lines = await search('enemy');
    const shown = kinds(lines);
    const order = ['role', 'skill', 'concept', 'mechanic', 'resource', 'page'];
    expect(new Set(shown)).toEqual(new Set(order));
    expect(shown).toEqual([...shown].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    expect(shown.filter((kind) => kind === 'mechanic')).toHaveLength(5);
    expect(lines.join('\n')).toMatch(/^\+\d+ more mechanics {2}\(--kind mechanic --limit \d+\)$/mu);
  });

  it('gives roles and skills their whole limit, whatever else matches', async () => {
    const shown = kinds(await search('enemy', '--limit', '3'));
    expect(shown.filter((kind) => kind === 'role' || kind === 'skill')).toHaveLength(3);
    expect(shown.filter((kind) => kind === 'mechanic')).toHaveLength(3);
  });

  it.each(['role', 'skill', 'concept', 'mechanic', 'resource', 'page'])('narrows to --kind %s', async (kind) => {
    const shown = kinds(await search('time', 'enemy', '--kind', kind));
    expect(shown.length).toBeGreaterThan(0);
    expect(new Set(shown)).toEqual(new Set([kind]));
  });

  it('refuses another kind', async () => {
    const result = await gm(['skills', 'search', 'enemy', '--kind', 'asset']);
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('role, skill, resource, concept, mechanic or page');
  });

  it('gives a mechanic with its line, example, roles and card, and a concept with the file and heading to read', async () => {
    expect((await search('gravity', 'flip', '--kind', 'mechanic'))[0]).toBe(
      'Gravity flip  mechanic  Flip gravity instead of jumping and fall to the ceiling. (VVVVVV; role:gameplay, role:setting, role:controls) https://davidnorman.dev/game-mixer/?card=052',
    );
    expect((await search('risk', 'reward', '--kind', 'concept'))[0]).toBe(
      `risk and reward  concept  ${join(SKILLS, 'gm-progression/references/rewards-and-economy.md')} § Heat meters and push-your-luck resources`,
    );
    const [json] = await search('gravity', 'flip', '--kind', 'mechanic', '--json');
    expect(JSON.parse(json!)).toMatchObject({ kind: 'mechanic', name: 'Gravity flip', id: '052', game: 'VVVVVV' });
  });

  it('reads the installed skills in a standalone game', async () => {
    const root = tempDir('gm-design-standalone-');
    const installed = join(root, '.claude/skills');
    mkdirSync(installed, { recursive: true });
    for (const name of ['gm-core', 'gm-progression'])
      cpSync(join(SKILLS, name), join(installed, name), { recursive: true });
    const { out } = await gm(['skills', 'search', 'risk', 'reward', '--kind', 'concept'], { cwd: root });
    const file = /concept {2}(.+) § /u.exec(out[0]!)![1]!;
    expect(file).toContain('.claude/skills/gm-progression/');
    expect(existsSync(file)).toBe(true);
    const mechanic = await gm(['skills', 'search', 'rewind', 'time'], { cwd: root });
    expect(names(mechanic.out)).toContain('Selective rewind');
  });
});

describe('gm skills role', () => {
  it('ends with the number of mechanics of the role and the command that lists them', async () => {
    const count = mechanics.filter(({ roles }) => roles.includes('role:combat')).length;
    const command = `gm skills search --kind mechanic role:combat --limit ${count}`;
    expect((await gm(['skills', 'role', 'combat'])).out.at(-1)).toBe(`${count} mechanics  (${command})`);
    const listed = (await gm(command.split(' ').slice(1))).out;
    expect(listed).toHaveLength(count);
    expect(listed.every((line) => line.includes('role:combat'))).toBe(true);
    expect((await gm(['skills', 'role', 'tooling'])).out.at(-1)).toBe('0 mechanics');
  });
});

describe('skills that choose mechanics', () => {
  it.each([
    'gm-new-game',
    'gm-improve-game',
    'gm-build-order',
    'gm-research',
    'gm-level-design',
    'gm-combat',
    'gm-progression',
  ])('%s names the search once', (name) => {
    const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
    expect(text.split('--kind mechanic')).toHaveLength(2);
  });
});
