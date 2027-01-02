import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { queryClient } from '../../app/query';
import { BuildLimits } from './BuildLimits';

const replies = (day: number | null) => ({
  'admin/settings': {
    resetZone: 'America/New_York',
    platformCapMicroUsd: 40_000_000,
    slots: { new_game: 2, edit: 4 },
  },
  'admin/budget': { inUse: { new_game: 1, edit: 0 }, resetsAt: '2027-01-02T05:00:00.000Z' },
  'admin/gameplay': { paidApisDuringGameplay: false },
  'energy/admin': {
    limits: { day, week: null, month: 300_000_000 },
    usage: { day: 3_250_000, week: 20_000_000, month: 90_000_000 },
  },
});

let answers: Record<string, unknown>;
function open(day: number | null = null) {
  const sent: string[] = [];
  answers = replies(day);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace('/api/v1/', '');
      if (init?.method && init.method !== 'GET') sent.push(`${init.method} ${path} ${String(init.body)}`);
      return Response.json(answers[path] ?? answers['energy/admin']);
    }),
  );
  render(
    <QueryClientProvider client={queryClient}>
      <BuildLimits />
    </QueryClientProvider>,
  );
  return sent;
}
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));
const write = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } });

beforeEach(() => queryClient.setDefaultOptions({ queries: { retry: false } }));
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

it('changes how many new games are made at once, and nothing else', async () => {
  const sent = open();
  fireEvent.click(await screen.findByRole('button', { name: /^New games at once ?2$/ }));
  expect(screen.getByText('1 now')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual(['PATCH admin/settings {"slots":{"new_game":3}}']);
});

it('saves the most for a day, a week and a month, where empty is no limit but the day keeps one', async () => {
  const sent = open();
  fireEvent.click(await screen.findByRole('button', { name: /^Most in a day ?\$40$/ }));
  expect(screen.getByText('$3.25 used')).toBeVisible();
  write('In a day', '');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  write('In a day', '$50');
  write('In a month', '');
  write('In a week', '120');
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual([
    'PATCH admin/settings {"platformCapMicroUsd":50000000}',
    'PUT energy/admin/limits {"day":50000000,"week":120000000,"month":null}',
  ]);
});

it('shows the lower of two limits an earlier version let a day have, and makes them the same', async () => {
  const sent = open(25_000_000);
  fireEvent.click(await screen.findByRole('button', { name: /^Most in a day ?\$25$/ }));
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual([
    'PATCH admin/settings {"platformCapMicroUsd":25000000}',
    'PUT energy/admin/limits {"day":25000000,"week":null,"month":300000000}',
  ]);
});

it('keeps a limit that another admin changed while the sheet was open', async () => {
  const sent = open();
  fireEvent.click(await screen.findByRole('button', { name: /^Most in a day/ }));
  write('In a day', '50');
  // Saved by the other admin after this page read it.
  answers['energy/admin'] = { ...replies(null)['energy/admin'], limits: { day: null, week: 90_000_000, month: null } };
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual([
    'PATCH admin/settings {"platformCapMicroUsd":50000000}',
    'PUT energy/admin/limits {"day":50000000,"week":90000000,"month":null}',
  ]);
});

/* With no cap stored the server answers the sum of everyone's allowance, which no build is checked against. */
it('keeps a day limit when only the week changes', async () => {
  const sent = open(50_000_000);
  fireEvent.click(await screen.findByRole('button', { name: /^Most in a day/ }));
  write('In a week', '120');
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual([
    'PATCH admin/settings {"platformCapMicroUsd":40000000}',
    'PUT energy/admin/limits {"day":40000000,"week":120000000,"month":300000000}',
  ]);
});

it('lets games use paid services while they are played', async () => {
  const sent = open();
  fireEvent.click(await screen.findByRole('switch', { name: 'Paid services while playing' }));
  await waitFor(() => expect(sent).toEqual(['PATCH admin/gameplay {"paidApisDuringGameplay":true}']));
});

/* #4885: an admin who is not told may think that paid services are off while they are on. */
it('says when that could not be saved, until a save goes through', async () => {
  open();
  const answer = vi.mocked(fetch).getMockImplementation()!;
  const paid = await screen.findByRole('switch', { name: 'Paid services while playing' });
  vi.mocked(fetch).mockImplementation(async (url, init) =>
    init?.method === 'PATCH' ? Response.json({ error: 'internal' }, { status: 500 }) : answer(url, init),
  );
  fireEvent.click(paid);
  expect(await screen.findByRole('alert')).toHaveTextContent('Change could not be saved. Try again.');
  expect(paid).not.toBeChecked();
  vi.mocked(fetch).mockImplementation(answer);
  fireEvent.click(paid);
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('says when it could not be read whether games may use paid services', async () => {
  open();
  const answer = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, init) =>
    String(url).endsWith('/admin/gameplay') ? Response.json({ error: 'internal' }, { status: 500 }) : answer(url, init),
  );
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('switch')).toBeNull();
});
