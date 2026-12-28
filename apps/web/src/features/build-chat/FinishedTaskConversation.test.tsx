import type { AiurComposer } from '@aiur/conversation';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { Chat } from './Chat';
import { buildChatJob } from './test-fixtures';
import type { GameConversationTurn } from './useGameConversation';

const api = vi.hoisted(() => vi.fn());
const viewer = vi.hoisted(() => ({ id: 'creator' as string | undefined }));
vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: viewer.id ? { user: { id: viewer.id } } : undefined }),
}));
vi.mock('../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../lib/api/client')>()),
  api,
}));
vi.mock('./stream', async (original) => ({
  ...(await original<typeof import('./stream')>()),
  subscribeChat: (_id: string, _after: number, receive: (message: unknown, seq: number) => void) => {
    receive(
      {
        id: 'old-message',
        job_id: 'j_1',
        at: '2026-12-20T00:00:00Z',
        actor: 'agent',
        kind: 'text',
        text: 'I could not finish the previous build.',
      },
      1,
    );
    return () => {};
  },
}));

const job = buildChatJob({ id: 'j_1', gameId: 'g_1', creatorId: 'creator', state: 'failed', aiurIssueNumber: null });
const taskPath = '/games/g_1/conversation/messages?branch=main&job=j_1';

beforeEach(() => {
  viewer.id = 'creator';
  api.mockReset();
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function openChat(overrides: Partial<Parameters<typeof Chat>[0]> = {}) {
  const client = new QueryClient();
  return render(<Chat job={job} onBack={() => {}} {...overrides} />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    ),
  });
}

async function send(message: string) {
  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await act(async () => {
    await composer.onSend!(message, []);
  });
}

it('retains the original task messages and the answered task turn across reopening, then permits agent-decided work', async () => {
  const turns: GameConversationTurn[] = [];
  const nextJob = buildChatJob({ id: 'j_2', gameId: 'g_1', state: 'running' });
  api.mockImplementation(
    async (path: string, init?: { method?: string; json?: { requestId: string; message: string } }) => {
      if (path.startsWith(`${taskPath}&after=`)) return { messages: turns, nextAfter: turns.length };
      if (path === '/jobs/j_2') return nextJob;
      if (path === '/voice/token') throw new Error('no voice');
      if (path !== taskPath || init?.method !== 'POST') throw new Error(`Unexpected API request: ${path}`);
      const change = init.json!.message === 'Add a second gate';
      const answered: GameConversationTurn = {
        ...init.json!,
        id: `turn_${turns.length + 1}`,
        seq: turns.length + 1,
        sentAt: '2026-12-21T00:00:00Z',
        repliedAt: '2026-12-21T00:00:01Z',
        reply: change ? 'On it: adding a second gate.' : 'The build could not start.',
        proposal: change ? { kind: 'feature', complexity: 2, plan: nextJob.plan } : null,
        jobId: change ? nextJob.id : null,
        admissionError: null,
        stopJobId: null,
        attachments: [],
      };
      turns.push(answered);
      return answered;
    },
  );
  const original = openChat();
  expect(await screen.findByText('I could not finish the previous build.')).toBeVisible();
  await send('Why did this task fail?');
  expect(await screen.findByText('The build could not start.')).toBeVisible();
  expect(api).toHaveBeenCalledWith(
    taskPath,
    expect.objectContaining({
      method: 'POST',
      expectedUserId: 'creator',
      json: { requestId: expect.any(String), message: 'Why did this task fail?' },
    }),
  );
  original.unmount();
  openChat();
  expect(await screen.findByText('Why did this task fail?')).toBeVisible();
  expect(screen.getByText('The build could not start.')).toBeVisible();
  expect(screen.getByText('I could not finish the previous build.')).toBeVisible();
  expect(screen.getAllByRole('log')).toHaveLength(1);
  await send('Add a second gate');
  expect(await screen.findByText('On it: adding a second gate.')).toBeVisible();
  expect(await screen.findByRole('button', { name: /Building/u })).toBeVisible();
  // Opening the chat also asks whether live voice is available.
  const writes = api.mock.calls.filter(([path, init]) => init?.method === 'POST' && path !== '/voice/token');
  expect(writes.map(([path]) => path)).toEqual([taskPath, taskPath]);
});

it.each(['done', 'failed', 'cancelled'] as const)(
  'blocks terminal %s chat without a verified session',
  async (state) => {
    viewer.id = undefined;
    openChat({ job: { ...job, state } });
    expect(screen.getByText('Conversation unavailable.')).toBeVisible();
    await expect(document.querySelector<AiurComposer>('aiur-composer')!.onSend!('Why?', [])).rejects.toThrow();
    expect(api.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  },
);

it('keeps completed source-update chats read-only', async () => {
  openChat({ draft: { gameId: job.gameId, branchId: job.branchId, title: 'External update', scopeKey: 'import' } });
  await expect(document.querySelector<AiurComposer>('aiur-composer')!.onSend!('Why?', [])).rejects.toThrow();
  expect(api.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('keeps active task messages routed to the existing worker chat', async () => {
  api.mockResolvedValue({ id: 'new', text: 'Check the gate', actor: 'creator', kind: 'text', job_id: job.id });
  openChat({ job: { ...job, state: 'running' } });
  await send('Check the gate');
  expect(api).toHaveBeenCalledWith(
    '/jobs/j_1/chat',
    expect.objectContaining({
      method: 'POST',
      json: { text: 'Check the gate' },
    }),
  );
  expect(api.mock.calls.some(([path]) => path === '/jobs' || path.startsWith(taskPath))).toBe(false);
});

it('carries an unsent draft and its original attachment into the finished task, but never into another task', async () => {
  api.mockResolvedValue({ messages: [], nextAfter: 0 });
  // jsdom has no DataTransfer constructor or writable FileList for a new native file picker.
  vi.stubGlobal(
    'DataTransfer',
    class {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    },
  );
  const setter = vi.spyOn(HTMLInputElement.prototype, 'files', 'set').mockImplementation(function (
    this: HTMLInputElement,
    files,
  ) {
    Object.defineProperty(this, 'files', { writable: true, value: files });
  });
  try {
    const view = openChat({ job: { ...job, state: 'running' } });
    const active = document.querySelector<AiurComposer>('aiur-composer')!;
    const file = new File(['png'], 'question.png', { type: 'image/png' });
    active.value = '  Why did this stop?\n';
    fireEvent.change(active.shadowRoot!.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await waitFor(() => expect(active.attachments).toHaveLength(1));

    view.rerender(<Chat job={job} onBack={() => {}} />);
    const terminal = document.querySelector<AiurComposer>('aiur-composer')!;
    expect(terminal).not.toBe(active);
    expect(terminal.value).toBe('  Why did this stop?\n');
    await waitFor(() => expect(terminal.attachments).toEqual([{ name: file.name, file }]));
    expect(
      api.mock.calls.some(
        ([path, init]) =>
          init?.method === 'POST' &&
          (path === '/jobs' || path === '/jobs/j_1/chat' || path.startsWith('/games/g_1/conversation/')),
      ),
    ).toBe(false);

    view.rerender(<Chat job={{ ...job, id: 'j_other' }} onBack={() => {}} />);
    const other = document.querySelector<AiurComposer>('aiur-composer')!;
    expect(other.value).toBe('');
    expect(other.attachments).toEqual([]);
  } finally {
    setter.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('shows the waiting notice once in plain words without "Starting…" in an admitted task chat, and shows preflight failure once when failed', async () => {
  api.mockResolvedValue({ messages: [], nextAfter: 0 });
  const waiting = openChat({
    job: { ...job, state: 'admitted', failureReasons: ['preflight_studio_not_ready'] },
  });
  expect(await screen.findByText('No agent is free right now. This starts by itself as soon as one is.')).toBeVisible();
  expect(screen.getAllByText('No agent is free right now. This starts by itself as soon as one is.')).toHaveLength(1);
  expect(screen.queryByRole('status', { name: /Starting/u })).toBeNull();
  waiting.unmount();

  openChat({
    job: { ...job, state: 'failed', failureReasons: ['preflight_studio_not_ready'] },
  });
  expect(
    await screen.findByText(
      "I couldn't start that change because the studio couldn't get a worker ready. Try again later.",
    ),
  ).toBeVisible();
  expect(screen.queryByRole('status', { name: /Starting/u })).toBeNull();
});
