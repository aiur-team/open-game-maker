import type { AiurComposer } from '@aiur/conversation';
import type { MemberJob } from '@ogm/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { Chat } from './Chat';
import type { StreamedChatMessage } from './stream';

type Emit = (message: StreamedChatMessage, sequence: number) => void;
const stream = vi.hoisted(() => ({ emit: (() => {}) as Emit }));

vi.mock('./stream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./stream')>()),
  subscribeChat: vi.fn((_job: string, _since: number, onMessage: Emit) => {
    stream.emit = onMessage;
    return () => {};
  }),
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

const job = {
  id: 'j_1',
  gameId: 'g_1',
  branchId: 'main',
  creatorId: 'owner',
  aiurIssueNumber: null,
  state: 'queued',
  plan: { title: 'Firefly trail' },
} as unknown as MemberJob;

const row = (id: string, actor: 'creator' | 'agent', text: string): StreamedChatMessage => ({
  id,
  job_id: 'j_1',
  at: new Date().toISOString(),
  actor,
  kind: 'text',
  text,
});

const question = row('m_9', 'creator', 'What is this game called?');

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
      Response.json(
        init?.method === 'POST' && String(input).endsWith('/jobs/j_1/chat') ? { ...question, answering: 'm_1' } : {},
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function ask() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const chat = (task: MemberJob) => (
    <QueryClientProvider client={client}>
      <Chat job={task} onBack={() => {}} />
    </QueryClientProvider>
  );
  const { rerender } = render(chat(job));
  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  await act(async () => composer.onSend!(question.text!, []));
  return (task: MemberJob) => rerender(chat(task));
}

// Message ids are random, so the reply here sorts before its question: an order by id would put it on top.
it('shows that an answer is coming for an unfinished task, then the answer below its question', async () => {
  await ask();
  expect(screen.getByText('Thinking…')).toBeVisible();
  // The stream delivers the stored question too, and the worker's own news is not the answer.
  act(() => stream.emit(question, 1));
  act(() => stream.emit(row('m_5', 'agent', 'Planting the trail.'), 2));
  expect(screen.getByText('Thinking…')).toBeVisible();

  act(() => stream.emit(row('m_1', 'agent', 'It is called Firefly Night.'), 3));
  expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
  const reply = screen.getByText('It is called Firefly Night.');
  expect(screen.getByText(question.text!).compareDocumentPosition(reply)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

// The editor follows the game's newest unfinished task, so its chat can move to another one before the answer comes.
it('waits for the answer only in the task that owes it', async () => {
  const show = await ask();
  show({ ...job, id: 'j_2' });
  expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
  show(job);
  expect(screen.getByText('Thinking…')).toBeVisible();
  act(() => stream.emit(row('m_1', 'agent', 'It is called Firefly Night.'), 1));
  expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
});
