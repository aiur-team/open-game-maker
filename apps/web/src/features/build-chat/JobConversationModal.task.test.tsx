import type { AiurComposer } from '@aiur/conversation';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, expect, it, vi } from 'vitest';

import { calls, jobModal, renderModal, state } from './JobConversationModal.test.fixture';
import { openTask, useConversation } from './conversation';
import { loadAllWindows } from '../../test/load-screens';

beforeAll(loadAllWindows);

// A finished build has no worker to answer, but its task does: the message goes to the task's own conversation.
it('sends a finished task’s message to the task when private chat is off', async () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '0');
  state.jobs = [{ ...state.jobs[0]!, state: 'done' }];
  useConversation.getState().open('j_1');
  renderModal();

  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await act(async () => {
    await composer.onSend!('Why did this task fail?', []);
  });
  expect(calls.filter(({ url, method }) => method === 'POST' && !url.endsWith('/voice/token'))).toEqual([
    expect.objectContaining({
      url: '/api/v1/games/g_1/tickets/478/conversation',
      body: expect.objectContaining({ text: 'Why did this task fail?' }),
    }),
  ]);
});

it('keeps finished history accessible with sending disabled when there is no task to answer it', async () => {
  vi.stubEnv('VITE_PRIVATE_GAME_CONVERSATION', '0');
  state.jobs = [{ ...state.jobs[0]!, state: 'done', aiurIssueNumber: null }];
  useConversation.getState().open('j_1');
  renderModal();

  const dialog = screen.getByRole('dialog', { name: 'Moon gate' });
  expect(screen.getByRole('heading', { name: 'Moon gate' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'Moon gate · Main version build chat' })).toBeInTheDocument();
  const composer = dialog.querySelector<AiurComposer>('aiur-composer')!;
  await expect(composer.onSend!('Why did this task fail?', [])).rejects.toThrow();
  expect(calls.filter(({ method }) => method === 'POST')).toEqual([]);
});

// Swapping the plain chat for the task window would drop a half-written message.
it('keeps an open chat and its draft when its task is filed', () => {
  state.jobs = [{ ...state.jobs[0]!, aiurIssueNumber: null }];
  useConversation.getState().open('j_1');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(jobModal(client));
  const composer = document.querySelector<AiurComposer>('aiur-composer')!;
  composer.value = 'Half-written';
  state.jobs = [{ ...state.jobs[0]!, aiurIssueNumber: 478 }];
  view.rerender(jobModal(client));
  expect(document.querySelector('aiur-composer')).toBe(composer);
  expect(composer.value).toBe('Half-written');
});

// Activity, the menu and the build order hand over a task, not a job; the same window opens for both.
it('opens a task with no job of the creator’s in the same window', () => {
  state.jobs = [];
  openTask({ gameId: 'g_1', ticket: '12', title: 'Fix door angles' }, 'admin', 'ticket');
  renderModal();
  expect(screen.getByRole('dialog', { name: 'Fix door angles' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Task' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

// The page outlives a sign-out, so a window left open must not greet the next account with someone else's task.
it('closes an open task when another account signs in on the same page', () => {
  state.jobs = [];
  openTask({ gameId: 'g_1', ticket: '12', title: 'Fix door angles' }, 'admin');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(jobModal(client));
  expect(screen.getByRole('dialog', { name: 'Fix door angles' })).toBeVisible();
  state.userId = 'someone-else';
  view.rerender(jobModal(client));
  expect(screen.queryByRole('dialog')).toBeNull();
});
