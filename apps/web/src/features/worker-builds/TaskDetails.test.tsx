import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { TaskDetails } from './TaskDetails';
import type { TicketDetailView } from './TicketDetail';
import { useTaskDetail, useTaskRead } from './useTaskReads';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'owner' }, session: { id: 'session' } } }),
}));

const task = { gameId: 'g 1', ticket: '644', title: 'Listed title' };
const view: TicketDetailView = {
  ticket: '644',
  title: 'Trailer round 2',
  status: 'waiting_on_creator',
  phase: 'playtesting_and_verification',
  running: false,
  activity: null,
  summary: 'Round 2 trailer is merged and waits on your verdict.',
  issueUrl: 'https://github.com/owner/blobs/issues/644',
  pr: { number: 666, url: 'https://github.com/owner/blobs/pull/666', state: 'merged', ci: 'passed' },
  media: [
    { id: 'a', kind: 'image', blobId: `sha256:${'a'.repeat(64)}`, caption: 'Title card' },
    { id: 'b', kind: 'video', blobId: `sha256:${'b'.repeat(64)}`, caption: '23 s cut' },
    { id: 'c', kind: 'audio', blobId: `sha256:${'c'.repeat(64)}`, caption: null },
  ],
  mediaPending: 0,
  timeline: [{ at: '2026-11-17T09:00:00Z', kind: 'round_started', label: null, quote: null }],
};
const planned = (number: number, title: string, status: string) => ({ id: `t${number}`, number, title, status });
type Edge = { kind: string; from: string; to: string; state: string };
const plan = (edges: Edge[]) => ({
  contract: 'aiur.build_order',
  contract_version: 1,
  build_order_id: 'trailer',
  title: 'Trailer',
  generated_at: '2026-12-16T00:00:00Z',
  epics: [],
  features: [],
  lanes: [],
  gates: [],
  sources: { pack: { status: 'known' }, tracker: { status: 'known' }, progress: { status: 'known' } },
  progress: { status: 'known' },
  waves: [{ index: 1, tickets: ['t600', 't601', 't644', 't700'] }],
  critical_path: { status: 'unknown' },
  tickets: [
    planned(600, 'Boss clip', 'running'),
    planned(601, 'Title font', 'done'),
    planned(644, 'Trailer round 2', 'running'),
    planned(700, 'Store page', 'queued'),
  ],
  edges,
});
const waits = (to: number, state: string): Edge => ({ kind: 'depends_on', from: 't644', to: `t${to}`, state });

/* Answers by path, so one test changes only the read it is about. */
let answers: Record<string, () => Promise<Response> | Response>;
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  answers = {
    detail: () => Response.json(view),
    workflow: () => Response.json({ workflow: null }),
    timeline: () => Response.json({ timeline: view.timeline }),
    stills: () => Response.json({ stills: [], pending: 0 }),
    features: () => Response.json({ features: [] }),
    workers: () => Response.json({ workers: [] }),
    scenes: () => Response.json({ scenes: [] }),
    model: () => Response.json({}, { status: 404 }),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      calls.push(path);
      if (path.includes('/build-order/')) return Response.json(plan([waits(600, 'blocking'), waits(601, 'cleared')]));
      const name = path.endsWith('/build-order')
        ? 'features'
        : Object.keys(answers).find((key) => new RegExp(`/${key}(\\?|$)`, 'u').test(path));
      return name ? answers[name]!() : Response.json({}, { status: 404 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const onOpen = vi.fn();
function Details({ activity }: { activity?: boolean }) {
  const read = useTaskRead(task, 'owner', activity);
  return (
    <TaskDetails task={task} creatorId="owner" read={read} detail={useTaskDetail(read)} refused={false} onOpen={onOpen}>
      <a href="/g/g%201">Play</a>
    </TaskDetails>
  );
}
function show(activity?: boolean) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Details activity={activity} />
    </QueryClientProvider>,
  );
  return screen.findByRole('region', { name: 'Task' });
}

// The creator taps a task and sees where it stands and the media its worker made (#873).
it('shows where the task stands, then its media', async () => {
  const context = await show();
  expect(await within(context).findByText('Needs review')).toHaveClass('ogm-glass-status');
  expect(within(context).getByText('Playtesting and verification')).toBeVisible();
  expect(within(context).getByText(view.summary!)).toBeVisible();
  expect(screen.getByRole('img', { name: 'Title card' })).toHaveAttribute('src', `/blobs/sha256/${'a'.repeat(64)}`);
  expect(document.querySelector('video')).toHaveAttribute('src', `/blobs/sha256/${'b'.repeat(64)}`);
  expect(document.querySelector('audio')).toHaveAttribute('src', `/blobs/sha256/${'c'.repeat(64)}`);
});

it('says what the agent is doing while it runs', async () => {
  answers.detail = () => Response.json({ ...view, running: true, activity: 'Capturing the 16:9 cut' });
  const context = await show();
  expect(await within(context).findByText('Capturing the 16:9 cut')).toBeVisible();
  expect(within(context).queryByText(view.summary!)).toBeNull();
});

it.each([
  { status: 'working', failed: true },
  // A finished task's last failed run no longer matters to the creator.
  { status: 'done', failed: false },
])('flags failed checks on a $status task: $failed', async ({ status, failed }) => {
  answers.detail = () => Response.json({ ...view, status, pr: { ...view.pr!, ci: 'failed' } });
  const context = await show();
  await within(context).findByText(view.summary!);
  expect(within(context).queryAllByText('Checks failed')).toHaveLength(failed ? 1 : 0);
});

// Kevin 2026-12-22: "we want to make sure we don't push requests below the fold"; the timeline and "unblocks" follow.
it('keeps the requests right under the task’s own card', async () => {
  answers.features = () => Response.json({ features: ['trailer'] });
  await show();
  const waitsOn = await screen.findByRole('region', { name: 'Waits on' });
  const parts = [...waitsOn.parentElement!.children].map((part) => part.getAttribute('aria-label') ?? part.className);
  expect(parts.slice(0, 4)).toEqual(['Task', 'task-details-requests', 'Waits on', 'ticket-workflow']);
});

// #2955: the pictures a worker saves on the way, where the approved board has them.
it('shows the worker’s pictures under the timeline, read with the scope of the window', async () => {
  const at = new Date(Date.now() - 185_000).toISOString();
  const lane = 'Tree clusters';
  answers.stills = () =>
    Response.json({ stills: [{ id: 's', at, lane, blobId: `sha256:${'d'.repeat(64)}` }], pending: 0 });
  await show(true);
  const picture = await screen.findByRole('img', { name: 'Tree clusters still' });
  expect(picture.closest('figure')).toHaveTextContent('3 min agoTree clusters');
  const pictures = screen.getByRole('region', { name: 'Visual updates' });
  expect(screen.getByRole('region', { name: 'Task timeline' }).nextElementSibling).toBe(pictures);
  expect(calls).toContainEqual(expect.stringContaining('/games/g%201/tickets/644/stills?activity=1'));
});

// Kevin 2026-12-22: "waits on" is only needed if the task "is blocked by a ticket"; finished work goes.
it('names only unfinished work the task waits on, and opens it', async () => {
  answers.features = () => Response.json({ features: ['trailer'] });
  await show();
  const waitsOn = await screen.findByRole('region', { name: 'Waits on' });
  expect(within(waitsOn).queryByText('Title font')).toBeNull();
  fireEvent.click(within(waitsOn).getByRole('button', { name: /Boss clip/u }));
  expect(onOpen).toHaveBeenCalledWith({ gameId: 'g 1', ticket: '600', title: 'Boss clip' });
});

// A closed task's clip may still be copying when it opens; it must appear without reopening the task.
it('reads a closed task again while its media is still copying, then stops', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const copying = { ...view, media: view.media.slice(0, 1), mediaPending: 2 };
    answers.detail = () => Response.json(copying);
    await show();
    expect(await screen.findByRole('img', { name: 'Title card' })).toBeVisible();
    expect(document.querySelector('video')).toBeNull();
    answers.detail = () => Response.json(view);
    await vi.advanceTimersByTimeAsync(5_100);
    await waitFor(() => expect(document.querySelector('video')).not.toBeNull());
    const reads = () => calls.filter((path) => path.endsWith('/tickets/644/detail')).length;
    const before = reads();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(reads()).toBe(before);
  } finally {
    vi.useRealTimers();
  }
});

// The task is the other way in (#1212): a scene this task's agent pushed opens in the map maker.
it('links the scenes this task pushed to the map maker', async () => {
  answers.scenes = () =>
    Response.json({
      scenes: [
        { id: 'goblin-cave', rev: 3, author: 'agent:644', updatedAt: '2026-11-23T00:00:00Z', agents: { '644': 3 } },
      ],
    });
  await show();
  expect(await screen.findByRole('link', { name: 'Edit Goblin cave' })).toHaveAttribute(
    'href',
    '/g/g%201?mode=edit&scene=goblin-cave&rev=3',
  );
});

it('says so when the task cannot load, keeps its timeline and actions, and reads it again', async () => {
  answers.detail = () => Response.json({}, { status: 503 });
  void show();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this task.');
  expect(screen.queryByRole('region', { name: 'Task' })).toBeNull();
  expect(screen.getByRole('region', { name: 'Task timeline' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Play' })).toBeVisible();
  answers.detail = () => Response.json(view);
  fireEvent.click(screen.getByRole('button', { name: 'Retry task' }));
  expect(await screen.findByText('Needs review')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says it is loading, not nothing, until the task is read', async () => {
  let answer!: (response: Response) => void;
  answers.detail = () => new Promise((resolve) => (answer = resolve));
  const context = await show();
  expect(within(context).getByText('Loading task…')).toBeVisible();
  await waitFor(() => expect(answer).toBeDefined());
  answer(Response.json(view));
  expect(await within(context).findByText('Needs review')).toBeVisible();
  expect(screen.queryByText('Loading task…')).toBeNull();
});

/* #3661: with aiur off a new game's task has no workflow, so its own plan says what it asks for. */
const parked = (asks: TicketDetailView['plan'], title = 'First playable: light five fireflies'): TicketDetailView => ({
  ...view,
  title,
  status: 'parked',
  phase: null,
  summary: null,
  pr: null,
  media: [],
  timeline: [],
  plan: asks,
});

it('shows what a planned task asks for and where it stands', async () => {
  const asks = {
    included: ['One forest clearing', 'Five fireflies to light'],
    excluded: ['A second level'],
    acceptance: ['All five fireflies light up'],
  };
  answers.detail = () => Response.json(parked(asks));
  const context = await show();
  expect(await within(context).findByText('Parked')).toBeVisible();
  const lines = async (name: string) =>
    within(await screen.findByRole('region', { name }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
  expect(await lines('Scope')).toEqual(asks.included);
  expect(await lines('Not included')).toEqual(asks.excluded);
  expect(await lines('Done when')).toEqual(asks.acceptance);
  expect(screen.queryByRole('alert')).toBeNull();
});

// A request typed in chat is its own title, scope and acceptance; the window's header already shows the title.
it.each([
  { title: 'Make the fireflies brighter', times: 0 },
  { title: 'Brighter fireflies', times: 1 },
])('does not repeat a typed request under the title “$title”', async ({ title, times }) => {
  const text = 'Make the fireflies brighter';
  answers.detail = () => Response.json(parked({ included: [text], excluded: [], acceptance: [text] }, title));
  const context = await show();
  expect(await within(context).findByText('Parked')).toBeVisible();
  await waitFor(() => expect(screen.queryAllByText(text)).toHaveLength(times));
  expect(screen.queryByRole('region', { name: 'Done when' })).toBeNull();
});

it('leaves the plan to the stages when the task has a workflow', async () => {
  answers.detail = () => Response.json(parked({ included: ['One clearing'], excluded: [], acceptance: [] }));
  const stages = ['mock', 'prototype'].map((id) => ({
    id,
    lane: 'request',
    needs: [],
    kind: 'work',
    status: 'running',
    round: 1,
  }));
  answers.workflow = () => Response.json({ workflow: { title: 'Forest', interpretation: null, stages } });
  await show();
  expect(await screen.findByRole('region', { name: 'Workflow stages' })).toBeVisible();
  expect(await screen.findByText('Parked')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Scope' })).toBeNull();
});
