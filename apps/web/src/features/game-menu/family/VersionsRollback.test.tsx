import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Release } from '@ogm/contracts/browser';

import { VersionsRollback } from './VersionsRollback';

let count: Promise<unknown>;
const sent = vi.fn<(path: string) => void>();
vi.mock('../../../lib/api/client', async (original) => ({
  ...(await original<typeof import('../../../lib/api/client')>()),
  api: async (path: string) => (path.includes('rollback-preview') ? count : sent(path)),
}));

const release = { id: 'r1', version: '1.0.0' } as Release;
const open = ({ fromPress = true } = {}) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VersionsRollback
        release={release}
        fromPress={fromPress}
        gameId="g1"
        onTitle={() => {}}
        onBusy={() => {}}
        onDone={() => {}}
      />
    </QueryClientProvider>,
  );
const button = () => screen.getByRole('button', { name: 'Roll back' });
const counted = () => waitFor(() => expect(screen.queryByText('Checking saves…')).toBeNull());

beforeEach(() => {
  count = Promise.resolve({ affectedSaves: 0 });
  sent.mockClear();
});
afterEach(cleanup);

it('can be reached but not pressed while the saves are counted (#5034)', async () => {
  let answer!: (value: unknown) => void;
  count = new Promise((resolve) => (answer = resolve));
  open();
  expect(button()).toHaveAttribute('aria-disabled', 'true');
  expect(button()).toHaveAttribute('aria-busy', 'true');
  button().focus();
  expect(button()).toHaveFocus();
  fireEvent.click(button());
  expect(sent).not.toHaveBeenCalled();

  await act(async () => answer({ affectedSaves: 0 }));
  await counted();
  expect(button()).toHaveFocus();
  expect(button()).not.toHaveAttribute('aria-disabled');
});

it('does not speak of saves when none stop loading, and leaves a double press without effect', async () => {
  open();
  await counted();
  expect(screen.queryByText(/save/u)).toBeNull();
  // The second press of a finger or a mouse. The button doesn't look off for it.
  fireEvent.click(button(), { detail: 1 });
  expect(sent).not.toHaveBeenCalled();
  expect(button()).toBeEnabled();
  await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
  fireEvent.click(button(), { detail: 1 });
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
});

it("takes a key's or a controller's press at once", async () => {
  open();
  await counted();
  fireEvent.click(button());
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
});

it('takes the first press when the page came up on this step (#5078)', async () => {
  open({ fromPress: false });
  await counted();
  fireEvent.click(button(), { detail: 1 });
  await waitFor(() => expect(sent).toHaveBeenCalledOnce());
});
