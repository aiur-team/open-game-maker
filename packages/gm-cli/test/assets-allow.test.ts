import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { serializeAssetAllowlist, serializeAssetPackRules, updateAssetAllowlist } from '@ogm/contracts';

import { gm, tempDir } from './helpers.js';
import { ORC, WALL, preparedLibrary } from './assets-fixture.js';
import {
  readAllowlist,
  readAssetDecisions,
  readPackRules,
  readSelection,
  withAllowlistLock,
  writeSelection,
} from '../src/assets-allowlist.js';

function gameWorkspace(): { root: string; game: string; file: string } {
  const root = tempDir();
  execFileSync('git', ['init', '-q', root]);
  const game = join(root, 'games', 'sample-game');
  mkdirSync(game, { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  return { root, game, file: join(root, 'games', 'sample-game', 'assets.allow.json') };
}

describe('gm assets allow', () => {
  it('fails closed and recovers selection and decision files after a write fails', () => {
    const { file } = gameWorkspace();
    mkdirSync(file, { recursive: true });
    const list = { version: 1 as const, assets: [{ id: ORC, addedBy: 'creator' }] };
    const rules = { version: 1 as const, packs: [{ id: 'kenney-mini-dungeon', addedBy: 'creator' }], excluded: [] };
    const decisions = {
      version: 1 as const,
      assets: [{ id: ORC, state: 'allowed' as const, at: '2026-12-01T00:00:00.000Z', decidedBy: 'creator' }],
    };
    expect(() => writeSelection(file, list, rules, decisions)).toThrow();
    expect(() => readPackRules(file)).toThrow('incomplete asset selection update');
    writeFileSync(`${file}.lock`, '');
    expect(() => withAllowlistLock(file, () => {})).toThrow('remove it if no gm assets allow is running');
    rmSync(`${file}.lock`);
    rmdirSync(file);
    withAllowlistLock(file, () => expect(readAllowlist(file)).toEqual(list));
    expect(readPackRules(file)).toEqual({ ...rules, revision: expect.any(String) });
    expect(readAssetDecisions(file)).toEqual(decisions);
  });

  it('does not overwrite an existing transaction while staging another', () => {
    const { file } = gameWorkspace();
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(`${file}.transaction`, 'existing');
    expect(() => writeSelection(file, { version: 1, assets: [] }, { version: 1, packs: [], excluded: [] })).toThrow();
    expect(readFileSync(`${file}.transaction`, 'utf8')).toBe('existing');
    expect(() => readAllowlist(file)).toThrow('incomplete asset selection update');
  });

  it('retries a snapshot if a two-file update finishes between its reads', () => {
    const oldRules = { version: 1 as const, packs: [], excluded: [], revision: 'old' };
    const newRules = { version: 1 as const, packs: [], excluded: ['one'], revision: 'new' };
    let calls = 0;
    const snapshot = readSelection('unused', {
      rules: () => (++calls === 1 ? oldRules : newRules),
      list: () => ({ version: 1, assets: calls === 1 ? [{ id: 'one', addedBy: 'creator' }] : [] }),
    });
    expect(snapshot).toEqual({ list: { version: 1, assets: [] }, rules: newRules });
  });

  it('reads a selection without writing in a read-only directory', () => {
    const { file } = gameWorkspace();
    const directory = join(file, '..');
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, serializeAssetAllowlist({ version: 1, assets: [] }));
    chmodSync(directory, 0o555);
    try {
      expect(readSelection(file)).toEqual({
        list: { version: 1, assets: [] },
        rules: { version: 1, packs: [], excluded: [] },
      });
    } finally {
      chmodSync(directory, 0o755);
    }
  });
  it('adds, lists, and removes entries in the game-owned file', async () => {
    const { game, file } = gameWorkspace();
    const env = { OGM_ASSETS_ROOT: preparedLibrary() };
    expect(
      (await gm(['assets', 'allow', WALL, ORC, '--added-by', 'creator', '--note', 'fits'], { cwd: game, env })).code,
    ).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      version: 1,
      assets: [
        { id: ORC, addedBy: 'creator', note: 'fits' },
        { id: WALL, addedBy: 'creator', note: 'fits' },
      ],
    });
    expect(readFileSync(file, 'utf8')).toBe(
      serializeAssetAllowlist(
        updateAssetAllowlist({ version: 1, assets: [] }, [
          { id: WALL, addedBy: 'creator', note: 'fits' },
          { id: ORC, addedBy: 'creator', note: 'fits' },
        ]),
      ),
    );
    expect((await gm(['assets', 'allow', '--list'], { cwd: game })).out).toEqual([
      `${ORC}  creator  fits`,
      `${WALL}  creator  fits`,
    ]);
    expect((await gm(['assets', 'allow', '--remove', ORC], { cwd: game })).code).toBe(0);
    expect((await gm(['assets', 'allow', '--list'], { cwd: game })).out).toEqual([`${WALL}  creator  fits`]);
  });

  it('clears a stale dislike when the CLI removes an allowed asset', async () => {
    const { game, file } = gameWorkspace();
    const decisions = join(file, '..', 'assets.decisions.json');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, serializeAssetAllowlist({ version: 1, assets: [{ id: ORC, addedBy: 'creator' }] }));
    writeFileSync(
      decisions,
      JSON.stringify({
        version: 1,
        assets: [{ id: ORC, state: 'disliked', at: '2026-12-01T00:00:00.000Z', decidedBy: 'creator' }],
      }),
    );
    expect((await gm(['assets', 'allow', '--remove', ORC, '--added-by', 'creator'], { cwd: game })).code).toBe(0);
    expect(JSON.parse(readFileSync(decisions, 'utf8')).assets[0]).toMatchObject({ id: ORC, state: 'not-yet' });
  }, 120_000);

  it('preserves an active dislike on a no-op removal and reports its provenance', async () => {
    const { game, file } = gameWorkspace();
    mkdirSync(join(file, '..'), { recursive: true });
    const prior = {
      id: ORC,
      state: 'disliked',
      at: '2026-12-01T00:00:00.000Z',
      decidedBy: 'creator',
      note: 'Not the right look',
      sourceCard: 'review-42',
    };
    const path = join(file, '..', 'assets.decisions.json');
    writeFileSync(path, JSON.stringify({ version: 1, assets: [prior] }));
    expect((await gm(['assets', 'allow', '--remove', ORC], { cwd: game })).code).toBe(0);
    expect(JSON.parse(readFileSync(path, 'utf8')).assets).toEqual([prior]);
    const result = await gm(['assets', 'allow', '--decision', ORC, '--json'], { cwd: game });
    expect(result.code, result.err.join('\n')).toBe(0);
    expect(JSON.parse(result.out[0]!)).toEqual(prior);
  }, 120_000);

  it('does not overwrite existing attribution or replace malformed files', async () => {
    const { game, file } = gameWorkspace();
    const env = { OGM_ASSETS_ROOT: preparedLibrary() };
    expect((await gm(['assets', 'allow', 'missing'], { cwd: game, env })).code).not.toBe(0);
    await gm(['assets', 'allow', ORC, '--added-by', 'creator'], { cwd: game, env });
    await gm(['assets', 'allow', ORC, '--added-by', 'agent'], { cwd: game, env });
    expect((await gm(['assets', 'allow', '--list'], { cwd: game })).out).toEqual([`${ORC}  creator`]);
    writeFileSync(file, '{invalid');
    expect((await gm(['assets', 'allow', ORC], { cwd: game, env })).code).not.toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('{invalid');
  });

  it('rejects quarantined and rejected cards even when their ids are known', async () => {
    for (const status of ['quarantined', 'rejected']) {
      const { game } = gameWorkspace();
      const root = preparedLibrary();
      const cardFile = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
      const card = JSON.parse(readFileSync(cardFile, 'utf8')) as Record<string, unknown>;
      writeFileSync(cardFile, JSON.stringify({ ...card, status }));
      expect((await gm(['assets', 'allow', ORC], { cwd: game, env: { OGM_ASSETS_ROOT: root } })).code).not.toBe(0);
    }
  });

  it('limits search to the allowlist', async () => {
    const { game } = gameWorkspace();
    const env = { OGM_ASSETS_ROOT: preparedLibrary() };
    await gm(['assets', 'allow', WALL], { cwd: game, env });
    const without = await gm(['assets', 'search', 'orc', '--allowed'], { cwd: game, env });
    expect(without.out.join('\n')).not.toContain(ORC);
    await gm(['assets', 'allow', ORC], { cwd: game, env });
    const withOrc = await gm(['assets', 'search', 'orc', '--allowed'], { cwd: game, env });
    expect(withOrc.code).toBe(0);
    expect(withOrc.out.join('\n')).toContain(ORC);
  });

  it('includes admitted packs while excluding specific assets', async () => {
    const { game, file } = gameWorkspace();
    const env = { OGM_ASSETS_ROOT: preparedLibrary() };
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(
      join(game, 'assets.lock.json'),
      JSON.stringify({ version: 1, family: 'unrelated-family', assets: [] }),
    );
    writeFileSync(file, serializeAssetAllowlist({ version: 1, assets: [] }));
    const rulesFile = join(file, '..', 'assets.pack-rules.json');
    writeFileSync(
      rulesFile,
      serializeAssetPackRules({
        version: 1,
        packs: [{ id: 'kenney-mini-dungeon', addedBy: 'creator' }],
        excluded: [ORC],
      }),
    );
    const excluded = await gm(['assets', 'search', 'orc', '--allowed'], { cwd: game, env });
    expect(excluded.out.join('\n')).not.toContain(ORC);
    writeFileSync(
      rulesFile,
      serializeAssetPackRules({ version: 1, packs: [{ id: 'kenney-mini-dungeon', addedBy: 'creator' }], excluded: [] }),
    );
    const admitted = await gm(['assets', 'search', 'orc', '--allowed'], { cwd: game, env });
    expect(admitted.code).toBe(0);
    expect(admitted.out.join('\n')).toContain(ORC);
    expect((await gm(['assets', 'allow', '--list'], { cwd: game })).out).toContain('pack:kenney-mini-dungeon  creator');
    await gm(['assets', 'allow', '--remove', ORC], { cwd: game, env });
    expect((await gm(['assets', 'search', 'orc', '--allowed'], { cwd: game, env })).out.join('\n')).not.toContain(ORC);
    await gm(['assets', 'allow', ORC], { cwd: game, env });
    expect((await gm(['assets', 'search', 'orc', '--allowed'], { cwd: game, env })).out.join('\n')).toContain(ORC);
  }, 120_000);

  it('refuses a symlinked allowlist rather than overwriting another file', async () => {
    const { root, game, file } = gameWorkspace();
    const target = join(root, 'other.json');
    writeFileSync(target, 'untouched');
    mkdirSync(join(file, '..'), { recursive: true });
    symlinkSync(target, file);
    expect((await gm(['assets', 'allow', 'asset-a'], { cwd: game })).code).not.toBe(0);
    expect(readFileSync(target, 'utf8')).toBe('untouched');
  });

  it('refuses a concurrent write instead of replacing its result', async () => {
    const { game, file } = gameWorkspace();
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '{"version":1,"assets":[]}');
    writeFileSync(`${file}.lock`, '');
    expect((await gm(['assets', 'allow', '--remove', ORC], { cwd: game })).code).not.toBe(0);
    expect(readFileSync(file, 'utf8')).toBe('{"version":1,"assets":[]}');
  });
});
