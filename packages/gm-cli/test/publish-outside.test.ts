import { expect, it } from 'vitest';

import { closedBuildArgs, OutsideWork, splitAssetBuild } from '../src/publish-outside.js';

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
