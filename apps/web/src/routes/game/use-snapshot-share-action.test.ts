import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { useSnapshotShareAction } from './use-snapshot-share-action';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shares once while capture and the share handoff are pending', async () => {
  let finishCapture!: (value: string) => void;
  let finishShare!: () => void;
  const keepMoment = vi.fn(() => new Promise<string>((resolve) => (finishCapture = resolve)));
  const share = vi.fn(() => new Promise<void>((resolve) => (finishShare = resolve)));
  vi.stubGlobal('navigator', { share });
  const { result } = renderHook(() => useSnapshotShareAction({ available: true, disabled: false, keepMoment }));

  act(() => {
    const action = result.current[0]!;
    action.onSelect();
    action.onSelect();
  });
  expect(keepMoment).toHaveBeenCalledOnce();
  expect(result.current[0]?.disabled).toBe(true);

  const link = 'https://app.example.test/g/game?build=build&snapshot=moment';
  await act(async () => finishCapture(link));
  expect(share).toHaveBeenCalledExactlyOnceWith({ url: link });
  expect(result.current[0]?.disabled).toBe(true);

  await act(async () => finishShare());
  expect(result.current[0]?.disabled).toBe(false);
});
