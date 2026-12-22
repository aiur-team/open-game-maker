import type { AiurComposer } from '@aiur/conversation';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { calls, jobModal, renderModal, state } from './JobConversationModal.test.fixture';
import { AIUR_CONVERSATION_TAG } from '../aiur/embed';
import { useConversation } from './conversation';

describe('JobConversationModal', () => {
  it('stays closed until a job is opened', () => {
    renderModal();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the job conversation with the aiur composer', () => {
    useConversation.getState().open('j_1');
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Moon gate' })).toBeVisible();
    expect(document.querySelector('aiur-composer')).not.toBeNull();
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
    fireEvent.click(screen.getByRole('button', { name: 'Task' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Task' }));
    const trigger = screen.getByRole('button', { name: 'Model and effort settings' });
    screen.getByRole('button', { name: 'Back' }).focus();

    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Moon gate model and effort' }), { key: 'Escape' });

    expect(trigger).toHaveFocus();
  });

  it('shows configured routes as unavailable when opening settings offline', () => {
    onlineManager.setOnline(false);
    useConversation.getState().open('j_1');
    renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Task' }));
    fireEvent.click(screen.getByRole('button', { name: 'Model and effort settings' }));

    expect(screen.getByText('Configured routes unavailable.')).toBeVisible();
    expect(calls.some(({ url }) => url.endsWith('/model-settings'))).toBe(false);
  });

  it.each([
    ['budget_exhausted', 'Paused: budget used up'],
    ['over_reservation', 'Paused: over reservation'],
  ] as const)('shows the %s status when opening a paused build', (pausedReason, label) => {
    state.jobs = [{ ...state.jobs[0]!, state: 'paused_budget', pausedReason }];
    useConversation.getState().open('j_1');
    renderModal();

    expect(screen.getByText(label)).toBeVisible();
  });

  it('draws the conversation as a glass dialog with an orb to leave and segmented tabs (core 2423)', () => {
    useConversation.getState().open('j_1');
    renderModal();
    const dialog = screen.getByRole('dialog', { name: 'Moon gate' });
    expect(dialog).toHaveClass('ogm-glass-sheet', 'conversation-dialog');
    // The studio menu treats this backdrop as inside it, so a press in the conversation never closes the menu.
    expect(dialog.parentElement).toHaveClass('job-conversation-backdrop');
    expect(screen.getByRole('button', { name: 'Back' })).toHaveClass('ogm-glass-orb');
    const tabs = screen.getByRole('group', { name: 'Conversation' });
    expect(tabs).toHaveClass('ogm-glass-segmented');
    expect(screen.getByRole('button', { name: 'Messages' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Task' }));
    expect(screen.getByRole('button', { name: 'Task' })).toHaveAttribute('aria-pressed', 'true');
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
    view.rerender(jobModal(new QueryClient()));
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

  it('closes on Escape', () => {
    useConversation.getState().open('j_1');
    renderModal();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Moon gate' }), { key: 'Escape' });
    expect(useConversation.getState().jobId).toBeUndefined();
  });

  it.each([
    ['a filed job', 478, 'Back'],
    ['a job with no task yet', null, 'Close'],
  ])('closes the conversation of %s', (_job, aiurIssueNumber, name) => {
    state.jobs = [{ ...state.jobs[0]!, aiurIssueNumber }];
    useConversation.getState().open('j_1');
    renderModal();
    fireEvent.click(screen.getByRole('button', { name }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Task' }));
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
  it('uses the private conversation for a finished task even with the old embed registered', async () => {
    vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '1');
    if (!customElements.get(AIUR_CONVERSATION_TAG))
      customElements.define(AIUR_CONVERSATION_TAG, class extends HTMLElement {});
    const path = '/api/v1/games/g_1/conversation/messages?branch=main&job=j_1';
    const mockFetch = vi.mocked(fetch);
    const respond = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation(async (input, init) => {
      if (!String(input).startsWith(path)) return respond(input, init);
      const headers = { 'x-ogm-user-id': 'admin' };
      if (init?.method !== 'POST') return Response.json({ messages: [], nextAfter: 0 }, { headers });
      const json = JSON.parse(String(init.body));
      return Response.json(
        {
          ...json,
          seq: 1,
          id: 'turn_1',
          sentAt: '2026-12-21',
          repliedAt: '2026-12-21',
          reply: 'The job could not start.',
          proposal: null,
          jobId: null,
          admissionError: null,
          stopJobId: null,
          attachments: [],
        },
        { headers },
      );
    });
    state.jobs = [{ ...state.jobs[0]!, state: 'failed' }];
    useConversation.getState().open('j_1');
    renderModal();
    expect(document.querySelector(AIUR_CONVERSATION_TAG)).toBeNull();
    expect(screen.getByRole('button', { name: 'Task' })).toBeVisible();
    const composer = document.querySelector<AiurComposer>('aiur-composer')!;
    await act(async () => {
      await composer.onSend!('Why did this task fail?', []);
    });
    expect(await screen.findByText('The job could not start.')).toBeVisible();
    expect(mockFetch).toHaveBeenCalledWith(path, expect.objectContaining({ method: 'POST' }));
    expect(mockFetch.mock.calls.some(([url, init]) => url === '/api/v1/jobs' && init?.method === 'POST')).toBe(false);
  });
});
