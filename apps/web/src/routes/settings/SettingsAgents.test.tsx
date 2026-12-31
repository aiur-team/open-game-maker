import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useRoutes } from 'react-router';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import type { AgentSummary } from '@ogm/contracts/agents';

import { loadScreens } from '../../test/load-screens';
import { route } from './route';

beforeAll(() => loadScreens(route));

vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'test-owner' } } }) }));
vi.mock('./SettingsAccount', () => ({ SettingsAccount: () => null }));
vi.mock('./SettingsResources', () => ({ SettingsResources: () => null }));
vi.mock('./SettingsDevices', () => ({ SettingsDevices: () => null, SettingsDevicesRow: () => null }));

const agent: AgentSummary = {
  agentId: 'agt_01JF0000000000000000000000',
  clientName: 'Claude Code',
  machineName: 'Test laptop',
  kind: 'sign-in',
  createdAt: '2026-12-11T10:00:00.000Z',
  lastSeenAt: '2026-12-12T11:50:00.000Z',
  expiresAt: '2027-01-11T11:50:00.000Z',
};
const second = { ...agent, agentId: 'agt_01JF0000000000000000000001', clientName: 'Codex', machineName: 'Other PC' };

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

const Routes = () => useRoutes([route]);
function open(path = '/settings/agents') {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={[path]}>
        <Routes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens from Settings and lists each agent with its computer and last use', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => (url.endsWith('/me/agents') ? json({ agents: [agent, second] }) : json({}, 404))),
  );
  open('/settings');
  const link = await screen.findByRole('link', { name: 'Agents' });
  expect(link).toHaveAccessibleDescription(/2 signed in/);
  fireEvent.click(link);
  const list = screen.getByRole('region', { name: 'Signed-in agents' });
  expect(within(list).getByText('Claude Code')).toBeVisible();
  expect(within(list).getByText(/Test laptop/)).toBeVisible();
  expect(within(list).getAllByText(/Last seen/)[0]).toHaveAttribute('datetime', agent.lastSeenAt);
});

it('says which one is a key by its kind, so that no agent can call itself one', async () => {
  const key = { ...agent, clientName: 'My agent', machineName: 'Access key', kind: 'key' };
  const posing = { ...second, clientName: 'Access key', machineName: 'Access key' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => json({ agents: [key, posing] })),
  );
  open();
  const row = async (end: string) => (await screen.findByRole('button', { name: end })).parentElement!;
  expect(await row('End My agent')).toHaveTextContent(/^My agentAccess key · Last seen/);
  expect(await row('End Access key on Access key')).toHaveTextContent(/^Access keySigned in on Access key · Last seen/);
  fireEvent.click(screen.getByRole('button', { name: 'End Access key on Access key' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('Every agent on Access key that uses this sign-in stops');
});

it('shows no Agents row while agents cannot sign in', async () => {
  const fetch = vi.fn(async () => json({ error: 'agent_sign_in_off' }, 404));
  vi.stubGlobal('fetch', fetch);
  open('/settings');
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/v1/me/agents', expect.anything()));
  expect(screen.queryByRole('link', { name: 'Agents' })).toBeNull();
});

it('ends an agent after a question, and lets a failed end be tried again', async () => {
  let ends = 0;
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method !== 'DELETE') return json({ agents: [agent, second] });
    ends += 1;
    return ends === 1 ? json({ error: 'unavailable' }, 503) : new Response(null, { status: 204 });
  });
  vi.stubGlobal('fetch', fetch);
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'End Claude Code on Test laptop' }));
  const dialog = screen.getByRole('dialog', { name: 'End Claude Code?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'End agent' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not end this agent');
  fireEvent.click(within(dialog).getByRole('button', { name: 'End agent' }));
  await waitFor(() => expect(screen.queryByText('Claude Code')).toBeNull());
  expect(screen.getByText('Codex')).toBeVisible();
  expect(fetch).toHaveBeenLastCalledWith(
    `/api/v1/me/agents/${agent.agentId}`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});
