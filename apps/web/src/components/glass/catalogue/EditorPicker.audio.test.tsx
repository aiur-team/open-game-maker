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

it.each(['available', 'missing', 'failed', 'pending'])(
  'auditions when the saved track is %s',
  async (currentStatus) => {
    const current = currentStatus === 'missing' ? 'unindexed' : 'current';
    let deliverCurrent!: () => void;
    const pendingCurrent = new Promise<void>((resolve) => {
      deliverCurrent = resolve;
    });
    let clock = 0;
    const audibleTrack = vi.fn();
    const startTrack = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/unavailable' || (currentStatus === 'failed' && url === '/current'))
          return new Response(null, { status: 404 });
        if (currentStatus === 'pending' && url === '/current') await pendingCurrent;
        return new Response(Uint8Array.of(url === '/current' ? 4 : 8));
      }),
    );
    vi.stubGlobal(
      'AudioContext',
      class {
        get currentTime() {
          return clock;
        }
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
            start(when: number, offset: number) {
              startTrack(this.buffer?.duration, when, offset, gain.gain.value);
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
    if (currentStatus === 'failed') expect(await screen.findByRole('alert')).toHaveTextContent('Preview unavailable');
    else if (currentStatus === 'available')
      await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
    expect(audibleTrack).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Play Candidate track' }));
    expect(await screen.findByRole('button', { name: 'Pause' })).toBeEnabled();
    expect(audibleTrack).toHaveBeenCalledExactlyOnceWith(8);

    if (currentStatus === 'pending') {
      const switchTracks = screen.getByRole('button', { name: 'Switch A and B at the same time' });
      expect(switchTracks).toBeDisabled();
      clock = 6;
      deliverCurrent();
      await waitFor(() => expect(switchTracks).toBeEnabled());
      expect(startTrack.mock.calls).toEqual([
        [8, 0, 0, 1],
        [4, 6, 2, 0],
      ]);
    } else if (currentStatus === 'failed') {
      expect(screen.getByRole('slider', { name: 'Scrub Current track' })).toBeDisabled();
      expect(screen.getByRole('slider', { name: 'Scrub Candidate track' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Switch A and B at the same time' })).toBeDisabled();
    } else if (currentStatus === 'available') {
      fireEvent.click(screen.getByRole('button', { name: 'Play Unavailable track' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Preview unavailable');
      expect(audibleTrack).toHaveBeenCalledExactlyOnceWith(8);
    }
    expect(swap).not.toHaveBeenCalled();
  },
);
