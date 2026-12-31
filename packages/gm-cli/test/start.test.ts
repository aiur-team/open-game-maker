import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { startGame, type StartOptions } from '../src/start-game.js';
import { gm, tempDir } from './helpers.js';

const SHA = '3cef9ec65caaf2dfa51649cc8befb9a916c8487b';

/** The `core/` folder of an installed gm. */
function core(tamper = false): string {
  const dir = tempDir('gm-start-core-');
  const packages = Object.fromEntries(
    ['@gm/sdk', '@ogm/contracts', '@ogm/iframe-bridge'].map((name) => {
      const file = `${name.slice(1).replace('/', '-')}-0.0.0-core.3cef9ec65caa.tgz`;
      writeFileSync(join(dir, file), tamper ? 'other bytes' : name);
      const integrity = `sha512-${createHash('sha512').update(name).digest('base64')}`;
      return [name, { bytes: name.length, file: `vendor/core/3cef9ec65caa/${file}`, integrity, version: '0.0.0' }];
    }),
  );
  writeFileSync(join(dir, 'core.json'), JSON.stringify({ v: 1, core: { sha: SHA, packages } }));
  return dir;
}

async function start(
  cwd: string,
  args: string[],
  options: StartOptions = {},
  flags: Record<string, unknown> = {},
  home = tempDir('gm-start-home-'),
) {
  const out: string[] = [];
  const ctx = { cwd, home, env: { PATH: '' }, skillsDir: null, out: (line: string) => out.push(line), emit: () => {} };
  const code = await startGame(ctx as never, args, flags, { core: core(), node: '24.1.0', ...options });
  return { code, out: out.join('\n') };
}

const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

it('makes a game that names no studio checkout and says what to do next', async () => {
  const cwd = tempDir('gm-start-');
  const { code, out } = await start(cwd, ['star-garden']);
  const game = join(cwd, 'star-garden');
  expect(code).toBe(0);

  const manifest = json(join(game, 'package.json'));
  expect(manifest).toMatchObject({ name: 'star-garden', packageManager: 'pnpm@10.33.0' });
  expect(manifest.dependencies).toHaveProperty('three');
  const vendored = manifest.dependencies['@gm/sdk'].replace('file:', '');
  expect(readFileSync(join(game, vendored), 'utf8')).toBe('@gm/sdk');
  expect(Object.keys(manifest.pnpm.overrides)).toEqual(['@gm/sdk', '@ogm/contracts', '@ogm/iframe-bridge']);
  expect(readFileSync(join(game, 'package.json'), 'utf8')).not.toContain('workspace:');
  const tsconfig = json(join(game, 'tsconfig.json'));
  expect(tsconfig).not.toHaveProperty('extends');
  expect(tsconfig).not.toHaveProperty('references');
  expect(tsconfig.compilerOptions).toMatchObject({ strict: true, moduleResolution: 'NodeNext' });
  expect(json(join(game, 'vendor/core.json')).core.sha).toBe(SHA);
  expect(json(join(game, 'gm.lock.json'))).toMatchObject({ v: 1, template: 'game-3d', core: { sha: SHA } });
  expect(existsSync(join(game, 'node_modules'))).toBe(false);
  expect(existsSync(join(game, '.git'))).toBe(true);

  expect(readFileSync(join(game, 'CLAUDE.md'), 'utf8')).toBe('@AGENTS.md\n');
  expect(readFileSync(join(game, 'AGENTS.md'), 'utf8')).toMatch(/\| When \| Read \|[\s\S]*gm-new-game/u);
  for (const client of ['.claude', '.codex', '.agents'])
    expect(existsSync(join(game, client, 'skills/gm-core/SKILL.md')), client).toBe(true);

  expect(out).toMatch(/sign-in: none; .*gm login/u);
  expect(out).toContain('npm install -g pnpm@10.33.0');
  for (const step of ['cd star-garden', 'pnpm install', 'pnpm test', 'pnpm dev', 'AGENTS.md'])
    expect(out).toContain(step);
});

it('opens a game that exists without touching its files', async () => {
  const cwd = tempDir('gm-start-open-');
  await start(cwd, ['pond'], {}, { engine: '2d' });
  const game = join(cwd, 'pond');
  expect(json(join(game, 'package.json')).dependencies).toHaveProperty('phaser');
  writeFileSync(join(game, 'AGENTS.md'), 'ours\n');
  writeFileSync(join(game, 'package.json'), '{"name":"changed"}\n');
  const home = tempDir('gm-start-home-');
  mkdirSync(join(home, '.config/ogm/agent'), { recursive: true });
  writeFileSync(join(home, '.config/ogm/agent/credential.json'), '{"v":1,"app":"https://app.example"}');
  const { code, out } = await start(game, [], {}, {}, home);
  expect(code).toBe(0);
  expect(out).toContain('opened');
  expect(out).toContain('sign-in: this computer is signed in at https://app.example');
  expect(readFileSync(join(game, 'AGENTS.md'), 'utf8')).toBe('ours\n');
  expect(readFileSync(join(game, 'package.json'), 'utf8')).toBe('{"name":"changed"}\n');
});

it('refuses, without leaving anything behind, what it cannot do', async () => {
  const cwd = tempDir('gm-start-refuse-');
  mkdirSync(join(cwd, 'full'));
  writeFileSync(join(cwd, 'full/notes.txt'), 'mine\n');
  await expect(start(cwd, ['full'])).rejects.toThrow(/not empty and holds no game/u);
  await expect(start(cwd, ['Bad Name'])).rejects.toThrow(/invalid game name/u);
  await expect(start(cwd, ['a'], {}, { engine: 'godot' })).rejects.toThrow(/3d, 2d, multiplayer/u);
  await expect(start(cwd, ['a'], { node: '22.9.0' })).rejects.toThrow(/Node 24 or newer.*22\.9\.0/u);
  await expect(start(cwd, ['a'], { core: core(true) })).rejects.toThrow(/does not match its checksum/u);
  await expect(start(cwd, ['a'], { core: join(cwd, 'none') })).rejects.toThrow(/studio checkout/u);
  await expect(start(cwd, [])).rejects.toThrow(/gm start my-game/u);
  expect(existsSync(join(cwd, 'a'))).toBe(false);
});

it("lists the developer's commands first and the studio's under `gm help studio`", async () => {
  const names = (lines: string[]) => lines.flatMap((line) => /^ {2}(\S.*?) {2,}/u.exec(line)?.[1] ?? []);
  const { out } = await gm(['help']);
  const studio = names((await gm(['help', 'studio'])).out);
  const own = names(out);
  expect(own[0]).toBe('start');
  expect(own).toEqual(expect.arrayContaining(['check', 'login', 'logout', 'run', 'test', 'skills show', 'whoami']));
  expect(own.length).toBeLessThan(30);
  expect(out.join('\n')).toContain('gm help studio');
  expect(studio).toEqual(expect.arrayContaining(['executor', 'games register', 'qa two-devices']));
  expect(studio.filter((name) => own.includes(name))).toEqual([]);
});
