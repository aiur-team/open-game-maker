import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { TaskScope } from '../worker-builds/TaskScope';
import { useTicketReviewLayout } from '../worker-builds/TicketReviewLayout';
import { useTicketConversationData } from '../worker-builds/useTicketConversationData';
import { useJobTicketViews } from './JobTicketViews';
import { buildChatJob } from './test-fixtures';

const auth = vi.hoisted(() => ({ userId: 'viewer', sessionId: 'session-1' }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: auth.userId }, session: { id: auth.sessionId } } }),
}));

const feed = vi.hoisted(() => ({ tasks: [] as object[] }));
vi.mock('../game-menu/useTasks', () => ({ useTasks: (owner?: string) => (owner ? feed : { tasks: [] }) }));

const detail = {
  ticket: '57',
  title: 'Fix door angles',
  status: 'working',
  phase: null,
  running: true,
  activity: 'Turning the hinges',
  summary: null,
  issueUrl: 'https://github.com/example/game/issues/57',
  pr: null,
  media: [{ id: 'still', kind: 'image', blobId: `sha256:${'a'.repeat(64)}`, caption: 'Door still' }],
  mediaPending: 0,
  timeline: [],
};
/* Every read of a task but its detail answers empty; each test decides what the detail says and when. */
let readDetail: () => Promise<Response> | Response;
let reads: number;
beforeEach(() => {
  reads = 0;
  readDetail = () => Response.json(detail);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.endsWith('/tickets/57/detail')) {
        reads += 1;
        return readDetail();
      }
      return Response.json(
        path.endsWith('/conversation')
          ? { messages: [] }
          : {
              games: [],
              features: [],
              workers: [],
              scenes: [],
              rounds: [],
              reviews: [],
              workflow: null,
              timeline: [],
              stills: [],
              pending: 0,
            },
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  auth.userId = 'viewer';
  auth.sessionId = 'session-1';
  feed.tasks = [];
});

function Example({ inPlay = false, visible = true, onBack = () => {} }: ExampleProps) {
  const views = useJobTicketViews(buildChatJob(), inPlay, inPlay ? undefined : visible, [], onBack);
  return (
    <TaskScope layout={views.layout} thread={views.thread}>
      {views.navigation}
      {views.content}
      {views.showChat && <p>Message thread</p>}
    </TaskScope>
  );
}
type ExampleProps = { inPlay?: boolean; visible?: boolean; onBack?(): void };
function show(props?: ExampleProps) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <Example {...props} visible={visible} />
    </QueryClientProvider>
  );
  const view = render(tree(true));
  return { client, reopen: () => view.rerender(tree(true)), close: () => view.rerender(tree(false)) };
}
const picture = () => document.querySelector('.ticket-chat-header')?.hasAttribute('data-image');
const refuse = () => Response.json({ error: 'forbidden' }, { status: 403 });

// Kevin 2026-12-22: the header holds the task's title over its screenshot; where it stands is on the Task tab.
it('heads the editor chat with the task’s title over the picture of its work', async () => {
  show();
  expect(screen.getByText('Message thread')).toBeVisible();
  // The filed plan's title stands in until the task's own is read.
  expect(screen.getByRole('heading', { name: 'Add the moonlit door' })).toBeVisible();
  expect(await screen.findByRole('heading', { name: 'Fix door angles' })).toBeVisible();
  expect(picture()).toBe(true);
  expect(screen.queryByRole('progressbar')).toBeNull();
});

// Kevin 2026-12-22: "replace message button with menu top right". The editor's panel covers the page's own menu, which
// stands over the chat while playing.
it('has the menu in the editor chat, with the requests that wait elsewhere', () => {
  const waiting = (ticket: string) => ({ identity: { source: 'game', game_id: buildChatJob().gameId, ticket } });
  feed.tasks = [waiting('57'), waiting('58')];
  show();
  expect(screen.getByRole('link', { name: 'Menu, 1 request' })).toBeVisible();
  cleanup();
  show({ inPlay: true });
  expect(screen.getByRole('button', { name: 'Back' })).toBeVisible();
  expect(screen.queryByRole('link', { name: /^Menu/u })).toBeNull();
});

// Kevin 2026-12-22: "the user knows which chat theyre talking to", with the same header while playing.
it('heads the in-play chat the same way, and its Back leaves that chat', async () => {
  const onBack = vi.fn();
  show({ inPlay: true, onBack });
  expect(await screen.findByRole('heading', { name: 'Fix door angles' })).toBeVisible();
  expect(picture()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalledOnce();
});

it('shows where the task stands and its links on the Task tab, with no Reviews control', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  expect(screen.queryByText('Message thread')).toBeNull();
  expect(await screen.findByText('Working')).toBeVisible();
  expect(screen.getByText('Turning the hinges')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Issue on GitHub' })).toHaveAttribute('href', detail.issueUrl);
  // Kevin (#2954 r3): the Edit chat pane has no Reviews control.
  expect(screen.queryByRole('button', { name: 'Reviews' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(screen.getByText('Message thread')).toBeVisible();
});

// #3825: the task stays open when a refresh gets no answer, and so does its link.
it('keeps the issue link when a refresh gets no answer, until the task is refused', async () => {
  const { client } = show();
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  const link = () => screen.queryByRole('link', { name: 'Issue on GitHub' });
  await waitFor(() => expect(link()).toHaveAttribute('href', detail.issueUrl));
  const askAgain = async (answer: typeof readDetail) => {
    readDetail = answer;
    await act(() => client.refetchQueries({ queryKey: ['task-detail'] }));
    // The screen hears of the answer a moment after the request ends.
    await act(() => new Promise((resolve) => setTimeout(resolve)));
  };
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  await askAgain(lost);
  expect(link()).toBeVisible();
  await askAgain(refuse);
  expect(link()).toBeNull();
  await askAgain(lost);
  expect(link()).toBeNull();
});

// #3329: the closed panel editor keeps the chat's composer on the page, so the task header must not come with it.
it('keeps the thread, without the task header, while the editor chat is closed on the Task tab', () => {
  const view = show();
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  expect(screen.queryByText('Message thread')).toBeNull();
  view.close();
  expect(screen.getByText('Message thread')).toBeVisible();
  expect(screen.queryByRole('heading')).toBeNull();
  view.reopen();
  expect(screen.getByRole('heading', { name: 'Add the moonlit door' })).toBeVisible();
  expect(screen.queryByText('Message thread')).toBeNull();
});

it('hides what it read before when the chat reopens until access is checked again', async () => {
  const view = show();
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  expect(await screen.findByText('Turning the hinges')).toBeVisible();
  expect(picture()).toBe(true);
  view.close();
  let answer!: (response: Response) => void;
  readDetail = () =>
    new Promise((resolve) => {
      answer = resolve;
    });
  view.reopen();
  expect(screen.queryByText('Turning the hinges')).toBeNull();
  expect(picture()).toBe(false);
  await waitFor(() => expect(reads).toBe(2));
  answer(refuse());
  expect(await screen.findByText('Could not load this task.')).toBeVisible();
  expect(screen.queryByText('Turning the hinges')).toBeNull();
  expect(picture()).toBe(false);
});

it('starts a fresh check when the chat reopens during an earlier pending read', async () => {
  let finishFirst!: (response: Response) => void;
  readDetail = () =>
    new Promise((resolve) => {
      finishFirst = resolve;
    });
  const view = show();
  await waitFor(() => expect(reads).toBe(1));
  view.close();
  readDetail = refuse;
  view.reopen();
  await waitFor(() => expect(reads).toBe(2));
  await act(async () => finishFirst(Response.json(detail)));
  expect(picture()).toBe(false);
  expect(screen.queryByRole('heading', { name: 'Fix door angles' })).toBeNull();
});

it('keeps what it checked visible while a background refresh is in flight', async () => {
  const { client } = show();
  expect(await screen.findByRole('heading', { name: 'Fix door angles' })).toBeVisible();
  readDetail = () => new Promise(() => {});
  act(() => void client.invalidateQueries({ queryKey: ['task-detail'] }));
  await waitFor(() => expect(reads).toBe(2));
  expect(screen.getByRole('heading', { name: 'Fix door angles' })).toBeVisible();
  expect(picture()).toBe(true);
});

it('does not reuse what it checked when the login session changes and changes back', async () => {
  const view = show();
  expect(await screen.findByRole('heading', { name: 'Fix door angles' })).toBeVisible();
  readDetail = () => new Promise(() => {});
  for (const sessionId of ['session-2', 'session-1']) {
    auth.sessionId = sessionId;
    view.reopen();
    expect(screen.queryByRole('heading', { name: 'Fix door angles' })).toBeNull();
    expect(picture()).toBe(false);
  }
});

// Kevin 2026-12-22: "avoid multiple user experiences". In the task's own window this chat adds nothing of its own.
it('leaves the header, tabs and details to the task window it is shown in', () => {
  const target = { gameId: buildChatJob().gameId, ticket: '57', title: 'Fix door angles' };
  function Window() {
    const layout = useTicketReviewLayout('chat', () => {});
    const data = useTicketConversationData(target, 'viewer');
    return (
      <TaskScope layout={layout} thread={{ target, creatorId: 'viewer', data }}>
        <Example />
      </TaskScope>
    );
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Window />
    </QueryClientProvider>,
  );
  expect(screen.getByText('Message thread')).toBeVisible();
  expect(screen.queryByRole('group', { name: 'Conversation' })).toBeNull();
  expect(screen.queryByRole('heading')).toBeNull();
  expect(reads).toBe(0);
});
