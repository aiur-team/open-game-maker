import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render as draw, screen } from '@testing-library/react';
import type { MemberJob } from '@ogm/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MenuArrivals, MenuBadge } from '../../game-menu/MenuTasks';
import type { GameConversationTurn } from '../game-conversation-turns';
import { buildChatJob } from '../test-fixtures';
import { useHandedTasks } from './handed-tasks';
import { useTaskHandoff } from './useTaskHandoff';

const open = vi.hoisted(() => ({ work: [] as object[], loading: false, error: false }));
vi.mock('../../worker-builds/useOpenWork', () => ({ useOpenWork: () => ({ ...open }) }));
vi.mock('../../../lib/api/session', () => ({ useSession: () => ({ data: null }) }));

const client = new QueryClient();
const render = (ui: React.ReactElement) =>
  draw(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
const at = '2027-01-02T08:00:00.000Z';
const job = (id: string, over: Partial<MemberJob> = {}): MemberJob => ({
  ...buildChatJob(),
  ...{ id, gameId: 'g_1', state: 'running', stageText: 'Building', aiurIssueNumber: 7 },
  ...over,
});
const turn = (seq: number, title: string, over: Partial<GameConversationTurn> = {}): GameConversationTurn => ({
  ...{ seq, id: `turn_${seq}`, requestId: `r_${seq}`, message: title, sentAt: at, reply: 'On it.', repliedAt: at },
  ...{ jobId: `j_${seq}`, admissionError: null, stopJobId: null, attachments: [] },
  proposal: { kind: 'feature', complexity: 2, plan: { ...buildChatJob().plan, title } },
  ...over,
});

function Chat({ turns, jobs = [], on = true, isRead = true, onOpenJob = () => {} }: ChatProps) {
  const work = new Map(jobs.map((item) => [item.id, item]));
  const handed = useTaskHandoff({ on, gameId: 'g_1', viewerId: 'u1', turns, work, isRead, onOpenJob });
  return (
    <>
      {turns.map((item) => (
        <div key={item.requestId} data-testid={item.requestId}>
          {handed(item) ?? (handed(item) === null ? 'in the menu' : 'no task')}
        </div>
      ))}
      <button type="button" className="studio-menu-button" data-testid="badge">
        <MenuBadge requests={0} />
      </button>
      <MenuArrivals />
    </>
  );
}
type ChatProps = {
  turns: GameConversationTurn[];
  jobs?: MemberJob[];
  on?: boolean;
  isRead?: boolean;
  onOpenJob?(jobId: string): void;
};
const badge = () => screen.getByTestId('badge').textContent;
const list = () => document.querySelector('.ogm-handoff-card-menu');

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  useHandedTasks.setState({ tasks: [], arrivals: 0, latest: '' });
  Object.assign(open, { work: [], loading: false, error: false });
  /* jsdom lays nothing out and animates nothing. */
  Element.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
  Element.prototype.animate = vi.fn() as never;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'getClientRects');
  Reflect.deleteProperty(Element.prototype, 'animate');
});

it('shows a new task as a card, then counts it in the menu and leaves nothing in the chat', () => {
  const view = render(<Chat turns={[]} />);
  view.rerender(<Chat turns={[turn(1, 'Goblin king boss')]} jobs={[job('j_1')]} />);
  expect(screen.getByRole('button', { name: /Goblin king boss.*Building/ })).toBeVisible();
  expect(badge()).toBe('');
  act(() => void vi.advanceTimersByTime(1600));
  expect(badge()).toBe('1');
  expect(list()).toHaveTextContent('Goblin king boss');
  expect(screen.getByRole('status')).toHaveTextContent('Goblin king boss is in the menu’s tasks');
  act(() => void vi.advanceTimersByTime(2000));
  expect(list()).toBeNull();
  expect(screen.getByTestId('r_1')).toHaveTextContent('in the menu');
  /* It is counted only while it is in flight. */
  view.rerender(<Chat turns={[turn(1, 'Goblin king boss')]} jobs={[job('j_1', { state: 'done' })]} />);
  expect(badge()).toBe('');
});

it('opens no list for somebody who wants less motion, and still counts', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const view = render(<Chat turns={[]} />);
  view.rerender(<Chat turns={[turn(1, 'Goblin king boss')]} jobs={[job('j_1')]} />);
  act(() => void vi.advanceTimersByTime(400));
  expect(badge()).toBe('1');
  expect(screen.getByTestId('r_1')).toHaveTextContent('Goblin king boss');
  act(() => void vi.advanceTimersByTime(1200));
  expect(screen.getByTestId('r_1')).toHaveTextContent('in the menu');
  expect(list()).toBeNull();
  expect(document.querySelector('.is-flying')).toBeNull();
});

it('hands over nothing that the chat already had when it was read', () => {
  const old = turn(1, 'Goblin king boss');
  const view = render(<Chat turns={[]} isRead={false} />);
  view.rerender(<Chat turns={[old]} />);
  /* Its job is read a moment later. */
  view.rerender(<Chat turns={[old]} jobs={[job('j_1')]} />);
  act(() => void vi.advanceTimersByTime(3000));
  expect(badge()).toBe('');
  expect(screen.getByTestId('r_1')).toHaveTextContent('in the menu');
});

it('hands over what this page sent before the history was read', () => {
  const sent = turn(1, 'Goblin king boss', { jobId: null, reply: null, delivery: 'sending' });
  const view = render(<Chat turns={[sent]} isRead={false} />);
  view.rerender(<Chat turns={[turn(1, 'Goblin king boss')]} jobs={[job('j_1')]} isRead={false} />);
  expect(screen.getByRole('button', { name: /Goblin king boss/ })).toBeVisible();
  view.rerender(<Chat turns={[turn(1, 'Goblin king boss')]} jobs={[job('j_1')]} />);
  act(() => void vi.advanceTimersByTime(1600));
  expect(badge()).toBe('1');
});

it('opens a task with what the chat is like when it is pressed', () => {
  const [before, now] = [vi.fn(), vi.fn()];
  const turns = [turn(1, 'Goblin king boss')];
  const view = render(<Chat turns={[]} />);
  view.rerender(<Chat turns={turns} jobs={[job('j_1')]} onOpenJob={before} />);
  act(() => void vi.advanceTimersByTime(1600));
  view.rerender(<Chat turns={turns} jobs={[job('j_1')]} onOpenJob={now} />);
  useHandedTasks.getState().tasks[0]!.open!();
  expect(now).toHaveBeenCalledWith('j_1');
  expect(before).not.toHaveBeenCalled();
});

it('flies nothing while a page covers the editor, and still counts', () => {
  const covered = (turns: GameConversationTurn[]) => (
    <div style={{ visibility: 'hidden' }}>
      <Chat turns={turns} jobs={[job('j_1')]} />
    </div>
  );
  const view = render(covered([]));
  view.rerender(covered([turn(1, 'Goblin king boss')]));
  expect(badge()).toBe('1');
  expect(document.querySelector('.is-flying')).toBeNull();
});

it('counts a task filed as a ticket until it leaves the open work, and names the last to arrive', () => {
  const filed = (seq: number, title: string) =>
    turn(seq, title, { jobId: null, ticket: { state: 'working', number: seq, url: null } });
  const row = (number: string) => ({ gameId: 'g_1', kind: 'ticket', number });
  const view = render(<Chat turns={[]} />);
  const both = [filed(1, 'Goblin king boss'), turn(2, 'Menu music')];
  view.rerender(<Chat turns={both} jobs={[job('j_2', { state: 'queued' })]} />);
  act(() => void vi.advanceTimersByTime(1600));
  /* Not in the list yet: it was filed a moment ago. */
  expect(badge()).toBe('1');
  view.rerender(<Chat turns={both} jobs={[job('j_2')]} />);
  act(() => void vi.advanceTimersByTime(1600));
  expect(badge()).toBe('2');
  open.work = [row('1')];
  view.rerender(<Chat turns={both} jobs={[job('j_2')]} />);
  expect(badge()).toBe('2');
  /* A list still loading, or not whole, tells nothing. */
  for (const state of [{ loading: true }, { error: true }]) {
    Object.assign(open, { work: [], loading: false, error: false }, state);
    view.rerender(<Chat turns={both} jobs={[job('j_2')]} />);
    expect(badge()).toBe('2');
  }
  Object.assign(open, { work: [], loading: false, error: false });
  view.rerender(<Chat turns={both} jobs={[job('j_2')]} />);
  expect(badge()).toBe('1');
  expect(screen.getByRole('status')).toHaveTextContent('Menu music is in the menu’s tasks');
  /* Once closed it stays so, also when a later read fails. */
  open.error = true;
  view.rerender(<Chat turns={both} jobs={[job('j_2')]} />);
  expect(badge()).toBe('1');
});

it('leaves a chat outside the editor, and a turn without a task, as they are', () => {
  const view = render(<Chat on={false} turns={[]} />);
  view.rerender(<Chat on={false} turns={[turn(1, 'Goblin king boss')]} jobs={[job('j_1')]} />);
  expect(screen.getByTestId('r_1')).toHaveTextContent('no task');
  view.rerender(<Chat turns={[turn(2, 'A question', { proposal: null, jobId: null })]} />);
  expect(screen.getByTestId('r_2')).toHaveTextContent('no task');
});

it('keeps the requests that wait elsewhere on the button, in place of the count of tasks', () => {
  useHandedTasks.setState({ tasks: [{ id: 'r_1', title: 'A', detail: 'Building', lookKey: '7' }] });
  const { container } = render(<MenuBadge requests={4} />);
  expect(container.querySelector('.studio-menu-badge:not([data-tasks])')).toHaveTextContent('4');
});
