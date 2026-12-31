import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentSignInDetails } from '@ogm/contracts/agents';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u1', name: 'Test owner', email: 'owner@example.test' } } }),
}));
const account = vi.hoisted(() => ({
  data: { capability: 'creator', platformRole: 'none' } as Record<string, string> | undefined,
}));
vi.mock('../../lib/api/capability', () => ({ useRealAccount: () => account }));
vi.mock('../../features/build-chat/ChatSignIn', async () => {
  const { GlassButton } = await import('../../components/glass');
  return {
    ChatSignIn: ({ viewerId, onFinish }: { viewerId: string; onFinish(confirmed: boolean): void }) => (
      <GlassButton onClick={() => onFinish(true)}>Confirm {viewerId}</GlassButton>
    ),
  };
});

import { ConnectAgentScreen } from './ConnectAgentScreen';

const signIn: AgentSignInDetails = {
  userCode: 'BCDF-GHJK',
  clientName: 'Claude Code',
  machineName: 'Test laptop',
  createdAt: '2026-12-29T12:00:00.000Z',
  expiresAt: '2026-12-29T12:10:00.000Z',
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
const done = () => new Response(null, { status: 204 });

function open(entry: string, answer: (url: string, init: RequestInit) => Response) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => answer(url, init));
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[entry]}>
        <ConnectAgentScreen />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetch;
}
const posts = (fetch: ReturnType<typeof open>) =>
  fetch.mock.calls.filter(([, init]) => init.method === 'POST').map(([url, init]) => [url, init.body]);

afterEach(() => {
  account.data = { capability: 'creator', platformRole: 'none' };
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the approval page', () => {
  it('shows the code, the agent, the computer and who it acts as, and approves', async () => {
    const fetch = open('/connect/agent?code=bcdfghjk', (_url, init) =>
      init.method === 'POST' ? done() : json(signIn),
    );
    expect(await screen.findByText('BCDF-GHJK')).toBeVisible();
    expect(screen.getByText('“Claude Code”')).toBeVisible();
    expect(screen.getByText('“Test laptop”')).toBeVisible();
    expect(screen.getByText('Test owner')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/^Approved/);
    expect(posts(fetch)).toEqual([['/api/v1/agents/sign-ins/BCDF-GHJK/approve', undefined]]);
  });

  it('says when the request started, and keeps that true while the page stays open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.parse(signIn.createdAt) + 3 * 60_000 });
    open('/connect/agent?code=BCDF-GHJK', () => json(signIn));
    const started = await screen.findByText('3 minutes ago');
    expect(started).toHaveAttribute('datetime', signIn.createdAt);
    expect(screen.getByText('Started')).toBeVisible();
    act(() => void vi.advanceTimersByTime(2 * 60_000));
    expect(started).toHaveTextContent('5 minutes ago');
  });

  it.each([
    ['player', 'none', /Play the games you can play/, /publish/],
    ['creator', 'none', /Make, change and publish games/, /Manage people/],
    ['creator', 'admin', /Manage people/, undefined],
  ])('says what the agent of a %s with role %s can do', async (capability, platformRole, can, cannot) => {
    account.data = { capability, platformRole };
    open('/connect/agent?code=BCDF-GHJK', () => json(signIn));
    const rights = await screen.findByRole('list');
    expect(rights).toHaveTextContent(can);
    if (cannot) expect(rights).not.toHaveTextContent(cannot);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('cannot be approved before it can say what the agent may do', async () => {
    account.data = undefined;
    open('/connect/agent?code=BCDF-GHJK', () => json(signIn));
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('refuses for somebody who did not start it', async () => {
    const fetch = open('/connect/agent?code=BCDF-GHJK', (_url, init) =>
      init.method === 'POST' ? done() : json(signIn),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'I didn’t start this' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/^Refused/);
    expect(posts(fetch).map(([url]) => url)).toEqual(['/api/v1/agents/sign-ins/BCDF-GHJK/refuse']);
  });

  it('asks an old sign-in to confirm who it is, then approves', async () => {
    let fresh = false;
    const fetch = open('/connect/agent?code=BCDF-GHJK', (_url, init) =>
      init.method !== 'POST' ? json(signIn) : fresh ? done() : json({ error: 'fresh_sign_in_required' }, 401),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    const confirm = await screen.findByRole('button', { name: 'Confirm u1' });
    expect(screen.queryByRole('alert')).toBeNull();
    fresh = true;
    fireEvent.click(confirm);
    expect(await screen.findByRole('status')).toHaveTextContent(/^Approved/);
    expect(posts(fetch)).toHaveLength(2);
  });

  it.each([
    [404, 'agent_sign_in_not_found', /does not work/],
    [404, 'agent_sign_in_off', /cannot sign in to this Open Game Maker/],
    [429, 'rate_limited', /Too many wrong codes/],
    [503, 'unavailable', /could not look up/],
  ])('says what is wrong on %i %s, and offers nothing to approve', async (status, error, text) => {
    const fetch = open('/connect/agent?code=BCDF-GHJK', () => json({ error }, status));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('takes a typed code, and sends none that cannot be one', async () => {
    const fetch = open('/connect/agent', () => json(signIn));
    const input = screen.getByRole('textbox', { name: 'Code' });
    fireEvent.change(input, { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('eight letters');
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'bcdf ghjk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(fetch.mock.calls[0]![0]).toBe('/api/v1/agents/sign-ins/BCDF-GHJK'));
  });

  it('shows nothing to press inside another page', () => {
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window);
    const fetch = open('/connect/agent?code=BCDF-GHJK', () => json(signIn));
    expect(screen.getByRole('alert')).toHaveTextContent('window of its own');
    expect(fetch).not.toHaveBeenCalled();
  });
});
