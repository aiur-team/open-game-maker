import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { noteServerTime } from '../../lib/api/server-clock';
import { ACCESS, answer as ranked, OBSERVED } from './order-fixtures';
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
  vi.unstubAllEnvs();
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
const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
function show(activity?: boolean, client = newClient()) {
  render(
    <QueryClientProvider client={client}>
      <Details activity={activity} />
    </QueryClientProvider>,
  );
  return screen.findByRole('region', { name: 'Task' });
}

// The creator taps a task and sees where it stands and the media its worker made (#873).
it('shows where the task stands, and its media among the visual updates', async () => {
  const context = await show();
  expect(await within(context).findByText('In review')).toHaveClass('ogm-glass-status');
  expect(within(context).getByText('Playtesting and verification')).toBeVisible();
  const updates = screen.getByRole('region', { name: 'Visual updates' });
  expect(within(updates).getByRole('img', { name: 'Title card' })).toHaveAttribute(
    'src',
    `/blobs/sha256/${'a'.repeat(64)}`,
  );
  expect(updates.querySelector('video')).toHaveAttribute('src', `/blobs/sha256/${'b'.repeat(64)}`);
  expect(updates.querySelector('audio')).toHaveAttribute('src', `/blobs/sha256/${'c'.repeat(64)}`);
});

// The approved card has no room for it; the board's timeline starts with it ("14:02 Placing tree clusters").
it('starts the timeline with what the agent does now, else with how its last run ended', async () => {
  const newest = async () =>
    (await within(await show()).findByText('In review')) && screen.getAllByRole('listitem')[0]!;
  expect(await newest()).toHaveTextContent(view.summary!);
  cleanup();
  answers.detail = () => Response.json({ ...view, running: true, activity: 'Capturing the 16:9 cut' });
  expect(await newest()).toHaveTextContent('NowCapturing the 16:9 cut');
  expect(screen.queryByText(view.summary!)).toBeNull();
});

it.each([
  { status: 'working', failed: true },
  // A finished task's last failed run no longer matters to the creator.
  { status: 'done', failed: false },
])('flags failed checks on a $status task: $failed', async ({ status, failed }) => {
  answers.detail = () => Response.json({ ...view, status, pr: { ...view.pr!, ci: 'failed' } });
  const context = await show();
  await screen.findByText(view.summary!);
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
  answers.detail = () => Response.json({ ...view, media: [] });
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
  expect(await screen.findByText('In review')).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('says it is loading, not nothing, until the task is read', async () => {
  let answer!: (response: Response) => void;
  answers.detail = () => new Promise((resolve) => (answer = resolve));
  const context = await show();
  expect(within(context).getByText('Loading task…')).toBeVisible();
  await waitFor(() => expect(answer).toBeDefined());
  answer(Response.json(view));
  expect(await within(context).findByText('In review')).toBeVisible();
  expect(screen.queryByText('Loading task…')).toBeNull();
});

/* With aiur off the API also sends what a planned task asks for (#3661). The approved window has no place for it, and
 * Kevin wants nothing beside that design (2026-12-22, #3913). */
it('shows where a planned task stands, without its plan', async () => {
  const plan = {
    included: ['One forest clearing'],
    excluded: ['A second level'],
    acceptance: ['All five fireflies light up'],
  };
  const parked = { ...view, status: 'parked', phase: null, summary: null, pr: null, media: [], timeline: [], plan };
  answers.detail = () => Response.json(parked);
  answers.timeline = () => Response.json({ timeline: [] });
  const context = await show();
  expect(await within(context).findByText('Parked')).toBeVisible();
  // The empty timeline goes once it is read, and the workflow is read with it: nothing more comes after that.
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Task timeline' })).toBeNull());
  for (const line of Object.values(plan).flat()) expect(screen.queryByText(line)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

// The Build order says two reasons at a card (#4801); the task it opens says them all, from the plan it already has.
it.each([
  [
    '1',
    [
      'Waits for Boss clip with the lanterns and the rising water',
      'Waits for Compose the music (not in this list)',
      'Waits for a task outside this plan',
    ],
  ],
  ['', []],
])('says everything the task waits for with the switch at "%s", and reads no plan for it', async (on, lines) => {
  vi.stubEnv('VITE_RANKED_BUILD_ORDER', on);
  noteServerTime(new Headers({ date: new Date(OBSERVED).toUTCString() }));
  const client = newClient();
  const order = ranked([
    { ...planned(600, 'Boss clip with the lanterns and the rising water', 'queued'), needs: [] },
    { ...planned(644, 'Trailer round 2', 'queued'), needs: ['t600'], unfiled: ['Compose the music'], outside: true },
  ]);
  const listed = { features: [], plan: 'plan', source: 'off', access_generation: ACCESS };
  answers.features = () => Response.json(listed);
  client.setQueryData(['build-order-features', 'owner', 'g 1'], listed);
  client.setQueryData(['build-order', 'owner', 'g 1', 'plan'], order);
  await show(false, client);
  await screen.findByText(view.summary!);
  if (on) await screen.findByRole('list', { name: 'Waits on' });
  expect([...document.querySelectorAll('.task-waits li')].map((line) => line.textContent)).toEqual(lines);
  expect(calls.filter((path) => path.includes('/build-order/'))).toEqual([]);
});
