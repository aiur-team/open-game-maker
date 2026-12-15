import { expect, it, vi } from 'vitest';
import type { GameFrameController } from '../../features/editor/frame';
import type { PlayerSaves } from './player-saves';
import { persistBeforeLeave } from './leave-save';

it('waits for the native capture and local persistence before allowing navigation', async () => {
  let finishCapture!: (save: { saveSchemaVersion: number; data: unknown }) => void;
  let finishWrite!: () => void;
  const pause = vi.fn();
  const captureSave = vi.fn(
    () =>
      new Promise<{ saveSchemaVersion: number; data: unknown }>((resolve) => {
        finishCapture = resolve;
      }),
  );
  const checkpoint = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finishWrite = resolve;
      }),
  );
  const leave = vi.fn();
  const pending = persistBeforeLeave(
    { pause, captureSave } as unknown as GameFrameController,
    { checkpoint } as unknown as PlayerSaves,
  ).then(leave);
  expect(pause).toHaveBeenCalledOnce();
  expect(leave).not.toHaveBeenCalled();
  finishCapture({ saveSchemaVersion: 1, data: { level: 9 } });
  await vi.waitFor(() => expect(checkpoint).toHaveBeenCalledOnce());
  expect(leave).not.toHaveBeenCalled();
  finishWrite();
  await pending;
  expect(leave).toHaveBeenCalledOnce();
});
