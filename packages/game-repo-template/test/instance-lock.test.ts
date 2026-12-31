import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { env as hostEnv } from 'node:process';

import { integrityOf } from '@ogm/core-release';
import { afterEach, describe, expect, it } from 'vitest';

import { keepEntries, resolveLock } from '../src/instance-lock.js';

const lock = (...entries: string[]) =>
  `lockfileVersion: '9.0'\n\npackages:\n\n${entries.join('\n')}\nsnapshots:\n\n  left@1.0.0: {}\n`;
const left = (extra = '') => `  left@1.0.0:\n    resolution: {integrity: sha512-a}\n${extra}`;
const pack = (sha: string) => `  '@gm/pack-example@file:${sha}.tgz':\n    resolution: {integrity: sha512-${sha}}\n`;

it('changes nothing about a package that stays, so no other game is affected', () => {
  const noticed = left('    deprecated: Use $& instead.\n');
  expect(keepEntries(lock(pack('one'), left()), lock(pack('two'), noticed))).toBe(lock(pack('two'), left()));
  expect(keepEntries(lock(pack('one'), noticed), lock(pack('two'), left()))).toBe(lock(pack('two'), noticed));
});

it('takes the new entry when the package itself changed', () => {
  const other = '  left@1.0.0:\n    resolution: {integrity: sha512-b}\n';
  expect(keepEntries(lock(left()), lock(other))).toBe(lock(other));
  const peers = left('    peerDependencies:\n      right: 1.0.0\n');
  expect(keepEntries(lock(left()), lock(peers))).toBe(lock(peers));
});

describe('the private copy a game is locked in', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  /** Locks a game with a `pnpm` that only counts its calls, so a refusal is known to come first. */
  async function locked(manifest: object, files: Record<string, string> = {}, archive?: object) {
    const root = mkdtempSync(join(tmpdir(), 'instance-lock-'));
    roots.push(root);
    const at = (path: string) => join(root, path);
    const put = (path: string, content: string) => {
      mkdirSync(dirname(at(path)), { recursive: true });
      writeFileSync(at(path), content);
    };
    put('bin/pnpm', '#!/bin/sh\necho started pnpm\nexit 1\n');
    execFileSync('chmod', ['+x', at('bin/pnpm')]);
    put('host/package.json', '{"name":"host-secret","version":"1.0.0"}');
    put('game/pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
    for (const [path, content] of Object.entries(files)) put(`game/${path}`, content);
    if (archive) {
      put('pack/package/package.json', JSON.stringify(archive));
      execFileSync('tar', ['-czf', at('game/a.tgz'), '-C', at('pack'), 'package']);
    }
    mkdirSync(at('work'));
    const env = { PATH: `${at('bin')}:/usr/bin:/bin`, HOME: at('home') };
    const game = { checkout: at('game'), lockFolder: '', game: '', names: [], files: [] };
    return resolveLock({ ...game, manifest: manifest as never, work: at('work'), env });
  }

  it.each([
    'file:../host',
    'file:..\\..\\host',
    'file:/etc',
    'link:~/host',
    'q/../../../host/h.tgz',
    '../host',
    '..',
    'http://127.0.0.1:9/p.tgz',
    'git+ssh://example.invalid/p.git',
    'studio/p',
  ])('refuses the dependency %s before pnpm starts', async (value) => {
    const refused = /is not an npm version or a file inside the repository|is outside the folder of the lockfile/u;
    await expect(locked({ dependencies: { p: value } })).rejects.toThrow(refused);
    await expect(locked({ pnpm: { overrides: { p: value } } })).rejects.toThrow(refused);
    const archive = { name: 'a', version: '1.0.0', dependencies: { p: value } };
    await expect(locked({ dependencies: { a: 'file:a.tgz' } }, {}, archive)).rejects.toThrow(refused);
  });

  it('lets versions, aliases and archives of the game through', async () => {
    const dependencies = {
      ...{ a: 'file:a.tgz', b: '^1.0.0 || >=2.0.0-0 <3', c: 'npm:@scope/c@~1.2.3', d: 'latest', e: '*' },
      f: 'workspace:*',
    };
    await expect(locked({ dependencies }, {}, { name: 'a', version: '1.0.0' })).rejects.toThrow('started pnpm');
  });

  it('shows pnpm only the manifest it checked, and writes the hash of the real archive', async () => {
    const root = mkdtempSync(join(tmpdir(), 'instance-lock-'));
    roots.push(root);
    const [game, pack, work] = ['game', 'pack', 'work'].map((name) => join(root, name)) as [string, string, string];
    for (const folder of [game, work, join(pack, 'package'), join(root, 'host')])
      mkdirSync(folder, { recursive: true });
    writeFileSync(join(root, 'host/package.json'), '{"name":"host-secret","version":"1.0.0"}');
    /* tar and pnpm read a manifest at the top of an archive differently. */
    const hidden = { name: 'a', version: '1.0.0', dependencies: { p: `file:${join(root, 'host')}` } };
    writeFileSync(join(pack, 'package.json'), JSON.stringify(hidden));
    writeFileSync(join(pack, 'package/package.json'), '{"name":"a","version":"1.0.0","bin":"a.js"}');
    execFileSync('tar', ['-czf', join(game, 'a.tgz'), '-C', pack, 'package/package.json', 'package.json']);
    writeFileSync(join(game, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\nimporters:\n  .: {}\n");
    const lock = await resolveLock({
      ...{ checkout: game, lockFolder: '', game: '', names: [], files: [], work },
      manifest: { dependencies: { a: 'file:a.tgz' } },
      env: { PATH: hostEnv.PATH, HOME: hostEnv.HOME, COREPACK_HOME: hostEnv.COREPACK_HOME },
    });
    expect(lock).not.toContain('host-secret');
    expect(lock).toContain(`integrity: ${integrityOf(readFileSync(join(game, 'a.tgz')))}, tarball: file:a.tgz`);
    expect(lock).toContain('hasBin: true');
  }, 60_000);

  it('refuses an importer that leads out of the repository', async () => {
    const lock = "lockfileVersion: '9.0'\nimporters:\n  ../host: {}\n";
    await expect(locked({}, { 'pnpm-lock.yaml': lock })).rejects.toThrow('is outside the folder of the lockfile');
  });
});
