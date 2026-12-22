import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TicketConversation } from './TicketConversation';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens the Ticket view outside messages with the board header and no Reviews control', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/auth/get-session')) {
        return Response.json({
          user: { id: 'owner', name: 'Creator', email: 'creator@example.com' },
          session: { id: 'session', userId: 'owner', expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
        });
      }
      if (path.endsWith('/api/v1/games'))
        return Response.json({ games: [{ id: 'game', ownerId: 'owner', title: 'Forest' }] });
      if (path.endsWith('/api/v1/me/tasks'))
        return Response.json({ tasks: [], incomplete: false }, { headers: { 'x-ogm-user-id': 'owner' } });
      const body = path.includes('/conversation')
        ? { messages: [{ text: 'A chat message' }] }
        : path.includes('/workflow')
          ? {
              workflow: {
                title: 'Forest road',
                interpretation: null,
                stages: [
                  { id: 'implementation', lane: 'request', needs: [], kind: 'work', status: 'completed', round: 2 },
                  {
                    id: 'implementation_review',
                    lane: 'request',
                    needs: ['implementation'],
                    kind: 'gate',
                    status: 'waiting',
                    round: 2,
                  },
                ],
              },
            }
          : path.includes('/timeline')
            ? { timeline: [{ at: '2026-12-16T10:00:00Z', kind: 'round_started', label: 'Build started', quote: null }] }
            : path.includes('/commands')
              ? {
                  commands: [
                    {
                      ticket: '12',
                      command_id: 'cmd_match',
                      decision_id: 'dec_match',
                      version: 1,
                      question: 'Which bend?',
                      options: [
                        { id: 'wide', label: 'Wide bend', media: { url: '/bend.png', width: 480, height: 270 } },
                      ],
                      opened_at: '2026-01-01T00:00:00Z',
                    },
                    {
                      ticket: '12',
                      command_id: 'cmd_other',
                      decision_id: 'dec_other',
                      version: 1,
                      question: 'Which tree?',
                      options: [{ id: 'oak', label: 'Oak', media: { url: '/oak.png', width: 480, height: 270 } }],
                      opened_at: '2026-01-02T00:00:00Z',
                    },
                  ],
                }
              : { rounds: [], reviews: [], previews: [] };
      return Response.json(body);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Forest road' }}
        creatorId="owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('A chat message')).toBeVisible();
  expect(await screen.findByRole('link', { name: 'Menu' })).toHaveAttribute('href', '/all?menu=reviews');
  const navigation = screen.getByRole('group', { name: 'Conversation' });
  fireEvent.click(within(navigation).getByRole('button', { name: 'Ticket' }));
  expect(await screen.findByRole('button', { name: 'Open request: Which bend?' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Open request: Which tree?' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Forest road/ }));
  // The board bolds the stage name: <b>Build</b> started.
  expect(
    await screen.findByText((_, node) => node?.textContent === 'Build started' && node.tagName === 'SPAN'),
  ).toBeVisible();
  expect(screen.queryByText('A chat message')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Review Build' })).toBeNull();
  // Kevin (#2954 r3): "remove reviews"; the board's Ticket tab has no Reviews control.
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  // The shared review screen has the game title as its header and routes the menu orb to all requests.
  expect(screen.getByRole('link', { name: 'Menu' })).toHaveAttribute('href', '/all?menu=reviews');
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(screen.getByText('A chat message')).toBeVisible();
});

it('reveals the ticket model and default on desktop when opening details from Requests', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 1000px)',
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/auth/get-session'))
        return Response.json({
          user: { id: 'owner', name: 'Creator', email: 'creator@example.com' },
          session: { id: 'session', userId: 'owner', expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
        });
      if (path.endsWith('/api/v1/games'))
        return Response.json({ games: [{ id: 'game', ownerId: 'owner', title: 'Forest' }] });
      if (path.endsWith('/api/v1/games/game/tickets/12/model'))
        return Response.json({
          value: { backend: 'claude', model: 'opus-5-5', effort: 'high' },
          effort: null,
          default: { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' },
          options: [{ backend: 'claude', models: ['opus-5-5'], efforts: ['high'] }],
          editable: true,
        });
      return Response.json({ messages: [], tasks: [], commands: [], rounds: [], reviews: [], previews: [] });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Forest road' }}
        creatorId="owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByText('This ticket')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: /Forest road/ }));
  expect(await screen.findByText(/Forest road runs on/u)).toHaveTextContent(
    'Forest road runs on Claude opus-5-5 · high. Your Settings default is Codex gpt-6.1-terra · medium.',
  );
});
