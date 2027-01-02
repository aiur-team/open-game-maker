import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, describe, it } from 'vitest';

import { readResources } from '../src/skills/resources.js';
import { gm, tempDir } from './helpers.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SKILLS = join(ROOT, 'skills');
const REFERENCES = join(SKILLS, 'gm-core/references');
const resources = readResources(SKILLS);

const check = (folder = REFERENCES) => {
  const { status, stderr } = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/resources-page.mjs'), folder, '--check'],
    {
      encoding: 'utf8',
    },
  );
  return { status, stderr };
};

describe('resources.json (#5196)', () => {
  it('can be found by role and words, and its page is up to date', () => {
    expect(resources.length).toBeGreaterThan(480);
    expect(check()).toEqual({ status: 0, stderr: '' });
  });

  it('fails for a usable entry without a role or words, an unknown role and an old page', () => {
    const folder = join(tempDir('gm-resources-'), 'references');
    mkdirSync(folder);
    for (const file of ['resources.json', 'roles.md', 'external-resources.md'])
      cpSync(join(REFERENCES, file), join(folder, file));
    const file = join(folder, 'resources.json');
    const list = JSON.parse(readFileSync(file, 'utf8')) as { sections: { entries: Record<string, unknown>[] }[] };
    const [first, second] = list.sections[0]!.entries;
    Object.assign(first!, { roles: [], words: undefined });
    Object.assign(second!, { roles: ['role:painter'], line: 'Another line' });
    writeFileSync(file, JSON.stringify(list));
    const { status, stderr } = check(folder);
    expect(status).toBe(1);
    expect(stderr).toContain(`${String(first!.name)} can be used but has no role\n`);
    expect(stderr).toContain(`${String(first!.name)} can be used but has no words`);
    expect(stderr).toContain(`${String(second!.name)} names role:painter, which is not in roles.md`);
    expect(stderr).toContain('external-resources.md is out of date');
  });
});

/** The names `gm skills search` shows for an ask, best first. */
async function search(ask: string, ...flags: string[]): Promise<string[]> {
  const { out } = await gm(['skills', 'search', ...ask.split(' '), ...flags]);
  return out.filter((line) => !line.startsWith('+')).map((line) => line.split('  ')[0]!);
}

/** The start text of a ticket that carries the labels its title routes to, as the label workflow gives them. */
async function startText(title: string, given?: string[]): Promise<string> {
  const labels = given ?? (await gm(['skills', 'route', title])).out[0]!.split(' ');
  const dir = tempDir('gm-resources-gh-');
  const issue = { number: 7, title, body: '', labels: labels.map((name) => ({ name })) };
  writeFileSync(join(dir, 'gh'), `#!${process.execPath}\nconsole.log(${JSON.stringify(JSON.stringify(issue))});\n`);
  chmodSync(join(dir, 'gh'), 0o755);
  const env = { PATH: dir };
  const { code, out } = await gm(['skills', 'preload', '--ticket', '7'], { cwd: ROOT, env });
  expect(code).toBe(0);
  return out.join('\n');
}
const toolsOf = (text: string) =>
  [...(text.split('## Tools that fit this ticket\n')[1]?.split('\n## ')[0] ?? '').matchAll(/^- (.+?): /gmu)].map(
    ([, name]) => name!,
  );

/* A game maker's words; what the search must show among its first seven lines; the role; what the start text has. */
const ASKS: { ask: string; found: string[]; label: string; tools?: string[]; skill?: string }[] = [
  {
    ask: 'Add rain to my pixel game',
    found: ['pixelfx', 'xprite-phase'],
    label: 'role:vfx',
    tools: ['pixelfx', 'xprite-phase'],
  },
  { ask: 'Make the water reflect the trees', found: ['living water'], label: 'role:vfx', skill: 'living-water' },
  { ask: 'Make the sword hit feel heavy', found: ['gm-combat', 'gm-game-feel'], label: 'role:combat' },
  {
    ask: 'Crowd music that changes in a boss fight',
    found: ['adaptive music'],
    label: 'role:audio',
    skill: 'gm-audio',
  },
  {
    ask: 'I draw the level, you fill in the rest',
    found: ['Wave Function Collapse (mxgmn) + JS port'],
    label: 'role:setting',
    tools: ['Wave Function Collapse (mxgmn) + JS port'],
  },
  {
    ask: 'Add explosions with sparks',
    found: ['pixelfx', 'Effekseer'],
    label: 'role:vfx',
    tools: ['pixelfx', 'Effekseer for WebGL'],
  },
  { ask: 'Give the shopkeeper a voice', found: ['gm-voiceover'], label: 'role:audio', skill: 'gm-voiceover' },
  { ask: 'Give my hero a walking animation', found: ['gm-sprite'], label: 'role:sprite', skill: 'gm-sprite' },
  {
    ask: 'Make the title letters bounce in',
    found: ['anime.js', 'Motion'],
    label: 'role:ui',
    tools: ['CSS animations / Web Animations API', 'Motion'],
  },
  { ask: 'Make a trailer for my game', found: ['gm-trailer'], label: 'area:look', skill: 'gm-trailer' },
];

describe('what a game maker asks for', () => {
  it.each(ASKS)('$ask', async ({ ask, found, label, tools = [], skill = '' }) => {
    expect((await search(ask)).slice(0, 7)).toEqual(expect.arrayContaining(found));
    expect((await gm(['skills', 'route', ask])).out[0]!.split(' ')).toContain(label);
    const text = await startText(ask);
    expect(toolsOf(text)).toEqual(expect.arrayContaining(tools));
    expect(toolsOf(text).length).toBeLessThanOrEqual(3);
    expect(text).toContain(skill);
  });

  it('names a browser tool first for rain, and Wet Pixels first in a Godot game', async () => {
    const shown = await search('Add rain to my pixel game');
    expect(shown.indexOf('pixelfx')).toBeLessThan(shown.indexOf('Wet Pixels'));
    expect((await search('Add rain to my pixel game', '--engine', 'browser'))[0]).toBe('pixelfx');
    expect((await search('Add rain to my pixel game', '--engine', 'godot'))[0]).toBe('Wet Pixels');
    expect(toolsOf(await startText('Add rain to my pixel game'))).not.toContain('Wet Pixels');
    expect(toolsOf(await startText('Add rain to my pixel game in Godot'))[0]).toBe('Wet Pixels');
  });

  it('says nothing about tools when none fits the title or the roles', async () => {
    expect(await startText('The chest opens twice', ['area:play', 'role:gameplay'])).not.toContain('Tools that fit');
    expect(await startText('Add rain to the pixel town', ['area:sound', 'role:audio'])).not.toContain('Tools that fit');
    /* One word of a phrase, or a word that only starts like it, is not the phrase. */
    const chance = 'A reload can lose 30 seconds of a run, and the file type is refused with no sign of why';
    expect(toolsOf(await startText(chance, ['area:unsure']))).toEqual([]);
    const photo = 'Remove the old background job, and the photo is cut off at the feet';
    expect(toolsOf(await startText(photo, ['area:unsure']))).toEqual([]);
  });

  it('knows the GBA by its full name, and puts a tool in use before one that is only available', async () => {
    const port = await startText('Port the game to Game Boy Advance', ['area:plan', 'role:import-game']);
    expect(toolsOf(port)).toEqual(expect.arrayContaining(['Butano', 'mGBA']));
    expect(toolsOf(await startText('The gem icons are blurry', ['area:look', 'role:ui']))[0]).toBe('game-icons.net');
  });
});

describe('gm skills search --kind resource', () => {
  it('shows what was rejected only with --rejected, with the reason', async () => {
    expect(await search('Retro Diffusion', '--kind', 'resource')).not.toContain('Retro Diffusion');
    const { out } = await gm(['skills', 'search', 'Retro', 'Diffusion', '--rejected']);
    expect(out[0]).toMatch(/^Retro Diffusion {2}resource {2}.*\(rejected: 48 px default too small/u);
    expect((await search('Retro Diffusion', '--rejected', '--style', 'pixel'))[0]).toBe('Retro Diffusion');
  });

  it('refuses an engine or style it does not know', async () => {
    for (const [flag, value] of [
      ['--engine', 'phaser'],
      ['--style', 'pixel-art'],
    ] as const)
      expect(await gm(['skills', 'search', 'rain', flag, value])).toMatchObject({ code: 2, out: [] });
  });

  it('keeps one art style', async () => {
    const { out } = await gm(['skills', 'search', 'explosion', '--style', 'pixel', '--json', '--limit', '50']);
    const styles = out.map((line) => (JSON.parse(line) as { style?: string }).style);
    expect(styles).toContain('pixel');
    expect(styles).not.toContain('3d');
  });
});
