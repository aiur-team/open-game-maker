import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ReplayRecorder } from '@gm/host';

import type { GameFrameController } from './frame';
import { ReplayViewer } from './ReplayViewer';

function replayFile() {
  const recorder = new ReplayRecorder(
    { game: 'g_test', buildId: 'b_test', seed: 7, mode: 'play', device: { w: 390, h: 844, dpr: 1 }, replayable: true },
    { w: 390, h: 844, dpr: 1 },
  );
  recorder.keyframe(0, { score: 0 });
  recorder.input({ tick: 10, playerIndex: 0, source: 'keyboard', actions: { jump: true } });
  recorder.event(10, 'score', { value: 1 });
  recorder.keyframe(20, { score: 1 });
  const file = new File([JSON.stringify(recorder.capture())], 'run.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(recorder.capture()) });
  return file;
}

describe('ReplayViewer', () => {
  it('loads a replay, seeks the game, and seeks from an event marker', async () => {
    const seekReplay = vi.fn().mockResolvedValue(undefined);
    const frame = { seekReplay, pause: vi.fn(), resume: vi.fn() } as unknown as GameFrameController;
    render(<ReplayViewer frame={frame} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Open replay'), { target: { files: [replayFile()] } });
    expect(await screen.findByRole('slider', { name: 'Replay position' })).toHaveClass('ogm-glass-slider');
    expect(screen.getByRole('region', { name: 'Replay viewer' })).toHaveClass('ogm-glass-pane');
    expect(screen.getByRole('button', { name: 'Close replay viewer' })).toHaveClass('ogm-glass-orb');
    expect(screen.getByRole('button', { name: 'score · 10' })).toHaveClass('ogm-glass-button');
    fireEvent.click(screen.getByRole('button', { name: 'score · 10' }));
    await waitFor(() =>
      expect(seekReplay).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.any(Object) }), 10),
    );
  });

  it('keeps seeks serialized and resumes only after a pending seek settles on unmount', async () => {
    let finishSeek!: () => void;
    const pendingSeek = new Promise<void>((resolve) => {
      finishSeek = resolve;
    });
    const seekReplay = vi.fn(() => pendingSeek);
    const frame = { seekReplay, pause: vi.fn(), resume: vi.fn() } as unknown as GameFrameController;
    const view = render(<ReplayViewer frame={frame} onClose={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Open replay'), { target: { files: [replayFile()] } });
    const marker = await screen.findByRole('button', { name: 'score · 10' });
    fireEvent.click(marker);
    await waitFor(() => expect(seekReplay).toHaveBeenCalledOnce());
    fireEvent.click(marker);
    expect(seekReplay).toHaveBeenCalledOnce();

    view.unmount();
    expect(frame.resume).not.toHaveBeenCalled();
    finishSeek();
    await waitFor(() => expect(frame.resume).toHaveBeenCalledOnce());
  });
});
