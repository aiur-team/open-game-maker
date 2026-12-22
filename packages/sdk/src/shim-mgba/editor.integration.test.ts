import type { ControlDecl } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bridge, launch, manifest as baseManifest, message } from '../external/boot-test-fixture.js';
import { createMgbaGameAdapter, mgbaAdapter } from './adapter.js';
import type { MgbaV1Config } from './prebuilt.js';

const schema = z.object({
  schemaVersion: z.literal(1).default(1),
  globals: z.object({ enabled: z.boolean().default(false) }).prefault({}),
  entities: z.record(z.string(), z.never()).default({}),
});
const controls: ControlDecl[] = [
  {
    id: 'tuning.enabled',
    label: 'Enabled',
    scope: 'global',
    path: '/globals/enabled',
    widget: { kind: 'toggle' },
    default: false,
  },
];
const panel = {
  id: 'tuning' as const,
  controls: ['tuning.enabled'],
  actions: [{ id: 'tuning.reset', label: 'Reset' }],
};

function editorFixture() {
  document.body.innerHTML = '<canvas id="game"></canvas>';
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null } as never);
  const config = { prebuilt: { canvasId: 'game' } } as MgbaV1Config;
  const manifest = mgbaAdapter.configureManifest(baseManifest(), config);
  const edits = vi.fn();
  const action = vi.fn();
  const removeListener = vi.spyOn(document, 'removeEventListener');
  let startupSave: unknown;
  let rejectNext = false;
  let rejectPanel = false;
  let liveSetting = false;
  const writeSram = vi.fn();
  const panelCalls = vi.fn();
  const setPaused = vi.fn();
  const adapter = createMgbaGameAdapter(
    config,
    manifest,
    {
      manifest: { ...manifest, editorPanels: [panel] },
      designSchema: schema,
      controls,
      panels: (bytes) => {
        panelCalls();
        if (rejectPanel) {
          rejectPanel = false;
          throw new Error('panel rejected');
        }
        return [{ id: 'tuning', visible: true, values: { 'tuning.enabled': !!bytes?.[0] } }];
      },
      applyDesign(next, _patches, context) {
        edits(next.globals.enabled);
        liveSetting = next.globals.enabled;
        context.sram.replace(Uint8Array.of(next.globals.enabled ? 7 : 1));
        context.saved();
        if (rejectNext) {
          rejectNext = false;
          throw new Error('edit rejected');
        }
        return 'live';
      },
      editorAction(id, context) {
        action(id);
        context.sram.replace(Uint8Array.of(9));
        context.saved();
      },
    },
    (_config, host, options) => {
      startupSave = host.startupRestore?.kind === 'available' ? host.startupRestore.save.data : undefined;
      options!.sram!.attach({ write: writeSram, flush: () => null, reload() {} });
      options!.sram!.started();
      options!.save!.started();
      return {
        startup: Promise.resolve(),
        setPaused,
        setVolume() {},
        dispatchInput() {},
        captureSave: () => options!.save!.capture(),
        dispose() {},
      };
    },
  );
  return {
    adapter,
    manifest,
    controls,
    panel,
    edits,
    action,
    removeListener,
    writeSram,
    panelCalls,
    setPaused,
    startupSave: () => startupSave,
    liveSetting: () => liveSetting,
    rejectNext: () => {
      rejectNext = true;
    },
    rejectPanel: () => {
      rejectPanel = true;
    },
  };
}

it('keeps the existing mGBA editor through startup restore, edits and actions', async () => {
  const { adapter, manifest, controls, panel, edits, action, removeListener, startupSave, liveSetting, rejectNext } =
    editorFixture();
  const runtime = await launch(adapter, true, manifest);
  try {
    const ready = bridge.send.mock.calls.map(([event]) => event).find((event) => event.t === 'ready');
    expect(ready.payload.manifest).toMatchObject({ controls, editorPanels: [panel] });
    message('save.restore', { saveSchemaVersion: 1, data: 'AQID' });
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored' })));
    message('design.apply', {
      rev: 1,
      doc: { schemaVersion: 1, globals: { enabled: true }, entities: {} },
      patches: [],
    });
    expect(edits).toHaveBeenCalledWith(true);
    message('editor.action', { id: 'tuning.reset' });
    expect(action).toHaveBeenCalledWith('tuning.reset');
    expect(startupSave()).toBeUndefined();
    message('lifecycle.resume', {});
    await vi.waitFor(() => expect(startupSave()).toBe('CQ=='));
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'editor.panels.set' }));
    await vi.waitFor(() => expect(runtime.instance.canSaveNow?.()).toBe(true));
    await vi.waitFor(() =>
      expect(runtime.hooks.renderGameToText().state).toEqual({
        __ogmExternalSave: { saveSchemaVersion: 1, data: 'CQ==' },
      }),
    );
    const previous = runtime.hooks.renderGameToText().state;
    runtime.instance.restore({ saveSchemaVersion: 1, data: 'BAUG' });
    expect(runtime.hooks.renderGameToText().state).toEqual({
      __ogmExternalSave: { saveSchemaVersion: 1, data: 'BAUG' },
    });
    runtime.hooks.restore({ saveSchemaVersion: 1, data: 'CQ==' });
    expect(runtime.hooks.renderGameToText().state).toEqual(previous);
    bridge.send.mockClear();
    rejectNext();
    message('design.apply', {
      rev: 2,
      doc: { schemaVersion: 1, globals: { enabled: false }, entities: {} },
      patches: [],
    });
    expect(bridge.send).toHaveBeenCalledWith(
      expect.objectContaining({
        t: 'error',
        payload: expect.objectContaining({ code: 'apply_failed' }),
      }),
    );
    expect(runtime.instance.serialize()).toEqual({ saveSchemaVersion: 1, data: 'CQ==' });
    expect(liveSetting()).toBe(true);
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'save.write',
          payload: expect.objectContaining({ data: 'CQ==' }),
        }),
      ),
    );
    const capture = adapter.save!.capture.bind(adapter.save);
    let finishCapture: (() => void) | undefined;
    adapter.save!.capture = () =>
      new Promise((resolve) => {
        finishCapture = () => resolve(capture());
      });
    message('save.capture', {});
    await vi.waitFor(() => expect(finishCapture).toBeTypeOf('function'));
    expect(() => runtime.hooks.restore({ saveSchemaVersion: 1, data: 'AQID' })).toThrow(/save operation/);
    edits.mockClear();
    action.mockClear();
    message('design.apply', {
      rev: 3,
      doc: { schemaVersion: 1, globals: { enabled: false }, entities: {} },
      patches: [],
    });
    message('editor.action', { id: 'tuning.reset' });
    expect(edits).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    finishCapture!();
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.captured' })));
    adapter.save!.capture = capture;
  } finally {
    runtime.dispose();
    document.body.replaceChildren();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});

it('applies an edit that the host keeps under its control id', async () => {
  const { adapter, manifest, edits } = editorFixture();
  const runtime = await launch(adapter, false, manifest);
  try {
    message('design.apply', {
      rev: 1,
      doc: { schemaVersion: 1, globals: { 'tuning.enabled': true }, entities: {} },
      patches: [{ op: 'add', path: ['globals', 'tuning.enabled'], value: true }],
    });
    expect(edits).toHaveBeenLastCalledWith(true);
  } finally {
    runtime.dispose();
    document.body.replaceChildren();
  }
});

it('rejects an editor change queued behind an asynchronous save restore', async () => {
  const { adapter, manifest, edits, action, removeListener } = editorFixture();
  const runtime = await launch(adapter, true, manifest);
  try {
    message('save.restore', { saveSchemaVersion: 1, data: 'AQID' });
    message('design.apply', {
      rev: 1,
      doc: { schemaVersion: 1, globals: { enabled: true }, entities: {} },
      patches: [],
    });
    message('editor.action', { id: 'tuning.reset' });
    expect(edits).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored' })));
    expect(runtime.instance.serialize()).toEqual({ saveSchemaVersion: 1, data: 'AQID' });
  } finally {
    runtime.dispose();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});

it('waits for a slow startup save without starting the host load-stall timer', async () => {
  const { adapter, manifest, startupSave, removeListener } = editorFixture();
  vi.useFakeTimers();
  const runtime = await launch(adapter, true, manifest);
  try {
    await vi.advanceTimersByTimeAsync(21_000);
    const progress = bridge.send.mock.calls.map(([event]) => event).filter((event) => event.t === 'load.progress');
    expect(progress.length).toBeGreaterThanOrEqual(3);
    expect(progress.every((event) => event.payload.loaded === 0)).toBe(true);
    vi.useRealTimers();
    message('save.restore', { saveSchemaVersion: 1, data: 'AQID' });
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored' })));
    message('lifecycle.resume', {});
    await vi.waitFor(() => expect(startupSave()).toBe('AQID'));
    expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'load.progress' }));
  } finally {
    vi.useRealTimers();
    runtime.dispose();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});

it('stops the startup waiting signal after an unrecoverable save restore', async () => {
  const { adapter, manifest, rejectPanel, removeListener } = editorFixture();
  vi.useFakeTimers();
  const runtime = await launch(adapter, true, manifest);
  try {
    rejectPanel();
    message('save.restore', { saveSchemaVersion: 1, data: 'AQID' });
    await vi.waitFor(() =>
      expect(bridge.send).toHaveBeenCalledWith(
        expect.objectContaining({
          t: 'error',
          payload: expect.objectContaining({ code: 'save_restore_failed' }),
        }),
      ),
    );
    const count = bridge.send.mock.calls.filter(([event]) => event.t === 'load.progress').length;
    await vi.advanceTimersByTimeAsync(21_000);
    expect(bridge.send.mock.calls.filter(([event]) => event.t === 'load.progress')).toHaveLength(count);
  } finally {
    vi.useRealTimers();
    runtime.dispose();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});

it.each(['restore', 'edit'] as const)(
  'holds the game when a failed %s cannot restore empty SRAM',
  async (operation) => {
    const { adapter, manifest, startupSave, rejectNext, rejectPanel, removeListener } = editorFixture();
    const runtime = await launch(adapter, true, manifest);
    try {
      if (operation === 'restore') {
        rejectPanel();
        message('save.restore', { saveSchemaVersion: 1, data: 'AQID' });
        await vi.waitFor(() =>
          expect(bridge.send).toHaveBeenCalledWith(
            expect.objectContaining({
              t: 'error',
              payload: expect.objectContaining({ code: 'save_restore_failed' }),
            }),
          ),
        );
      } else {
        rejectNext();
        message('design.apply', {
          rev: 1,
          doc: { schemaVersion: 1, globals: { enabled: true }, entities: {} },
          patches: [],
        });
        expect(bridge.send).toHaveBeenCalledWith(
          expect.objectContaining({
            t: 'error',
            payload: expect.objectContaining({ code: 'apply_failed' }),
          }),
        );
      }
      message('lifecycle.resume', {});
      expect(startupSave()).toBeUndefined();
      expect(runtime.instance.canSaveNow?.()).toBe(false);
      expect(runtime.clock.paused).toBe(true);
    } finally {
      runtime.dispose();
    }
    await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
  },
);

it('allows rollback to an unchanged empty SRAM snapshot', async () => {
  const { adapter, manifest, removeListener } = editorFixture();
  const runtime = await launch(adapter, true, manifest);
  try {
    const empty = runtime.instance.serialize();
    runtime.instance.restore(empty);
    message('lifecycle.resume', {});
    await vi.waitFor(() => expect(runtime.instance.canSaveNow?.()).toBe(true));
    expect(runtime.hooks.renderGameToText()).toMatchObject({
      state: { __ogmExternalSave: { saveSchemaVersion: 1, data: null } },
    });
    expect(runtime.hooks.renderGameToText().stateUnavailable).toBeUndefined();
  } finally {
    runtime.dispose();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});

it('does not call the editor after an in-flight restore is disposed', async () => {
  const { adapter, manifest, panelCalls } = editorFixture();
  const runtime = await launch(adapter, true, manifest);
  let finish: (() => void) | undefined;
  adapter.save!.restore = () =>
    new Promise<void>((resolve) => {
      finish = resolve;
    });
  message('save.restore', { saveSchemaVersion: 1, data: 'AQID' });
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  runtime.instance.dispose();
  panelCalls.mockClear();
  finish!();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(panelCalls).not.toHaveBeenCalled();
});

it('keeps the game paused if a failed edit cannot write its SRAM rollback', async () => {
  const { adapter, manifest, writeSram, rejectNext, setPaused, removeListener } = editorFixture();
  const runtime = await launch(adapter, true, manifest);
  try {
    message('save.restore', { saveSchemaVersion: 1, data: 'AQID' });
    await vi.waitFor(() => expect(bridge.send).toHaveBeenCalledWith(expect.objectContaining({ t: 'save.restored' })));
    message('lifecycle.resume', {});
    await vi.waitFor(() => expect(runtime.instance.canSaveNow?.()).toBe(true));
    writeSram.mockReset();
    writeSram
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error('write failed');
      });
    setPaused.mockClear();
    rejectNext();
    message('design.apply', {
      rev: 1,
      doc: { schemaVersion: 1, globals: { enabled: true }, entities: {} },
      patches: [],
    });
    expect(writeSram).toHaveBeenCalledTimes(3);
    expect(setPaused).toHaveBeenCalledWith(true);
    setPaused.mockClear();
    message('lifecycle.resume', {});
    expect(setPaused).not.toHaveBeenCalledWith(false);
    expect(runtime.instance.canSaveNow?.()).toBe(false);
    expect(runtime.clock.paused).toBe(true);
  } finally {
    runtime.dispose();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});

it('does not persist a checkpoint queued by a failed edit with no prior SRAM', async () => {
  const { adapter, manifest, rejectNext, removeListener } = editorFixture();
  const runtime = await launch(adapter, true, manifest);
  try {
    message('lifecycle.resume', {});
    await vi.waitFor(() => expect(runtime.instance.canSaveNow?.()).toBe(true));
    bridge.send.mockClear();
    rejectNext();
    message('design.apply', {
      rev: 1,
      doc: { schemaVersion: 1, globals: { enabled: true }, entities: {} },
      patches: [],
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(bridge.send).not.toHaveBeenCalledWith(expect.objectContaining({ t: 'save.write' }));
    expect(runtime.instance.canSaveNow?.()).toBe(false);
  } finally {
    runtime.dispose();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});

it('attempts the native pause even if releasing input fails during rollback', async () => {
  const { adapter, manifest, rejectNext, setPaused, removeListener } = editorFixture();
  const runtime = await launch(adapter, true, manifest);
  const release = adapter.input.release;
  try {
    message('lifecycle.resume', {});
    await vi.waitFor(() => expect(runtime.instance.canSaveNow?.()).toBe(true));
    adapter.input.release = () => {
      throw new Error('input release failed');
    };
    setPaused.mockClear();
    rejectNext();
    message('design.apply', {
      rev: 1,
      doc: { schemaVersion: 1, globals: { enabled: true }, entities: {} },
      patches: [],
    });
    expect(setPaused).toHaveBeenCalledWith(true);
    expect(runtime.instance.canSaveNow?.()).toBe(false);
  } finally {
    adapter.input.release = release;
    runtime.dispose();
  }
  await vi.waitFor(() => expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
});
