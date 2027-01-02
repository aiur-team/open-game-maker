import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  'energy/admin': { limits: { day, week: null, month: 300_000_000 } },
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
  write('In a day', '');
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  write('In a day', '$50');
  write('In a month', '');
  write('In a week', '120');
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual([
    'PATCH admin/settings {"platformCapMicroUsd":50000000}',
    'PUT energy/admin/limits {"day":null,"week":120000000,"month":null}',
  ]);
});

it('shows the lower of two limits an earlier version let a day have, and leaves one', async () => {
  const sent = open(25_000_000);
  fireEvent.click(await screen.findByRole('button', { name: /^Most in a day ?\$25$/ }));
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual([
    'PATCH admin/settings {"platformCapMicroUsd":25000000}',
    'PUT energy/admin/limits {"day":null,"week":null,"month":300000000}',
  ]);
});

it('keeps a limit that another admin changed while the sheet was open', async () => {
  const sent = open();
  fireEvent.click(await screen.findByRole('button', { name: /^Most in a day/ }));
  write('In a day', '50');
  answers['energy/admin'] = { limits: { day: null, week: 90_000_000, month: 300_000_000 } };
  await act(() => queryClient.invalidateQueries());
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'In a week' })).toHaveValue('$90'));
  expect(screen.getByRole('textbox', { name: 'In a day' })).toHaveValue('50');
  save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toEqual(['PATCH admin/settings {"platformCapMicroUsd":50000000}']);
});

it('lets games use paid services while they are played', async () => {
  const sent = open();
  fireEvent.click(await screen.findByRole('switch', { name: 'Paid services while playing' }));
  await waitFor(() => expect(sent).toEqual(['PATCH admin/gameplay {"paidApisDuringGameplay":true}']));
});
