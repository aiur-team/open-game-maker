import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { Dictation } from '@ogm/voice-client';
import { Chat } from './Chat';
import { expectNoStandingSoundControl } from './expect-no-sound-control';
import { buildChatJob } from './test-fixtures';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api: (path: string, ...args: unknown[]) =>
    path === '/jobs' ? api(path, ...args) : Promise.reject(new Error('offline')),
}));
vi.mock('./stream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./stream')>()),
  subscribeChat: () => () => {},
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

// Kevin's iPhone showed only + and the field here: the design's composer also has Dictate and Talk live (#2964).
it('gives a chat with no live build the designed composer: Dictate, Talk live and no sound switch', async () => {
  vi.spyOn(Dictation, 'isSupported').mockReturnValue(true);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat
          draft={{ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }}
          onBack={() => {}}
          onAdmitted={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const composer = (await waitFor(() => document.querySelector('aiur-composer')!)) as ComposerElement;
  await waitFor(() =>
    expect(composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!.hidden).toBe(false),
  );
  expect(composer.adapters.voice).toBeDefined();
  expectNoStandingSoundControl();
});

it('does not admit a request or open live voice for a finished build when private chat is off', async () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '0');
  api.mockClear();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat job={buildChatJob({ state: 'done' })} onBack={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const composer = await waitFor(() => document.querySelector('aiur-composer') as ComposerElement);
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await expect(composer.onSend!('Add a boss', [])).rejects.toThrow();
  expect(api).not.toHaveBeenCalled();
});
