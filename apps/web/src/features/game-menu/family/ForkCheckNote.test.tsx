import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ForksTool } from './ForksTool';
import type { ForkCheck } from './fork-refusal';

vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u_1' }, session: { id: 's_1' } } }),
}));
vi.mock('../../../routes/admin/api', () => ({
  useAdminMe: () => ({
    attested: true,
    data: { user: { id: 'u_1' }, capability: 'creator', platformRole: 'none' },
  }),
}));

const copy = { id: 'night', title: 'Night Mode', creatorName: 'Sam', published: true };
const headers = { 'x-ogm-user-id': 'u_1', 'x-ogm-capability': 'creator', 'x-ogm-platform-role': 'none' };
let answer: () => Response;
let forks: object[];
const fetcher = vi.fn(async (url: string) => {
  if (url.endsWith('/fork-check')) return answer();
  if (url.endsWith('/forks'))
    return Response.json({ forkedFrom: null, forkReleaseId: 'r1', canOffer: false, offers: [], forks }, { headers });
  return Response.json({ game: { id: 'copy' } }, { status: 201 });
});
const says = (check: ForkCheck) => () => Response.json(check);

beforeEach(() => {
  forks = [];
  fetcher.mockClear();
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <ForksTool gameId="g1" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const button = () => screen.queryByRole('button', { name: 'Fork this game' });

it.each([
  ['a game without copies', []],
  ['a game with copies', [copy]],
])('has no button for %s that cannot be copied, and says why and which files (#5161)', async (_which, listed) => {
  forks = listed;
  answer = says({ state: 'ready', refusal: 'rights', files: ['assets/lantern.png'] });
  open();
  expect(await screen.findByText('This game uses assets that can’t be copied, so it can’t be forked.')).toBeVisible();
  expect(screen.getByRole('list', { name: 'Files in the way' })).toHaveTextContent('assets/lantern.png');
  expect(button()).toBeNull();
});

it('says that it checks, and offers the copy once the check is through', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  answer = says({ state: 'checking' });
  open();
  expect(await screen.findByText(/^Checking whether this game can be forked/)).toBeVisible();
  expect(button()).toBeDisabled();
  answer = says({ state: 'ready', refusal: null });
  await vi.advanceTimersByTimeAsync(3_100);
  await waitFor(() => expect(button()).toBeEnabled());
  expect(screen.queryByText(/^Checking whether/)).toBeNull();
  fireEvent.click(button()!);
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(/\/fork$/), expect.anything()));
});

it('takes over a new answer while the page is open', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  answer = says({ state: 'ready', refusal: null, again: true });
  open();
  await waitFor(() => expect(button()).toBeEnabled());
  answer = says({ state: 'ready', refusal: 'rights' });
  await vi.advanceTimersByTimeAsync(3_100);
  await waitFor(() => expect(button()).toBeNull());
});

it.each([
  [
    'the studio can’t make its repository',
    says({ state: 'ready', refusal: 'no_own_repository' }),
    /its own repository/,
  ],
  ['the check could not run', says({ state: 'unavailable' }), /^We couldn’t check whether/],
  ['the answer does not come', () => new Response(null, { status: 502 }), /^We couldn’t check whether/],
])('claims no copy when %s', async (_why, given, text) => {
  answer = given;
  open();
  expect(await screen.findByText(text)).toBeVisible();
  expect(button()).toBeNull();
});
