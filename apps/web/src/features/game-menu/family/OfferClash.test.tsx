import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { OfferClashes } from './OfferClash';

const editor = vi.hoisted(() => ({ acquireLease: vi.fn(), releaseLease: vi.fn() }));
vi.mock('../../editor/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../editor/api')>()),
  ...editor,
}));

const clash = { planId: 'm1', targetBranchId: 'main', version: 'Lighter gravity', files: ['src/main.js', 'src/a.js'] };
let offers: object[];
let answers: Record<string, () => Response>;
const fetcher = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const show = (owner = true) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <OfferClashes gameId="g1" owner={owner} />
    </QueryClientProvider>,
  );
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

beforeEach(() => {
  offers = [clash];
  answers = { '/clashing-offers': () => json({ offers }) };
  fetcher.mockReset().mockImplementation(async (input) => {
    const end = Object.keys(answers).find((path) => String(input).endsWith(path));
    return end ? answers[end]!() : json({ error: 'not_found' }, 404);
  });
  vi.stubGlobal('fetch', fetcher);
  editor.acquireLease.mockResolvedValue({ ok: true, lease: { token: 8, expiresAt: '2026-12-31T12:00:00.000Z' } });
  editor.releaseLease.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('names the files, undoes the merge, and says what stayed because somebody changed it since', async () => {
  answers['/m1/rollback'] = () => {
    offers = [];
    return json({ rev: 3, kept: ['Old crypt'] });
  };
  show();
  expect(await screen.findByRole('alert')).toHaveTextContent('src/main.js, src/a.js');
  await press('Undo the merge');
  expect(await screen.findByRole('status')).toHaveTextContent('Old crypt');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  const [, init] = fetcher.mock.calls.find(([url]) => url.endsWith('/rollback'))!;
  expect(JSON.parse(String(init!.body))).toMatchObject({ token: 8 });
  expect(editor.releaseLease).toHaveBeenCalledOnce();
});

it('says when it still clashes, and goes away once the files are in the game', async () => {
  answers['/m1/retry'] = () => json({ id: 'm1', carries: { sha: 'x', clashes: clash.files } });
  show();
  await press('Try again');
  expect(await screen.findByText('It still clashes.')).toBeVisible();
  answers['/m1/retry'] = () => {
    offers = [];
    return json({ id: 'm1', carries: { sha: 'x', onMain: 'y' } });
  };
  await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled());
  await press('Try again');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

it('says why it can’t be undone while the files are being merged', async () => {
  answers['/m1/rollback'] = () => json({ error: 'offer_waits_for_main' }, 409);
  show();
  await press('Undo the merge');
  expect(await screen.findByText(/still being added to the game’s files/u)).toBeVisible();
});

it('asks for nothing when somebody else than the owner looks', async () => {
  show(false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(fetcher).not.toHaveBeenCalled();
});
