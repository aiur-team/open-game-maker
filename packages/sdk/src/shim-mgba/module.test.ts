import type { GameManifest, HostApi, PlayerSettings } from '@ogm/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createMgbaModule, emptyDesignSchema, SRAM_POLL_MS, type MgbaGameConfig } from './module.js';
import { createSramStore, type SramFile } from './sram.js';

const manifest = { id: 'rom' } as unknown as GameManifest;

function setup<D>(config: MgbaGameConfig<D> = { manifest } as MgbaGameConfig<D>, design?: D) {
  const setPaused = vi.fn();
  const emit = vi.fn();
  const setPanels = vi.fn();
  const sram = createSramStore();
  let disk: Uint8Array = new Uint8Array([1, 2, 3]);
  const file: SramFile = { write: vi.fn(), flush: () => disk, reload: vi.fn() };
  const module = createMgbaModule(config, { setPaused, setSettings: vi.fn(), sram });
  const mounted = module.mount(
    { ...host(), events: { emit }, editor: { setPanels } } as unknown as HostApi,
    (design ?? module.designSchema.parse(undefined)) as D,
  );
  return { module, setPaused, emit, setPanels, sram, file, mounted, setDisk: (bytes: Uint8Array) => (disk = bytes) };
}

afterEach(() => vi.useRealTimers());

describe('mGBA shim module', () => {
  it('needs only a manifest: an empty design document and no editor controls', async () => {
    const { module, mounted } = setup();
    expect(module.manifest).toMatchObject({ ...manifest, wasmRuntime: { family: 'emscripten', webgl: true } });
    expect(module.controls).toEqual([]);
    expect(emptyDesignSchema.parse(undefined)).toEqual({ schemaVersion: 1, globals: {}, entities: {} });
    const game = await mounted;
    expect(game.applyDesign!(module.designSchema.parse(undefined), [])).toBe('live');
    game.dispose();
  });

  it('forwards pause and resume to the emulator', async () => {
    const { setPaused, mounted } = setup();
    const game = await mounted;
    game.pause();
    game.resume();
    expect(setPaused.mock.calls).toEqual([[true], [false]]);
    game.dispose();
  });

  it('checkpoints when the ROM writes its SRAM, so OGM saves it at once', async () => {
    vi.useFakeTimers();
    const { emit, sram, file, mounted, setDisk } = setup();
    const game = await mounted;
    sram.attach(file);
    sram.started();
    vi.advanceTimersByTime(SRAM_POLL_MS);
    expect(emit).toHaveBeenCalledExactlyOnceWith('checkpoint', {});
    vi.advanceTimersByTime(SRAM_POLL_MS * 3);
    expect(emit).toHaveBeenCalledOnce();
    setDisk(new Uint8Array([1, 2, 4]));
    vi.advanceTimersByTime(SRAM_POLL_MS);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(game.serialize()).toEqual({ saveSchemaVersion: 1, data: btoa('\x01\x02\x04') });
    game.dispose();
  });

  it('saves on pause when the ROM wrote since the last poll', async () => {
    vi.useFakeTimers();
    const { emit, sram, file, mounted } = setup();
    const game = await mounted;
    sram.attach(file);
    sram.started();
    game.pause();
    expect(emit).toHaveBeenCalledExactlyOnceWith('checkpoint', {});
    game.dispose();
  });

  it('checkpoints an observation consumed by the SDK rollback snapshot, once', async () => {
    const { module, emit, sram, file, mounted, setDisk } = setup({ manifest, panels: () => [] });
    const game = await mounted;
    try {
      sram.attach(file);
      sram.started();
      setDisk(new Uint8Array([7]));
      expect(game.serialize().data).toBe(btoa('\x07'));
      game.applyDesign!(module.designSchema.parse(undefined), []);
      expect(emit).toHaveBeenCalledExactlyOnceWith('checkpoint', {});

      emit.mockClear();
      setDisk(new Uint8Array([8]));
      const written = game.serialize();
      expect(written.data).toBe(btoa('\x08'));
      game.onSaveWritten?.(written);
      game.pause();
      expect(emit).not.toHaveBeenCalled();
    } finally {
      game.dispose();
    }
  });

  it('checkpoints an unsent same-task snapshot when the game pauses', async () => {
    const { emit, sram, file, mounted, setDisk } = setup();
    const game = await mounted;
    try {
      sram.attach(file);
      sram.started();
      setDisk(new Uint8Array([7]));
      expect(game.serialize().data).toBe(btoa('\x07'));
      game.pause();
      expect(emit).toHaveBeenCalledExactlyOnceWith('checkpoint', {});
    } finally {
      game.dispose();
    }
  });

  it('reannounces editor panels while startup is held and on resume', async () => {
    vi.useFakeTimers();
    const panels = [{ id: 'tuning', visible: true }];
    const { setPanels, mounted } = setup({ manifest, panels: () => panels });
    const game = await mounted;
    try {
      game.pause();
      setPanels.mockClear();
      vi.advanceTimersByTime(SRAM_POLL_MS);
      expect(setPanels).toHaveBeenCalledExactlyOnceWith(panels);

      vi.advanceTimersByTime(29 * SRAM_POLL_MS);
      setPanels.mockClear();
      vi.advanceTimersByTime(SRAM_POLL_MS);
      expect(setPanels).not.toHaveBeenCalled();

      game.resume();
      expect(setPanels).toHaveBeenCalledExactlyOnceWith(panels);
    } finally {
      game.dispose();
    }
  });

  it('passes a restored save to the core and serializes none before the game has one', async () => {
    const { sram, file, mounted } = setup();
    const game = await mounted;
    expect(game.serialize()).toEqual({ saveSchemaVersion: 1, data: null });
    game.restore({ saveSchemaVersion: 1, data: btoa('\x09') });
    sram.attach(file);
    expect(file.write).toHaveBeenCalledWith(new Uint8Array([9]));
    game.dispose();
  });

  it('forwards OGM sound settings until the game is disposed', async () => {
    const setSettings = vi.fn();
    const dispose = vi.fn();
    const listeners = new Set<(settings: PlayerSettings) => void>();
    const module = createMgbaModule(
      { manifest },
      { setPaused: vi.fn(), setSettings, dispose, sram: createSramStore() },
    );
    const game = await module.mount(host(listeners), module.designSchema.parse(undefined));
    const muted = { mute: true, volume: 1, textScale: 1, reduceMotion: false } as PlayerSettings;
    for (const listener of listeners) listener(muted);
    expect(setSettings).toHaveBeenCalledWith(muted);
    game.dispose();
    expect(listeners.size).toBe(0);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('hands a game its editor hooks with the SRAM and refreshes its panels after a save', async () => {
    const schema = z.object({ level: z.number().default(1) }).prefault({});
    const applyDesign = vi.fn<NonNullable<MgbaGameConfig<z.infer<typeof schema>>['applyDesign']>>(
      (_next, _patches, ctx) => {
        ctx.sram.replace(new Uint8Array([7]));
        ctx.saved();
        return 'restart-scene';
      },
    );
    const panels = vi.fn(() => [{ id: 'tuning', visible: true }]);
    const { emit, setPanels, mounted } = setup({ manifest, designSchema: schema, applyDesign, panels });
    const game = await mounted;
    expect(setPanels).toHaveBeenCalledOnce();
    expect(game.applyDesign!({ level: 2 }, [{ op: 'replace', path: ['level'], value: 2 }] as never)).toBe(
      'restart-scene',
    );
    expect(applyDesign).toHaveBeenCalledOnce();
    expect(emit).toHaveBeenCalledExactlyOnceWith('checkpoint', {});
    expect(setPanels).toHaveBeenCalledTimes(2);
    expect(game.serialize()).toEqual({ saveSchemaVersion: 1, data: btoa('\x07') });
    game.dispose();
  });
});

function host(listeners = new Set<(settings: PlayerSettings) => void>()): HostApi {
  return {
    settings: {
      onChange(callback: (settings: PlayerSettings) => void) {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
    },
  } as unknown as HostApi;
}
