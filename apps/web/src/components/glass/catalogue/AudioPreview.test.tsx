import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AudioPreview } from './AudioPreview';

const calls = vi.hoisted(() => ({
  play: vi.fn().mockResolvedValue(undefined),
  pause: vi.fn(),
  addTrack: vi.fn(),
  select: vi.fn(),
  seek: vi.fn().mockResolvedValue(undefined),
  dispose: vi.fn(),
  setLoop: vi.fn(),
}));
vi.mock('./audio-preview-engine', () => ({
  waveform: () => [0.2, 0.8],
  AudioPreviewEngine: class {
    position = 0;
    play = calls.play;
    pause = calls.pause;
    addTrack = calls.addTrack;
    select = calls.select;
    seek = calls.seek;
    dispose = calls.dispose;
    setLoop = calls.setLoop;
  },
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it('plays, switches and scrubs the decoded tracks', async () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      decodeAudioData = vi.fn().mockResolvedValue({ duration: 10 });
      close = vi.fn();
    },
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  const view = render(
    <AudioPreview
      tracks={[
        { url: '/a', title: 'A song', pack: 'Pack', license: 'CC0' },
        { url: '/b', title: 'B song', pack: 'Pack', license: 'CC0' },
      ]}
    />,
  );
  const play = screen.getByRole('button', { name: 'Play' });
  await waitFor(() => expect(play).toBeEnabled());
  fireEvent.click(play);
  await waitFor(() => expect(calls.play).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole('button', { name: 'Switch A and B at the same time' }));
  expect(calls.select).toHaveBeenCalledWith(1);
  fireEvent.change(screen.getByRole('slider', { name: 'Scrub B song' }), { target: { value: '3' } });
  expect(calls.seek).toHaveBeenCalledWith(3);
  view.unmount();
  expect(calls.dispose).toHaveBeenCalledOnce();
});

it('lets the user choose an audio type and a different comparison track', () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      decodeAudioData = vi.fn().mockResolvedValue({ duration: 10 });
      close = vi.fn().mockResolvedValue(undefined);
    },
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  const type = vi.fn();
  const choose = vi.fn();
  const third = { url: '/c', title: 'Third song', pack: 'Pack', license: 'CC0', duration: 65 };
  render(
    <AudioPreview
      tracks={[{ url: '/a', title: 'First', pack: 'Pack', license: 'CC0' }]}
      kind="music"
      onKindChange={type}
      candidates={[third]}
      onChoose={choose}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'SFX' }));
  expect(type).toHaveBeenCalledWith('sfx');
  const candidate = screen.getByRole('button', { name: 'Play Third song' });
  fireEvent.click(candidate);
  expect(choose).toHaveBeenCalledWith(third, candidate);
  expect(screen.getByText('1:05')).toBeVisible();
});

it('starts a newly chosen comparison track after it decodes', async () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      decodeAudioData = vi.fn().mockResolvedValue({ duration: 10 });
      close = vi.fn().mockResolvedValue(undefined);
    },
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  render(
    <AudioPreview
      tracks={[
        { url: '/a', title: 'A', pack: 'Pack', license: 'CC0' },
        { url: '/b', title: 'B', pack: 'Pack', license: 'CC0' },
      ]}
      autoPlay
    />,
  );
  await waitFor(() => expect(calls.play).toHaveBeenCalledOnce());
  expect(calls.select).toHaveBeenCalledWith(1);
});

it('keeps the primary track playable when the comparison cannot load', async () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      decodeAudioData = vi.fn().mockResolvedValue({ duration: 10 });
      close = vi.fn().mockResolvedValue(undefined);
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({ ok: url !== '/b', arrayBuffer: async () => new ArrayBuffer(1) })),
  );
  render(
    <AudioPreview
      tracks={[
        { url: '/a', title: 'A', pack: 'Pack', license: 'CC0' },
        { url: '/b', title: 'B', pack: 'Pack', license: 'CC0' },
      ]}
    />,
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  expect(screen.getByRole('button', { name: 'Switch A and B at the same time' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  await waitFor(() => expect(calls.play).toHaveBeenCalledOnce());
});

it('drops panes, times and licences from the compact editor layout', async () => {
  vi.stubGlobal(
    'AudioContext',
    class {
      decodeAudioData = vi.fn().mockResolvedValue({ duration: 10 });
      close = vi.fn();
    },
  );
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }));
  const view = render(
    <AudioPreview
      compact
      tracks={[{ url: '/a', title: 'A song', pack: 'Pack', license: 'CC0', note: 'now' }]}
      candidates={[{ url: '/c', title: 'C song', pack: 'Loops', license: 'CC0', duration: 52 }]}
      onChoose={vi.fn()}
    />,
  );
  await waitFor(() => expect(screen.getByRole('button', { name: 'Play' })).toBeEnabled());
  expect(screen.getByText('· now')).toBeInTheDocument();
  expect(screen.queryByText('0:10')).not.toBeInTheDocument();
  expect(screen.queryByText('Pack')).not.toBeInTheDocument();
  // Kevin (12-20): sound rows carry no licence label.
  expect(screen.queryByText('CC0')).not.toBeInTheDocument();
  expect(screen.getByText('0:52')).toBeInTheDocument();
  view.unmount();
});
