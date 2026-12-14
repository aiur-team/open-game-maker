import { expect, it, vi } from 'vitest';
import { installCapture } from './capture';

it('installs deterministic frames only in capture mode and restores the previous handler', async () => {
  const target = window as typeof window & { __frame?: (seconds: number) => Promise<void> };
  const previous = target.__frame;
  window.history.replaceState({}, '', '/?capture');
  const draw = vi.fn().mockResolvedValue(undefined);
  const dispose = installCapture(draw)!;
  await target.__frame!(1.5);
  expect(draw).toHaveBeenCalledWith(1.5);
  dispose();
  expect(target.__frame).toBe(previous);
  window.history.replaceState({}, '', '/');
  expect(installCapture(draw)).toBeUndefined();
});
