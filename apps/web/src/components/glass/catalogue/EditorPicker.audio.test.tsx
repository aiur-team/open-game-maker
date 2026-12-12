import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EditorPicker } from './EditorPicker';

const assets = [
  { id: 'current', title: 'Current track', source: '/current', pack: 'Pack', license: 'CC0', duration: 4 },
  { id: 'candidate', title: 'Candidate track', source: '/candidate', pack: 'Pack', license: 'CC0', duration: 8 },
  { id: 'unavailable', title: 'Unavailable track', source: '/unavailable', pack: 'Pack', license: 'CC0', duration: 7 },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  { current: 'current', failedCurrent: false },
  { current: 'unindexed', failedCurrent: false },
  { current: 'current', failedCurrent: true },
])('auditions with $current saved (failed: $failedCurrent)', async ({ current, failedCurrent }) => {
  const audibleTrack = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/unavailable' || (failedCurrent && url === '/current')) return new Response(null, { status: 404 });
      return new Response(Uint8Array.of(url === '/current' ? 4 : 8));
    }),
  );
  vi.stubGlobal(
    'AudioContext',
    class {
      currentTime = 0;
      close = vi.fn().mockResolvedValue(undefined);
      resume = vi.fn().mockResolvedValue(undefined);

      async decodeAudioData(data: ArrayBuffer) {
        return { duration: new Uint8Array(data)[0], numberOfChannels: 0 };
      }

      createGain() {
        return { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
      }

      createBufferSource() {
        let gain: { gain: { value: number } };
        return {
          buffer: undefined as { duration: number } | undefined,
          connect(node: typeof gain) {
            gain = node;
            return node;
          },
          start() {
            if (gain.gain.value === 1) audibleTrack(this.buffer?.duration);
          },
          stop: vi.fn(),
          disconnect: vi.fn(),
        };
      }
    },
  );
  const swap = vi.fn();
  render(
    <EditorPicker
      title="Music"
      kind="music"
      assets={assets}
      current={{ id: current }}
      onAdd={vi.fn()}
      onUndo={vi.fn()}
      onSwap={swap}
    />,
  );
  if (failedCurrent) expect(await screen.findByRole('alert')).toHaveTextContent('Preview unavailable');
  else if (current === 'current')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  expect(audibleTrack).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Play Candidate track' }));
  expect(await screen.findByRole('button', { name: 'Pause' })).toBeEnabled();
  expect(audibleTrack).toHaveBeenCalledExactlyOnceWith(8);

  if (failedCurrent) {
    expect(screen.getByRole('slider', { name: 'Scrub Current track' })).toBeDisabled();
    expect(screen.getByRole('slider', { name: 'Scrub Candidate track' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Switch A and B at the same time' })).toBeDisabled();
  } else if (current === 'current') {
    fireEvent.click(screen.getByRole('button', { name: 'Play Unavailable track' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Preview unavailable');
    expect(audibleTrack).toHaveBeenCalledExactlyOnceWith(8);
  }
  expect(swap).not.toHaveBeenCalled();
});
