import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { queryClient } from '../../app/query';
import { AIUR_CONVERSATION_TAG } from '../aiur/embed';
import { BuildChatDock } from './BuildChatDock';
import { editorAssetDraftKey, readChatAssets, resetChatAssetDrafts, stageChatAssets } from './asset-draft';
import { useDock } from './dock';
import { agentsStartText } from '../energy/LimitReached';
import { readSavedRequest, saveRefusedRequest } from '../energy/saved-request';
import { buildChatJob } from './test-fixtures';

const jobState = vi.hoisted(() => ({ jobs: [] as unknown[] }));
const api = vi.hoisted(() => vi.fn());
const chatListeners = vi.hoisted(() => new Map<string, (message: Record<string, unknown>, sequence: number) => void>());

vi.mock('./jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./jobs')>()),
  cancelJob: vi.fn(),
  useBudgetUnitLabel: () => 'coins',
  useMyJobs: () => ({ jobs: jobState.jobs }),
}));

vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api,
}));

vi.mock('./stream', async (importOriginal) => {
  const original = await importOriginal<typeof import('./stream')>();
  return {
    ...original,
    subscribeChat: vi.fn(
      (jobId: string, _since: number, listener: (message: Record<string, unknown>, sequence: number) => void) => {
        chatListeners.set(jobId, listener);
        return () => chatListeners.delete(jobId);
      },
    ),
  };
});

beforeEach(() => {
  useDock.getState().reset();
  resetChatAssetDrafts();
  localStorage.clear();
  api.mockReset();
  jobState.jobs = [];
  chatListeners.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BuildChatDock', () => {
  it('remounts chat state when switching jobs', async () => {
    const first = buildChatJob({ id: 'j_first' });
    const second = buildChatJob({ id: 'j_second', plan: { ...first.plan, title: 'Second build' } });
    jobState.jobs = [first, second];
    renderDock();

    act(() => useDock.getState().openChat(first.id, [first, second]));
    await waitFor(() => expect(chatListeners.has(first.id)).toBe(true));
    act(() =>
      chatListeners.get(first.id)?.(
        {
          id: 'm_old',
          job_id: first.id,
          at: '2026-11-01T09:00:00Z',
          actor: 'agent',
          kind: 'text',
          text: 'Old job message',
        },
        1,
      ),
    );
    expect(screen.getByText('Old job message')).toBeInTheDocument();

    act(() => useDock.getState().openChat(second.id, [first, second]));

    expect(screen.queryByText('Old job message')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Main version · Second build' })).toBeInTheDocument();
  });

  it('uses the aiur composer in the dock', () => {
    const job = buildChatJob();
    jobState.jobs = [job];
    renderDock();
    act(() => useDock.getState().openChat(job.id, [job]));
    expect(document.querySelector('aiur-composer')).not.toBeNull();
  });

  it('draws the dock, its build list and the chat head from the library (core 2423)', () => {
    const job = buildChatJob({ progressPercent: 40 });
    jobState.jobs = [job];
    renderDock();
    act(() => useDock.getState().openChat(job.id, [job]));
    expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-button');
    expect(document.querySelector('.build-chat-panel')).toHaveClass('ogm-glass-pane', 'ogm-strong');

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('ogm-glass-button');
    const summary = screen.getByRole('button', { name: /in progress/ });
    expect(summary).toHaveClass('ogm-glass-menu-item');
    expect(summary.querySelector('.ogm-glass-progress')).toHaveAttribute('aria-valuenow', '40');
    const row = screen.getByRole('button', { name: new RegExp(job.plan.title) });
    expect(row).toHaveClass('ogm-glass-menu-item');
    expect(row.querySelector('.ogm-glass-tag')).toHaveTextContent('Feature');
    expect(row.querySelector('.ogm-glass-progress')).toHaveAttribute('aria-valuenow', '40');
    expect(document.querySelector('.build-chat-panel .build-chat-bar:not(.ogm-glass-progress)')).toBeNull();
  });

  it('shows optimistic text while a chat post is pending', async () => {
    const job = buildChatJob();
    jobState.jobs = [job];
    let resolvePost: (value: unknown) => void = () => undefined;
    api.mockReturnValue(new Promise((resolve) => (resolvePost = resolve)));
    renderDock();
    act(() => useDock.getState().openChat(job.id, [job]));
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    let pending: Promise<unknown> | undefined;
    await act(async () => {
      pending = Promise.resolve(composer.onSend!('Hello from dock', []));
      await Promise.resolve();
    });
    expect(screen.getByText('Hello from dock')).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(`/jobs/${job.id}/chat`, {
      method: 'POST',
      reauthenticate: true,
      json: { text: 'Hello from dock' },
    });
    await act(async () => {
      resolvePost({ id: 'm_sent', job_id: job.id, at: '', actor: 'creator', kind: 'text', text: 'Hello from dock' });
      await pending;
    });
  });

  it('starts an edit job from a draft chat when no job is running, then streams it', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'v2', title: 'Goblin Cellar' }));
    expect(screen.getByRole('heading', { name: 'Goblin Cellar' })).toBeInTheDocument();
    await send('Make the door glow');

    await waitFor(() => expect(chatListeners.has('j_new')).toBe(true));
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('/jobs', {
      method: 'POST',
      reauthenticate: true,
      json: expect.objectContaining({ gameId: 'g_1', branchId: 'v2', kind: 'feature', start: 'now' }),
    });
    // Admission creates the job; subsequent chat messages use its chat endpoint.
    expect(useDock.getState()).toMatchObject({ view: 'chat', openJobId: 'j_new' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['game-jobs', 'g_1'] });

    await send('And make it creak');
    await waitFor(() =>
      expect(api).toHaveBeenLastCalledWith('/jobs/j_new/chat', {
        method: 'POST',
        reauthenticate: true,
        json: { text: 'And make it creak' },
      }),
    );
  });

  it('identifies the main edit draft after opening a copy of the same game', async () => {
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/g/g_1?mode=edit']}>
          <Link to="/g/g_1?v=b_side&mode=edit">Open copy</Link>
          <BuildChatDock />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    composer.value = 'Make the door glow';

    fireEvent.click(screen.getByRole('link', { name: 'Open copy' }));

    expect(screen.getByRole('heading', { name: 'Main version · Goblin Cellar' })).toBeInTheDocument();
    expect(document.querySelector('aiur-composer')).toBe(composer);
    expect(composer.value).toBe('Make the door glow');
    await send(composer.value);
    expect(api).toHaveBeenCalledWith(
      '/jobs',
      expect.objectContaining({ json: expect.objectContaining({ branchId: 'main' }) }),
    );
  });

  it('keeps the opening message when the admitted job appears before its stream', async () => {
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    renderDock();
    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Hello');
    expect(screen.getByText('Hello')).toBeInTheDocument();
    jobState.jobs = [buildChatJob({ id: 'j_new', gameId: 'g_1', branchId: 'main' })];
    act(() => useDock.setState({ view: 'chat' }));
    expect(screen.getByText('Hello')).toBeInTheDocument();
  });

  it('posts into the running job instead of starting another one', async () => {
    const running = buildChatJob({ gameId: 'g_1', branchId: 'main' });
    jobState.jobs = [running];
    api.mockResolvedValue({ id: 'm_1', job_id: running.id, at: '', actor: 'creator', kind: 'text', text: 'Hi' });
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Hi');

    await waitFor(() => expect(api).toHaveBeenCalledWith(`/jobs/${running.id}/chat`, expect.anything()));
    expect(api).not.toHaveBeenCalledWith('/jobs', expect.anything());
  });

  it('identifies the running main build after opening a copy of the same game', async () => {
    const running = buildChatJob({ gameId: 'g_1', branchId: 'main' });
    jobState.jobs = [running];
    api.mockResolvedValue({ id: 'm_1', job_id: running.id, at: '', actor: 'creator', kind: 'text', text: 'Hi' });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/g/g_1?mode=edit']}>
          <Link to="/g/g_1?v=b_side&mode=edit">Open copy</Link>
          <BuildChatDock />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    act(() => useDock.getState().toggleList([running]));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(running.plan.title) }));
    fireEvent.click(screen.getByRole('link', { name: 'Open copy' }));

    expect(screen.getByRole('heading', { name: `Main version · ${running.plan.title}` })).toBeVisible();
    await send('Hi');
    expect(api).toHaveBeenCalledWith(`/jobs/${running.id}/chat`, expect.objectContaining({ json: { text: 'Hi' } }));
    expect(api).not.toHaveBeenCalledWith('/jobs', expect.anything());
  });

  it('identifies the main version when a finished build chat can start another edit from a copy', async () => {
    const finished = buildChatJob({ id: 'j_old', gameId: 'g_1', branchId: 'main', state: 'done' });
    jobState.jobs = [finished];
    api.mockResolvedValue({ jobId: 'j_new', state: 'queued' });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/g/g_1?mode=edit']}>
          <Link to="/g/g_1?v=b_side&mode=edit">Open copy</Link>
          <BuildChatDock />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    act(() => useDock.getState().toggleList([finished]));
    fireEvent.click(screen.getByRole('button', { name: new RegExp(finished.plan.title) }));
    fireEvent.click(screen.getByRole('link', { name: 'Open copy' }));

    const title = `Main version · ${finished.plan.title}`;
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: `${title} build chat` })).toBeInTheDocument();
    await send('Add a second door');

    await waitFor(() => expect(chatListeners.has('j_new')).toBe(true));
    expect(api).toHaveBeenCalledWith(
      '/jobs',
      expect.objectContaining({
        json: expect.objectContaining({ gameId: finished.gameId, branchId: 'main', kind: 'feature' }),
      }),
    );
  });

  it('offers the scope chat over-budget actions and an admin retry for the edit slot', async () => {
    const refused = Object.assign(new Error('refused'), {
      status: 402,
      body: {
        error: 'allowance_exceeded',
        remainingUnits: 0.0001,
        resetsAt: '2026-11-03T07:00:00.000Z',
        offers: ['trim', 'queue', 'ask_admin'],
      },
    });
    api.mockImplementation(async (path: string, init?: { json?: { start?: string } }) => {
      if (path === '/budget/status') {
        return {
          units: 0,
          remainingPercent: 1,
          unitLabel: 'coins',
          resetsAt: '2026-11-03T07:00:00.000Z',
          freeSlots: { new_game: 0, edit: 1 },
          queued: [],
        };
      }
      if (init?.json?.start === 'at_reset') return { jobId: 'j_queued', state: 'queued' };
      throw refused;
    });
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Make the door glow');

    fireEvent.click(await screen.findByRole('button', { name: 'Ask an admin' }));
    expect(await screen.findByText(/remain/)).toBeInTheDocument();
    // Enabled only because the edit slot (not the new-game slot) has room.
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(api).toHaveBeenCalledWith('/budget/status');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('The build still exceeds the available allowance.')).toHaveAttribute(
      'role',
      'alert',
    );
    expect(screen.getByRole('button', { name: 'Ask an admin' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  // Kevin's approved LimitReached artboard (#2255): at zero Minerals the creator sees when agents return, that hand
  // edits stay free, their request kept, and Remind me / Edit by hand; never a dead end or a lost message.
  it('shows the Limit reached sheet at zero Minerals, keeps the request and sets a reminder for the reset', async () => {
    const refused = Object.assign(new Error('refused'), {
      status: 402,
      body: {
        error: 'energy_limit_reached',
        window: 'week',
        reason: 'weekly_user',
        remainingUnits: 0,
        resetsAt: '2026-11-09T08:00:00.000Z',
        offers: ['ask_admin'],
      },
    });
    api.mockImplementation(async (path: string) => {
      if (path === '/energy/reminders') return undefined;
      throw refused;
    });
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Make the door glow');

    const sheet = await screen.findByRole('dialog', { name: 'Out of Minerals' });
    expect(sheet).toHaveTextContent(
      `Agents start again ${agentsStartText('2026-11-09T08:00:00.000Z')}.Playing and editing by hand stay free.`,
    );
    expect(sheet).toHaveTextContent('“Make the door glow” is saved');
    expect(screen.queryByRole('button', { name: 'Ask an admin' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit by hand' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Remind me' }));
    expect(await screen.findByRole('button', { name: 'Reminder set' })).toBeDisabled();
    expect(api).toHaveBeenCalledWith('/energy/reminders', {
      method: 'POST',
      json: { at: '2026-11-09T08:00:00.000Z', request: 'Make the door glow', url: '/g/g_1?mode=edit' },
    });
    expect(readSavedRequest('edit-g_1-main')).toEqual({
      text: 'Make the door glow',
      resetsAt: '2026-11-09T08:00:00.000Z',
    });
  });

  it('shows the sheet again before the reset, and puts the saved request back in the composer after it', async () => {
    saveRefusedRequest('edit-g_1-main', { text: 'Make the door glow', resetsAt: '2999-01-01T00:00:00.000Z' });
    const first = renderDock();
    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    expect(await screen.findByRole('dialog', { name: 'Out of Minerals' })).toHaveTextContent(
      '“Make the door glow” is saved',
    );
    first.unmount();
    useDock.getState().reset();

    saveRefusedRequest('edit-g_1-main', { text: 'Make the door glow', resetsAt: '2000-01-01T00:00:00.000Z' });
    renderDock();
    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await waitFor(() =>
      expect((document.querySelector('aiur-composer') as ComposerElement | null)?.value).toBe('Make the door glow'),
    );
    expect(screen.queryByRole('dialog', { name: 'Out of Minerals' })).not.toBeInTheDocument();

    api.mockResolvedValueOnce({ jobId: 'j_new', state: 'queued' }).mockResolvedValue({});
    await send('Make the door glow');
    await waitFor(() => expect(readSavedRequest('edit-g_1-main')).toBeUndefined());
  });

  it('queues the refused message for the allowance reset', async () => {
    api
      .mockRejectedValueOnce({
        status: 402,
        body: {
          error: 'allowance_exceeded',
          remainingUnits: 0,
          resetsAt: '2026-11-03T07:00:00.000Z',
          offers: ['queue'],
        },
      })
      .mockResolvedValueOnce({ jobId: 'j_queued', state: 'queued' });
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Make the door glow');
    fireEvent.click(await screen.findByRole('button', { name: 'Queue for the reset' }));

    await waitFor(() => expect(chatListeners.has('j_queued')).toBe(true));
    expect(api.mock.calls[1]![1]).toMatchObject({
      json: { start: 'at_reset', plan: { summary: 'Make the door glow' } },
    });
  });

  it.each([true, false])('clears only delivered tags when a queue retry matches its plan (%s)', async (samePlan) => {
    const draftKey = editorAssetDraftKey('g_1', 'main');
    const pine = { id: 't1:ssi/pine@1.0', name: 'Pine' };
    const oak = { id: 't1:ssi/oak@1.0', name: 'Oak' };
    const birch = { id: 't1:ssi/birch@1.0', name: 'Birch' };
    stageChatAssets(draftKey, [pine, oak]);
    api
      .mockRejectedValueOnce({
        status: 402,
        body: {
          error: 'allowance_exceeded',
          remainingUnits: 0,
          resetsAt: '2026-11-03T07:00:00.000Z',
          offers: ['queue'],
        },
      })
      .mockResolvedValueOnce({ jobId: 'j_queued', state: 'queued', reused: true, samePlan });
    renderDock();
    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Plant these trees');

    fireEvent.click(screen.getByRole('button', { name: 'Remove Oak' }));
    act(() => stageChatAssets(draftKey, [oak, birch]));
    fireEvent.click(await screen.findByRole('button', { name: 'Queue for the reset' }));

    await waitFor(() => expect(chatListeners.has('j_queued')).toBe(true));
    expect(api.mock.calls[1]![1]).toMatchObject({
      json: {
        start: 'at_reset',
        plan: { summary: `Plant these trees\n\nAsset IDs: ${JSON.stringify([pine.id, oak.id])}` },
      },
    });
    expect(readChatAssets(draftKey).map(({ id }) => id)).toEqual(
      samePlan ? [oak.id, birch.id] : [pine.id, oak.id, birch.id],
    );
  });

  it('reuses the admission key when the same message is sent again after a lost response', async () => {
    api
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockResolvedValueOnce({ jobId: 'j_new', state: 'admitted' });
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Make the door glow');
    expect(await screen.findByText('Message not sent. (send: TypeError)')).toBeInTheDocument();
    await send('Make the door glow');

    await waitFor(() => expect(chatListeners.has('j_new')).toBe(true));
    const keys = api.mock.calls.map(([, init]) => (init as { json: { idempotencyKey: string } }).json.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('starts the refused edit when the admin retry succeeds', async () => {
    let admitted = false;
    api.mockImplementation(async (path: string) => {
      if (path === '/budget/status') {
        return {
          units: 0.0001,
          remainingPercent: 1,
          unitLabel: 'coins',
          resetsAt: '2026-11-03T07:00:00.000Z',
          freeSlots: { new_game: 0, edit: 1 },
          queued: [],
        };
      }
      if (admitted) return { jobId: 'j_retry', state: 'admitted' };
      admitted = true;
      throw {
        status: 402,
        body: {
          error: 'allowance_exceeded',
          remainingUnits: 0.0001,
          resetsAt: '2026-11-03T07:00:00.000Z',
          offers: ['ask_admin'],
        },
      };
    });
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Make the door glow');
    fireEvent.click(await screen.findByRole('button', { name: 'Ask an admin' }));
    await screen.findByText(/remain/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(chatListeners.has('j_retry')).toBe(true));
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('leaves the dock closed when an admission finishes after the chat was closed', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    api.mockReturnValue(new Promise((done) => (resolve = done)));
    renderDock();

    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    let pending: Promise<unknown> | undefined;
    act(() => {
      pending = Promise.resolve(composer.onSend!('Make the door glow', []));
    });
    act(() => useDock.getState().close([]));
    await act(async () => {
      resolve({ jobId: 'j_late', state: 'admitted' });
      await pending;
    });

    expect(useDock.getState()).toMatchObject({ view: 'collapsed', openJobId: undefined });
  });

  // Editor feature scoping keeps its job list but hands the conversation to aiur's element once installed (#478, A2).
  it('hands the scoped job conversation to aiur’s element when installed', () => {
    if (!customElements.get(AIUR_CONVERSATION_TAG)) {
      customElements.define(
        AIUR_CONVERSATION_TAG,
        class extends HTMLElement {
          scope: unknown;
          features: unknown;
        },
      );
    }
    const job = buildChatJob();
    jobState.jobs = [job];
    renderDock();

    act(() => useDock.getState().openChat(job.id, [job]));

    const element = document.querySelector(AIUR_CONVERSATION_TAG);
    expect(element).not.toBeNull();
    expect(element).toHaveProperty('scope.conversation', `/api/v1/jobs/${job.id}/chat/messages`);
    expect(element).toHaveProperty('scope.tickets', ['57']);
    expect(element).toHaveProperty('title', `Main version · ${job.plan.title}`);
    expect(document.querySelector('.build-chat-landscape-list')).not.toBeNull();
  });

  it('keeps draft input mounted when its stored opening arrives and enables the element on reopening', async () => {
    if (!customElements.get(AIUR_CONVERSATION_TAG))
      customElements.define(AIUR_CONVERSATION_TAG, class extends HTMLElement {});
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    renderDock();
    act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }));
    await send('Hello');
    jobState.jobs = [buildChatJob({ id: 'j_new', gameId: 'g_1', branchId: 'main' })];
    act(() => useDock.setState({ view: 'chat' }));
    expect(screen.getByText('Hello')).toBeInTheDocument();
    expect(document.querySelector(AIUR_CONVERSATION_TAG)).toBeNull();
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    composer.value = 'Follow-up';
    await waitFor(() => expect(chatListeners.has('j_new')).toBe(true));
    act(() =>
      chatListeners.get('j_new')?.(
        { id: 'm_new', job_id: 'j_new', at: new Date().toISOString(), actor: 'creator', kind: 'text', text: 'Hello' },
        1,
      ),
    );
    expect(document.querySelector('aiur-composer')).toBe(composer);
    expect(composer.value).toBe('Follow-up');
    expect(document.querySelector(AIUR_CONVERSATION_TAG)).toBeNull();
    act(() => useDock.getState().openChat('j_new', jobState.jobs as ReturnType<typeof buildChatJob>[]));
    expect(document.querySelector(AIUR_CONVERSATION_TAG)).not.toBeNull();
  });
});

function renderDock() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <BuildChatDock />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function send(text: string) {
  const composer = document.querySelector('aiur-composer') as ComposerElement | null;
  if (!composer) throw new Error('Aiur composer is not available');
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = text;
  await act(async () => composer.send());
}
