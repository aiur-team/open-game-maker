import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ControlDecl, DesignDoc } from '@ogm/contracts/browser';

import { controlContext } from './control-context';
import { Inspector } from './Inspector';
import { panelChanges } from './panel-changes';
import { designServer } from './session-test-fixtures';
import { createIntent } from './transactions';

afterEach(cleanup);

const slot = (id: string, widget: Extract<ControlDecl['widget'], { kind: 'asset' }>, initial: unknown) =>
  ({ id, label: id, scope: 'global', path: `/globals/${id}`, widget, default: initial }) satisfies ControlDecl;
const night = { id: 't1:music/night@1' };
const dawn = { id: 't1:music/dawn@1' };
const floors = slot('music.floors', { kind: 'asset', assetKind: 'music', list: true }, [night]);
const boss = slot('music.boss', { kind: 'asset', assetKind: 'music' }, night);
const design = (globals: DesignDoc['globals']): DesignDoc => ({ schemaVersion: 1, globals, entities: {} });

describe('the value of an asset slot', () => {
  it('is nothing in a silenced music or effect slot, and the default in every other empty control', () => {
    const value = (control: ControlDecl) => controlContext(control, design({ [control.id]: null }), undefined)?.value;
    expect(value(boss)).toBeNull();
    expect(value(slot('sfx.door', { kind: 'asset', assetKind: 'sfx' }, night))).toBeNull();
    const attack = { id: 't3:game/hero', clip: 'Slash' };
    expect(value(slot('hero.attack', { kind: 'asset', assetKind: 'animation' }, attack))).toEqual(attack);
    expect(value({ ...boss, widget: { kind: 'toggle' }, default: true })).toBe(true);
    expect(controlContext(boss, design({}), undefined)?.value).toEqual(night);
  });

  it('differs from the shipped one when a slot is silenced or a pool gains, loses or empties its tracks', () => {
    const changed = (globals: DesignDoc['globals'], shipped: DesignDoc['globals']) =>
      panelChanges({ controls: [floors, boss], doc: design(globals), shipped: design(shipped), selectedIds: [] })
        .changed.map(({ context }) => context.control.id)
        .join();
    const shipped = { 'music.floors': [night], 'music.boss': night };
    expect(changed(shipped, shipped)).toBe('');
    expect(changed({ ...shipped, 'music.boss': null }, shipped)).toBe('music.boss');
    expect(changed({ ...shipped, 'music.floors': [] }, shipped)).toBe('music.floors');
    expect(changed({ ...shipped, 'music.floors': [night, dawn] }, shipped)).toBe('music.floors');
    // A game may ship a silent slot: silence is then its default, and a track is the change.
    const silent = { ...shipped, 'music.boss': null };
    expect(changed(silent, silent)).toBe('');
    expect(changed(shipped, silent)).toBe('music.boss');
  });
});

describe('undo and Revert for a pool', () => {
  const shipped = design({ 'music.floors': [night], 'music.boss': night });

  function editor() {
    const server = designServer(shipped);
    const { store } = server;
    const pool = () => store.getState().doc.globals['music.floors'];
    const set = (value: unknown) =>
      store
        .getState()
        .submit(
          createIntent(
            store.getState().doc,
            [{ op: 'set', control: 'music.floors', targets: 'global', value }],
            'Change music',
          ),
        );
    return { ...server, pool, set, saved: () => server.saved().globals['music.floors'] };
  }

  it('takes back an added album and an emptied pool one change at a time', async () => {
    const { store, pool, set, saved, applyDesign } = editor();
    const album = [night, dawn, ...Array.from({ length: 40 }, (_, index) => ({ id: `t1:music/track-${index}@1` }))];
    await set(album);
    await set([]);
    expect(saved()).toEqual([]);
    await store.getState().undo();
    expect(pool()).toEqual(album);
    expect(saved()).toEqual(album);
    await store.getState().undo();
    expect(pool()).toEqual([night]);
    expect(saved()).toEqual([night]);
    expect((applyDesign.mock.lastCall![0] as DesignDoc).globals['music.floors']).toEqual([night]);
    await store.getState().redo();
    expect(saved()).toEqual(album);
  });

  it('reverts a pool to the shipped tracks, and undoes the revert', async () => {
    const { store, pool, set, saved } = editor();
    await set([dawn]);
    const { changed } = panelChanges({
      controls: [floors, boss],
      doc: store.getState().doc,
      shipped,
      selectedIds: [],
    });
    expect(changed.map(({ context }) => context.control.id)).toEqual(['music.floors']);
    const resets = changed.flatMap((change) => change.resets);
    const baseValues = Object.assign({}, ...changed.map((change) => change.baseValues)) as Record<string, unknown>;
    await store.getState().submit(createIntent(store.getState().doc, resets, 'Reverted tuning', { baseValues }));
    expect(pool()).toEqual([night]);
    expect(saved()).toEqual([night]);
    await store.getState().undo();
    expect(pool()).toEqual([dawn]);
    expect(saved()).toEqual([dawn]);
  });
});

describe('a pool in the inspector', () => {
  it('cannot be opened with the picker for one asset', () => {
    render(
      <Inspector
        doc={design({})}
        selectedIds={[]}
        controls={[floors, boss]}
        onCommand={vi.fn()}
        onPickAsset={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'music.floors' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'music.boss' })).toBeEnabled();
  });
});
