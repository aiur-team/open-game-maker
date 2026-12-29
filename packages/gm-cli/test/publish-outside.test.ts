import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { closedBuildArgs, hiddenInHome, OutsideWork, splitAssetBuild, toolRoots } from '../src/publish-outside.js';
import { writePublishSandbox } from '../src/publish-sandbox.js';
import { tempDir } from './helpers.js';

const work = (kind: 'preview' | 'publish' = 'preview') => new OutsideWork(kind, async () => undefined);

it("takes the studio's asset step out of a build and leaves the rest to the game", () => {
  const script = 'gm build assets --tier desktop,mobile --out public/a && tsc -b && vite build';
  expect(splitAssetBuild(script)).toEqual({
    assets: [['--tier', 'desktop,mobile', '--out', 'public/a']],
    rest: 'tsc -b && vite build',
  });
  expect(closedBuildArgs(script, false, false)).toEqual([
    ...['exec', 'sh', '-c', 'tsc -b && vite build --base=./ --mode=published'],
  ]);
  expect(closedBuildArgs('gm build assets', false, false)).toEqual(['exec', 'sh', '-c', 'true']);
});

it('never runs anything but plain words as the studio', () => {
  for (const script of [
    ...['gm build assets; cat /etc/passwd', 'gm build assets $(id)', 'gm build assets | tee x', 'gm build assets `id`'],
    ...["gm build assets --out 'a b'", 'X=1 gm build assets', 'gm build assets > x', 'gm build assetsx'],
  ])
    expect(splitAssetBuild(script)).toEqual({ assets: [], rest: script });
});

it('hides all of a home but what a build needs, and never keeps the home itself', () => {
  const home = tempDir('gm-hidden-');
  const elsewhere = tempDir('gm-elsewhere-');
  for (const folder of ['.ssh', 'core/packages', 'other', '.local/share/pnpm/store', '.local/share/keyrings'])
    mkdirSync(join(home, folder), { recursive: true });
  writeFileSync(join(home, '.netrc'), 'secret');
  symlinkSync(elsewhere, join(home, 'library'));
  const keep = [join(home, 'core'), join(home, '.local/share/pnpm'), home, '/'];
  expect(hiddenInHome(home, keep).sort()).toEqual(
    [
      ...[join(home, '.netrc'), join(home, '.ssh'), join(home, '.local/share/keyrings'), join(home, 'other')],
      elsewhere,
    ].sort(),
  );
});

it('keeps the programs that a tool from npm starts itself', () => {
  const home = tempDir('gm-tools-');
  const packages = join(home, 'tools/lib/node_modules');
  for (const folder of [join(packages, '@openai/codex/bin'), join(packages, '@openai/codex-linux'), join(home, 'bin')])
    mkdirSync(folder, { recursive: true });
  writeFileSync(join(packages, '@openai/codex/bin/codex.js'), '');
  symlinkSync(join(packages, '@openai/codex/bin/codex.js'), join(home, 'bin/codex'));
  expect(toolRoots(join(home, 'bin'), home)).toEqual(expect.arrayContaining([join(home, 'bin'), packages]));
});

it("opens the studio's checkout to the asset step alone, and the shared store to no build", () => {
  const profile = tempDir('gm-profile-');
  const outside = { core: '/home/me/core', hidden: ['/home/me/.netrc'] };
  writePublishSandbox(
    profile,
    '/home/me',
    '/home/me/w',
    '/home/me/w/game',
    [],
    ['/home/me/w/staged'],
    '/store',
    '/npm',
    outside,
  );
  const sections = readFileSync(join(profile, 'config.toml'), 'utf8')
    .split(/^\[permissions\.(?=\w+\]$)/mu)
    .slice(1);
  const of = (name: string) => sections.find((section) => section.startsWith(`${name}]`))!;
  for (const name of ['gamebuilder', 'gameinstall', 'npminstall', 'gametest', 'gameassets'])
    expect(of(name)).toContain('"/home/me/.netrc" = "deny"');
  for (const name of ['gamebuilder', 'gameinstall', 'npminstall', 'gametest'])
    expect(of(name)).toContain('"/home/me/core" = "deny"');
  expect(of('gameassets')).not.toContain('"/home/me/core" = "deny"');
  expect(of('gameassets')).toContain('"/home/me/core/assets-local" = "deny"');
  expect(of('gameassets')).not.toContain('enabled = true');
  for (const name of ['gamebuilder', 'gametest', 'gameassets']) expect(of(name)).not.toContain('/store');
});

it("tells nothing of the host, and nothing at all once the game's code has run", () => {
  const change = work();
  change.at('release notes', true);
  change.say('no note in /home/me/.local/state/ogm/publish/x/games/blobs/manifest.json');
  expect(change.refusal(new Error('fix "Release note: gameplay"'))).toEqual({
    check: 'release notes',
    detail: 'no note in manifest.json\nfix "Release note: gameplay"',
  });
  change.at('dependency install', false);
  change.refused('pnpm run build');
  change.say('printed by the build');
  expect(change.refusal(new Error('printed by the build'))).toEqual({ check: 'pnpm run build' });
});
