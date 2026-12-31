import type { AiurComposer } from '@aiur/conversation';
import type { MemberJob } from '@ogm/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ScopeChat } from '../scope-chat/ScopeChat';
import { TicketConversation } from '../worker-builds/TicketConversation';
import { Chat } from './Chat';
import { ComposerAssetDrawer } from './ComposerAssetDrawer';

vi.mock('./stream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./stream')>()),
  subscribeChat: () => () => {},
}));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));
vi.mock('../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: ({ game }: { game?: { name: string } }) => <output aria-label="Assets of">{game?.name}</output>,
}));

const gameId = 'g_1';
const task = (state: string) =>
  ({
    ...{ id: 'j_1', gameId, branchId: 'main', creatorId: 'owner', aiurIssueNumber: null, state },
    plan: { title: 'Firefly trail' },
  }) as unknown as MemberJob;

beforeEach(() => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const { pathname } = new URL(String(input), 'http://ogm.test');
      if (pathname.endsWith('/games')) return Response.json({ games: [{ id: gameId, title: 'Moonlit Harbor' }] });
      if (pathname.endsWith('/me')) return Response.json({ user: { id: 'owner' }, role: 'user' });
      return Response.json({ messages: [], turns: [], jobs: [], rounds: [], stills: [] });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const show = (chat: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{chat}</MemoryRouter>
    </QueryClientProvider>,
  );
const noop = () => {};

// Kevin, #3620: the heading behind + was the game's id, `g_…`.
it.each([
  [
    'a task’s chat',
    <TicketConversation ticket={{ gameId, ticket: '12', title: 'Build' }} creatorId="owner" onClose={noop} />,
  ],
  ['a build’s chat', <Chat jobId="j_1" job={task('queued')} onBack={noop} />],
  ['a finished build’s chat', <Chat jobId="j_1" job={task('done')} onBack={noop} />],
  ['the chat that plans a game', <ScopeChat gameId={gameId} choices={{} as never} />],
])('names the game behind + in %s', { timeout: 30_000 }, async (_, chat) => {
  show(chat);
  const add = await waitFor(
    () => {
      const button = document
        .querySelector<AiurComposer>('aiur-composer')
        ?.shadowRoot?.querySelector('[part="attach"]:not([hidden])');
      expect(button).toBeTruthy();
      return button!;
    },
    { timeout: 10_000 },
  );
  fireEvent.click(add);
  await waitFor(() => expect(screen.getByLabelText('Assets of')).toHaveTextContent(/^Moonlit Harbor$/));
});

it('never shows an id while the name is unknown, and keeps a name it was given', () => {
  show(<ComposerAssetDrawer game={{ id: 'g_other' }} draftKey="chat" onAttach={noop} onClose={noop} />);
  expect(screen.getByLabelText('Assets of')).toBeEmptyDOMElement();
  cleanup();
  show(<ComposerAssetDrawer game={{ id: gameId, name: 'Forest' }} draftKey="chat" onAttach={noop} onClose={noop} />);
  expect(screen.getByLabelText('Assets of')).toHaveTextContent('Forest');
});
