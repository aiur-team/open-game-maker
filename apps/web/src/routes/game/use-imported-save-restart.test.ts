import { gameManifestSchema, packImportedSave } from '@ogm/contracts/browser';
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { PlayerSaves } from './player-saves';
import { useImportedSaveRestart } from './use-imported-save-restart';

const compatibility = {
  upstream: 'u1',
  engine: 'e1',
  game: 'g1',
  mods: [],
  shim: 's1',
  format: 'f1',
  namespace: 'main',
};
const manifest = gameManifestSchema.parse({
  id: 'imported-game',
  sdk: '^1',
  title: 'Imported game',
  inputs: { actions: {} },
  presentation: { orientation: 'any', minLogical: { w: 320, h: 180 }, fit: 'responsive' },
  view: 'topdown',
  dimension: '2d',
  capabilities: [],
  palette: { categories: [], items: [] },
  tools: [],
  gizmos: {},
  overrides: { aliases: {}, retired: [] },
  saves: true,
  saveSchema: 1,
  importedSave: compatibility,
});

async function save() {
  return {
    saveSchemaVersion: 1,
    data: await packImportedSave({
      saveSchemaVersion: 1,
      compatibility,
      files: [{ path: 'world.bin', bytes: new Uint8Array([1, 2, 3]) }],
    }),
  };
}

function harness() {
  const scope = {} as PlayerSaves;
  const room = { current: undefined as string | undefined };
  const onRestart = vi.fn();
  const onRestored = vi.fn();
  const view = renderHook(() => useImportedSaveRestart({ scope, room, canRestart: true, onRestart, onRestored }));
  return { view, room, onRestart, onRestored };
}

it('passes the selected bytes only to the replacement frame and waits for its acknowledged confirmation', async () => {
  const { view, onRestart, onRestored } = harness();
  const selected = await save();
  let finish!: () => void;
  const confirm = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  const done = vi.fn();
  const pending = view.result.current.restart(selected, confirm).then(done);
  expect(onRestart).toHaveBeenCalledOnce();
  const replacement = view.result.current.take();
  expect(view.result.current.take()).toBeUndefined();
  await expect(replacement?.options.startupRestore?.(manifest)).resolves.toBe(selected);
  expect(confirm).not.toHaveBeenCalled();

  const acknowledged = replacement?.options.onStartupRestoreSuccess?.();
  expect(confirm).toHaveBeenCalledOnce();
  expect(done).not.toHaveBeenCalled();
  expect(onRestored).not.toHaveBeenCalled();
  finish();
  await acknowledged;
  await pending;
  /* The screen remembers it as the stored save, so a reload right after goes on from it (#5231). */
  expect(onRestored).toHaveBeenCalledExactlyOnceWith(selected);
  expect(done).toHaveBeenCalledOnce();
  replacement?.dispose();
});

it('does not pass incompatible selected bytes to a replacement build', async () => {
  const { view } = harness();
  const confirm = vi.fn(async () => undefined);
  const outcome = expect(view.result.current.restart(await save(), confirm)).rejects.toThrow('save incompatible');
  const replacement = view.result.current.take();
  await expect(replacement?.options.startupRestore?.({ ...manifest, saveSchema: 2 })).rejects.toThrow(
    'save incompatible',
  );
  replacement?.options.onStartupRestoreError?.(new Error('save incompatible'));
  await outcome;
  expect(confirm).not.toHaveBeenCalled();
});

it('cancels the pending restart and ignores a later acknowledgement after entering a room', async () => {
  const { view, room } = harness();
  const confirm = vi.fn(async () => undefined);
  const outcome = expect(view.result.current.restart(await save(), confirm)).rejects.toThrow('save restart cancelled');
  const replacement = view.result.current.take();
  await replacement?.options.startupRestore?.(manifest);
  room.current = 'room';
  view.rerender();
  await outcome;
  await expect(replacement?.options.onStartupRestoreSuccess?.()).rejects.toThrow('save restart scope changed');
  expect(confirm).not.toHaveBeenCalled();
});

it('rejects a restart callback saved by the previous account', async () => {
  const room = { current: undefined };
  const oldScope = {} as PlayerSaves;
  const newScope = {} as PlayerSaves;
  const onRestart = vi.fn();
  const view = renderHook(({ scope }) => useImportedSaveRestart({ scope, room, canRestart: true, onRestart }), {
    initialProps: { scope: oldScope },
  });
  const restart = view.result.current.restart;
  view.rerender({ scope: newScope });
  try {
    const result = restart(await save(), vi.fn());
    if (onRestart.mock.calls.length) view.result.current.abort();
    await expect(result).rejects.toThrow('save restart unavailable');
    expect(onRestart).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});
