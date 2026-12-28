import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { StreamedChatMessage } from '../build-chat/stream';
import { encodeReply } from './ticket-reply';
import { TaskScope, useTaskLog } from './TaskScope';
import { TaskThread } from './TaskThread';
import { useTicketReviewLayout, type TicketReviewLayout } from './TicketReviewLayout';
import type { TicketConversationData } from './useTicketConversationData';

const blob = (digit: string) => `sha256:${digit.repeat(64)}`;
const line = (id: string, kind: string, more: Partial<StreamedChatMessage> = {}): StreamedChatMessage => ({
  id,
  kind,
  job_id: 'j_1',
  at: '2026-12-20T09:00:00Z',
  actor: 'agent',
  ...more,
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ used: 1, max: 3 })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

let layout: TicketReviewLayout;
type TaskProps = {
  jump?: string;
  settling?: boolean;
  said?: Partial<TicketConversationData>;
  children?: ReactNode;
};
/** A task with nothing said on it but its build's chat. */
function Task({ jump, settling, said, children }: TaskProps) {
  layout = useTicketReviewLayout('chat', () => {}, jump);
  const history = { messages: [], hasOlder: false, loadingOlder: false, loadOlder: vi.fn() };
  const data = { messages: [], history, canReadReviews: false, ...said } as unknown as TicketConversationData;
  return (
    <TaskScope layout={layout} thread={{ target: { gameId: 'g', ticket: '12', title: 'Door' }, data, settling }}>
      {children}
    </TaskScope>
  );
}
const show = (rows: StreamedChatMessage[]) =>
  render(
    <Task>
      <TaskThread jobId="j_1" rows={rows} />
    </Task>,
  );

// Kevin (#3518): a task's chat holds its full history, "so anyone can scroll back through what the agent did".
it('shows every kind of line the build chat has, each as the build chat draws it', () => {
  show([
    line('progress', 'progress', { actor: 'system', text: 'Wiring the door' }),
    line('notice', 'text', { actor: 'system', text: 'Paused until the reset' }),
    line('still', 'image', { text: 'The new room', media: { id: blob('a'), width: 640, height: 360 } }),
    line('clip', 'clip', {
      text: 'The door opens',
      media: { id: blob('b'), poster_id: blob('c'), width: 640, height: 360 },
    }),
    line('question', 'command', {
      command: {
        decision_id: 'd_1',
        question: 'Which door?',
        options: [{ id: 'wood', label: 'Wooden', media_id: 'still' }],
        status: 'open',
      },
    }),
    line('files', 'text', {
      actor: 'creator',
      attachments: [{ id: 'a_1', kind: 'text', name: 'notes.md', mime: 'text/markdown', bytes: 9 }],
    }),
  ]);
  expect(screen.getByText('Wiring the door')).toBeVisible();
  expect(screen.getByText('Paused until the reset')).toBeVisible();
  expect(screen.getByRole('img', { name: 'The new room' })).toHaveAttribute('src', `/blobs/sha256/${'a'.repeat(64)}`);
  expect(document.querySelector('video')).not.toBeNull();
  expect(screen.getByText('Which door?')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Wooden' })).toBeEnabled();
  expect(screen.getByText('notes.md')).toBeVisible();
});

it('replies to what the agent shows and says, never to the system’s own lines', () => {
  show([
    line('notice', 'text', { actor: 'system', text: 'Paused until the reset' }),
    line('clip', 'clip', {
      text: 'The door opens',
      media: { id: blob('b'), poster_id: blob('c'), width: 640, height: 360 },
    }),
    line('words', 'text', { text: 'I added the moonlight.' }),
  ]);
  const [clip, words, ...rest] = screen.getAllByRole('button', { name: 'Reply to this message' });
  expect(rest).toEqual([]);
  fireEvent.click(clip!);
  // A clip is quoted by its still.
  expect(layout.reply).toEqual({
    key: 'message:clip',
    text: 'The door opens',
    image: `/blobs/sha256/${'c'.repeat(64)}`,
  });
  fireEvent.click(words!);
  expect(layout.reply).toMatchObject({ key: 'message:words', text: 'I added the moonlight.' });
});

// #3257: a task that is not finished answers the creator in its own chat.
it('says below the last message that an answer is on its way', () => {
  render(
    <Task>
      <TaskThread
        jobId="j_1"
        rows={[line('question', 'text', { actor: 'creator', text: 'Which door is it?' })]}
        thinking
      />
    </Task>,
  );
  const thinking = screen.getByRole('status');
  expect(thinking).toHaveTextContent('Thinking…');
  expect(screen.getByText('Which door is it?').compareDocumentPosition(thinking)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

it('leads from a creator’s reply back to the message it answers', () => {
  show([
    line('words', 'text', { text: 'I added the moonlight.' }),
    line('reply', 'text', {
      actor: 'creator',
      text: encodeReply({ key: 'message:words', text: 'I added the moonlight.' }, 'Brighter, please'),
    }),
  ]);
  expect(screen.getByText('Brighter, please')).toBeVisible();
  expect(screen.queryByText(/^Reply to/u)).toBeNull();
  const source = screen.getByRole('button', { name: 'Show what this answers' });
  expect(within(source).getByText('I added the moonlight.')).toBeVisible();
  fireEvent.click(source);
  expect(layout.jump).toBe('message:words');
});

it('returns to the newest message when a failed one is sent again', () => {
  const resend = vi.fn(async () => {});
  const failed = { id: 'm_1', at: '2026-12-20T09:00:00Z', actor: 'creator', text: 'Add a door', pending: true };
  const said = { messages: [failed], resend } as unknown as Partial<TicketConversationData>;
  render(
    <Task said={said}>
      <TaskThread jobId="j_1" rows={[]} />
    </Task>,
  );
  const before = layout.latestRequest;
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(resend).toHaveBeenCalledOnce();
  expect(layout.latestRequest).not.toBe(before);
});

// The chat of a task with a build replaces the first log once the build is known, and starts at its newest line.
it('saves a jump for the log that stays', () => {
  const log = (settling: boolean) =>
    renderHook(() => useTaskLog(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <Task jump="answer:doors" settling={settling}>
          {children}
        </Task>
      ),
    }).result.current;
  expect(log(true)?.jumpTarget).toBeUndefined();
  expect(log(false)?.jumpTarget).toMatch(/answer:doors$/u);
});
