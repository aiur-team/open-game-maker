import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DEFAULT_AGENT_RULES, type AgentRules } from '@ogm/contracts/browser';

import { NewTasks } from './NewTasks';

let stored: AgentRules;
let refuse: boolean;
beforeEach(() => {
  stored = DEFAULT_AGENT_RULES;
  refuse = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'PUT') {
        if (refuse) return Response.json({ error: 'unavailable' }, { status: 503 });
        stored = JSON.parse(String(init.body)) as AgentRules;
      }
      return Response.json(stored);
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NewTasks />
    </QueryClientProvider>,
  );
  await screen.findByRole('group', { name: 'Pick an agent' });
}
const names = () => screen.getAllByRole('switch').map((each) => each.getAttribute('aria-label'));

it('saves how to pick, and keeps the last agent on', async () => {
  await open();
  const claude = screen.getByRole('switch', { name: 'Use Claude' });
  expect(claude).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Smart' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Use Codex' }));
  await waitFor(() => expect(stored).toMatchObject({ account_selection: 'headroom', priority: ['claude', 'codex'] }));
  expect(claude).toBeEnabled();
});

it('moves an agent with the arrows once its handle is pressed, and keeps the focus on it', async () => {
  stored = { ...DEFAULT_AGENT_RULES, priority: ['claude', 'codex'] };
  await open();
  const grip = () => screen.getByRole('button', { name: 'Move Claude' });
  grip().focus();
  fireEvent.keyDown(grip(), { key: 'ArrowDown' });
  expect(names()).toEqual(['Use Claude', 'Use Codex']);
  fireEvent.click(grip());
  fireEvent.keyDown(grip(), { key: 'ArrowDown' });
  await waitFor(() => expect(stored.priority).toEqual(['codex', 'claude']));
  expect(names()).toEqual(['Use Codex', 'Use Claude']);
  expect(grip()).toHaveFocus();
  fireEvent.keyDown(grip(), { key: 'ArrowUp' });
  await waitFor(() => expect(stored.priority).toEqual(['claude', 'codex']));
});

it('gives one size its own model and effort, for the agents that are on', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: /Tiny/ }));
  const sheet = screen.getByRole('dialog', { name: 'Tiny tasks' });
  expect(within(sheet).queryByRole('group', { name: 'Codex model' })).toBeNull();
  fireEvent.click(within(sheet).getByRole('button', { name: 'Haiku' }));
  fireEvent.click(within(sheet).getByRole('button', { name: 'Low' }));
  expect(stored).toEqual(DEFAULT_AGENT_RULES);
  fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(stored.routing['1']).toEqual(['claude:haiku:low', 'codex:sol']));
  expect(stored.routing['2']).toEqual(DEFAULT_AGENT_RULES.routing['2']);
  expect(screen.getByRole('button', { name: /Tiny/ })).toHaveTextContent('Haiku · Low');
});

it('shows the stored rules again when a change is refused', async () => {
  await open();
  refuse = true;
  fireEvent.click(screen.getByRole('button', { name: 'Even' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Change could not be saved');
  await waitFor(() => expect(screen.getByRole('button', { name: 'In order' })).toHaveAttribute('aria-pressed', 'true'));
});

it('offers nothing where the launcher does not follow the rules', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(null)),
  );
  const client = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={client}>
      <NewTasks />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(container).toBeEmptyDOMElement();
});
