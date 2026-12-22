import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AgentDefaultsView } from '@ogm/contracts/browser';

import { AgentDefaults } from './AgentDefaults';

const account = vi.hoisted(() => ({ capability: 'creator' }));
vi.mock('../../lib/api/capability', () => ({ useCapability: () => ({ data: account }) }));

const options: NonNullable<AgentDefaultsView['options']> = [
  { backend: 'claude', models: ['opus-5-5', 'fable', 'sonnet-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { backend: 'codex', models: ['gpt-6.1-terra', 'gpt-6.1-mini'], efforts: ['low', 'medium', 'high', 'xhigh'] },
];

let stored: AgentDefaultsView;
const fetcher = vi.fn();
beforeEach(() => {
  account.capability = 'creator';
  stored = { value: { backend: 'claude', model: 'opus-5-5', effort: 'max' }, options };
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

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentDefaults />
    </QueryClientProvider>,
  );

it("shows the creator's default against the model it maps to and saves a new one account-wide", async () => {
  open();
  expect(await screen.findByText('Claude opus-5-5 · max')).toBeVisible();
  // Claude has five efforts, so they sit in a select; its three classes fit a segmented control.
  expect(screen.getByRole('button', { name: 'fable' })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('combobox', { name: 'Effort' })).toHaveValue('max');

  fireEvent.click(screen.getByRole('button', { name: 'Codex' }));
  // The class follows the model and max, past Codex's last step, becomes xhigh.
  expect(await screen.findByText('Codex gpt-6.1-terra · xhigh')).toBeVisible();
  const put = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT');
  expect(put?.[0]).toMatch(/\/api\/v1\/energy\/agent-defaults$/);
  expect(JSON.parse(String(put?.[1]?.body))).toEqual({ backend: 'codex', model: 'gpt-6.1-terra', effort: 'xhigh' });
  expect(screen.getByRole('button', { name: 'xhigh' })).toHaveAttribute('aria-pressed', 'true');
});

it('offers no choice while aiur cannot list its models', async () => {
  stored = { value: null, options: null };
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable');
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
});

it('is not shown to a player, who files no tickets', () => {
  account.capability = 'player';
  const { container } = open();
  expect(container).toBeEmptyDOMElement();
  expect(fetcher).not.toHaveBeenCalled();
});

// With aiur switched off (#3427) nothing lists models and no ticket reads the default, so the row goes, not "Unavailable".
it('hides the row while aiur is switched off', async () => {
  stored = { value: null, options: null, source: 'off' };
  const { container } = open();
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  await waitFor(() => expect(container).toBeEmptyDOMElement());
  expect(screen.queryByRole('alert')).toBeNull();
});

// The API host can list the models itself while aiur is off (#2158); aiur's config has no say in those.
it("offers the host's own list without crediting aiur", async () => {
  open();
  expect(await screen.findByText(/aiur config lists/)).toBeVisible();
  cleanup();
  stored = { value: null, options, source: 'host' };
  open();
  expect(await screen.findByRole('button', { name: 'Codex' })).toBeEnabled();
  expect(screen.queryByText(/aiur/)).toBeNull();
});
