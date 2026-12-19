import type { AiurComposer } from '@aiur/conversation';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AIUR_CONVERSATION_TAG } from '../aiur/embed';
import { JobConversationModal } from './JobConversationModal';
import { useConversation } from './conversation';
import type { JobModelSettings, MemberJob } from '@ogm/contracts';

const state = vi.hoisted(() => ({
  canAdmin: true,
  modelSettings: { configuredRoutes: null } as JobModelSettings,
  jobs: [] as Array<{
    id: string;
    gameId: string;
    branchId: string;
    creatorId?: string;
    aiurIssueNumber: number | null;
    state: MemberJob['state'];
    pausedReason?: MemberJob['pausedReason'];
    reservationUnits?: number;
    usageUnits?: number;
    reservationUsedPercent?: number;
    plan: { title: string };
  }>,
}));

vi.mock('./jobs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./jobs')>()),
  useMyJobs: () => ({ jobs: state.jobs, active: state.jobs, games: [] }),
  isTerminal: (status: MemberJob['state']) => status === 'done',
  myJobsQueryKey: ['build-chat', 'jobs'],
}));

vi.mock('../../routes/admin/api', () => ({
  useAdminMe: () => ({
    attested: true,
    data: { capability: 'creator', platformRole: state.canAdmin ? 'admin' : 'none' },
  }),
}));

vi.mock('../worker-builds/useAdminReviewGames', () => ({
  useAdminReviewGames: () => ({ data: state.canAdmin ? { games: [{ id: 'g_2' }] } : null }),
}));

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'admin' } } }),
}));

vi.mock('./stream', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./stream')>()),
  subscribeChat: vi.fn(() => () => undefined),
}));

const calls: Array<{ url: string; method: string; body: unknown }> = [];

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  state.canAdmin = true;
  state.modelSettings = { configuredRoutes: null };
  state.jobs = [
    {
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      aiurIssueNumber: 478,
      state: 'running',
      plan: { title: 'Moon gate' },
    },
  ];
  useConversation.setState({ jobId: undefined });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      });
      const url = String(input);
      const body = url.endsWith('/jobs')
        ? { jobId: 'j_new', state: 'admitted' }
        : url.endsWith('/model-settings')
          ? state.modelSettings
          : { status: 'answered' };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
});

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('JobConversationModal', () => {
  it('stays closed until a job is opened', () => {
    renderModal();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the job conversation with the aiur composer', () => {
    useConversation.getState().open('j_1');
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Main version · Moon gate' })).toBeVisible();
    expect(document.querySelector('aiur-composer')).not.toBeNull();
  });

  it('identifies the main destination before starting a follow-up from a finished build dialog', async () => {
    state.jobs = [{ ...state.jobs[0]!, state: 'done' }];
    useConversation.getState().open('j_1');
    renderModal();

    const title = 'Main version · Moon gate';
    const dialog = screen.getByRole('dialog', { name: title });
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    expect(screen.getByRole('region', { name: `${title} build chat` })).toBeInTheDocument();
    const composer = dialog.querySelector<AiurComposer>('aiur-composer')!;
    await act(async () => {
      await composer.onSend!('Add a second gate', []);
    });

    expect(calls).toContainEqual({
      url: '/api/v1/jobs',
      method: 'POST',
      body: expect.objectContaining({ gameId: 'g_1', branchId: 'main', kind: 'feature' }),
    });
  });

  it('opens truthful per-chat settings over the fallback and presents only verified daemon configuration', async () => {
    state.jobs = [{ ...state.jobs[0]!, reservationUnits: 0.1, usageUnits: 0.1, reservationUsedPercent: 43 }];
    state.modelSettings = {
      configuredRoutes: [
        { position: 1, backend: 'codex', model: 'First model', effort: 'high' },
        { position: 2, backend: 'claude', model: 'Second model', effort: null },
      ],
    };
    useConversation.getState().open('j_1');
    renderModal();
    const composer = document.querySelector('aiur-composer');
    const trigger = screen.getByRole('button', {
      name: 'Model and effort settings',
    });
    expect(calls.some(({ url }) => url.endsWith('/model-settings'))).toBe(false);
    trigger.focus();
    fireEvent.click(trigger);
    const drawer = screen.getByRole('dialog', {
      name: 'Moon gate model and effort',
    });
    const model = within(drawer).getByRole('region', { name: 'Model order' });
    const effort = within(drawer).getByRole('region', { name: 'Effort' });
    expect(within(model).getByText('Unavailable')).toBeVisible();
    expect(within(effort).getByText('Unavailable')).toBeVisible();
    expect(within(effort).queryByRole('button')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('In use')).not.toBeInTheDocument();
    expect(await within(model).findByText('First model')).toBeVisible();
    const routeRows = within(model).getAllByRole('listitem');
    expect(within(routeRows[0]!).getByText('First model')).toBeVisible();
    expect(within(routeRows[1]!).getByText('Second model')).toBeVisible();
    expect(within(drawer).getByRole('progressbar', { name: 'Job reservation used' })).toHaveAttribute(
      'aria-valuenow',
      '43',
    );
    expect(document.querySelector('aiur-composer')).toBe(composer);
    expect(composer?.closest('[inert]')).not.toBeNull();
    const closeSettings = within(drawer).getByRole('button', { name: 'Close model settings' });
    expect(closeSettings).toHaveFocus();
    expect(fireEvent.mouseDown(drawer.parentElement!)).toBe(false);
    expect(closeSettings).toHaveFocus();
    fireEvent.keyDown(closeSettings, { key: 'Escape' });
    expect(drawer).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(useConversation.getState().jobId).toBe('j_1');
    expect(calls.filter(({ url }) => url.endsWith('/model-settings'))).toEqual([
      {
        url: '/api/v1/jobs/j_1/model-settings',
        method: 'GET',
        body: undefined,
      },
    ]);
  });

  it('restores focus to the settings trigger after a pointer click that leaves focus elsewhere', () => {
    useConversation.getState().open('j_1');
    renderModal();
    const trigger = screen.getByRole('button', { name: 'Model and effort settings' });
    screen.getByRole('button', { name: 'Close' }).focus();

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Moon gate model and effort' }), { key: 'Escape' });

    expect(trigger).toHaveFocus();
  });

  it('shows configured routes as unavailable when opening settings offline', () => {
    onlineManager.setOnline(false);
    useConversation.getState().open('j_1');
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Model and effort settings' }));

    expect(screen.getByText('Configured routes unavailable.')).toBeVisible();
    expect(calls.some(({ url }) => url.endsWith('/model-settings'))).toBe(false);
  });

  it('shows a delayed out-of-Minerals notice after the settings sheet closes', async () => {
    let finishAdmission!: (response: Response) => void;
    const admission = new Promise<Response>((resolve) => {
      finishAdmission = resolve;
    });
    const mockFetch = vi.mocked(fetch);
    const respond = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation((input, init) =>
      input === '/api/v1/jobs' && init?.method === 'POST' ? admission : respond(input, init),
    );
    state.jobs = [{ ...state.jobs[0]!, state: 'done' }];
    useConversation.getState().open('j_1');
    renderModal();
    const composer = document.querySelector<AiurComposer>('aiur-composer')!;
    composer.value = 'Keep this request';
    let sent: Promise<boolean>;
    act(() => {
      sent = composer.send();
    });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith('/api/v1/jobs', expect.anything()));
    const trigger = screen.getByRole('button', { name: 'Model and effort settings' });
    fireEvent.click(trigger);

    await act(async () => {
      finishAdmission(
        Response.json(
          {
            error: 'energy_limit_reached',
            window: 'week',
            remainingUnits: 0,
            resetsAt: '2027-01-04T08:00:00.000Z',
            offers: ['ask_admin'],
          },
          { status: 402 },
        ),
      );
      await sent;
    });
    expect(screen.queryByRole('dialog', { name: 'Out of Minerals' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Close model settings' })).toHaveFocus();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    const notice = screen.getByRole('dialog', { name: 'Out of Minerals' });
    expect(notice).toHaveTextContent('Keep this request');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(notice).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it.each([
    ['budget_exhausted', 'Paused: budget used up'],
    ['over_reservation', 'Paused: over reservation'],
  ] as const)('shows the %s status when opening a paused build', (pausedReason, label) => {
    state.jobs = [{ ...state.jobs[0]!, state: 'paused_budget', pausedReason }];
    useConversation.getState().open('j_1');
    renderModal();

    expect(screen.getByRole('status')).toHaveTextContent(label);
  });

  it('draws the conversation as a glass dialog with an orb close and segmented tabs (core 2423)', () => {
    useConversation.getState().open('j_1');
    renderModal();
    const dialog = screen.getByRole('dialog', { name: 'Main version · Moon gate' });
    expect(dialog).toHaveClass('ogm-glass-sheet', 'conversation-dialog');
    // The studio menu treats this backdrop as inside it, so a press in the conversation never closes the menu.
    expect(dialog.parentElement).toHaveClass('job-conversation-backdrop');
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('ogm-glass-orb');
    const tabs = screen.getByRole('group', { name: 'Conversation' });
    expect(tabs).toHaveClass('ogm-glass-segmented');
    expect(screen.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Ticket' }));
    expect(screen.getByRole('button', { name: 'Ticket' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('loads an authorized job outside the creator’s own job list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (input: RequestInfo | URL) =>
          new Response(
            JSON.stringify(
              String(input).endsWith('/jobs/j_2')
                ? { id: 'j_2', gameId: 'g_2', aiurIssueNumber: null, state: 'running', plan: { title: 'Another game' } }
                : { messages: [] },
            ),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );
    useConversation.getState().open('j_2');
    const view = renderModal();
    expect(await screen.findByRole('dialog', { name: 'Another game' }, { timeout: 30000 })).toBeVisible();
    state.canAdmin = false;
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <JobConversationModal />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('dialog', { name: 'Another game' })).not.toBeInTheDocument();
  });

  it('asks for voice on a filed job through its ticket', async () => {
    state.jobs = [{ ...state.jobs[0]!, creatorId: 'admin' }];
    useConversation.getState().open('j_1');
    renderModal();
    await waitFor(() => expect(calls.some((call) => call.url === '/api/v1/voice/token')).toBe(true));
    expect(calls.find((call) => call.url === '/api/v1/voice/token')?.body).toEqual({
      target: { kind: 'build', game_id: 'g_1', job_id: 'j_1', ticket: '478', creator_id: 'admin' },
    });
  });

  // A bug report or edit waits in the queue before Aiur files its ticket. The voice contract refuses an empty ticket,
  // so this conversation's dictation and two-way voice both failed with a 400 until it asked as the job's edit (#2096).
  it('asks for voice on a job still waiting for its ticket as that job’s edit', async () => {
    state.jobs = [{ ...state.jobs[0]!, aiurIssueNumber: null, creatorId: 'admin' }];
    useConversation.getState().open('j_1');
    renderModal();
    await waitFor(() => expect(calls.some((call) => call.url === '/api/v1/voice/token')).toBe(true));
    expect(calls.find((call) => call.url === '/api/v1/voice/token')?.body).toEqual({
      target: {
        kind: 'edit',
        game_id: 'g_1',
        creator_id: 'admin',
        session_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        job_id: 'j_1',
      },
    });
  });

  it('closes on Escape and on the close button', () => {
    useConversation.getState().open('j_1');
    renderModal();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Main version · Moon gate' }), { key: 'Escape' });
    expect(useConversation.getState().jobId).toBeUndefined();
  });

  it('closes when the close button is pressed', () => {
    useConversation.getState().open('j_1');
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(useConversation.getState().jobId).toBeUndefined();
  });

  it('forwards an answer from aiur’s conversation element to the job command route', async () => {
    if (!customElements.get(AIUR_CONVERSATION_TAG))
      customElements.define(AIUR_CONVERSATION_TAG, class extends HTMLElement {});
    useConversation.getState().open('j_1');
    renderModal();
    document
      .querySelector(AIUR_CONVERSATION_TAG)!
      .dispatchEvent(
        new CustomEvent('aiur-answer', { detail: { job_id: 'j_1', command_id: 'm_3', option_id: 'stone' } }),
      );
    await waitFor(() =>
      expect(calls).toContainEqual({
        url: '/api/v1/jobs/j_1/commands/m_3/answer',
        method: 'POST',
        body: { option_id: 'stone' },
      }),
    );
  });

  it('keeps a native Aiur conversation mounted when an older daemon cannot supply configured routes', async () => {
    if (!customElements.get(AIUR_CONVERSATION_TAG))
      customElements.define(AIUR_CONVERSATION_TAG, class extends HTMLElement {});
    useConversation.getState().open('j_1');
    renderModal();
    const embedded = document.querySelector(AIUR_CONVERSATION_TAG);
    expect(embedded).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Model and effort settings' }));
    const drawer = screen.getByRole('dialog', {
      name: 'Moon gate model and effort',
    });
    expect(await within(drawer).findByText('Configured routes unavailable.')).toBeVisible();
    expect(document.querySelector(AIUR_CONVERSATION_TAG)).toBe(embedded);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Close model settings' }));
    expect(drawer).not.toBeInTheDocument();
    expect(embedded?.closest('[inert]')).toBeNull();
  });
});

function renderModal() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <JobConversationModal />
    </QueryClientProvider>,
  );
}
