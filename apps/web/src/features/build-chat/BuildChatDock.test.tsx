import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { Dictation } from '@ogm/voice-client';
import { queryClient } from '../../app/query';
import { EditConversation } from '../../routes/game/EditConversation';
import { AIUR_CONVERSATION_TAG } from '../aiur/embed';
import { BuildChatDock } from './BuildChatDock';
import { Chat } from './Chat';
import { editorAssetDraftKey, readChatAssets, resetChatAssetDrafts, stageChatAssets } from './asset-draft';
import { useDock } from './dock';
import { expectNoStandingSoundControl } from './expect-no-sound-control';
import { agentsStartText } from '../energy/LimitReached';
import { readSavedRequest, saveRefusedRequest } from '../energy/saved-request';
import { buildChatJob } from './test-fixtures';

const jobState = vi.hoisted(() => ({ jobs: [] as unknown[] }));
const api = vi.hoisted(() => vi.fn());
const estimateApi = vi.hoisted(() => vi.fn());
const chatListeners = vi.hoisted(() => new Map<string, (message: Record<string, unknown>, sequence: number) => void>());
const draftText = 'Make the torches flicker like real flames';

vi.mock('./jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./jobs')>()),
  cancelJob: vi.fn(),
  useBudgetUnitLabel: () => 'coins',
  useMyJobs: () => ({ jobs: jobState.jobs }),
}));

vi.mock('../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api/client')>()),
  api: (path: string, ...args: unknown[]) => (path === '/budget/estimate' ? estimateApi : api)(path, ...args),
}));

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

// The composer probes live voice on mount; keep that request out of the `api` call counts.
vi.mock('./voice', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./voice')>()),
  probeVoice: async () => ({ available: false }),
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
  estimateApi.mockReset().mockResolvedValue(undefined);
  jobState.jobs = [];
  chatListeners.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

  // Kevin's iPhone showed only + and the field here: the design's composer also has Dictate and Talk live (#2964).
  it('gives a chat with no live build the designed composer: Dictate, Talk live and no sound switch', async () => {
    vi.spyOn(Dictation, 'isSupported').mockReturnValue(true);
    const composer = openEditDraft();
    await waitFor(() =>
      expect(composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!.hidden).toBe(false),
    );
    expect(composer.adapters.voice).toBeDefined();
    expectNoStandingSoundControl();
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

  it('shows the daily allowance estimate in the card header without sending the draft text', async () => {
    estimateApi.mockResolvedValue(editEstimate([2, 4], 60, false));
    const composer = openEditDraft();
    enterDraft(composer, draftText);

    await waitFor(() =>
      expect(estimateApi).toHaveBeenCalledWith(
        '/budget/estimate',
        expect.objectContaining({ method: 'POST', json: { gameId: 'g_1', summary: 'Game edit', complexity: 2 } }),
      ),
    );
    const chip = await waitFor(() => {
      const estimate = allowanceChip(composer, '2–4%');
      expect(estimate).toHaveTextContent('2–4%');
      return estimate;
    });
    expect(composer.closest('.build-chat-chat')?.querySelector('header')).toContainElement(chip);
    expect(chip).toHaveTextContent('~2–4%');
    expect(chip?.querySelector('img')).toHaveAttribute('src', '/resources/minerals.svg');
    expect(composer.shadowRoot!.querySelector('.glass-composer-cost')).toBeNull();
    expect(quoteStatus(composer)).toBeEmptyDOMElement();
    expect(api).not.toHaveBeenCalledWith('/jobs', expect.anything());
  });

  it('shows the estimate at the top of an editor draft with no heading or command card', async () => {
    estimateApi.mockResolvedValue(editEstimate([2, 4], 60, false));
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Chat
            draft={{ gameId: 'g_1', branchId: 'main', title: 'Goblin Cellar' }}
            heading={false}
            showEditEstimate
            onBack={() => {}}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const composer = container.querySelector<ComposerElement>('aiur-composer')!;
    enterDraft(composer, draftText);

    await waitFor(() => expect(allowanceChip(composer, '2–4%')).toBeInTheDocument());
    const card = chatCard(composer);
    expect(card.firstElementChild).toContainElement(allowanceChip(composer, '2–4%'));
    expect(card.querySelector('.build-chat-row.command')).toBeNull();
  });

  it('does not quote a follow-up while the editor waits for the admitted job to appear in the list', async () => {
    estimateApi.mockResolvedValue(editEstimate([8, 12], 8, true));
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <EditConversation
            gameId="g_1"
            branchId="main"
            title="Goblin Cellar"
            admittedJobId="j_new"
            onAdmitted={() => {}}
            reading="inline"
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const composer = container.querySelector<ComposerElement>('aiur-composer')!;
    await act(async () => enterDraft(composer, 'And make them a little brighter'));

    expect(estimateApi).not.toHaveBeenCalled();
    expect(composer.shadowRoot!.querySelector('[part="send"]')).toBeEnabled();
  });

  it('does not quote edits that admission cannot start on a side branch', async () => {
    estimateApi.mockResolvedValue(editEstimate([8, 12], 8, true));
    const composer = openEditDraft('v2');
    await act(async () => enterDraft(composer, draftText));

    expect(estimateApi).not.toHaveBeenCalled();
    expect(composer.shadowRoot!.querySelector('[part="send"]')).toBeEnabled();
  });

  it('shows the estimate before sending an edit with only tagged assets', async () => {
    estimateApi.mockResolvedValue(editEstimate([2, 4], 60, false));
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    const composer = openEditDraft();

    act(() => stageChatAssets(editorAssetDraftKey('g_1', 'main'), [{ id: 't1:ssi/pine@1.0', name: 'Pine' }]));

    await waitFor(() => expect(allowanceChip(composer, '2–4%')).toBeInTheDocument());
    const sendTags = screen.getByRole('button', { name: 'Send tagged assets' });
    expect(sendTags).toBeEnabled();
    expect(api).not.toHaveBeenCalledWith('/jobs', expect.anything());
    fireEvent.click(sendTags);
    await waitFor(() => expectEditAdmission('Asset IDs: ["t1:ssi/pine@1.0"]'));
  });

  it('warns before sending an edit whose estimate is over the daily allowance', async () => {
    estimateApi.mockResolvedValue(editEstimate([8, 12], 8, true));
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    const composer = openEditDraft();
    const status = quoteStatus(composer);
    expect(status).toBeEmptyDOMElement();
    enterDraft(composer, draftText);

    await waitFor(() => {
      const chip = allowanceChip(composer, '12%');
      expect(chip).toHaveTextContent('12%');
      const warning = chip?.previousElementSibling;
      expect(chip).toHaveTextContent('~12%');
      expect(chip).not.toHaveClass('warn');
      expect(warning).toHaveClass('warn');
      expect(warning).toHaveTextContent('8% left');
      expect(status).toHaveTextContent('Over daily allowance. Estimated 12%, 8% left');
    });
    expect(api).not.toHaveBeenCalledWith('/jobs', expect.anything());
    await clickSend(composer);
    expectEditAdmission(draftText);
  });

  it('states the overage when the estimate and balance round to the same percentage', async () => {
    estimateApi.mockResolvedValue(editEstimate([30, 40], 40, true));
    const composer = openEditDraft();
    enterDraft(composer, draftText);

    await waitFor(() => {
      expect(allowanceChip(composer, '40%')?.previousElementSibling).toHaveClass('warn');
      expect(quoteStatus(composer)).toHaveTextContent('Over daily allowance. Estimated 40%, 40% left');
    });
  });

  it.each([
    {
      rangePercent: [0, 0],
      rangeUnits: [0.2, 0.3],
      remainingPercent: 0,
      cost: 'under 1%',
      unit: 'of your daily build allowance',
    },
    { rangePercent: [0, 0], rangeUnits: [0, 0], remainingPercent: 20, cost: 'under 0.1', unit: 'budget units' },
    { rangePercent: null, rangeUnits: [0, 0], remainingPercent: 40, cost: 'under 0.1', unit: 'budget units' },
    { rangePercent: [50, 50], rangeUnits: [0.1, 0.1], remainingPercent: 67, cost: '0.1', unit: 'budget units' },
  ])(
    'shows a meaningful overage when rounding distorts the cost ($cost, $remainingPercent% left)',
    async (scenario) => {
      const { rangePercent, rangeUnits, remainingPercent, cost, unit } = scenario;
      estimateApi.mockResolvedValue({
        ...editEstimate([0, 0], remainingPercent, true),
        rangeUnits,
        allowance: { rangePercent, remainingPercent, overBalance: true },
      });
      const composer = openEditDraft();
      enterDraft(composer, draftText);

      await waitFor(() => {
        const chip = chatCard(composer).querySelector(`[aria-label="Estimated cost ${cost} ${unit}"]`);
        expect(chip?.previousElementSibling).toHaveClass('warn');
        const quote = unit === 'budget units' ? `${cost} ${unit}` : cost;
        expect(quoteStatus(composer)).toHaveTextContent(
          `Over daily allowance. Estimated ${quote}, ${remainingPercent}% left`,
        );
      });
    },
  );

  it.each([
    { rangeUnits: [15, 40], overBalance: false, cost: '15–40', warning: '' },
    { rangeUnits: [0, 0], overBalance: false, cost: 'under 0.1', warning: '' },
    {
      rangeUnits: [15, 40],
      overBalance: true,
      cost: '40',
      warning: 'Over daily allowance. Estimated 40 budget units, 0% left',
    },
    {
      rangeUnits: [0, 0],
      overBalance: true,
      cost: 'under 0.1',
      warning: 'Over daily allowance. Estimated under 0.1 budget units, 0% left',
    },
  ])('labels absolute budget estimates in units ($cost)', async ({ rangeUnits, overBalance, cost, warning }) => {
    estimateApi.mockResolvedValue({
      ...editEstimate([15, 40], 0, overBalance),
      rangeUnits,
      allowance: { rangePercent: null, remainingPercent: 0, overBalance },
    });
    const composer = openEditDraft();
    enterDraft(composer, draftText);

    await waitFor(() => {
      const chip = chatCard(composer).querySelector(`[aria-label="Estimated cost ${cost} budget units"]`);
      expect(chip).toHaveTextContent(`${cost} units`);
      expect(chip?.querySelector('img')).toBeNull();
      const status = quoteStatus(composer);
      if (warning) expect(status).toHaveTextContent(warning);
      else expect(status).toBeEmptyDOMElement();
    });
  });

  it('sends an edit normally when its estimate request fails', async () => {
    estimateApi.mockRejectedValue(new TypeError('network down'));
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    const composer = openEditDraft();
    enterDraft(composer, draftText);

    await waitFor(() => expect(estimateApi).toHaveBeenCalledWith('/budget/estimate', expect.anything()));
    expect(chatCard(composer).querySelector('.glass-composer-cost')).toBeNull();
    expect(quoteStatus(composer)).toBeEmptyDOMElement();
    await clickSend(composer);
    expectEditAdmission(draftText);
  });

  it('requests the estimate and sends without waiting when Send is pressed immediately', async () => {
    estimateApi.mockReturnValue(new Promise(() => undefined));
    api.mockResolvedValue({ jobId: 'j_new', state: 'admitted' });
    const composer = openEditDraft();
    enterDraft(composer, draftText);

    await clickSend(composer);

    expect(estimateApi).toHaveBeenCalledOnce();
    expect(estimateApi.mock.invocationCallOrder[0]).toBeLessThan(api.mock.invocationCallOrder[0]!);
    expectEditAdmission(draftText);
  });

  it('keeps the current estimate when a cleared draft receives a late response', async () => {
    let resolveFirst: (result: ReturnType<typeof editEstimate>) => void = () => undefined;
    estimateApi
      .mockReturnValueOnce(new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce(editEstimate([2, 4], 60, false));
    const composer = openEditDraft();
    enterDraft(composer, 'Add a torch');
    await waitFor(() => expect(estimateApi).toHaveBeenCalledWith('/budget/estimate', expect.anything()));

    enterDraft(composer, '');
    enterDraft(composer, draftText);
    await waitFor(() => expect(allowanceChip(composer, '2–4%')).toBeInTheDocument());
    await act(async () => resolveFirst(editEstimate([8, 12], 8, true)));

    expect(allowanceChip(composer, '2–4%')).toBeInTheDocument();
    expect(quoteStatus(composer)).toBeEmptyDOMElement();
  });

  it('refreshes an older estimate when the creator returns to the draft', async () => {
    const started = performance.now();
    const now = vi.spyOn(performance, 'now').mockReturnValue(started);
    estimateApi
      .mockResolvedValueOnce(editEstimate([2, 4], 60, false))
      .mockResolvedValueOnce(editEstimate([2, 5], 4, true));
    const composer = openEditDraft();
    enterDraft(composer, draftText);
    await waitFor(() => expect(allowanceChip(composer, '2–4%')).toBeInTheDocument());

    enterDraft(composer, `${draftText} at night`);
    expect(estimateApi).toHaveBeenCalledOnce();
    expect(allowanceChip(composer, '2–4%')).toBeInTheDocument();

    now.mockReturnValue(started + 30_001);
    fireEvent.focus(composer.shadowRoot!.querySelector('textarea')!);
    await waitFor(() => expect(quoteStatus(composer)).toHaveTextContent('Over daily allowance. Estimated 5%, 4% left'));
    expect(allowanceChip(composer, '5%')).toBeInTheDocument();
  });

  it('refreshes the balance for an idle draft and stops refreshing when the draft is cleared', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    estimateApi
      .mockResolvedValueOnce(editEstimate([8, 12], 8, true))
      .mockResolvedValueOnce(editEstimate([8, 12], 100, false));
    const composer = openEditDraft();
    const status = quoteStatus(composer);
    await act(async () => enterDraft(composer, draftText));
    expect(allowanceChip(composer, '12%')).toBeInTheDocument();

    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(estimateApi).toHaveBeenCalledTimes(2);
    expect(allowanceChip(composer, '8–12%')).toBeInTheDocument();
    expect(status).toBeEmptyDOMElement();

    enterDraft(composer, '');
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(estimateApi).toHaveBeenCalledTimes(2);
  });

  it('refreshes the balance even when the timeout runs just before the measured quote age expires', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const now = vi.spyOn(performance, 'now').mockReturnValue(2_768.2);
    estimateApi
      .mockResolvedValueOnce(editEstimate([8, 12], 8, true))
      .mockResolvedValueOnce(editEstimate([8, 12], 100, false));
    const composer = openEditDraft();
    await act(async () => enterDraft(composer, draftText));
    expect(allowanceChip(composer, '12%')).toBeInTheDocument();

    now.mockReturnValue(32_768.2);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));

    expect(estimateApi).toHaveBeenCalledTimes(2);
    expect(allowanceChip(composer, '8–12%')).toBeInTheDocument();
  });

  it('clears expired pills and announces an unchanged warning only once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const warning = editEstimate([30, 40], 40, true);
    let resolveRefresh!: (value: typeof warning) => void;
    estimateApi.mockResolvedValueOnce(warning).mockReturnValueOnce(
      new Promise<typeof warning>((resolve) => {
        resolveRefresh = resolve;
      }),
    );
    const composer = openEditDraft();
    const status = quoteStatus(composer);
    await act(async () => enterDraft(composer, draftText));
    expect(status).toHaveTextContent('Over daily allowance. Estimated 40%, 40% left');

    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(estimateApi).toHaveBeenCalledTimes(2);
    expect(chatCard(composer).querySelector('.glass-composer-cost')).toBeNull();
    expect(status).toBeEmptyDOMElement();
    expect(composer.shadowRoot!.querySelector('[part="send"]')).toBeEnabled();

    await act(async () => resolveRefresh(warning));
    expect(allowanceChip(composer, '40%')?.previousElementSibling).toHaveAccessibleName(
      'Over daily allowance. 40% of your daily build allowance left',
    );
    expect(status).toBeEmptyDOMElement();
  });

  it('pauses estimates while the workspace is inert and refreshes when it returns', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    estimateApi.mockResolvedValue(editEstimate([2, 4], 60, false));
    const composer = openEditDraft();
    const workspace = composer.closest('.build-chat-dock')!;
    await act(async () => enterDraft(composer, draftText));
    expect(chatCard(composer).querySelector('.glass-composer-cost')).toBeInTheDocument();

    await act(async () => workspace.setAttribute('inert', ''));
    expect(chatCard(composer).querySelector('.glass-composer-cost')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(estimateApi).toHaveBeenCalledOnce();

    await act(async () => workspace.removeAttribute('inert'));
    expect(estimateApi).toHaveBeenCalledTimes(2);
    expect(chatCard(composer).querySelector('.glass-composer-cost')).toBeInTheDocument();
  });

  it('refreshes the estimate when the creator returns to a hidden tab', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const hidden = vi.spyOn(document, 'hidden', 'get');
    estimateApi.mockResolvedValue(editEstimate([2, 4], 60, false));
    const composer = openEditDraft();
    await act(async () => enterDraft(composer, draftText));
    expect(allowanceChip(composer, '2–4%')).toBeInTheDocument();

    hidden.mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(estimateApi).toHaveBeenCalledOnce();

    hidden.mockReturnValue(false);
    await act(async () => fireEvent(document, new Event('visibilitychange')));
    expect(estimateApi).toHaveBeenCalledTimes(2);
    expect(allowanceChip(composer, '2–4%')).toBeInTheDocument();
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
    const composer = document.querySelector<ComposerElement>('aiur-composer')!;
    enterDraft(composer, 'Hi');
    await clickSend(composer);

    await waitFor(() => expect(api).toHaveBeenCalledWith(`/jobs/${running.id}/chat`, expect.anything()));
    expect(api).not.toHaveBeenCalledWith('/jobs', expect.anything());
    expect(estimateApi).not.toHaveBeenCalled();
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

  it('keeps the finished build settings ahead of the over-balance pills in the dock header', async () => {
    const finished = buildChatJob({ id: 'j_old', branchId: 'main', state: 'done', aiurIssueNumber: null });
    jobState.jobs = [finished];
    estimateApi.mockResolvedValue(editEstimate([8, 12], 8, true));
    const { container } = renderDock();

    act(() => useDock.getState().openChat(finished.id, [finished]));
    const composer = container.querySelector<ComposerElement>('aiur-composer')!;
    enterDraft(composer, draftText);

    const cost = await waitFor(() => {
      const pill = allowanceChip(composer, '12%');
      expect(pill).toBeInTheDocument();
      return pill!;
    });
    const settings = screen.getByRole('button', { name: 'Model and effort settings' });
    expect(settings.compareDocumentPosition(cost)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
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

function editEstimate(rangePercent: [number, number], remainingPercent: number, overBalance: boolean) {
  return {
    sizeClass: 'small',
    confidence: 'low',
    fits: !overBalance,
    rangeUnits: rangePercent,
    allowance: { rangePercent, remainingPercent, overBalance },
  };
}

function openEditDraft(branchId = 'main') {
  renderDock();
  act(() => useDock.getState().startEdit({ gameId: 'g_1', branchId, title: 'Goblin Cellar' }));
  const composer = document.querySelector('aiur-composer') as ComposerElement | null;
  if (!composer) throw new Error('Aiur composer is not available');
  return composer;
}

function enterDraft(composer: ComposerElement, text: string) {
  fireEvent.input(composer.shadowRoot!.querySelector('textarea')!, { target: { value: text } });
}

function chatCard(composer: ComposerElement) {
  return composer.closest('.build-chat-chat')!;
}

function quoteStatus(composer: ComposerElement) {
  return chatCard(composer).querySelector('.glass-composer-cost-status');
}

function allowanceChip(composer: ComposerElement, cost: string) {
  return chatCard(composer).querySelector<HTMLElement>(
    `[role="img"][aria-label="Estimated cost ${cost} of your daily build allowance"]`,
  );
}

async function clickSend(composer: ComposerElement) {
  const sendButton = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="send"]')!;
  expect(sendButton).toBeEnabled();
  await act(async () => fireEvent.click(sendButton));
}

function expectEditAdmission(text: string) {
  expect(api).toHaveBeenCalledWith(
    '/jobs',
    expect.objectContaining({
      method: 'POST',
      json: expect.objectContaining({ plan: expect.objectContaining({ summary: text }) }),
    }),
  );
}

async function send(text: string) {
  const composer = document.querySelector('aiur-composer') as ComposerElement | null;
  if (!composer) throw new Error('Aiur composer is not available');
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = text;
  await act(async () => composer.send());
}
