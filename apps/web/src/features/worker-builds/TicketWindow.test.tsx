import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { buildChatJob } from '../build-chat/test-fixtures';
import { TicketConversation } from './TicketConversation';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));
vi.mock('./useWorkerReviews', () => ({ useWorkerReviews: () => ({ reviews: [], loading: false, error: false }) }));
vi.mock('../build-chat/AiurComposer', () => ({
  AiurComposer: (bar: { voiceTarget?: object; dictationTarget?: object; isVisible?: boolean }) => (
    <div>
      {bar.voiceTarget ? 'calls and dictation' : bar.dictationTarget ? 'dictation only' : 'text only'}
      <textarea aria-label="Message" data-visible={bar.isVisible} />
    </div>
  ),
}));
vi.mock('../build-chat/JobChat', () => ({ JobChat: ({ job }: { job: { id: string } }) => <p>Build chat {job.id}</p> }));

let outage = false;
let restarting = false;
/** Holds the chat service's answers back until it resolves. */
let slow: Promise<void> | undefined;
let workers: object[] = [];
afterEach(() => {
  outage = false;
  restarting = false;
  slow = undefined;
  workers = [];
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

function show(wide: boolean, reviewVoice?: ReactNode, jobs?: ReturnType<typeof buildChatJob>[]) {
  vi.stubGlobal('matchMedia', () => ({ matches: wide, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (restarting) return new Response('', { status: 502 });
      if (path.includes('/conversation')) await slow;
      if (outage && path.includes('/conversation'))
        return Response.json({ error: 'ticket_conversation_unavailable' }, { status: 503 });
      const body = path.includes('/conversation')
        ? { messages: [{ text: 'Round 2 is up.', at: '2026-12-16T00:00:00Z' }] }
        : path.endsWith('/me')
          ? { user: { id: 'owner' }, capability: 'creator', platformRole: 'none' }
          : path.endsWith('/v1/games')
            ? { games: [] }
            : path.includes('/workers')
              ? { workers }
              : path.includes('/workflow')
                ? {
                    workflow: {
                      title: 'Forest road',
                      stages: [work('mock', 'completed'), work('implementation', 'running')],
                    },
                  }
                : path.includes('/detail')
                  ? {
                      title: path.includes('/tickets/42/') ? 'Merchant stall' : 'Forest road',
                      status: 'working',
                      phase: 'implementation',
                      running: true,
                      activity: 'Placing tree clusters',
                      timeline: [],
                      media: [{ id: 's', kind: 'image', blobId: `sha256:${hash}`, caption: null }],
                      issueUrl: 'https://github.com/owner/repo/issues/41',
                      pr: { number: 2168, url: 'https://github.com/owner/repo/pull/2168', state: 'open', ci: null },
                    }
                  : path.endsWith('/build-order/forest')
                    ? order
                    : path.endsWith('/build-order')
                      ? { features: ['forest'] }
                      : path.includes('/review-rounds')
                        ? {
                            rounds: [
                              { id: 'r3', round: 3, ticket: '41', question: null, media: [], decisionIds: ['bend'] },
                            ],
                          }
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
                          : { reviews: [], stills: [], pending: 0 };
      return Response.json(body, { headers: { 'x-ogm-user-id': 'owner' } });
    }),
  );
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <TicketConversation
        ticket={{ gameId: 'g', ticket: '41', title: 'Forest road' }}
        creatorId="owner"
        reviewVoice={reviewVoice}
        jobs={jobs}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  return client;
}

/* Activity's own ticket card and the review window are one component now (Kevin 2026-12-22: "These should be a single
   component so that any time a ticket is clicked on within any context, the same message, chat, and the same ticket
   information with requests embedded, all of that exists in all locations"). */
it('shows a task’s messages, details and requests side by side on desktop', async () => {
  workers = [{ ticket: '41', title: 'Forest road', percent: 55, etaSeconds: null, elapsedSeconds: 7_800 }];
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
  show(true);
  const dialog = await screen.findByRole('dialog', { name: 'Forest road' });
  expect(dialog).toHaveClass('tkm');
  expect(dialog.parentElement).toHaveClass('history-desk', 'tk-scrim');
  expect(within(dialog).getByRole('log')).toHaveClass('thread', 'history-thread');
  expect(await within(dialog).findByText('calls and dictation')).toBeInTheDocument();
  // Both columns are on screen, so there is nothing to switch and no way back but Close.
  expect(within(dialog).queryByRole('group', { name: 'Conversation' })).toBeNull();
  expect(within(dialog).queryByRole('button', { name: 'Back' })).toBeNull();

  const header = within(dialog).getByRole('banner');
  await waitFor(() => expect(header.querySelector('img')).toHaveAttribute('src', expect.stringContaining(hash)));
  // The approved header holds the menu and Close; the task's links end its details, as on a phone.
  expect(within(header).queryByRole('link', { name: /GitHub|Pull request/u })).toBeNull();
  expect(within(header).queryByRole('button', { name: 'Copy link' })).toBeNull();

  const side = within(within(dialog).getByRole('complementary'));
  expect(side.getByRole('link', { name: 'Issue on GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/owner/repo/issues/41',
  );
  expect(side.getByRole('link', { name: 'Pull request 2168, open' })).toHaveTextContent('#2168');
  fireEvent.click(side.getByRole('button', { name: 'Copy link' }));
  expect(await side.findByText('Link copied')).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith(`${location.origin}/all/activity?ticket=g%2341`);
  const context = within(side.getByRole('region', { name: 'Task' }));
  for (const fact of ['Working', 'Build', 'Running 2 h 10 min', '55%'])
    expect(await context.findByText(fact)).toBeVisible();
  expect(await side.findByText('Placing tree clusters')).toBeVisible();
  // Kevin 2026-12-22, looking at the third one: "having yet a third progress bar is very unnecessary".
  expect(side.getAllByRole('progressbar')).toHaveLength(1);
  const stages = within(await side.findByRole('list', { name: 'Workflow stages' }));
  expect(stages.getByLabelText('Mock: complete')).toBeVisible();
  expect(stages.getByLabelText('Build: in progress')).toBeVisible();
  expect(await side.findByRole('button', { name: /Which bend reads better\?/u })).toBeVisible();
  // The camp it once waited on is done, so only what it unblocks is left.
  expect(await side.findByRole('region', { name: 'Unblocks' })).toHaveTextContent('Merchant stall');
  expect(side.queryByRole('region', { name: 'Waits on' })).toBeNull();
});

// A deploy restarts the API, which answers nothing for some seconds. A call or a half-written message must not end with
// it (#3825).
it('keeps the chat and its message bar while the server restarts', async () => {
  const client = show(true);
  const bar = await screen.findByLabelText('Message');
  expect(await screen.findByText('Round 2 is up.')).toBeVisible();
  fireEvent.change(bar, { target: { value: 'Half-written' } });
  restarting = true;
  await act(async () => {
    await client.refetchQueries({ queryKey: ['ticket-conversation'] });
    await new Promise((resolve) => setTimeout(resolve));
  });
  expect(screen.getByText('Round 2 is up.')).toBeVisible();
  expect(screen.getByLabelText('Message')).toBe(bar);
  expect(bar).toHaveValue('Half-written');
  expect(screen.getByText('calls and dictation')).toBeInTheDocument();
});

/** The window of task 41, and of the stall it unblocks once that is opened over it. */
async function openRelated() {
  const road = await screen.findByRole('dialog', { name: 'Forest road' });
  const bar = await within(road).findByLabelText('Message');
  const unblocks = within(await within(road).findByRole('region', { name: 'Unblocks' }));
  return {
    road,
    bar,
    openStall() {
      fireEvent.click(unblocks.getByRole('button', { name: /Merchant stall/u }));
      return screen.findByRole('dialog', { name: 'Merchant stall' });
    },
  };
}

it('opens a related task over this one, and closing it returns here', async () => {
  show(true);
  const { road, openStall } = await openRelated();
  const stall = await openStall();
  fireEvent.click(within(stall).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog', { name: 'Merchant stall' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Forest road' })).toBe(road);
});

// Tasks point at each other, so following them round must not stack a second window with an empty message bar.
it('goes back to a task that is already open, with its half-written message', async () => {
  show(true);
  const { road, bar, openStall } = await openRelated();
  fireEvent.change(bar, { target: { value: 'Half-written' } });
  const stall = await openStall();
  const waitsOn = within(await within(stall).findByRole('region', { name: 'Waits on' }));
  fireEvent.click(waitsOn.getByRole('button', { name: /Forest road/u }));
  expect(screen.queryByRole('dialog', { name: 'Merchant stall' })).toBeNull();
  expect(screen.getAllByRole('dialog')).toEqual([road]);
  expect(within(road).getByLabelText('Message')).toHaveValue('Half-written');
});

// A hidden message bar hangs up, so only the window on top can hold a call.
it('hides the message bar of the task underneath until it is on top again', async () => {
  show(true);
  const { road, bar, openStall } = await openRelated();
  // The task's open request stands over the bar until it is folded.
  fireEvent.click(await within(road).findByRole('button', { name: 'Collapse review' }));
  expect(bar).toHaveAttribute('data-visible', 'true');
  const stall = await openStall();
  expect(await within(stall).findByLabelText('Message')).toHaveAttribute('data-visible', 'true');
  expect(bar).toHaveAttribute('data-visible', 'false');
  fireEvent.click(within(stall).getByRole('button', { name: 'Close' }));
  expect(bar).toHaveAttribute('data-visible', 'true');
});

// Activity lists builds that are not the administrator's own; a related task must not lose its live chat for that.
it('opens a related task on the build its opener knows', async () => {
  show(true, undefined, [buildChatJob({ id: 'j_stall', gameId: 'g', aiurIssueNumber: 42 })]);
  const { openStall } = await openRelated();
  expect(await within(await openStall()).findByText('Build chat j_stall')).toBeVisible();
});

it('keeps a review’s call the only one, here and in a related task opened over it', async () => {
  show(true, <button type="button">End voice</button>);
  const { road, openStall } = await openRelated();
  expect(await within(road).findByText('dictation only')).toBeInTheDocument();
  const stall = await openStall();
  expect(await within(stall).findByText('dictation only')).toBeInTheDocument();
  expect(within(stall).getByRole('button', { name: 'End voice' })).toBeVisible();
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
  expect(await screen.findByText('Some messages could not be loaded.')).toBeVisible();
  expect(screen.getByText('Round 2 is up.')).toBeVisible();
  expect(screen.getByDisplayValue('More trees')).toBeVisible();
});

it('still asks the open decision while the chat service is down, through every retry', async () => {
  outage = true;
  const client = show(true);
  const ask = await screen.findByRole('article', { name: 'Which bend reads better?' });
  expect(screen.getByText('Could not load this conversation.')).toBeVisible();
  // The query forgets its error while it tries again; taking the request away then would lose the answer in it.
  let answer!: () => void;
  slow = new Promise((resolve) => {
    answer = resolve;
  });
  const chat = { queryKey: ['ticket-conversation'] };
  act(() => void client.refetchQueries(chat));
  await waitFor(() => expect(client.isFetching(chat)).toBe(1));
  expect(screen.getByRole('article', { name: 'Which bend reads better?' })).toBe(ask);
  expect(screen.getByText('Could not load this conversation.')).toBeVisible();
  answer();
  await waitFor(() => expect(client.isFetching(chat)).toBe(0));
  expect(screen.getByRole('article', { name: 'Which bend reads better?' })).toBe(ask);
});

it('keeps a scoped selection and note while opening the same request from the Task tab', async () => {
  show(false);
  const request = await screen.findByRole('article', { name: 'Which bend reads better?' }, { timeout: 30_000 });
  fireEvent.click(within(request).getByRole('button', { name: 'B, thumbs up' }));
  fireEvent.change(within(request).getByRole('textbox', { name: 'Review note' }), {
    target: { value: 'Keep this note' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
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
    target: { value: 'Updated in Task' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  const back = screen.getByRole('article', { name: 'Which bend reads better?' });
  expect(within(back).getByRole('button', { name: 'B, thumbs up' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(back).getByRole('textbox', { name: 'Review note' })).toHaveValue('Updated in Task');
  expect(screen.getAllByRole('article', { name: 'Which bend reads better?' })).toHaveLength(1);
  fireEvent.click(within(back).getByRole('button', { name: 'Collapse review' }));
  fireEvent.click(within(back).getByRole('button', { name: 'Open review' }));
  expect(within(back).getByRole('textbox', { name: 'Review note' })).toHaveValue('Updated in Task');
}, 40_000);
