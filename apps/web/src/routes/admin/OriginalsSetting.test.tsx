import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { queryClient } from '../../app/query';
import { OriginalsSetting } from './OriginalsSetting';

const LABEL = 'Let every maker and their agents download all original asset files';

/** An API that keeps the setting; `refuse` makes it answer a change with an error. */
function renderSetting(originals: 'licence' | 'members', refuse = false) {
  const sent: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== '/api/v1/admin/assets') throw new Error(`Unexpected API request: ${url}`);
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { originals: typeof originals };
        sent.push(body);
        if (refuse) return Response.json({ error: 'internal' }, { status: 500 });
        originals = body.originals;
      }
      return Response.json({ originals });
    }),
  );
  render(
    <QueryClientProvider client={queryClient}>
      <OriginalsSetting />
    </QueryClientProvider>,
  );
  return sent;
}

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

it('shows licence as off, and turns members on and off', async () => {
  const sent = renderSetting('licence');
  const box = await screen.findByRole('checkbox', { name: LABEL }, { timeout: 20_000 });
  expect(box).not.toBeChecked();
  fireEvent.click(box);
  await waitFor(() => expect(box).toBeChecked());
  await waitFor(() => expect(box).toBeEnabled());
  fireEvent.click(box);
  await waitFor(() => expect(box).not.toBeChecked());
  expect(sent).toEqual([{ originals: 'members' }, { originals: 'licence' }]);
}, 30_000);

it('keeps the stored value and says so when a change fails', async () => {
  renderSetting('members', true);
  const box = await screen.findByRole('checkbox', { name: LABEL });
  fireEvent.click(box);
  expect(await screen.findByRole('alert')).toHaveTextContent('Change could not be saved');
  expect(box).toBeChecked();
});
