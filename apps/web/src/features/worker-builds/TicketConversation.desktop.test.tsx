import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { TicketConversation } from './TicketConversation';

vi.mock('../../routes/games/useGames', () => ({ useGames: () => ({ data: undefined }) }));
// The stubs below answer every address alike, which is no sign-in at all.
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: undefined }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// The approved desktop window shows both columns, so nothing is behind a tab and a click outside closes it.
it('shows the details beside the messages on desktop', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(min-width: 1000px)',
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ messages: [{ text: 'Placing tree clusters', id: 'm1' }] })),
  );
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation ticket={{ gameId: 'game', ticket: '41', title: 'Forest road' }} onClose={onClose} />
    </QueryClientProvider>,
  );
  const dialog = screen.getByRole('dialog', { name: '#41 Forest road' });
  expect(dialog).toHaveClass('ticket-conversation-dialog', 'tkm');
  expect(await within(dialog).findByText('Placing tree clusters', {}, { timeout: 30000 })).toBeVisible();
  expect(within(dialog).getByRole('region', { name: 'Task timeline' })).toBeVisible();
  expect(dialog.querySelector('aiur-composer')).not.toBeNull();
  expect(within(dialog).queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  expect(within(dialog).queryByRole('group', { name: 'Conversation' })).not.toBeInTheDocument();
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(document.querySelector('.history-desk.tk-scrim')!);
  expect(onClose).toHaveBeenCalled();
});

// Wide, the messages stand beside the details. On the Task tab they are hidden, which ends a call and dictation.
it('stays on the messages when a tablet opened on its details is turned upright', async () => {
  let wide = true;
  const turned = new Set<() => void>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide && query === '(min-width: 1000px)',
    addEventListener: (_event: string, listener: () => void) => turned.add(listener),
    removeEventListener: (_event: string, listener: () => void) => turned.delete(listener),
  }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      Response.json(
        String(url).includes('/conversation')
          ? { messages: [] }
          : String(url).includes('/detail')
            ? { title: 'Build', status: 'working', media: [], timeline: [] }
            : { workflow: null, timeline: [], stills: [], pending: 0 },
      ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TicketConversation
        ticket={{ gameId: 'game', ticket: '12', title: 'Build' }}
        creatorId="owner"
        initialTab="ticket"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  const bar = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(bar.onSend).toBeTypeOf('function'), { timeout: 30000 });
  wide = false;
  act(() => turned.forEach((listener) => listener()));
  expect(screen.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
  expect(document.querySelector('aiur-composer')).toBe(bar);
  expect(bar).toBeVisible();
});
