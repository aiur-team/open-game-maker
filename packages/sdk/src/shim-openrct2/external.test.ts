// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { GameManifest, HostApi, PlayerSettings } from '@ogm/contracts';
import type { ExternalGameContext } from '../external/boot.js';
import type { OpenRCT2V1Port } from './adapter.js';
import { createOpenRCT2ExternalAdapter } from './external.js';

const files = [{ path: 'Data/g1.dat', blob: new Blob(['synthetic']) }];
const settings = { volume: 0.5, mute: false, textScale: 1, reduceMotion: false } as PlayerSettings;
const manifest = { inputs: { actions: { move: 'button', pause: 'button' } } } as unknown as GameManifest;

function fixture() {
  const port = {
    start: vi.fn<OpenRCT2V1Port['start']>().mockResolvedValue(undefined),
    setPaused: vi.fn(),
    dispatchInput: vi.fn(),
    setVolume: vi.fn(),
    dispose: vi.fn(),
  };
  const stopSettings = vi.fn();
  const host = {
    capabilities: new Set(),
    viewport: {},
    settings: { onChange: (callback: (value: PlayerSettings) => void) => (callback(settings), stopSettings) },
  } as unknown as HostApi;
  const context = {
    host,
    firstFrame: vi.fn(),
    progress: vi.fn(),
    fail: vi.fn(),
    isPaused: () => false,
    signal: new AbortController().signal,
  } as unknown as ExternalGameContext;
  const adapter = createOpenRCT2ExternalAdapter({ sourceRevision: 'a'.repeat(40), files, port }, manifest);
  return { adapter, context, port, stopSettings };
}

describe('OpenRCT2 external host integration', () => {
  it('connects readiness, settings, input, pause and disposal without exposing saves', async () => {
    const { adapter, context, port, stopSettings } = fixture();
    expect(adapter.storage).toBeUndefined();
    expect(adapter.input.pauseAction).toBe('pause');
    const startup = adapter.start(context)!;
    await vi.waitFor(() => expect(port.start).toHaveBeenCalledOnce());
    expect(port.start.mock.calls[0]![0].settings).toEqual(settings);
    expect(context.firstFrame).not.toHaveBeenCalled();
    port.start.mock.calls[0]![0].firstFrame();
    await startup;
    expect(context.firstFrame).toHaveBeenCalledOnce();
    adapter.input.bindings.move!(true, 0);
    expect(port.dispatchInput).toHaveBeenLastCalledWith(expect.objectContaining({ actions: { move: true } }));
    adapter.input.release();
    expect(port.dispatchInput).toHaveBeenLastCalledWith(expect.objectContaining({ actions: {}, cancelPending: true }));
    adapter.pause();
    adapter.resume();
    expect(port.setPaused).toHaveBeenLastCalledWith(false);
    adapter.dispose();
    expect(port.dispose).toHaveBeenCalledOnce();
    expect(stopSettings).toHaveBeenCalledOnce();
  });

  it('does not leak engine diagnostics on startup or runtime failure', async () => {
    const startupFailure = fixture();
    startupFailure.port.start.mockRejectedValue(new Error('private player data'));
    await expect(startupFailure.adapter.start(startupFailure.context)).rejects.toThrow(
      'The game engine could not start.',
    );
    expect(startupFailure.context.fail).not.toHaveBeenCalled();

    const running = fixture();
    const startup = running.adapter.start(running.context)!;
    await vi.waitFor(() => expect(running.port.start).toHaveBeenCalledOnce());
    running.port.start.mock.calls[0]![0].firstFrame();
    await startup;
    running.port.start.mock.calls[0]![0].failed(new Error('private player data'));
    await vi.waitFor(() => expect(running.context.fail).toHaveBeenCalledOnce());
    expect(vi.mocked(running.context.fail!).mock.calls[0]![0].message).toBe('The game engine stopped unexpectedly.');
    running.adapter.dispose();
  });
});
