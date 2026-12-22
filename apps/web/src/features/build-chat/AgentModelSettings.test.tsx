import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { MemberJob, TicketAgentView } from '@ogm/contracts';

import { TicketModel } from '../energy/TicketModel';
import { useAgentModelSettings } from './AgentModelSettings';
import { buildChatJob } from './test-fixtures';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'maker' } } }) }));

const options: NonNullable<TicketAgentView['options']> = [
  { backend: 'claude', models: ['opus-5-6', 'fable'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
];

let stored: TicketAgentView;
const fetcher = vi.fn();
beforeEach(() => {
  stored = {
    value: { backend: 'claude', model: 'opus-5-6', effort: 'high' },
    effort: null,
    default: null,
    options,
    editable: true,
  };
  fetcher.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/model-settings')) return Response.json({ configuredRoutes: null });
    if (init?.method === 'PUT') stored = { ...stored, value: JSON.parse(String(init.body)) };
    return Response.json(stored);
  });
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Chat({ job }: { job: MemberJob }) {
  const { settingsButton, settingsSheet } = useAgentModelSettings(job);
  return (
    <>
      <TicketModel gameId={job.gameId} ticket={String(job.aiurIssueNumber ?? 0)} activity={false} />
      {settingsButton}
      {settingsSheet}
    </>
  );
}

function openSheet(job = buildChatJob({ id: 'j_1', gameId: 'g_1', aiurIssueNumber: 57 })) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Chat job={job} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Model and effort settings' }));
  const row = (label: string) => within(screen.getByText(label).parentElement!);
  return { model: row('Active model'), effort: row('Chat effort') };
}

it("shows the ticket's own model and effort, and follows a change made in its Ticket tab", async () => {
  const { model, effort } = openSheet();
  expect(await model.findByText('Claude opus-5-6')).toBeVisible();
  expect(effort.getByText('high')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'fable', hidden: true }));
  expect(await model.findByText('Claude fable')).toBeVisible();
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/games/g_1/tickets/57/model'))).toBe(true);
});

it('says no model is set, and keeps the effort a rung asked for', async () => {
  stored = { ...stored, value: null, effort: 'low' };
  const { model, effort } = openSheet();
  expect(await model.findByText('Not set')).toBeVisible();
  expect(effort.getByText('low')).toBeVisible();
});

it('claims no model or effort when nothing dispatches by the labels, or before there is a ticket', async () => {
  stored = { value: null, effort: null, default: null, options: null, editable: false, source: 'off' };
  const off = openSheet();
  expect(await off.model.findByText('Unavailable')).toBeVisible();
  expect(off.effort.getByText('Unavailable')).toBeVisible();
  cleanup();

  const none = openSheet(buildChatJob({ id: 'j_2', gameId: 'g_1', aiurIssueNumber: null }));
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes('/jobs/j_2/'))).toBe(true));
  expect(none.model.getByText('Unavailable')).toBeVisible();
  expect(none.effort.getByText('Unavailable')).toBeVisible();
});
