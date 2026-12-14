import { expect, it, vi } from 'vitest';
import { SdkHostApi } from './host-api.js';

/* A game holds its run until the host's run-start sheet answers, so the answer must reach exactly the waiting call. */
it('asks the host for the run-start sheet and resolves with Play', async () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  host.setCapabilities(['host.runOptions']);
  const answer = host.runOptions({ title: 'Endless', options: ['run-style', 'starting-level'] });
  expect(send).toHaveBeenCalledWith('host.runOptions', { title: 'Endless', options: ['run-style', 'starting-level'] });
  host.closeRunOptions(true);
  await expect(answer).resolves.toBe(true);
});

it('answers false at once on a host without the sheet, so the game falls back to its own screen', async () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  await expect(host.runOptions({ title: 'Endless', options: ['run-style'] })).resolves.toBe(false);
  expect(send).not.toHaveBeenCalled();
});

it('tells a replaced request that its run did not start', async () => {
  const host = new SdkHostApi(vi.fn(), vi.fn());
  host.setCapabilities(['host.runOptions']);
  const first = host.runOptions({ title: 'Endless', options: ['run-style'] });
  const second = host.runOptions({ title: 'Endless', options: ['run-style'] });
  host.closeRunOptions(true);
  await expect(first).resolves.toBe(false);
  await expect(second).resolves.toBe(true);
});

it('answers false for a request the bridge would drop, so the run is never held forever', async () => {
  const send = vi.fn();
  const host = new SdkHostApi(send, vi.fn());
  host.setCapabilities(['host.runOptions']);
  await expect(host.runOptions({ title: 'Endless', options: [] })).resolves.toBe(false);
  await expect(host.runOptions({ title: '', options: ['run-style'] })).resolves.toBe(false);
  expect(send).not.toHaveBeenCalled();
});
