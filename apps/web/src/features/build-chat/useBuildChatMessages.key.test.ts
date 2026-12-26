// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.fn();
vi.mock('../../lib/api/client', () => ({ api: (...args: unknown[]) => api(...args) }));

beforeEach(() => {
  api.mockReset();
  sessionStorage.clear();
});

const keyOf = (call: number) => (api.mock.calls[call]![1] as { headers: Record<string, string> }).headers;

it('sends words kept through a reload under the key they first went with, so they stay one message', async () => {
  api.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue({});
  await expect((await import('./useBuildChatMessages')).postChatText('j1', 'Darker')).rejects.toThrow('offline');
  vi.resetModules();
  const reloaded = await import('./useBuildChatMessages');
  await reloaded.postChatText('j1', 'Darker');
  expect(keyOf(1)).toEqual(keyOf(0));
  // Answered: the same words again are a new message.
  await reloaded.postChatText('j1', 'Darker');
  expect(keyOf(2)).not.toEqual(keyOf(0));
});
