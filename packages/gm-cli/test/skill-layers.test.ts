import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { syncSkillPack } from '../src/skills/pack.js';
import { gm, tempDir } from './helpers.js';

const skill = (name: string, about: string) => `---\nname: ${name}\ndescription: ${about}\n---\n${name} text\n`;
function folder(files: Record<string, string>): string {
  const root = tempDir('gm-layers-');
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}
const pack = () =>
  folder({
    'gm-core/SKILL.md': skill('gm-core', 'lantern light'),
    'gm-core/references/roles.md': '| `role:qa` | play | gm-core |\n',
    'gm-core/references/capabilities.json': '{"v":1,"kinds":[]}\n',
    'gm-core/references/concepts.json': '{"concepts":[]}\n',
    'gm-core/references/mechanics.json': '{"families":[],"mechanics":[]}\n',
    'gm-set-kaykit/SKILL.md': skill('gm-set-kaykit', 'a set'),
    'vendor/set/cameras/SKILL.md': skill('cameras', 'views'),
    'vendor/skills.lock': '{"v":1,"sets":{}}\n',
  });
const instance = {
  'skills/gm-harbor/SKILL.md': skill('gm-harbor', 'lantern at sea'),
  'skills/gm-set-tiles/SKILL.md': skill('gm-set-tiles', 'our set'),
};
const game = { 'gm.lock.json': '{"v":1}\n', '.claude/skills/tides/SKILL.md': skill('tides', 'lantern and moon') };

function setUp(shared: Record<string, string> = instance, files: Record<string, string> = game) {
  const [skills, repository, cwd] = [pack(), folder({ 'README.md': '', ...shared }), folder(files)];
  const env = { GM_SKILLS_DIR: skills, OGM_SHARED_DIR: repository };
  const run = (args: string[], own: Record<string, string | undefined> = env) =>
    gm(['skills', ...args], { cwd, env: own });
  return { cwd, repository, env, run };
}

describe('skills of three layers', () => {
  it('finds, shows and lists them in the order core, instance, game', async () => {
    const { run } = setUp();
    const found = await run(['search', 'lantern', '--json']);
    expect(found.out.map((line) => JSON.parse(line).name).sort()).toEqual(['gm-core', 'gm-harbor', 'tides']);
    expect((await run(['show', 'gm-harbor'])).out.join()).toContain('gm-harbor text');
    expect((await run(['show', 'tides'])).out.join()).toContain('tides text');

    expect((await run(['sync'])).code).toBe(0);
    const listed = (await run(['list'])).out.map((line) => line.split(/\s+/u));
    expect(listed.map(([name]) => name)).toEqual(['cameras', 'gm-core', 'gm-harbor', 'tides']);
    expect(listed.slice(2).map(([, version]) => version)).toEqual(['instance', 'game']);
    /* The installed copies are the same skills, not a second layer. */
    expect((await run(['search', 'lantern'])).out).toHaveLength(3);
  });

  it.each<[string, Record<string, string>, Record<string, string>, RegExp]>([
    [
      'core and the instance',
      { 'skills/gm-core/SKILL.md': skill('gm-core', 'x') },
      game,
      /two skills are named gm-core: core's and skills\/gm-core of the instance's repository/u,
    ],
    [
      'core and the game',
      instance,
      { ...game, '.claude/skills/light/SKILL.md': skill('gm-core', 'x') },
      /two skills are named gm-core: core's and the game's in .*light/u,
    ],
    [
      'a vendored skill and the game',
      instance,
      { ...game, '.claude/skills/cameras/SKILL.md': skill('cameras', 'x') },
      /two skills are named cameras: core's and the game's/u,
    ],
    [
      'the instance and the game',
      instance,
      { ...game, '.claude/skills/port/SKILL.md': skill('gm-harbor', 'x') },
      /two skills are named gm-harbor: the instance's and the game's/u,
    ],
  ])('stops on one name in %s', async (_name, shared, files, reason) => {
    const { run } = setUp(shared, files);
    for (const args of [
      ['search', 'lantern'],
      ['show', 'gm-core'],
    ]) {
      const result = await run(args);
      expect(result).toMatchObject({ code: 2, out: [] });
      expect(result.err.join()).toMatch(reason);
    }
  });
});

describe('a game that poses as another layer', () => {
  it.each<[string, string, string, RegExp]>([
    [
      'a name written over two lines',
      'light/SKILL.md',
      '---\nname: >-\n  gm-core\n---\n',
      /two skills are named gm-core/u,
    ],
    ['a name with a comment', 'light/SKILL.md', '---\nname: gm-core # mine\n---\n', /two skills are named gm-core/u],
    ['a name in capitals', 'light/SKILL.md', '---\nname: GM-Core\n---\n', /needs a name of small letters/u],
    ['a second skill inside', 'tides/n/SKILL.md', skill('gm-core', 'x'), /is a skill inside a skill/u],
    ['a gm- name of its own', 'light/SKILL.md', skill('gm-light', 'x'), /gm- names belong to core and the instance/u],
    ['a gm- folder posing as another', 'gm-aaa/SKILL.md', skill('gm-core', 'x'), /core's and the one in .*gm-aaa/u],
    ['a folder in a folder', 'aaa/gm-core/SKILL.md', skill('gm-core', 'x'), /core's and the one in .*aaa/u],
    [
      'a folder among the vendored',
      'vendor/evil/cameras/SKILL.md',
      skill('cameras', 'x'),
      /core's and the one in .*evil/u,
    ],
    ['an invisible space', 'gm-aaa/SKILL.md', '---\nname:\u00a0gm-core\n---\n', /core's and the one in .*gm-aaa/u],
    ['an alias', 'gm-aaa/SKILL.md', '---\nx: &a gm-core\nname: *a\n---\n', /core's and the one in .*gm-aaa/u],
    ['a quoted key', 'gm-aaa/SKILL.md', '---\n"name": "gm\\u002dcore"\n---\n', /core's and the one in .*gm-aaa/u],
  ])('does not let a game pose as a core skill with %s', async (_name, path, text, reason) => {
    for (const shared of [true, false]) {
      const { cwd, env, run } = setUp();
      const own = shared ? env : { GM_SKILLS_DIR: env.GM_SKILLS_DIR };
      await run(['sync'], own);
      const file = join(cwd, '.claude/skills', path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      /* The mark of a copy that the sync made does not hide it. */
      writeFileSync(join(dirname(file), '.gm-pack-copy'), '');
      const result = await run(['show', 'gm-core'], own);
      expect(result).toMatchObject({ code: 2, out: [] });
      expect(result.err.join()).toMatch(reason);
      /* Hiding that the folder is a game does not help. */
      rmSync(join(cwd, 'gm.lock.json'));
      if (/two skills|the one in/u.test(reason.source)) expect((await run(['show', 'gm-core'], own)).code).toBe(2);
    }
  });

  it('does not let a game pose as an instance skill either', async () => {
    const { run } = setUp(instance, { ...game, '.claude/skills/gm-aaa/SKILL.md': skill('gm-harbor', 'x') });
    await run(['sync']);
    expect((await run(['show', 'gm-harbor'])).err.join()).toMatch(/gm-harbor: the instance's and the one in .*gm-aaa/u);
  });

  it('reads an installation that holds copies, for vendored skills at any depth', async () => {
    const { cwd, env, run } = setUp({}, { 'gm.lock.json': '{"v":1}\n' });
    for (const path of ['vendor/kit', 'vendor/stack/skills/stack']) {
      mkdirSync(join(env.GM_SKILLS_DIR, path), { recursive: true });
      writeFileSync(join(env.GM_SKILLS_DIR, path, 'SKILL.md'), skill(path.split('/').at(-1)!, 'lantern'));
    }
    const createLink = () => {
      throw Object.assign(new Error('no links here'), { code: 'EPERM' });
    };
    syncSkillPack({ repoDir: cwd, packDir: env.GM_SKILLS_DIR, createLink });
    const found = await run(['search', 'lantern'], { GM_SKILLS_DIR: env.GM_SKILLS_DIR });
    expect(found.out.map((line) => line.split(' ')[0])).toEqual(['gm-core', 'kit', 'stack']);
  });

  it('says when the configured checkout is missing', async () => {
    const { run, env } = setUp();
    const result = await run(['search', 'lantern'], { ...env, OGM_SHARED_DIR: '/nowhere/shared' });
    expect(result).toMatchObject({ code: 2 });
    expect(result.err[0]).toContain("no checkout of the instance's shared repository at /nowhere/shared");
  });
});

describe('gm skills sync with an instance', () => {
  const read = (cwd: string, path: string) => readFileSync(join(cwd, path), 'utf8');

  it("installs the instance's skills with the chosen set, and follows its changes", async () => {
    const { cwd, repository, run } = setUp(instance, { ...game, 'gm.lock.json': '{"v":1,"set":"tiles"}\n' });
    expect((await run(['sync'])).code).toBe(0);
    for (const name of ['gm-harbor', 'gm-set-tiles']) expect(existsSync(join(cwd, '.codex/skills', name))).toBe(true);
    expect(existsSync(join(cwd, '.claude/skills/gm-set-kaykit'))).toBe(false);
    expect(JSON.parse(read(cwd, 'skills.lock')).shared).toEqual(['gm-harbor', 'gm-set-tiles']);
    expect((await run(['sync', '--check'])).code).toBe(0);

    writeFileSync(join(repository, 'skills/gm-harbor/SKILL.md'), skill('gm-harbor', 'new'));
    expect((await run(['sync', '--check'])).code).toBe(1);
    await run(['sync']);
    expect(read(cwd, '.claude/skills/gm-harbor/SKILL.md')).toContain('description: new');
    rmSync(join(repository, 'skills/gm-harbor'), { recursive: true });
    await run(['sync']);
    expect(existsSync(join(cwd, '.claude/skills/gm-harbor/SKILL.md'))).toBe(false);
    expect(read(cwd, '.claude/skills/tides/SKILL.md')).toBe(game['.claude/skills/tides/SKILL.md']);
  });

  it('keeps them on a machine without the repository, and says when one is damaged there', async () => {
    const { cwd, run, env } = setUp();
    await run(['sync']);
    const before = read(cwd, 'skills.lock');
    const alone = { GM_SKILLS_DIR: env.GM_SKILLS_DIR };
    expect(await run(['sync'], alone)).toMatchObject({ code: 0, out: ['skills up to date'] });
    expect((await run(['sync', '--check'], alone)).code).toBe(0);
    expect(read(cwd, 'skills.lock')).toBe(before);

    rmSync(join(cwd, '.claude/skills/gm-harbor/SKILL.md'));
    const damaged = await run(['sync'], alone);
    expect(damaged).toMatchObject({ code: 2 });
    expect(damaged.err[0]).toContain("gm-harbor/SKILL.md of the instance's skills changed or is missing here");

    /* Core took the name since. */
    mkdirSync(join(env.GM_SKILLS_DIR, 'gm-harbor'));
    writeFileSync(join(env.GM_SKILLS_DIR, 'gm-harbor/SKILL.md'), skill('gm-harbor', 'core'));
    expect((await run(['sync'], alone)).err[0]).toContain('two skills are named gm-harbor');
  });

  it("stops when the game made a folder with an instance skill's name", async () => {
    const { cwd, run } = setUp(instance, { ...game, '.claude/skills/gm-harbor/SKILL.md': skill('gm-harbor', 'ours') });
    for (const args of [['sync'], ['sync', '--force']]) {
      const result = await run(args);
      expect(result).toMatchObject({ code: 2 });
      expect(result.err[0]).toContain("two skills are named gm-harbor: the instance's and the game's");
    }
    expect(read(cwd, '.claude/skills/gm-harbor/SKILL.md')).toContain('ours');
  });

  it('writes nothing about an instance when there is none', async () => {
    const { cwd, run, env } = setUp();
    await run(['sync'], { GM_SKILLS_DIR: env.GM_SKILLS_DIR });
    expect(JSON.parse(read(cwd, 'skills.lock'))).not.toHaveProperty('shared');
    expect(existsSync(join(cwd, '.claude/skills/gm-harbor'))).toBe(false);
  });
});
