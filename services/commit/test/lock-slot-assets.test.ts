import { describe, expect, it } from 'vitest';
import { SLOT_MUSIC_BUDGET, SLOT_MUSIC_PHASE, type AssetsLock } from '@ogm/contracts';

import { lockSlotAssets } from '../src/ops/lock-slot-assets.js';
import { executeOperation } from '../src/ops/registry.js';
import { allowlist, entry, HERO, lock, op, setup, TRACK } from './lock-slot-fixtures.js';

describe('lock_slot_assets', () => {
  it('adds an allowlisted, rights-clean entry to the game lock and CREDITS.md in one gated commit', async () => {
    const { context, evaluate, tree } = setup({
      'games/sample/assets.allow.json': allowlist,
      'games/sample/assets.lock.json': lock,
      'games/sample/code-credits.json': [
        {
          name: 'three',
          author: 'three.js authors',
          url: 'https://example.test/three',
          license: 'MIT',
          licenseFile: 'LICENSE',
        },
      ],
    });
    expect(await executeOperation(op, context)).toEqual({ ok: true, sha: 'commit' });
    const written = tree()!;
    expect(written.map(({ path }) => path)).toEqual(['games/sample/assets.lock.json', 'games/sample/CREDITS.md']);
    const next = JSON.parse(written[0]!.content) as AssetsLock;
    expect(next.assets.map(({ id }) => id)).toEqual([HERO, TRACK]);
    expect(next.assets[1]).toEqual(entry(TRACK));
    expect(written[1]!.content).toContain('kenney-music-loops');
    expect(written[1]!.content).toContain('three.js authors');
    expect(evaluate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'lock_slot_assets', gamePath: 'games/sample', sha: 'base' }),
    );
  });

  it('refuses an id that is not on the game allowlist and writes nothing', async () => {
    const { context, tree } = setup({
      'games/sample/assets.allow.json': { version: 1, assets: [] },
      'games/sample/assets.lock.json': lock,
    });
    const result = await lockSlotAssets(op, context);
    expect(result).toMatchObject({
      ok: false,
      verdict: { reasons: [{ code: 'rights', detail: `${TRACK}: not on the game's asset allowlist` }] },
    });
    expect(tree()).toBeUndefined();
  });

  it.each([
    ['a vendored entry', { source: 'vendored' as const }, 'private', 'only library references'],
    ['an entry without credit', { credit: undefined }, 'private', 'no credit metadata'],
    [
      'a placeholder-only entry',
      {
        rights: {
          uses: ['placeholder' as const],
          audience: 'public' as const,
          redistribution: 'free' as const,
          attribution: null,
        },
      },
      'private',
      'in-game use',
    ],
    [
      'a no-redistribution entry in a public game',
      {
        rights: {
          uses: ['in-game' as const],
          audience: 'public' as const,
          redistribution: 'none' as const,
          attribution: null,
        },
      },
      'public',
      'prohibit redistribution',
    ],
    [
      'a private-audience entry in a public repository',
      {
        rights: {
          uses: ['in-game' as const],
          audience: 'private' as const,
          redistribution: 'free' as const,
          attribution: null,
        },
      },
      'public',
      'private-audience',
    ],
  ] as const)('refuses %s', async (_name, overrides, visibility, detail) => {
    const { context, tree } = setup(
      { 'games/sample/assets.allow.json': allowlist, 'games/sample/assets.lock.json': lock },
      { visibility },
    );
    const result = await lockSlotAssets({ ...op, entries: [{ ...entry(TRACK), ...overrides }] }, context);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain(detail);
    expect(tree()).toBeUndefined();
  });

  it('commits nothing when the lock already holds every id', async () => {
    const { context, tree } = setup({
      'games/sample/assets.allow.json': allowlist,
      'games/sample/assets.lock.json': { ...lock, assets: [...lock.assets, entry(TRACK, { added: '2026-01-01' })] },
    });
    expect(await lockSlotAssets(op, context)).toEqual({ ok: true, sha: 'base' });
    expect(tree()).toBeUndefined();
  });

  it('refuses a game without a lock and stops at a refused gate verdict', async () => {
    const missing = setup({ 'games/sample/assets.allow.json': allowlist });
    expect(await lockSlotAssets(op, missing.context)).toMatchObject({
      ok: false,
      verdict: { reasons: [{ detail: 'assets.lock.json is missing' }] },
    });
    const gated = setup(
      { 'games/sample/assets.allow.json': allowlist, 'games/sample/assets.lock.json': lock },
      { verdict: false },
    );
    expect(await lockSlotAssets(op, gated.context)).toMatchObject({ ok: false });
    expect(gated.tree()).toBeUndefined();
  });

  describe('slot music stream budget', () => {
    const musicOp = { ...op, entries: [entry(TRACK, { phase: SLOT_MUSIC_PHASE })] };
    const gameFiles = (manifest?: unknown) => ({
      'games/sample/assets.allow.json': allowlist,
      'games/sample/assets.lock.json': lock,
      ...(manifest === undefined ? {} : { 'games/sample/gm.manifest.json': manifest }),
    });

    it('records the stream budget in gm.manifest.json when the game tracks none', async () => {
      const { context, tree } = setup(gameFiles({ id: 'sample', assetBudgets: { lazy: { ambience: { mobile: 1 } } } }));
      expect(await lockSlotAssets(musicOp, context)).toEqual({ ok: true, sha: 'commit' });
      const written = tree()!;
      expect(written.map(({ path }) => path)).toEqual([
        'games/sample/assets.lock.json',
        'games/sample/CREDITS.md',
        'games/sample/gm.manifest.json',
      ]);
      expect(JSON.parse(written[0]!.content).assets[1].phase).toBe(SLOT_MUSIC_PHASE);
      expect(JSON.parse(written[2]!.content)).toEqual({
        id: 'sample',
        assetBudgets: { lazy: { ambience: { mobile: 1 }, 'music-slots': SLOT_MUSIC_BUDGET } },
      });
    });

    it.each([
      ['its own slot music budget', { 'music-slots': { mobile: 1 } }],
      ['a music budget the group falls back to', { music: { mobile: 12582912 } }],
    ])('keeps gm.manifest.json when the game tracks %s', async (_name, lazy) => {
      const { context, tree } = setup(gameFiles({ id: 'sample', assetBudgets: { lazy } }));
      expect(await lockSlotAssets(musicOp, context)).toEqual({ ok: true, sha: 'commit' });
      expect(tree()!.map(({ path }) => path)).not.toContain('games/sample/gm.manifest.json');
    });

    it('leaves gm.manifest.json alone for a boot entry, and adds none to a new game that has none', async () => {
      const boot = setup(gameFiles({ id: 'sample' }));
      expect(await lockSlotAssets(op, boot.context)).toEqual({ ok: true, sha: 'commit' });
      expect(boot.tree()!.map(({ path }) => path)).not.toContain('games/sample/gm.manifest.json');
      const created = setup(gameFiles());
      expect(await lockSlotAssets(musicOp, created.context)).toEqual({ ok: true, sha: 'commit' });
      expect(created.tree()!.map(({ path }) => path)).toEqual([
        'games/sample/assets.lock.json',
        'games/sample/CREDITS.md',
      ]);
    });
  });
});
