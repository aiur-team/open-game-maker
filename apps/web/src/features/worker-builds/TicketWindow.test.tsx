import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TicketConversation } from './TicketConversation';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));
vi.mock('./useWorkerReviews', () => ({ useWorkerReviews: () => ({ reviews: [], loading: false, error: false }) }));
vi.mock('../build-chat/AiurComposer', () => ({ AiurComposer: () => <div>composer</div> }));

let outage = false;
afterEach(() => {
  outage = false;
  cleanup();
  vi.unstubAllGlobals();
});

const hash = 'a'.repeat(64);
const work = (id: string, status: string) => ({ id, lane: 'request', needs: [], kind: 'work', status, round: 1 });
const ticket = (number: number, title: string, status: string) => ({
  id: `t${number}`,
  number,
  title,
  status,
  wave: 2,
  estimate_hours: 4,
});
const order = {
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: 'forest',
  title: 'Forest',
  generated_at: '2026-12-16T00:00:00Z',
  epics: [],
  features: [],
  lanes: [],
  gates: [],
  sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
  progress: { status: 'known' },
  waves: [{ index: 2, label: 'Wave 2', tickets: ['t40', 't41', 't42'] }],
  critical_path: { status: 'known', hours: 4, tickets: [] },
  edges: [
    { kind: 'depends_on', from: 't41', to: 't40', state: 'cleared' },
    { kind: 'depends_on', from: 't42', to: 't41', state: 'blocking' },
  ],
  tickets: [
    ticket(40, 'Roadside camp', 'done'),
    ticket(41, 'Forest road', 'running'),
    ticket(42, 'Merchant stall', 'queued'),
  ],
};
const option = (id: string, label: string) => ({
  id,
  label,
  media: { url: `https://app.example.test/blobs/sha256/${hash}`, width: 480, height: 270, kind: 'image' },
});

function show(wide: boolean) {
  vi.stubGlobal('matchMedia', () => ({ matches: wide, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (outage && path.includes('/conversation'))
        return Response.json({ error: 'ticket_conversation_unavailable' }, { status: 503 });
      const body = path.includes('/conversation')
        ? { messages: [{ text: 'Round 2 is up.', at: '2026-12-16T00:00:00Z' }] }
        : path.includes('/workflow')
          ? {
              workflow: {
                title: 'Forest road',
                stages: [work('mock', 'completed'), work('implementation', 'running')],
              },
            }
          : path.includes('/detail')
            ? {
                status: 'working',
                media: [{ id: 's', kind: 'image', blobId: `sha256:${hash}`, caption: null }],
                issueUrl: 'https://github.com/owner/repo/issues/41',
                pr: { number: 2168, url: 'https://github.com/owner/repo/pull/2168', state: 'open', ci: null },
              }
            : path.endsWith('/build-order/forest')
              ? order
              : path.endsWith('/build-order')
                ? { features: ['forest'] }
                : path.includes('/review-rounds')
                  ? { rounds: [{ id: 'r3', round: 3, ticket: '41', question: null, media: [], decisionIds: ['bend'] }] }
                  : path.includes('/commands')
                    ? {
                        commands: [
                          {
                            ticket: '41',
                            job_id: null,
                            command_id: 'c',
                            decision_id: 'bend',
                            version: 1,
                            title: 'Bend',
                            question: 'Which bend reads better?',
                            blocking: false,
                            opened_at: '2026-12-15T00:00:00Z',
                            options: [option('a', 'Wide'), option('b', 'Tight')],
                          },
                        ],
                      }
                    : { reviews: [] };
      return Response.json(body, { headers: { 'x-ogm-user-id': 'owner' } });
    }),
  );
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TicketConversation
        ticket={{ gameId: 'g', ticket: '41', title: 'Forest road' }}
        creatorId="owner"
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  return client;
}

it('opens a game ticket in the board’s desktop window with its phases and neighbours', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  show(true);
  const dialog = await screen.findByRole('dialog', { name: /Forest road/ });
  expect(dialog).toHaveClass('tkm');
  expect(dialog.parentElement).toHaveClass('history-desk', 'tk-scrim');
  expect(within(dialog).getByRole('log')).toHaveClass('thread', 'history-thread');
  await waitFor(() => expect(dialog.querySelector('.tkm-h img')).toHaveAttribute('src', expect.stringContaining(hash)));
  expect(await within(dialog).findByText('Working', { selector: '.pill.work' })).toBeVisible();
  expect(await within(dialog).findByText('Wave 2')).toBeVisible();
  expect(within(dialog).getByText('~4 h')).toBeVisible();
  expect(within(dialog).getByRole('link', { name: 'Pull request 2168' })).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: /Forest road/ }));
  expect(within(dialog).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  const phases = within(within(dialog).getByRole('list', { name: 'Work phases' })).getAllByRole('listitem');
  expect(phases.map((phase) => [phase.className, phase.textContent])).toEqual([
    ['done', 'Mock'],
    ['cur', 'Buildnow'],
  ]);
  expect(within(dialog).getByText('Waits on').parentElement).toHaveTextContent('Roadside campDone');
  expect(within(dialog).getByText('Unblocks').parentElement).toHaveTextContent('Merchant stallQueued');
  expect(within(dialog).queryByRole('group', { name: 'Conversation' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Copy link' }));
  expect(await within(dialog).findByRole('button', { name: 'Link copied' })).toBeVisible();
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/all/activity?ticket=g%2341'));
});

it('asks the open decision last in the thread and carries its note into the review', async () => {
  show(false);
  const ask = await screen.findByRole('article', { name: 'Which bend reads better?' });
  await waitFor(() => expect(ask).toHaveTextContent('Round 3'));
  expect(
    screen.getByText('Round 2 is up.').compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  fireEvent.change(within(ask).getByRole('textbox', { name: 'Review note' }), { target: { value: 'More trees' } });
  fireEvent.click(within(ask).getByRole('button', { name: 'B, thumbs up' }));
  expect(within(ask).getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(ask).getByDisplayValue('More trees')).toBeVisible();
  fireEvent.click(within(ask).getByRole('button', { name: 'Collapse review' }));
  expect(within(ask).getByRole('button', { name: 'Open review' })).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(within(ask).getByRole('button', { name: 'Open review' }));
  expect(within(ask).getByDisplayValue('More trees')).toBeVisible();
});

it('keeps the thread and a half-written note when a chat refresh fails', async () => {
  const client = show(false);
  const ask = await screen.findByRole('article', { name: 'Which bend reads better?' });
  fireEvent.change(within(ask).getByRole('textbox', { name: 'Review note' }), { target: { value: 'More trees' } });
  outage = true;
  await act(() => client.refetchQueries({ queryKey: ['ticket-conversation'] }));
  expect(await screen.findByText('Could not load this conversation.')).toBeVisible();
  expect(screen.getByText('Round 2 is up.')).toBeVisible();
  expect(screen.getByDisplayValue('More trees')).toBeVisible();
});

it('still asks the open decision while the chat service is down', async () => {
  outage = true;
  show(true);
  expect(await screen.findByRole('article', { name: 'Which bend reads better?' })).toBeVisible();
  expect(screen.getByText('Could not load this conversation.')).toBeVisible();
});

it('keeps a scoped selection and note while opening the same request from the Ticket tab', async () => {
  show(false);
  const request = await screen.findByRole('article', { name: 'Which bend reads better?' }, { timeout: 30_000 });
  fireEvent.click(within(request).getByRole('button', { name: 'B, thumbs up' }));
  fireEvent.change(within(request).getByRole('textbox', { name: 'Review note' }), {
    target: { value: 'Keep this note' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
  const collapsed = await screen.findByRole(
    'button',
    { name: 'Open request: Which bend reads better?' },
    { timeout: 30_000 },
  );
  expect(collapsed).toHaveTextContent('Round 3');
  expect(collapsed.querySelector('img')).toHaveAttribute('src', expect.stringContaining(hash));
  fireEvent.click(collapsed);
  const inList = screen.getByRole('article', { name: 'Which bend reads better?' });
  expect(within(inList).getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(inList).getByRole('textbox', { name: 'Review note' })).toHaveValue('Keep this note');
  fireEvent.change(within(inList).getByRole('textbox', { name: 'Review note' }), {
    target: { value: 'Updated in Ticket' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  const back = screen.getByRole('article', { name: 'Which bend reads better?' });
  expect(within(back).getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(back).getByRole('textbox', { name: 'Review note' })).toHaveValue('Updated in Ticket');
  expect(screen.getAllByRole('article', { name: 'Which bend reads better?' })).toHaveLength(1);
  fireEvent.click(within(back).getByRole('button', { name: 'Collapse review' }));
  fireEvent.click(within(back).getByRole('button', { name: 'Open review' }));
  expect(within(back).getByRole('textbox', { name: 'Review note' })).toHaveValue('Updated in Ticket');
}, 40_000);
