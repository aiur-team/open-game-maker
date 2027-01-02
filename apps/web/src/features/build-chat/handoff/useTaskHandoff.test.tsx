import { act, cleanup, render, screen } from '@testing-library/react';
import type { MemberJob } from '@ogm/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { MenuArrivals, MenuBadge } from '../../game-menu/MenuTasks';
import type { GameConversationTurn } from '../game-conversation-turns';
import { buildChatJob } from '../test-fixtures';
import { useHandedTasks } from './handed-tasks';
import { useTaskHandoff } from './useTaskHandoff';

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

function Chat({ turns, jobs = [], on = true, isRead = true }: ChatProps) {
  const work = new Map(jobs.map((item) => [item.id, item]));
  const handed = useTaskHandoff({ on, gameId: 'g_1', turns, work, isRead, onOpenJob: () => {} });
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
type ChatProps = { turns: GameConversationTurn[]; jobs?: MemberJob[]; on?: boolean; isRead?: boolean };
const badge = () => screen.getByTestId('badge').textContent;
const list = () => document.querySelector('.ogm-handoff-card-menu');

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  useHandedTasks.setState({ tasks: [], arrivals: 0 });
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
