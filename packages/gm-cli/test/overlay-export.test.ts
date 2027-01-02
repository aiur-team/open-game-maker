import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { AssetsLock } from '@ogm/contracts';
import { expect, it } from 'vitest';

import type { GmContext } from '../src/command.js';
import { songFinder } from '../src/trailer-songs.js';
import { gm, tempDir } from './helpers.js';
import { portableFixture } from './portable-export-fixture.js';

/** The portable fixture game as `ogm/` of a fork, with its one picture locked at `path` of the repository. */
async function overlayGame(path: string) {
  const fixture = await portableFixture();
  const root = tempDir('overlay-export-');
  const ogm = join(root, 'ogm');
  const moved = ['.git', 'assets'].map((name) => join(fixture.cwd, name));
  cpSync(fixture.cwd, ogm, { recursive: true, filter: (from) => !moved.includes(from) });
  writeFileSync(join(root, 'package.json'), '{"name":"upstream"}');
  writeFileSync(join(ogm, 'source.json'), '{"ogmDir":"ogm"}');
  const lock = JSON.parse(readFileSync(join(ogm, 'assets.lock.json'), 'utf8')) as AssetsLock;
  lock.assets[0]!.path = path;
  writeFileSync(join(ogm, 'assets.lock.json'), JSON.stringify(lock));
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), fixture.icon);
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args]);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'game');
  mkdirSync(join(root, 'game'), { recursive: true });
  return { root, ogm };
}

it.each([
  ['ogm/assets/images/marker.png', '.'],
  ['ogm/assets/images/marker.png', 'ogm'],
  ['game/marker.png', '.'],
  ['game/marker.png', 'game'],
])(
  'gm export finds a picture locked as %s, from %s',
  async (path, place) => {
    const { root, ogm } = await overlayGame(path);
    const result = await gm(['export', '--profile', 'mini', '--build-id', 'one', '--json'], { cwd: join(root, place) });
    expect(result.code, [...result.out, ...result.err].join('\n')).toBe(0);
    expect(readdirSync(join(ogm, 'export'))).toEqual(['portable-signals-one-mini']);
    expect(existsSync(join(root, 'export'))).toBe(false);
  },
  60_000,
);

it('gm trailer --check finds a song locked in the upstream project', async () => {
  const song = Buffer.from('song');
  const sha = createHash('sha256').update(song).digest('hex');
  const { root, ogm } = await overlayGame('game/theme.ogg');
  const lock = JSON.parse(readFileSync(join(ogm, 'assets.lock.json'), 'utf8')) as AssetsLock;
  lock.assets[0]!.sha256 = sha;
  writeFileSync(join(ogm, 'assets.lock.json'), JSON.stringify(lock));
  writeFileSync(join(root, 'game/theme.ogg'), song);
  const record = join(ogm, 'trailer-landscape.music.json');
  writeFileSync(record, JSON.stringify({ sha256: sha }));
  const find = await songFinder({ assetsRoot: null, blobRoot: null } as GmContext, ogm, record, undefined, () => '');
  expect(find(sha)).toBe(join(root, 'game/theme.ogg'));
});
