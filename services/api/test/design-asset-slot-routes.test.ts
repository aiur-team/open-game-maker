import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DesignDoc, Transaction } from '@ogm/contracts';
import { fold, reduce } from '@ogm/design-log';
import { describe, expect, it, vi } from 'vitest';
import { getDesignRuntime } from '../src/design/routes.js';
import { ensureMainBranch } from '../src/design/store.js';
import { asUser } from './helpers.js';
import { acquire, branchUrl, ids, jsonHeaders, setup, transaction } from './design-route-fixtures.js';

describe('design asset slot routes', () => {
  // #2341: a picker swap ships only once the catalogue asset is in the game's lock.
  it('asks to lock a catalogue asset a transaction sets into an asset slot', async () => {
    const { app, deps } = await setup();
    const lockSlotAssets = vi.fn(async () => 'locked' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const track = 't1:kenney-music-loops/loops/night-patrol@1.1';
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        label: 'Swap the floor music',
        commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: track } }],
        patches: [{ op: 'add', path: ['globals', 'floor.music'], value: { id: track } }],
        inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
      }),
    });
    expect(response.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [track]);

    const plain = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(1, lease.body.token, 'browser-one', 3),
        commands: [{ op: 'set', control: 'world.gravity', targets: 'global', value: 3 }],
      }),
    });
    expect(plain.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledTimes(1);
  });

  it('does not save or broadcast a catalogue swap until its asset has been locked', async () => {
    const { app, deps } = await setup();
    const answers = ['unavailable', 'pack-not-set-up', 'locked'] as const;
    const lockSlotAssets = vi.fn(async () => answers[lockSlotAssets.mock.calls.length - 1]!);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const publish = vi.spyOn(getDesignRuntime(deps).stream, 'publish');
    const lease = await acquire(app, 'browser-one');
    const track = 't1:music/track@1.0';
    const body = {
      ...transaction(0, lease.body.token, 'browser-one', 2),
      commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: track } }],
      patches: [{ op: 'add', path: ['globals', 'floor.music'], value: { id: track } }],
      inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
    };
    const send = () =>
      app.request(`${branchUrl}/transactions`, { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(body) });

    const staleLease = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({ ...body, leaseToken: lease.body.token + 1 }),
    });
    expect(staleLease.status).toBe(423);
    expect(lockSlotAssets).not.toHaveBeenCalled();

    const failed = [await send(), await send()];
    expect(failed.map(({ status }) => status)).toEqual([503, 422]);
    const errors = [{ error: 'slot_asset_unavailable' }, { error: 'slot_asset_pack_not_set_up' }];
    expect(await Promise.all(failed.map((answer) => answer.json()))).toMatchObject(errors);
    expect(publish).not.toHaveBeenCalled();
    const listed = await app.request(`${branchUrl}/transactions?after=0&format=json`, {
      headers: asUser(ids.creator),
    });
    expect(await listed.json()).toEqual([]);

    const retried = await send();
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ rev: 1 });
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['patch only', 'slot'],
    ['different command and patch assets', 'mismatch'],
    ['nested asset ID', 'nested'],
    ['whole globals replacement', 'root'],
    ['entity asset slot', 'entity'],
  ] as const)('locks the actual changed asset for %s', async (_name, variant) => {
    const { app, deps } = await setup();
    const track = 't1:music/actual@1.0';
    const commandTrack = 't1:music/command@1.0';
    const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const buildPath = join(deps.config.gamesRoot, ids.game, ids.build);
    const base = {
      schemaVersion: 1,
      globals: { gravity: 1, 'floor.music': { id: 't3:game/floor-track' } },
      entities: {
        [entityId]: {
          id: entityId,
          prefab: 'skeleton',
          level: 'crypt',
          origin: 'build',
          props: { 'enemy.animation': { id: 't3:game/default-animation', clip: 'run' } },
        },
      },
    };
    writeFileSync(join(buildPath, 'design/design.json'), JSON.stringify(base));
    const manifestPath = join(buildPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { controls: unknown[] };
    manifest.controls.push({
      id: 'enemy.animation',
      label: 'Animation',
      scope: 'instance',
      path: '/props/animation',
      widget: { kind: 'asset', assetKind: 'animation' },
      default: { id: 't3:game/default-animation', clip: 'run' },
    });
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const lockSlotAssets = vi.fn(async () => 'locked' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const patch =
      variant === 'nested'
        ? { op: 'replace', path: ['globals', 'floor.music', 'id'], value: track }
        : variant === 'root'
          ? { op: 'replace', path: ['globals'], value: { gravity: 1, 'floor.music': { id: track } } }
          : variant === 'entity'
            ? {
                op: 'replace',
                path: ['entities', entityId, 'props', 'enemy.animation'],
                value: { id: track, clip: 'run' },
              }
            : { op: 'replace', path: ['globals', 'floor.music'], value: { id: track } };
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        commands:
          variant === 'mismatch'
            ? [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: commandTrack } }]
            : [],
        patches: [patch],
        inverse: [],
      }),
    });
    expect(response.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, variant === 'mismatch' ? [commandTrack, track] : [track]);
  });

  it.each([
    ['nested object', { op: 'replace', path: ['globals'], value: { 'floor.music': { id: 't1:music/track@1' } } }],
    ['scalar id', { op: 'replace', path: ['globals', 'floor.music', 'id'], value: 't1:music/track@1' }],
  ])('fences a legacy patch-only %s before loading the design', async (_name, patch) => {
    const { app, deps } = await setup();
    const load = vi.spyOn(getDesignRuntime(deps).source, 'load');
    const lease = await acquire(app, 'old-browser');
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'old-browser', 2),
        commands: [],
        patches: [patch],
        inverse: [],
      }),
    });
    expect(response.status).toBe(423);
    expect(load).not.toHaveBeenCalled();
    const next = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify(transaction(0, lease.body.token, 'old-browser', 2)),
    });
    expect(next.status).toBe(423);
  });

  it('keeps unrelated legacy backdrop assetId edits usable', async () => {
    const { app } = await setup();
    const lease = await acquire(app, 'old-browser');
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: { ...asUser(ids.creator), 'content-type': 'application/json' },
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'old-browser', 2),
        commands: [],
        patches: [{ op: 'add', path: ['globals', 'scenery.backdrop'], value: { assetId: 't1:backdrops/cave@1' } }],
        inverse: [{ op: 'remove', path: ['globals', 'scenery.backdrop'] }],
      }),
    });
    expect(response.status).toBe(200);
  });

  it('preserves a non-scenery delete undo that restores an asset', async () => {
    const { app, deps } = await setup();
    const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const track = 't1:animation/run@1';
    const entity = {
      id: entityId,
      prefab: 'skeleton',
      level: 'crypt',
      origin: 'build',
      props: { 'enemy.animation': { id: track, clip: 'run' } },
    };
    const buildPath = join(deps.config.gamesRoot, ids.game, ids.build);
    writeFileSync(
      join(buildPath, 'design/design.json'),
      JSON.stringify({ schemaVersion: 1, globals: { gravity: 1 }, entities: { [entityId]: entity } }),
    );
    const manifestPath = join(buildPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { controls: unknown[] };
    manifest.controls.push({
      id: 'enemy.animation',
      label: 'Animation',
      scope: 'instance',
      path: '/props/animation',
      widget: { kind: 'asset', assetKind: 'animation' },
      default: { id: 't3:game/default-animation', clip: 'run' },
    });
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const lockSlotAssets = vi.fn(async () => 'locked' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const remove = [{ op: 'remove', path: ['entities', entityId] }];
    const restore = [{ op: 'add', path: ['entities', entityId], value: entity }];
    const deleted = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        commands: [{ op: 'invoke', command: 'entity.delete', args: { entityId }, targets: [entityId] }],
        patches: remove,
        inverse: restore,
      }),
    });
    expect(deleted.status).toBe(200);
    const undone = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(1, lease.body.token, 'browser-one', 2),
        patches: restore,
        inverse: remove,
      }),
    });
    expect(undone.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [track]);
    const snapshot = await app.request(`${branchUrl}/design`, { headers: asUser(ids.creator) });
    expect(await snapshot.json()).toMatchObject({ doc: { entities: { [entityId]: entity } } });
  });

  it('locks a created entity asset and preserves it through design folding', async () => {
    const { app, deps } = await setup();
    const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const track = 't1:animation/run@1';
    const entity = {
      id: entityId,
      prefab: 'skeleton',
      level: 'crypt',
      origin: 'creator' as const,
      props: { 'enemy.animation': { id: track, clip: 'run' } },
    };
    const base: DesignDoc = { schemaVersion: 1, globals: { gravity: 1 }, entities: {} };
    const buildPath = join(deps.config.gamesRoot, ids.game, ids.build);
    writeFileSync(join(buildPath, 'design/design.json'), JSON.stringify(base));
    const manifestPath = join(buildPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { controls: unknown[] };
    manifest.controls.push({
      id: 'enemy.animation',
      label: 'Animation',
      scope: 'instance',
      path: '/props/animation',
      widget: { kind: 'asset', assetKind: 'animation' },
      default: { id: 't3:game/default-animation', clip: 'run' },
    });
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const lockSlotAssets = vi.fn(async () => 'locked' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        commands: [
          {
            op: 'invoke',
            command: 'entity.create',
            args: { entityId, parent: entity.level, prefab: entity.prefab, props: entity.props },
          },
        ],
        patches: [{ op: 'add', path: ['entities', entityId], value: entity }],
        inverse: [{ op: 'remove', path: ['entities', entityId] }],
      }),
    });
    expect(response.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [track]);
    const snapshot = (await (await app.request(`${branchUrl}/design`, { headers: asUser(ids.creator) })).json()) as {
      doc: DesignDoc;
    };
    const txs = (await (
      await app.request(`${branchUrl}/transactions?after=0&format=json`, { headers: asUser(ids.creator) })
    ).json()) as Transaction[];
    const branchId = ensureMainBranch(deps.sqlite, ids.game).id;
    const working = reduce({ gameId: ids.game, branchId, buildId: ids.build, baseDoc: base, txs });
    expect(fold(base, JSON.parse(JSON.stringify(working)) as typeof working).doc).toEqual(snapshot.doc);
  });

  it('refuses entity creation when its default-valued catalogue asset cannot be locked', async () => {
    const { app, deps } = await setup();
    const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const asset = { id: 't1:animation/default@1', clip: 'run' };
    const entity = {
      id: entityId,
      prefab: 'skeleton',
      level: 'crypt',
      origin: 'creator',
      props: { 'enemy.animation': asset },
    };
    const manifestPath = join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { controls: unknown[] };
    manifest.controls.push({
      id: 'enemy.animation',
      label: 'Animation',
      scope: 'instance',
      path: '/props/animation',
      widget: { kind: 'asset', assetKind: 'animation' },
      default: asset,
    });
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const lockSlotAssets = vi.fn(async () => 'refused' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        commands: [
          {
            op: 'invoke',
            command: 'entity.create',
            args: { entityId, parent: entity.level, prefab: entity.prefab, props: entity.props },
          },
        ],
        patches: [{ op: 'add', path: ['entities', entityId], value: entity }],
        inverse: [{ op: 'remove', path: ['entities', entityId] }],
      }),
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: 'slot_asset_refused' });
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [asset.id]);
    const listed = await app.request(`${branchUrl}/transactions?after=0&format=json`, { headers: asUser(ids.creator) });
    expect(await listed.json()).toEqual([]);
  });

  it('locks a patch-only global asset even when it equals the manifest default', async () => {
    const { app, deps } = await setup();
    const asset = { id: 't1:music/default@1' };
    const manifestPath = join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      controls: Array<{ id: string; default: unknown }>;
    };
    manifest.controls.find((control) => control.id === 'floor.music')!.default = asset;
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const lockSlotAssets = vi.fn(async () => 'locked' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        patches: [{ op: 'add', path: ['globals', 'floor.music'], value: asset }],
        inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
      }),
    });
    expect(response.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [asset.id]);
  });

  it('locks a reset value that is only a manifest default, not present in the shipped design', async () => {
    const { app, deps } = await setup();
    const asset = { id: 't1:music/default@1' };
    const manifestPath = join(deps.config.gamesRoot, ids.game, ids.build, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      controls: Array<{ id: string; default: unknown }>;
    };
    manifest.controls.find((control) => control.id === 'floor.music')!.default = asset;
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const lockSlotAssets = vi.fn(async () => 'locked' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const response = await app.request(`${branchUrl}/transactions`, {
      method: 'POST',
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...transaction(0, lease.body.token, 'browser-one', 2),
        commands: [{ op: 'reset', control: 'floor.music', targets: 'global' }],
        patches: [{ op: 'add', path: ['globals', 'floor.music'], value: asset }],
        inverse: [{ op: 'remove', path: ['globals', 'floor.music'] }],
      }),
    });
    expect(response.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [asset.id]);
  });

  it('locks directly changed selector-scoped assets before their entity becomes eligible', async () => {
    const { app, deps } = await setup();
    const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
    const asset = { id: 't1:animation/run@1', clip: 'run' };
    const entity = {
      id: entityId,
      prefab: 'crate',
      level: 'crypt',
      origin: 'build',
      props: { 'enemy.animation': { id: 't3:game/default-animation', clip: 'run' } },
    };
    const buildPath = join(deps.config.gamesRoot, ids.game, ids.build);
    writeFileSync(
      join(buildPath, 'design/design.json'),
      JSON.stringify({ schemaVersion: 1, globals: { gravity: 1 }, entities: { [entityId]: entity } }),
    );
    const manifestPath = join(buildPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { controls: unknown[] };
    manifest.controls.push({
      id: 'enemy.animation',
      label: 'Animation',
      scope: { selector: { prefab: 'skeleton' } },
      path: '/props/animation',
      widget: { kind: 'asset', assetKind: 'animation' },
      default: { id: 't3:game/default-animation', clip: 'run' },
    });
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const lockSlotAssets = vi.fn().mockResolvedValueOnce('locked').mockResolvedValueOnce('refused');
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const send = (body: unknown) =>
      app.request(`${branchUrl}/transactions`, { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(body) });
    const ignored = await send({
      ...transaction(0, lease.body.token, 'browser-one', 2),
      patches: [{ op: 'replace', path: ['entities', entityId, 'props', 'enemy.animation'], value: asset }],
      inverse: [
        {
          op: 'replace',
          path: ['entities', entityId, 'props', 'enemy.animation'],
          value: entity.props['enemy.animation'],
        },
      ],
    });
    expect(ignored.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [asset.id]);
    const eligible = await send({
      ...transaction(1, lease.body.token, 'browser-one', 2),
      patches: [{ op: 'replace', path: ['entities', entityId, 'prefab'], value: 'skeleton' }],
      inverse: [{ op: 'replace', path: ['entities', entityId, 'prefab'], value: 'crate' }],
    });
    expect(eligible.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledOnce();
    const next = { id: 't1:animation/walk@1', clip: 'walk' };
    const changed = await send({
      ...transaction(2, lease.body.token, 'browser-one', 2),
      patches: [{ op: 'replace', path: ['entities', entityId, 'props', 'enemy.animation'], value: next }],
      inverse: [{ op: 'replace', path: ['entities', entityId, 'props', 'enemy.animation'], value: asset }],
    });
    expect(changed.status).toBe(422);
    expect(await changed.json()).toMatchObject({ error: 'slot_asset_refused' });
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [next.id]);
  });

  it('allows reset to a shipped asset without requesting another lock', async () => {
    const { app, deps } = await setup();
    const original = 't1:music/shipped@1';
    const chosen = 't1:music/chosen@1';
    const base: DesignDoc = {
      schemaVersion: 1,
      globals: { gravity: 1, 'floor.music': { id: original } },
      entities: {},
    };
    writeFileSync(join(deps.config.gamesRoot, ids.game, ids.build, 'design/design.json'), JSON.stringify(base));
    const lockSlotAssets = vi.fn(async () => 'locked' as const);
    getDesignRuntime(deps).lockSlotAssets = lockSlotAssets;
    const lease = await acquire(app, 'browser-one');
    const send = (body: unknown) =>
      app.request(`${branchUrl}/transactions`, { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(body) });
    const selected = await send({
      ...transaction(0, lease.body.token, 'browser-one', 2),
      commands: [{ op: 'set', control: 'floor.music', targets: 'global', value: { id: chosen } }],
      patches: [{ op: 'replace', path: ['globals', 'floor.music'], value: { id: chosen } }],
      inverse: [{ op: 'replace', path: ['globals', 'floor.music'], value: { id: original } }],
    });
    expect(selected.status).toBe(200);
    const undone = await send({
      ...transaction(1, lease.body.token, 'browser-one', 2),
      commands: [{ op: 'reset', control: 'floor.music', targets: 'global' }],
      patches: [{ op: 'replace', path: ['globals', 'floor.music'], value: { id: original } }],
      inverse: [{ op: 'replace', path: ['globals', 'floor.music'], value: { id: chosen } }],
    });
    expect(undone.status).toBe(200);
    expect(lockSlotAssets).toHaveBeenCalledOnce();
    expect(lockSlotAssets).toHaveBeenCalledWith(ids.game, [chosen]);
    const snapshot = (await (await app.request(`${branchUrl}/design`, { headers: asUser(ids.creator) })).json()) as {
      doc: DesignDoc;
    };
    const txs = (await (
      await app.request(`${branchUrl}/transactions?after=0&format=json`, { headers: asUser(ids.creator) })
    ).json()) as Transaction[];
    const branchId = ensureMainBranch(deps.sqlite, ids.game).id;
    const working = reduce({ gameId: ids.game, branchId, buildId: ids.build, baseDoc: base, txs });
    expect(fold(base, JSON.parse(JSON.stringify(working)) as typeof working).doc).toEqual(snapshot.doc);
  });
});
