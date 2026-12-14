import { describe, expect, it, vi } from 'vitest';

import { DesignDocSchema, type DesignDoc } from '@ogm/contracts/browser';

import { createEditorSession } from './session';
import { intentSfx } from './sfx';
import { createEntityIntent, createIntent, deleteEntityIntent, updateEntityPoseIntent } from './transactions';

const entityId = 'e_01BX5ZZKBKACTAV9WEVGEMMVRZ';
const newId = 'e_01BX5ZZKBKACTAV9WEVGEMMVS0';

function doc(): DesignDoc {
  return DesignDocSchema.parse({
    schemaVersion: 1,
    globals: {},
    entities: {
      [entityId]: { id: entityId, prefab: 'skeleton', level: 'crypt', origin: 'build', props: { 'enemy.speed': 1 } },
    },
  });
}

const speed = (source = doc()) =>
  createIntent(source, [{ op: 'set', control: 'enemy.speed', targets: [entityId], value: 4 }], 'Change speed');
const place = () =>
  createEntityIntent(doc(), { id: newId, prefab: 'goblin', level: 'crypt', origin: 'creator', props: {} }, 'Placed');

function session(readOnly = false) {
  const sound = vi.fn();
  const store = createEditorSession({
    sessionId: 's',
    leaseToken: 1,
    snapshot: { rev: 1, buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', doc: doc() },
    api: {
      postTransaction: async () => ({
        ok: true as const,
        rev: 2,
        inverseCommands: [{ op: 'reset' as const, control: 'enemy.speed', targets: [entityId] }],
      }),
      getSnapshot: async () => ({ rev: 1, buildId: 'b_01BX5ZZKBKACTAV9WEVGEMMVRZ', doc: doc() }),
    },
    sound,
  });
  if (readOnly) store.setState({ readOnly: true });
  return { store, sound };
}

describe('editor action sounds', () => {
  // Kevin hears what he did: placing, moving and removing each have their own sound, distinct from a value change.
  it('names the sound for each kind of edit', () => {
    expect(intentSfx(place())).toBe('drop');
    expect(intentSfx(updateEntityPoseIntent(doc(), entityId, { position: [1, 0, 2] }, 'Moved'))).toBe('pickup');
    expect(intentSfx(deleteEntityIntent(doc(), entityId, 'Removed'))).toBe('delete');
    expect(intentSfx(speed())).toBe('setting');
  });

  it('plays on the tap, before the write is saved', () => {
    const { store, sound } = session();
    void store.getState().submit(place());
    expect(sound).toHaveBeenCalledWith('drop');
  });

  it('plays the undo sound only when there is something to undo', async () => {
    const { store, sound } = session();
    await store.getState().undo();
    expect(sound).not.toHaveBeenCalled();
    await store.getState().submit(speed());
    await store.getState().undo();
    expect(sound.mock.calls.map(([action]) => action)).toEqual(['setting', 'undo']);
  });

  it('stays silent when the editor is read-only', async () => {
    const { store, sound } = session(true);
    await store.getState().submit(speed());
    expect(sound).not.toHaveBeenCalled();
  });
});
