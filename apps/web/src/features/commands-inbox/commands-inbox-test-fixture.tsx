import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, vi } from 'vitest';

import { CommandsInbox } from './CommandsInbox';
import { ReviewDeck } from './ReviewDeck';
import { resetReviewDrafts } from './drafts';
import { commandFixture } from './fixtures';

export const inboxFixture = {
  calls: [] as Array<{ url: string; method: string; body: unknown }>,
  commands: [commandFixture()],
  answerStatus: 200,
};

export function renderInbox(onOpenJob = vi.fn(), slug?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    onOpenJob,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Routes>
            <Route path="/" element={<CommandsInbox gameId="g_1" slug={slug} onOpenJob={onOpenJob} />} />
            <Route
              path="/game/g_1/review/:commandId"
              element={<ReviewDeck gameId="g_1" command={inboxFixture.commands[0]!} />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  inboxFixture.calls.length = 0;
  inboxFixture.commands = [commandFixture()];
  inboxFixture.answerStatus = 200;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
      inboxFixture.calls.push({ url, method, body });
      if (url.endsWith('/api/v1/games/g_1/commands')) {
        return new Response(JSON.stringify({ commands: inboxFixture.commands }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      // A Command with no job answers through the game's own route, which calls aiur's Decision API.
      if (url.includes('/commands/')) {
        return new Response(
          JSON.stringify(inboxFixture.answerStatus === 200 ? { status: 'answered' } : { error: 'no' }),
          {
            status: inboxFixture.answerStatus,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      if (url.includes('/review-drafts')) {
        return new Response(JSON.stringify({ drafts: [] }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
    }),
  );
});

afterEach(() => {
  cleanup();
  resetReviewDrafts();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
