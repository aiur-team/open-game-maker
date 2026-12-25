import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const start = vi.hoisted(() => {
  let open = () => {};
  const appLoaded = new Promise<void>((resolve) => (open = resolve));
  return { appLoaded, open };
});
vi.mock('../../lib/title-start', () => start);
vi.mock('../../lib/sound', () => ({ extSilence: vi.fn(), titleReady: Promise.resolve(null) }));

import { TitleTown, TOWN_SRC } from './TitleTown';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// #3848: the town's files must not compete with the app's on a first visit.
it('does not load the town before the rest of the app', async () => {
  vi.useFakeTimers();
  const { container } = render(<TitleTown active />);
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(container.querySelector('iframe')!.getAttribute('src')).toBeNull();

  start.open();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(container.querySelector('iframe')!.getAttribute('src')).toBe(TOWN_SRC);
});
