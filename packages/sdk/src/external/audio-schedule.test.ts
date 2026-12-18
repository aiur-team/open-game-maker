import { afterEach, expect, it, vi } from 'vitest';

import type { GmAudio } from '../audio/index.js';
import { FakeAudioContext, FakeWindow } from '../audio/test/fake-audio.js';
import { createImportedAudio } from './audio.js';

afterEach(() => vi.useRealTimers());

it('starts every PCM block a lead ahead of the clock, so a late pump leaves a gap rather than doubling the level', async () => {
  // A block started at a time the audio thread has already passed plays late from offset 0 and overlaps the next
  // block (up to twice the level); a stalled main thread made the browser level check read 0.577 for 0.5 (#3387).
  vi.useFakeTimers();
  const context = new FakeAudioContext();
  context.state = 'running';
  const win = Object.assign(new FakeWindow(), { setInterval, clearInterval });
  Object.assign(win.document, { visibilityState: 'visible' });
  const bus = context.createGain();
  const audio = { context, buses: { sfx: bus }, applySettings: vi.fn() } as unknown as Pick<
    GmAudio,
    'context' | 'buses' | 'applySettings'
  >;
  const read = (frames: number) => [new Float32Array(frames)];
  const producer = { channels: 1 as const, sampleRate: 48_000, read };
  const player = createImportedAudio(audio, { kind: 'pcm', producer }, { win: win as unknown as Window });
  await player.play();
  expect(context.sources[0]?.starts[0]?.[0]).toBeCloseTo(context.currentTime + 0.02);

  const scheduled = context.sources.length;
  const lastEnd = context.sources.at(-1)!.starts[0]![0] + 0.02;
  context.currentTime = lastEnd - 0.01;
  vi.advanceTimersByTime(10);
  const late = context.sources.slice(scheduled);
  expect(late.length).toBeGreaterThan(0);
  for (const source of late) expect(source.starts[0]![0]).toBeGreaterThanOrEqual(context.currentTime + 0.02 - 1e-9);
  expect(late[0]!.starts[0]![0]).toBeGreaterThanOrEqual(lastEnd);
  expect(player.metrics().underruns).toBe(1);
  player.dispose();
});

it('rechecks the clock after each PCM read, so a slow read cannot schedule a block behind the clock', async () => {
  const context = new FakeAudioContext();
  context.state = 'running';
  const win = Object.assign(new FakeWindow(), { setInterval: vi.fn(), clearInterval: vi.fn() });
  Object.assign(win.document, { visibilityState: 'visible' });
  const bus = context.createGain();
  const audio = { context, buses: { sfx: bus }, applySettings: vi.fn() } as unknown as Pick<
    GmAudio,
    'context' | 'buses' | 'applySettings'
  >;
  let reads = 0;
  const read = (frames: number) => {
    if (++reads === 2) context.currentTime += 0.05;
    return [new Float32Array(frames)];
  };
  const player = createImportedAudio(
    audio,
    { kind: 'pcm', producer: { channels: 1, sampleRate: 48_000, read } },
    {
      win: win as unknown as Window,
    },
  );
  await player.play();
  for (const source of context.sources.slice(1)) {
    expect(source.starts[0]![0]).toBeGreaterThanOrEqual(context.currentTime + 0.02 - 1e-9);
  }
  expect(player.metrics().underruns).toBe(1);
  player.dispose();
});
