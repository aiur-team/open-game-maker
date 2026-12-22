import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  corePinDirectory,
  corePinRecord,
  readCorePinRecord,
  writeCorePinRecord,
} from '@ogm/game-repo-template/core-pin-record';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';
import { git } from './publish-game-fixture.js';

const build = vi.hoisted(() => vi.fn());
vi.mock('@ogm/game-repo-template/core-pin-build', () => ({ buildCorePinRecord: build }));

const sha = 'a1b2'.repeat(10);
const archive = 'vendor/core/a1b2a1b2a1b2/gm-sdk.tgz';
const files = [
  { path: 'vendor/core.json', content: JSON.stringify({ v: 1, core: { sha, packages: { '@gm/sdk': {} } } }) },
  { path: archive, content: 'packed by the host' },
];
const built = corePinRecord(sha, files);
beforeEach(() => {
  build.mockReset().mockResolvedValue(built);
});

function fixture(prefix: '' | 'ogm/') {
  const home = tempDir('games-core-pin-');
  const checkout = join(home, 'game');
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(checkout, prefix + path)), { recursive: true });
    writeFileSync(join(checkout, prefix + path), content);
  };
  const commit = () => {
    git(checkout, 'add', '-A');
    git(checkout, 'commit', '-qm', 'fixture');
  };
  mkdirSync(checkout);
  git(checkout, 'init', '-q');
  write('gm.manifest.json', '{}');
  for (const file of files) write(file.path, file.content);
  commit();
  const record = (...args: string[]) => gm(['games', 'core-pin', '--checkout', checkout, ...args], { home });
  return {
    checkout,
    write,
    commit,
    record,
    records: corePinDirectory(home),
    scratch: join(home, '.local/state/ogm/core-pins'),
  };
}

describe.each(['', 'ogm/'] as const)('gm games core-pin for a package in "%s"', (prefix) => {
  it("records the host's build of the commit the game pins", async () => {
    const f = fixture(prefix);
    f.write(archive, 'an uncommitted change is not what the game vendors');
    const result = await f.record();
    expect(result).toMatchObject({ code: 0, err: [] });
    expect(result.out.join('\n')).toContain(`recorded core ${sha}`);
    expect(build).toHaveBeenCalledWith({ sha, packages: ['@gm/sdk'], scratch: expect.any(String) as string });
    expect(readCorePinRecord(f.records, built.key)).toEqual(built.record);
    expect(readdirSync(f.scratch)).toEqual([]);
  });

  it('keeps the host bytes and fails when the game commits others', async () => {
    const f = fixture(prefix);
    f.write(archive, 'packed by the game');
    f.commit();
    const result = await f.record('--json');
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out.join(''))).toEqual({
      core: sha,
      record: built.key,
      matches: false,
      problem: `${archive} does not match the host build of core a1b2a1b2a1b2`,
    });
    expect(readCorePinRecord(f.records, built.key)).toEqual(built.record);
    // An earlier commit can be named, and still matches.
    expect((await f.record('--sha', 'HEAD~1')).code).toBe(0);
  });
});

it('records nothing when the build refuses the commit', async () => {
  const f = fixture('');
  build.mockRejectedValue(new Error('core a1b2a1b2a1b2 is not on core main'));
  const result = await f.record();
  expect(result.code).toBe(1);
  expect(result.err.join('\n')).toContain('no core pin recorded: core a1b2a1b2a1b2 is not on core main');
  expect(existsSync(f.records)).toBe(false);
  expect(readdirSync(f.scratch)).toEqual([]);
});

it('replaces a record of the same pin file with the new build', async () => {
  const f = fixture('');
  const stale = corePinRecord(sha, [files[0]!, { ...files[1]!, content: 'an older host build' }]);
  writeCorePinRecord(f.records, stale);
  expect((await f.record()).code).toBe(0);
  expect(readCorePinRecord(f.records, built.key)).toEqual(built.record);
});

it('explains a checkout or commit without a pin', async () => {
  const f = fixture('');
  expect(await f.record('--sha', 'missing')).toMatchObject({ code: 2 });
  f.write('vendor/core.json', '{"core":');
  f.commit();
  expect((await f.record()).err.join('\n')).toContain('vendor/core.json is not a core pin');
  git(f.checkout, 'rm', '-q', 'vendor/core.json');
  f.commit();
  expect((await f.record()).err.join('\n')).toContain('has no vendor/core.json');
  expect(build).not.toHaveBeenCalled();
});
