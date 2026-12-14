import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { Dictation } from '@ogm/voice-client';
import { Chat } from './Chat';
import { expectNoStandingSoundControl } from './expect-no-sound-control';

vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api: () => Promise.reject(new Error('offline')),
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
