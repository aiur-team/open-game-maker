import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { GameFrameController } from '../../features/editor/frame';
import { useSnapshotGrant } from './use-snapshot-grant';

it('discards an in-flight renewal when the player restarts', async () => {
  const progress = { saveSchemaVersion: 1, data: { room: 8 } };
  let finishCapture!: (save: typeof progress) => void;
  const captureSave = vi
    .fn()
    .mockResolvedValueOnce(progress)
    .mockImplementationOnce(() => new Promise((resolve) => (finishCapture = resolve)));
  const frame = {
    captureSave,
    holdPause: () => vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  } as unknown as GameFrameController;
  const frameRef = { current: frame };
  const { result, rerender } = renderHook(
    ({ grant }) =>
      useSnapshotGrant({
        grantKey: 'frame',
        snapshotKey: 'snapshot',
        grant,
        preserve: true,
        frame,
        frameRef,
        ready: true,
        resumeAfterCapture: () => true,
      }),
    { initialProps: { grant: 'old' } },
  );
  rerender({ grant: 'new' });
  await waitFor(() => expect(captureSave).toHaveBeenCalledTimes(2));
  await act(async () => {
    result.current.discard();
    finishCapture(progress);
    await Promise.resolve();
  });
  expect(result.current.token).toBe('old');
  expect(result.current.continuation.current).toBeUndefined();
});
