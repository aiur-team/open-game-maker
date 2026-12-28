import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { TicketAgentView } from '@ogm/contracts/browser';

import { useTaskRead } from '../worker-builds/useTaskReads';
import { TicketModel } from './TicketModel';

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));

const options: NonNullable<TicketAgentView['options']> = [
  { backend: 'claude', models: ['opus-5-5', 'fable', 'sonnet-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { backend: 'codex', models: ['gpt-6.1-terra', 'gpt-6.1-mini'], efforts: ['low', 'medium', 'high', 'xhigh'] },
];

let stored: TicketAgentView;
const fetcher = vi.fn();
beforeEach(() => {
  stored = {
    value: { backend: 'claude', model: 'opus-5-5', effort: 'high' },
    effort: null,
    default: { backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' },
    options,
    editable: true,
  };
  fetcher.mockReset().mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') stored = { ...stored, value: JSON.parse(String(init.body)) };
    return Response.json(stored);
  });
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The row and its read, as the task's details join them. */
function Row() {
  const read = useTaskRead({ gameId: 'g1', ticket: '12' }, 'owner');
  return <TicketModel gameId="g1" ticket="12" title="Forest road" read={read} />;
}
const open = (client = new QueryClient()) =>
  render(
    <QueryClientProvider client={client}>
      <Row />
    </QueryClientProvider>,
  );

it("shows this ticket's model beside the Settings default and saves a change to this ticket only", async () => {
  open();
  const line = await screen.findByText(/Forest road runs on/u);
  expect(line).toHaveTextContent(
    'Forest road runs on Claude opus-5-5 · high. Your Settings default is Codex gpt-6.1-terra · medium.',
  );
  fireEvent.click(screen.getByRole('button', { name: 'fable' }));
  await waitFor(() => expect(line).toHaveTextContent('Forest road runs on Claude fable · high.'));
  const put = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(String(put?.[0])).toContain('/games/g1/tickets/12/model');
  expect(JSON.parse(String(put?.[1]?.body))).toEqual({ backend: 'claude', model: 'fable', effort: 'high' });
});

it('stays out of the Ticket tab when there is nothing to choose from', async () => {
  stored = { value: null, effort: null, default: null, options: null, editable: false };
  const { container } = open();
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(container).toBeEmptyDOMElement();
});

it("keeps a rung's effort when the first model is picked, and locks the picker for a reader", async () => {
  stored = { ...stored, value: null, effort: 'medium' };
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Codex' }));
  await waitFor(() =>
    expect(fetcher.mock.calls.find(([, init]) => init?.method === 'PUT')?.[1]?.body).toBe(
      JSON.stringify({ backend: 'codex', model: 'gpt-6.1-terra', effort: 'medium' }),
    ),
  );
  cleanup();
  stored = { ...stored, editable: false };
  open();
  expect(await screen.findByRole('button', { name: 'Codex' })).toBeDisabled();
});

// Every other part of the task waits for a fresh access check when it is reopened; this row must not answer early.
it('shows nothing from an earlier visit once the task is refused', async () => {
  const client = new QueryClient();
  open(client);
  expect(await screen.findByText(/Forest road runs on/u)).toBeVisible();
  cleanup();
  let refuse!: () => void;
  const gate = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  fetcher.mockImplementation(async () => {
    await gate;
    return Response.json({ error: 'forbidden' }, { status: 403 });
  });
  const { container } = open(client);
  expect(container).toBeEmptyDOMElement();
  refuse();
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(container).toBeEmptyDOMElement();
});
