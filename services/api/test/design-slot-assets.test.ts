import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, writeIndex } from '@ogm/asset-cards';
import { SLOT_MUSIC_PHASE, type CommitOp, type CommitResult, type ControlDecl } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createSlotAssetLocker, slotAssetIds } from '../src/design/slot-assets.js';

const FIXTURE = fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url));
const TRACK = 't1:kenney-music-loops/loops/night-patrol@1.1';

const music = {
  id: 'floor.music',
  label: 'Music',
  scope: 'global',
  path: '/globals/music',
  widget: { kind: 'asset', assetKind: 'music' },
  default: { id: TRACK },
} as unknown as ControlDecl;
const gravity = {
  id: 'world.gravity',
  label: 'Gravity',
  scope: 'global',
  path: '/globals/gravity',
  widget: { kind: 'slider', min: 0, max: 10 },
  default: 1,
} as unknown as ControlDecl;

async function library(publish = true): Promise<{ root: string; sha256: string }> {
  const root = mkdtempSync(join(tmpdir(), 'slot-assets-'));
  cpSync(FIXTURE, root, { recursive: true });
  const file = join(root, 'packs/kenney-music-loops/1.1/extracted/Loops/night-patrol.ogg');
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, 'night-patrol-bytes');
  if (publish) await writeIndex(root, await buildIndex(root));
  return { root, sha256: createHash('sha256').update('night-patrol-bytes').digest('hex') };
}

function commitClient(result: CommitResult) {
  const execute = vi.fn<(op: CommitOp) => Promise<CommitResult>>(async () => result);
  return { execute };
}

describe('slot asset ids', () => {
  it('takes catalogue ids set into asset controls only', () => {
    expect(
      slotAssetIds([music, gravity], [
        { op: 'set', control: 'floor.music', targets: 'global', value: { id: TRACK } },
        { op: 'set', control: 'floor.music', targets: 'global', value: { id: 't3:game/own-track' } },
        { op: 'set', control: 'world.gravity', targets: 'global', value: 3 },
        { op: 'reset', control: 'floor.music', targets: 'global' },
      ] as never),
    ).toEqual([TRACK]);
  });
});

describe('slot asset locker', () => {
  it('sends the library entry gm assets use would write to the commit service', async () => {
    const { root, sha256 } = await library();
    const client = commitClient({ ok: true, sha: 'commit' });
    const log = vi.fn();
    const lock = createSlotAssetLocker({ assetsRoot: root, commit: () => client, log, today: () => '2026-12-11' });
    expect(await lock('g_1', [TRACK])).toBe('locked');
    expect(client.execute).toHaveBeenCalledWith({
      kind: 'lock_slot_assets',
      gameId: 'g_1',
      entries: [
        expect.objectContaining({
          id: TRACK,
          source: 'library',
          sha256,
          path: 'Loops/night-patrol.ogg',
          phase: SLOT_MUSIC_PHASE,
        }),
      ],
    });
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'design.slot_assets_locked', sha: 'commit' }));
    expect(await lock('g_1', [TRACK])).toBe('locked');
    expect(client.execute).toHaveBeenCalledTimes(2);
  });

  it('streams a music card in the slot music group and leaves a model at boot', async () => {
    const { root } = await library();
    const hero = 't1:kenney-mini-dungeon/character-orc@2.0';
    const file = join(root, 'packs/kenney-mini-dungeon/2.0/extracted/Models/GLB format/character-orc.glb');
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'orc-bytes');
    const client = commitClient({ ok: true, sha: 'commit' });
    const log = vi.fn();
    await createSlotAssetLocker({ assetsRoot: root, commit: () => client, log })('g_1', [TRACK, hero]);
    expect(log).not.toHaveBeenCalledWith(expect.objectContaining({ event: 'design.slot_asset_refused' }));
    const entries = (client.execute.mock.calls[0]![0] as Extract<CommitOp, { kind: 'lock_slot_assets' }>).entries;
    expect(entries.map(({ id, phase }) => [id, phase])).toEqual([
      [TRACK, SLOT_MUSIC_PHASE],
      [hero, undefined],
    ]);
  });

  it('logs a refusal and keeps asking until the commit service accepts', async () => {
    const { root } = await library();
    const client = commitClient({
      ok: false,
      verdict: { allowed: false, reasons: [{ code: 'rights', detail: 'no' }] },
    });
    const log = vi.fn();
    const lock = createSlotAssetLocker({ assetsRoot: root, commit: () => client, log });
    expect(await lock('g_1', [TRACK])).toBe('refused');
    expect(await lock('g_1', [TRACK])).toBe('refused');
    expect(client.execute).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'design.slot_assets_refused' }));
    client.execute.mockResolvedValueOnce({
      ok: false,
      verdict: { allowed: false, reasons: [{ code: 'denylist', detail: 'gate error: Error' }] },
    });
    expect(await lock('g_1', [TRACK])).toBe('unavailable');
    for (const detail of ['main moved during slot asset lock', 'blocklist unavailable', 'github rate limited']) {
      client.execute.mockResolvedValueOnce({
        ok: false,
        verdict: { allowed: false, reasons: [{ code: 'denylist', detail }] },
      });
      expect(await lock('g_1', [TRACK])).toBe('unavailable');
    }
    client.execute.mockRejectedValueOnce(new Error('connection lost'));
    expect(await lock('g_1', [TRACK])).toBe('unavailable');
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'design.slot_assets_unlocked', reason: 'Error' }),
    );
  });

  it('never calls the commit service for an id the catalogue cannot lock', async () => {
    const root = mkdtempSync(join(tmpdir(), 'slot-assets-'));
    cpSync(FIXTURE, root, { recursive: true });
    await writeIndex(root, await buildIndex(root));
    const client = commitClient({ ok: true, sha: 'commit' });
    const log = vi.fn();
    expect(await createSlotAssetLocker({ assetsRoot: root, commit: () => client, log })('g_1', [TRACK])).toBe(
      'refused',
    );
    expect(await createSlotAssetLocker({ assetsRoot: undefined, commit: () => client, log })('g_1', [TRACK])).toBe(
      'unavailable',
    );
    expect(client.execute).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'design.slot_asset_refused', rule: 'missing-file' }),
    );
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ reason: 'no_asset_library' }));
  });

  it('refuses the whole swap when any requested asset cannot be locked', async () => {
    const { root } = await library();
    const client = commitClient({ ok: true, sha: 'commit' });
    const log = vi.fn();
    const locked = await createSlotAssetLocker({ assetsRoot: root, commit: () => client, log })('g_1', [
      TRACK,
      't1:kenney-music-loops/loops/missing@1.1',
    ]);
    expect(locked).toBe('refused');
    expect(client.execute).not.toHaveBeenCalled();
  });

  it('does not build a missing index to lock an asset', async () => {
    const { root } = await library(false);
    const client = commitClient({ ok: true, sha: 'commit' });
    const lock = createSlotAssetLocker({ assetsRoot: root, commit: () => client, log: vi.fn() });
    expect(await lock('g_1', [TRACK])).toBe('unavailable');
    expect(client.execute).not.toHaveBeenCalled();
    expect(existsSync(join(root, 'index', 'cards.index.json'))).toBe(false);
  });

  it('waits for published rights when a selected collection has changed', async () => {
    const { root } = await library();
    rmSync(join(root, 'packs/kenney-music-loops/collection.card.json'));
    const client = commitClient({ ok: true, sha: 'commit' });
    const lock = createSlotAssetLocker({ assetsRoot: root, commit: () => client, log: vi.fn() });
    expect(await lock('g_1', [TRACK])).toBe('unavailable');
    expect(client.execute).not.toHaveBeenCalled();
  });

  it('refuses to lock with collection rights revoked between sampling and publication', async () => {
    const { root } = await library(false);
    const started = Date.now();
    const sampled = await buildIndex(root);
    const collectionPath = join(root, 'packs/kenney-music-loops/collection.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8')) as {
      rights: { uses: string[]; basis: Array<{ uses: string[] }> };
    };
    collection.rights.uses = ['vision-input'];
    collection.rights.basis[0]!.uses = ['vision-input'];
    writeFileSync(collectionPath, JSON.stringify(collection));
    await writeIndex(root, sampled, started);

    const client = commitClient({ ok: true, sha: 'commit' });
    const lock = createSlotAssetLocker({ assetsRoot: root, commit: () => client, log: vi.fn() });
    expect(await lock('g_1', [TRACK])).toBe('unavailable');
    expect(client.execute).not.toHaveBeenCalled();

    await writeIndex(root, await buildIndex(root));
    expect(await lock('g_1', [TRACK])).toBe('refused');
    expect(client.execute).not.toHaveBeenCalled();
  });

  it('refuses batches larger than the commit service limit without accessing the library', async () => {
    const client = commitClient({ ok: true, sha: 'commit' });
    const log = vi.fn();
    const ids = Array.from({ length: 21 }, (_, index) => `t1:music/track-${index}@1.0`);
    expect(await createSlotAssetLocker({ assetsRoot: undefined, commit: () => client, log })('g_1', ids)).toBe(
      'refused',
    );
    expect(client.execute).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'design.slot_assets_refused' }));
  });
});
