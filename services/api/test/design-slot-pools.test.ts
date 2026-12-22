import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ControlDecl, DesignDoc, EditorCommand } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { getDesignRuntime } from '../src/design/routes.js';
import { addedSlotAssets } from '../src/design/slot-assets.js';
import { acquire, branchUrl, ids, jsonHeaders, setup, transaction } from './design-route-fixtures.js';
import { asUser } from './helpers.js';

const control = (id: string, widget: ControlDecl['widget'], initial: unknown): ControlDecl => ({
  id,
  label: id,
  scope: 'global',
  path: `/globals/${id}`,
  widget,
  default: initial,
});
const picks = (...names: string[]) => names.map((name) => ({ id: `t1:music/${name}@1` }));
const lockIds = (...names: string[]) => picks(...names).map(({ id }) => id);
const music = control('floor.music', { kind: 'asset', assetKind: 'music' }, { id: 't3:game/floor-track' });
const pool = control('floor.songs', { kind: 'asset', assetKind: 'music', list: true }, picks('default'));
const gravity = control('world.gravity', { kind: 'slider', min: 0, max: 10 }, 1);
const set = (id: string, value: unknown): EditorCommand => ({ op: 'set', control: id, targets: 'global', value });
const design = (globals: DesignDoc['globals'] = {}): DesignDoc => ({ schemaVersion: 1, globals, entities: {} });

describe('assets a change adds to slots', () => {
  const added = (options: { from?: DesignDoc; to?: DesignDoc; shipped?: DesignDoc; commands: EditorCommand[] }) => {
    const before = options.from ?? design();
    return addedSlotAssets({
      controls: [music, gravity, pool],
      before,
      after: options.to ?? before,
      commands: options.commands,
      shipped: async () => options.shipped ?? design(),
    });
  };

  it('are the catalogue ids set into asset controls', async () => {
    const commands: EditorCommand[] = [
      set('floor.music', picks('night')[0]),
      set('floor.music', { id: 't3:game/own-track' }),
      set('floor.music', null),
      set('world.gravity', 3),
      { op: 'reset', control: 'floor.music', targets: 'global' },
    ];
    expect(await added({ commands })).toEqual(lockIds('night'));
  });

  it('are only the tracks a pool did not have', async () => {
    const from = design({ 'floor.songs': picks('a', 'b') });
    expect(await added({ from, commands: [set('floor.songs', picks('b', 'c', 'a', 'd'))] })).toEqual(lockIds('c', 'd'));
    expect(await added({ from, commands: [set('floor.songs', picks('b'))] })).toEqual([]);
    expect(await added({ from, commands: [set('floor.songs', [])] })).toEqual([]);
    expect(await added({ commands: [set('floor.songs', picks('default', 'a'))] })).toEqual(lockIds('a'));
  });

  it('leave out what the build shipped with when it goes back into its pool', async () => {
    const from = design({ 'floor.songs': picks('b') });
    const commands = [set('floor.songs', picks('a', 'b'))];
    expect(await added({ from, commands, shipped: design({ 'floor.songs': picks('a', 'b') }) })).toEqual([]);
    expect(await added({ from, commands, shipped: design({ 'floor.songs': picks('b') }) })).toEqual(lockIds('a'));
    const reset: EditorCommand[] = [{ op: 'reset', control: 'floor.songs', targets: 'global' }];
    const emptied = design({ 'floor.songs': [] });
    expect(await added({ from: emptied, to: design({ 'floor.songs': picks('default') }), commands: reset })).toEqual(
      [],
    );
  });
});

describe('music pools and silenced slots over the design API', () => {
  async function editor() {
    const { app, deps } = await setup();
    const build = join(deps.config.gamesRoot, ids.game, ids.build);
    const manifest = JSON.parse(readFileSync(join(build, 'manifest.json'), 'utf8')) as { controls: ControlDecl[] };
    writeFileSync(join(build, 'manifest.json'), JSON.stringify({ ...manifest, controls: [music, pool] }));
    const shipped = { 'floor.music': { id: 't3:game/floor-track' }, 'floor.songs': picks('dawn', 'dusk') };
    writeFileSync(join(build, 'design/design.json'), JSON.stringify(design(shipped)));
    const lock = vi.fn(async () => 'locked' as 'locked' | 'refused');
    getDesignRuntime(deps).lockSlotAssets = lock;
    const { token } = (await acquire(app, 'browser-one')).body;
    const globals = async () => {
      const response = await app.request(`${branchUrl}/design`, { headers: asUser(ids.creator) });
      return ((await response.json()) as { doc: DesignDoc }).doc.globals;
    };
    let rev = 0;
    /** Sends what the web editor sends: the command, and the patch of its result. */
    const save = async (command: EditorCommand, value: unknown) => {
      const { control: id } = command as Extract<EditorCommand, { op: 'set' }>;
      const patch = (next: unknown) => [{ op: 'replace', path: ['globals', id], value: next }];
      const response = await app.request(`${branchUrl}/transactions`, {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify({
          ...transaction(rev, token, 'browser-one', 2),
          commands: [command],
          patches: patch(value),
          inverse: patch((await globals())[id]),
        }),
      });
      if (response.ok) rev += 1;
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    return { lock, globals, save };
  }

  it('locks and saves a whole album in one change, and undoes it', async () => {
    const { lock, globals, save } = await editor();
    const album = Array.from({ length: 40 }, (_, index) => `track-${index}`);
    const songs = picks('dawn', 'dusk', ...album);
    const saved = await save(set('floor.songs', songs), songs);
    expect(saved.status).toBe(200);
    expect(lock).toHaveBeenCalledExactlyOnceWith(ids.game, lockIds(...album));
    expect((await globals())['floor.songs']).toEqual(songs);

    expect(saved.body.inverseCommands).toEqual([{ op: 'reset', control: 'floor.songs', targets: 'global' }]);
    const undo = (saved.body.inverseCommands as EditorCommand[])[0]!;
    expect((await save(undo, picks('dawn', 'dusk'))).status).toBe(200);
    expect(lock).toHaveBeenCalledOnce();
  });

  it('saves none of an album when one track is refused', async () => {
    const { lock, globals, save } = await editor();
    lock.mockResolvedValueOnce('refused');
    const songs = picks('dawn', 'dusk', 'allowed', 'not-allowed');
    expect(await save(set('floor.songs', songs), songs)).toMatchObject({
      status: 422,
      body: { error: 'slot_asset_refused' },
    });
    expect((await globals())['floor.songs']).toEqual(picks('dawn', 'dusk'));
  });

  it('empties a pool, silences a slot and puts a removed track back without asking for a lock', async () => {
    const { lock, globals, save } = await editor();
    expect((await save(set('floor.songs', picks('dusk')), picks('dusk'))).status).toBe(200);
    const emptied = await save(set('floor.songs', []), []);
    expect(emptied.body.inverseCommands).toEqual([set('floor.songs', picks('dusk'))]);
    const silenced = await save(set('floor.music', null), null);
    expect(silenced.body.inverseCommands).toEqual([{ op: 'reset', control: 'floor.music', targets: 'global' }]);
    expect(await globals()).toEqual({ 'floor.music': null, 'floor.songs': [] });
    expect((await save(set('floor.songs', picks('dawn', 'dusk')), picks('dawn', 'dusk'))).status).toBe(200);
    expect(lock).not.toHaveBeenCalled();
  });

  it('refuses the same track twice in a pool', async () => {
    const { lock, globals, save } = await editor();
    const songs = picks('dawn', 'new', 'new');
    expect(await save(set('floor.songs', songs), songs)).toMatchObject({
      status: 422,
      body: { error: 'invalid_transaction', details: [{ code: 'value_duplicate' }] },
    });
    expect(lock).not.toHaveBeenCalled();
    expect((await globals())['floor.songs']).toEqual(picks('dawn', 'dusk'));
  });
});
