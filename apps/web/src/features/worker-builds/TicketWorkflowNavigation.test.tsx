import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { TicketConversation } from './TicketConversation';

vi.mock('./ReviewCommandCard', () => ({
  ReviewCommandCard: ({ command }: { command: { decision_id: string } }) => <p>Review {command.decision_id}</p>,
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens the Ticket view outside messages with the board header and no Reviews control', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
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
                      decision_id: 'dec_match',
                      question: 'Which bend?',
                      options: [],
                      opened_at: '2026-01-01T00:00:00Z',
                    },
                    {
                      ticket: '12',
                      decision_id: 'dec_other',
                      question: 'Which tree?',
                      options: [],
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
  const navigation = screen.getByRole('group', { name: 'Conversation' });
  fireEvent.click(within(navigation).getByRole('button', { name: 'Ticket' }));
  fireEvent.click(screen.getByRole('button', { name: /Forest road/ }));
  // The board bolds the stage name: <b>Build</b> started.
  expect(
    await screen.findByText((_, node) => node?.textContent === 'Build started' && node.tagName === 'SPAN'),
  ).toBeVisible();
  expect(screen.queryByText('A chat message')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Review Build' })).toBeNull();
  // Kevin (#2954 r3): "remove reviews"; the board's Ticket tab has no Reviews control.
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  // TicketChat.dc.html line 25: the header's game conversation orb.
  expect(screen.getByRole('link', { name: 'Open game conversation' })).toHaveAttribute('href', '/g/game?mode=edit');
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(screen.getByText('A chat message')).toBeVisible();
});
