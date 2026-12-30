import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { queryClient } from '../../../app/query';
import { ago, costRows, historyText, readingText, stoppedText, totalNote, type ProviderCost } from './costs';
import { ProviderCosts } from './ProviderCosts';
import { useAdminCosts } from './useCosts';

const provider = (
  id: ProviderCost['id'],
  spentUsd: number | null,
  limitUsd: number | null,
  more = {},
): ProviderCost => ({
  id,
  spentUsd,
  forecastUsd: spentUsd,
  limitUsd,
  resetsAt: '2027-01-01T12:00:00Z',
  basis: limitUsd === null ? 'fixed' : 'reported',
  readAt: null,
  failedAt: null,
  billUrl: `https://example.com/${id}`,
  autoStop: false,
  stopped: null,
  history: [],
  ...more,
});
const total = {
  spentUsd: 460,
  forecastUsd: 500,
  limitUsd: 700,
  resetsAt: '2027-01-01T12:00:00Z',
  autoStop: false,
  stopped: null as { at: string; by: string } | null,
  history: [],
  estimatedUsd: 25.5,
};
const costs = (providers: ProviderCost[], stopped: typeof total.stopped = null) => ({
  total: { ...total, stopped },
  providers,
});
const byYou = { at: '2026-12-01T10:00:00Z', by: 'you' };

function Page() {
  const { data, isError } = useAdminCosts();
  if (isError) return <p>failed</p>;
  if (data === undefined) return <p>loading</p>;
  return data ? <ProviderCosts costs={data}>allowances</ProviderCosts> : <p>no costs</p>;
}

/** An API with these costs; it records every change and `refuse` makes it answer one with an error. */
function renderPage(data: unknown, { status = 200, refuse = false } = {}) {
  const sent: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method && init.method !== 'GET') {
        sent.push(`${init.method} ${url.replace('/api/v1/admin/costs/', '')} ${String(init.body)}`);
        return refuse ? Response.json({ error: 'internal' }, { status: 500 }) : Response.json({ ok: true });
      }
      return Response.json(data, { status });
    }),
  );
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
  return sent;
}

beforeEach(() => queryClient.setDefaultOptions({ queries: { retry: false } }));
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

it('puts what needs a look first and says why', () => {
  const rows = costRows(
    costs([
      provider('agents', 400, null),
      provider('openrouter', 10, 60),
      provider('railway', null, 30, { failedAt: '2026-12-01T10:00:00Z' }),
      provider('cloudflare', 6, 20, { failedAt: '2026-12-01T10:00:00Z' }),
      provider('elevenlabs', 34.6, 40),
      provider('netlify', 27.4, 25),
      provider('actions', 3, 15, { stopped: byYou }),
    ]),
  );
  expect(rows.map((row) => [row.provider.id, row.flag?.word, row.flag?.detail])).toEqual([
    ['netlify', 'Over limit', '$2.40 over'],
    ['actions', 'Stopped', 'Checks paused'],
    ['elevenlabs', 'Near limit', '87% used'],
    ['railway', 'No reading', 'Not in the total'],
    ['cloudflare', 'Old reading', 'Last try failed'],
    ['agents', undefined, undefined],
    ['openrouter', undefined, undefined],
  ]);
});

it('keeps the order and stops every row when all is stopped', () => {
  const rows = costRows(costs([provider('agents', 400, null), provider('netlify', 27, 25)], byYou));
  expect(rows.map((row) => [row.provider.id, row.flag?.word, row.over])).toEqual([
    ['agents', 'Stopped', false],
    ['netlify', 'Deploys stopped', false],
  ]);
});

it('says when a figure was read, and never shows a failed reading as a figure', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  expect(ago('2026-12-03T11:38:00Z', now)).toBe('22 min ago');
  expect(ago('2026-12-03T09:00:00Z', now)).toBe('3 h ago');
  expect(ago('2026-12-01T12:00:00Z', now)).toBe('2 days ago');
  const failed = provider('railway', null, 30, { failedAt: '2026-12-03T11:35:00Z' });
  expect(readingText(failed, now)).toBe('Tried 25 min ago');
  expect(readingText(provider('railway', 1, 30, { basis: 'estimated', readAt: '2026-12-03T11:55:00Z' }), now)).toBe(
    'Estimated 5 min ago',
  );
  expect(readingText(provider('agents', 400, null), now)).toBe('Fixed price');
  expect(totalNote(costs([failed]))).toBe('$25.50 is estimated · Railway not counted');
  expect(stoppedText({ at: '2026-12-03T10:00:00Z', by: 'limit' }, now)).toMatch(/^Stopped by itself, today /);
  expect(historyText({ kind: 'stopped', at: '2026-12-01T12:00:00Z', by: 'limit' }).what).toBe('Stopped at the limit');
});

it('asks before it stops a provider, and stops only that one', async () => {
  const sent = renderPage(costs([provider('netlify', 27.4, 25), provider('openrouter', 10, 60)]));
  fireEvent.click(await screen.findByRole('button', { name: 'Stop deploys' }));
  const dialog = screen.getByRole('alertdialog', { name: 'Stop Netlify?' });
  expect(within(dialog).getByText('Published games')).toBeVisible();
  expect(within(dialog).getByRole('link', { name: 'Set a limit at Netlify' })).toHaveAttribute(
    'href',
    'https://example.com/netlify',
  );
  expect(sent).toEqual([]);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Stop deploys' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(sent).toEqual(['POST netlify/stop {}']);
});

it('changes a limit, and sends nothing when nothing changed or the amount is not one', async () => {
  const sent = renderPage(costs([provider('openrouter', 10, 60)]));
  const row = await screen.findByRole('button', { name: /OpenRouter/ });
  fireEvent.click(row);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual([]);
  fireEvent.click(row);
  fireEvent.change(screen.getByLabelText('Limit'), { target: { value: '$0' } });
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Limit'), { target: { value: '80' } });
  expect(screen.getByText('Admins get an alert at $64 (80%)')).toBeVisible();
  fireEvent.click(screen.getByRole('switch', { name: 'Stop by itself at the limit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent).toEqual(['PATCH openrouter {"limitUsd":80,"autoStop":true}']));
});

it('turns a stopped provider back on with a new limit or with none', async () => {
  const sent = renderPage(costs([provider('netlify', 27.4, 25, { stopped: byYou, forecastUsd: 46 })]));
  const row = await screen.findByRole('button', { name: /Netlify/ });
  fireEvent.click(row);
  expect(screen.getByLabelText('New limit', { selector: 'input' })).toHaveValue('$50');
  fireEvent.click(screen.getByRole('button', { name: 'Turn back on' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(row);
  fireEvent.click(screen.getByText(/^No limit until/));
  fireEvent.click(screen.getByRole('button', { name: 'Turn back on' }));
  await waitFor(() => expect(sent).toEqual(['POST netlify/resume {"limitUsd":50}', 'POST netlify/resume {}']));
});

it('keeps the question open and says so when a stop fails', async () => {
  renderPage(costs([provider('openrouter', 10, 60)]), { refuse: true });
  fireEvent.click(await screen.findByRole('button', { name: 'Stop all' }));
  const dialog = screen.getByRole('alertdialog', { name: 'Stop all paid services?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Stop all' }));
  expect(await within(dialog).findByRole('alert')).toHaveTextContent('Change could not be saved');
});

it('shows no costs from a server that has none, but an error as an error', async () => {
  renderPage({ error: 'not_found' }, { status: 404 });
  expect(await screen.findByText('no costs')).toBeVisible();
  cleanup();
  queryClient.clear();
  renderPage({ error: 'internal' }, { status: 500 });
  expect(await screen.findByText('failed', undefined, { timeout: 15_000 })).toBeVisible();
}, 20_000);
