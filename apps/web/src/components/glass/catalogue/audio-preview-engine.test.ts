import { expect, it, vi } from 'vitest';
import { AudioPreviewEngine, waveform } from './audio-preview-engine';

it('finds peak amplitudes across channels in each waveform bar', () => {
  const channels = [new Float32Array([0, -0.5, 0.25, 0]), new Float32Array([0.75, 0, 0, -1])];
  const buffer = { numberOfChannels: 2, getChannelData: (channel: number) => channels[channel]! } as AudioBuffer;
  expect(waveform(buffer, 2)).toEqual([0.75, 1]);
  expect(() => waveform(buffer, 0)).toThrow(RangeError);
});

it('starts both tracks together and switches gains without restarting them', async () => {
  const sources: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  const gains: Array<{ gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
  const context = {
    currentTime: 10,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    createBufferSource: () => {
      const source = {
        buffer: null,
        loop: false,
        connect: (gain: unknown) => gain,
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
      };
      sources.push(source);
      return source;
    },
    createGain: () => {
      const gain = { gain: { value: 0, setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
      gains.push(gain);
      return gain;
    },
  };
  const engine = new AudioPreviewEngine(
    context as unknown as AudioContext,
    [{ duration: 4 }, { duration: 8 }] as AudioBuffer[],
  );
  await engine.play();
  expect(sources.map((source) => source.start.mock.calls[0])).toEqual([
    [10, 0],
    [10, 0],
  ]);
  expect(gains.map((gain) => gain.gain.value)).toEqual([1, 0]);
  context.currentTime = 11;
  engine.select(1);
  expect(gains.map((gain) => gain.gain.setValueAtTime.mock.calls[0])).toEqual([
    [0, 11],
    [1, 11],
  ]);
  expect(sources.every((source) => source.start.mock.calls.length === 1)).toBe(true);
  engine.pause();
  expect(engine.position).toBe(1);
  expect(sources.every((source) => source.stop.mock.calls.length === 1)).toBe(true);
  engine.setLoop(false);
  await engine.seek(12);
  await engine.play();
  expect(sources.slice(-2).map((source) => source.start.mock.calls[0])).toEqual([
    [11, 0],
    [11, 0],
  ]);
});

it('does not start playback if paused while the browser is unlocking audio', async () => {
  let unlock!: () => void;
  const resume = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  const context = { resume: () => resume, createBufferSource: vi.fn(), close: vi.fn() };
  const engine = new AudioPreviewEngine(context as unknown as AudioContext, [{ duration: 1 }] as AudioBuffer[]);
  const pending = engine.play();
  engine.pause();
  unlock();
  await pending;
  expect(context.createBufferSource).not.toHaveBeenCalled();
});

it('keeps the latest seek while a playback restart is still unlocking', async () => {
  const unlockers: Array<() => void> = [];
  const starts: Array<ReturnType<typeof vi.fn>> = [];
  const context = {
    currentTime: 0,
    destination: {},
    resume: () => new Promise<void>((resolve) => unlockers.push(resolve)),
    close: vi.fn(),
    createBufferSource: () => {
      const start = vi.fn();
      starts.push(start);
      return { buffer: null, loop: false, connect: (gain: unknown) => gain, start, stop: vi.fn(), disconnect: vi.fn() };
    },
    createGain: () => ({ gain: { value: 0, setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }),
  };
  const engine = new AudioPreviewEngine(context as unknown as AudioContext, [{ duration: 10 }] as AudioBuffer[]);
  const first = engine.play();
  const second = engine.seek(2);
  const third = engine.seek(4);
  unlockers.forEach((unlock) => unlock());
  await Promise.all([first, second, third]);
  expect(starts).toHaveLength(1);
  expect(starts[0]).toHaveBeenCalledWith(0, 4);
});

it('releases already started sources if starting the other track fails', async () => {
  const stopped = vi.fn();
  const disconnected = vi.fn();
  let created = 0;
  const context = {
    currentTime: 0,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    createBufferSource: () => ({
      buffer: null,
      loop: false,
      connect: (gain: unknown) => gain,
      start: () => {
        if (++created === 2) throw new Error('start failed');
      },
      stop: stopped,
      disconnect: disconnected,
    }),
    createGain: () => ({ gain: { value: 0, setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }),
  };
  const engine = new AudioPreviewEngine(
    context as unknown as AudioContext,
    [{ duration: 1 }, { duration: 1 }] as AudioBuffer[],
  );
  await expect(engine.play()).rejects.toThrow('start failed');
  expect(stopped).toHaveBeenCalledTimes(2);
  expect(disconnected).toHaveBeenCalledTimes(2);
});

it('finishes the current pass after disabling loop and does not restart on an end seek', async () => {
  const starts = vi.fn();
  const context = {
    currentTime: 0,
    destination: {},
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    createBufferSource: () => ({
      buffer: null,
      loop: false,
      connect: (gain: unknown) => gain,
      start: starts,
      stop: vi.fn(),
      disconnect: vi.fn(),
    }),
    createGain: () => ({ gain: { value: 0, setValueAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() }),
  };
  const engine = new AudioPreviewEngine(context as unknown as AudioContext, [{ duration: 4 }] as AudioBuffer[]);
  await engine.play();
  context.currentTime = 5;
  engine.setLoop(false);
  expect(engine.position).toBe(1);
  await engine.seek(4);
  expect(starts).toHaveBeenCalledTimes(1);
  expect(engine.position).toBe(4);
});
