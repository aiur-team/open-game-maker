import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GmAudio } from '../audio/index.js';
import { FakeAudioBuffer, FakeAudioContext, FakeWindow } from '../audio/test/fake-audio.js';
import { GM_PAUSE_EVENT, GM_PAUSED_FLAG } from '../audio/unlock.js';
import { createImportedAudio, type ImportedAudioBackend } from './audio.js';

function fixture(backend?: ImportedAudioBackend, fetch = vi.fn<typeof globalThis.fetch>()) {
  const context = new FakeAudioContext();
  context.state = 'running';
  const win = Object.assign(new FakeWindow(), {
    location: { href: 'https://games.test/d/test/index.html' },
    fetch,
    setInterval,
    clearInterval,
  });
  const document = Object.assign(win.document, { visibilityState: 'visible' });
  const bus = context.createGain();
  const applySettings = vi.fn();
  const audio = {
    context,
    buses: { sfx: bus, music: bus, amb: bus, voice: bus },
    applySettings,
  } as unknown as Pick<GmAudio, 'context' | 'buses' | 'applySettings'>;
  const producer = {
    channels: 1 as const,
    sampleRate: 48_000,
    start: vi.fn(),
    read: vi.fn((frames: number): Float32Array[] | null => [new Float32Array(frames)]),
    stop: vi.fn(),
  };
  const onError = vi.fn();
  const player = createImportedAudio(audio, backend ?? { kind: 'pcm', producer }, {
    win: win as unknown as Window,
    onError,
  });
  return { context, document, win, producer, player, applySettings, onError };
}

afterEach(() => vi.useRealTimers());

describe('imported audio', () => {
  it('bounds PCM, advances past an underrun, and releases the producer and sources on lifecycle changes', async () => {
    vi.useFakeTimers();
    const { context, win, document, producer, player, applySettings } = fixture();
    producer.read.mockReturnValueOnce(null);
    await player.play();
    expect(producer.read).toHaveBeenCalledWith(960);
    expect(player.metrics()).toEqual({ sources: 3, producerActive: true, underruns: 1 });
    for (const source of context.sources) {
      expect(source.starts[0]![0] + source.buffer!.duration - context.currentTime).toBeLessThan(0.081);
    }
    player.applySettings({ mute: false, volume: 0.5, musicVolume: 0.25 });
    expect(applySettings).toHaveBeenCalledExactlyOnceWith({ mute: false, volume: 0.5, musicVolume: 0.25 });

    Reflect.set(win, GM_PAUSED_FLAG, true);
    win.dispatchEvent(new Event(GM_PAUSE_EVENT));
    expect(player.metrics().sources).toBe(0);
    expect(producer.stop).toHaveBeenCalledOnce();
    expect(context.sources.every((source) => source.stops.length === 1)).toBe(true);
    context.currentTime = 8;
    Reflect.set(win, GM_PAUSED_FLAG, false);
    win.dispatchEvent(new Event(GM_PAUSE_EVENT));
    expect(context.sources.at(-1)?.starts[0]?.[0]).toBeCloseTo(8.06);
    expect(producer.start).toHaveBeenCalledTimes(2);

    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(player.metrics()).toMatchObject({ sources: 0, producerActive: false });
    player.dispose();
    document.visibilityState = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(producer.start).toHaveBeenCalledTimes(2);
    await expect(player.play()).rejects.toThrow('disposed');
    expect(context.state).toBe('running');
  });

  it('keeps a finite media loop at its elapsed offset and reuses its bounded decode', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(Uint8Array.of(1, 2, 3)));
    const { context, player } = fixture({ kind: 'media', path: '/d/test/loop.mp3', loop: true }, fetch);
    await player.play();
    expect(fetch).toHaveBeenCalledOnce();
    expect(context.sources[0]?.loop).toBe(true);
    context.currentTime += 0.25;
    player.pause();
    expect(player.metrics().sources).toBe(0);
    player.resume();
    expect(context.sources[1]?.starts[0]?.[0]).toBeCloseTo(4.27);
    expect(context.sources[1]?.starts[0]?.[1]).toBeCloseTo(0.23);
    expect(fetch).toHaveBeenCalledOnce();
    player.stop();
    await player.play();
    expect(context.sources[2]?.starts[0]).toEqual([4.27, 0]);
    player.dispose();
  });

  it('rejects unknown worklets and media which cannot be loaded safely', async () => {
    expect(() => fixture({ kind: 'worklet' })).toThrow('Unsupported imported worklet');

    const foreign = fixture({ kind: 'media', path: 'https://other.test/clip.mp3' });
    await expect(foreign.player.play()).rejects.toThrow('same-origin');
    expect(foreign.player.metrics().sources).toBe(0);
    foreign.player.dispose();

    const unstaged = fixture({ kind: 'media', path: '/d/another-game/clip.mp3' });
    await expect(unstaged.player.play()).rejects.toThrow('staged game directory');
    expect(unstaged.win.fetch).not.toHaveBeenCalled();
    unstaged.player.dispose();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(4 * 1024 * 1024));
        controller.enqueue(Uint8Array.of(1));
        controller.close();
      },
    });
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(stream));
    const oversize = fixture({ kind: 'media', path: '/d/test/large.mp3' }, fetch);
    const decode = vi.spyOn(oversize.context, 'decodeAudioData');
    await expect(oversize.player.play()).rejects.toThrow('4 MiB encoded limit');
    expect(decode).not.toHaveBeenCalled();
    oversize.player.dispose();

    const broken = fixture(
      { kind: 'media', path: '/d/test/broken.mp3' },
      vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(Uint8Array.of(1))),
    );
    vi.spyOn(broken.context, 'decodeAudioData').mockRejectedValue(new Error('invalid MP3'));
    await expect(broken.player.play()).rejects.toThrow('Could not decode the imported audio asset');
    expect(broken.player.metrics().sources).toBe(0);
    broken.player.dispose();

    const decoded = fixture(
      { kind: 'media', path: '/d/test/expanded.mp3' },
      vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(Uint8Array.of(1))),
    );
    vi.spyOn(decoded.context, 'decodeAudioData').mockResolvedValue(new FakeAudioBuffer(2_097_153, 48_000, 2));
    await expect(decoded.player.play()).rejects.toThrow('16 MiB decoded limit');
    expect(decoded.player.metrics().sources).toBe(0);
    decoded.player.dispose();
  });

  it('cannot schedule a stale PCM block if the producer disposes the frame while reading', async () => {
    const { context, player, producer } = fixture();
    producer.read.mockImplementationOnce((frames) => {
      player.dispose();
      return [new Float32Array(frames)];
    });
    await player.play();
    expect(context.sources).toHaveLength(0);
    expect(player.metrics()).toMatchObject({ sources: 0, producerActive: false });
    expect(producer.stop).toHaveBeenCalledOnce();
  });

  it('does not revive a media source when decoding completes after the frame exits', async () => {
    const { context, player, win } = fixture(
      { kind: 'media', path: '/d/test/async.mp3' },
      vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response(Uint8Array.of(1))),
    );
    let finish: ((buffer: FakeAudioBuffer) => void) | undefined;
    const started = vi.spyOn(context, 'decodeAudioData').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const playing = player.play();
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    win.dispatchEvent(new Event('pagehide'));
    finish?.(new FakeAudioBuffer());
    await expect(playing).rejects.toMatchObject({ name: 'AbortError' });
    expect(context.sources).toHaveLength(0);
    expect(context.state).toBe('running');
  });
});
