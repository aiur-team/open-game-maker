import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AdminMail } from './AdminMail';
import { adminKeys } from './api';
import type { AdminMailMessage } from './types';

vi.mock('../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'u1' }, session: { id: 's1' } } }),
}));

const message: AdminMailMessage = {
  id: 'm_1',
  to: 'maker@example.test',
  subject: 'Game invitation',
  text: 'You have been invited.\n\n<b>Plain text only.</b>',
  createdAt: '2026-12-11T17:42:00.000Z',
  openedAt: null,
};
const openedAt = '2026-12-12T17:15:00.000Z';
const alreadyOpened: AdminMailMessage = {
  ...message,
  id: 'm_2',
  subject: 'Sign-in link',
  to: 'player@example.test',
  openedAt,
};

function BrowserBack() {
  const navigate = useNavigate();
  return <button onClick={() => navigate(-1)}>Browser Back</button>;
}

function renderMail(path = '/settings/tools/mail', previous?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={previous ? [previous, path] : [path]}>
        {previous && <BrowserBack />}
        <Routes>
          <Route path="/settings/tools" element={<h1>Admin</h1>} />
          <Route path="/settings/tools/mail" element={<AdminMail />} />
          <Route path="/settings/tools/mail/:messageId" element={<AdminMail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

afterEach(() => vi.unstubAllGlobals());

describe('admin mail', () => {
  it('lists mail, filters through the API, reads a message and records it as opened', async () => {
    let row = { ...message };
    const fetchMail = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/admin/mail') return Response.json({ mail: [row, alreadyOpened] });
      if (path === '/api/v1/admin/mail?unopened=1') return Response.json({ mail: row.openedAt ? [] : [row] });
      if (path === '/api/v1/admin/mail/m_1') return Response.json({ message: row });
      if (path === '/api/v1/admin/mail/m_1/opened' && init?.method === 'POST') {
        row = { ...row, openedAt };
        return new Response(null, { status: 204 });
      }
      throw new Error('Unexpected mail request');
    });
    vi.stubGlobal('fetch', fetchMail);
    renderMail();

    const invitation = await screen.findByRole('button', { name: /Game invitation/ });
    expect(invitation).toHaveTextContent(message.to);
    expect(invitation.querySelector('time')).toHaveAttribute('datetime', message.createdAt);
    expect(within(invitation).getByRole('img', { name: 'Unopened' })).toBeVisible();
    expect(
      within(screen.getByRole('button', { name: /Sign-in link/ })).getByRole('img', { name: 'Opened' }),
    ).toBeVisible();
    expect(screen.getByRole('group', { name: 'Outbox' })).toHaveClass('ogm-menu-list');

    fireEvent.click(await screen.findByRole('button', { name: 'Unopened 1' }));
    expect(screen.queryByRole('button', { name: /Sign-in link/ })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Game invitation/ }));
    expect(await screen.findByRole('heading', { name: 'Game invitation' })).toBeVisible();
    expect(screen.getByText(/<b>Plain text only\.<\/b>/)).toBeVisible();
    expect(screen.getByText('Not yet')).toBeVisible();
    expect(fetchMail).not.toHaveBeenCalledWith('/api/v1/admin/mail/m_1/opened', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('button', { name: 'Unopened 1' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(await screen.findByRole('button', { name: /Game invitation/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark opened' }));

    expect(await screen.findByText('No unopened mail.')).toBeVisible();
    expect(fetchMail).toHaveBeenCalledWith(
      '/api/v1/admin/mail?unopened=1',
      expect.objectContaining({ cache: 'no-store' }),
    );
    expect(fetchMail).toHaveBeenCalledWith(
      '/api/v1/admin/mail/m_1/opened',
      expect.objectContaining({ method: 'POST' }),
    );
    for (const path of [
      '/api/v1/admin/mail',
      '/api/v1/admin/mail?unopened=1',
      '/api/v1/admin/mail/m_1',
      '/api/v1/admin/mail/m_1/opened',
    ]) {
      const request = fetchMail.mock.calls.find(([url]) => url === path)?.[1];
      expect(new Headers(request?.headers).get('x-ogm-expected-user-id')).toBe('u1');
    }

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    const opened = await screen.findByRole('button', { name: /Game invitation/ });
    expect(await within(opened).findByRole('img', { name: 'Opened' })).toBeVisible();
    fireEvent.click(opened);
    await screen.findByRole('heading', { name: 'Game invitation' });
    expect(screen.getByText('Opened').nextElementSibling?.querySelector('time')).toHaveAttribute('datetime', openedAt);
    expect(screen.queryByRole('button', { name: 'Mark opened' })).not.toBeInTheDocument();
  }, 20_000);

  it('keeps a message visible and allows another attempt when the mark request fails', async () => {
    const fetchMail = vi.fn(async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return Response.json({ error: 'unavailable' }, { status: 503 });
      if (path === '/api/v1/admin/mail/m_1') return Response.json({ message });
      return Response.json({ mail: [message] });
    });
    vi.stubGlobal('fetch', fetchMail);
    renderMail('/settings/tools/mail/m_1');

    fireEvent.click(await screen.findByRole('button', { name: 'Mark opened' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not mark this message opened.');
    expect(screen.getByRole('heading', { name: 'Game invitation' })).toBeVisible();
    expect(screen.getByText('Not yet')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Mark opened' })).toBeEnabled();
  });

  it.each(['read', 'mark opened'])('discards cached outbox rows after a %s denial', async (action) => {
    let readable = true;
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        readable = false;
        return Response.json({ error: 'mail_not_found' }, { status: 404 });
      }
      if (path === '/api/v1/admin/mail/m_1') {
        return readable ? Response.json({ message }) : Response.json({ error: 'mail_not_found' }, { status: 404 });
      }
      return Response.json({ mail: readable ? [message, alreadyOpened] : [alreadyOpened] });
    });
    renderMail();

    const row = await screen.findByRole('button', { name: /Game invitation/ });
    if (action === 'read') readable = false;
    fireEvent.click(row);
    if (action === 'mark opened') fireEvent.click(await screen.findByRole('button', { name: 'Mark opened' }));
    await waitFor(() => expect(screen.getByText('This message is no longer available.')).toBeVisible());
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.queryByRole('button', { name: /Game invitation/ })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Sign-in link/ })).toBeVisible();
  });

  it.each([false, true])(
    'keeps the opened status when revisiting a pending mark (refresh fails: %s)',
    async (fails) => {
      let row = message;
      let saved = false;
      let finishMark!: (response: Response) => void;
      const markResponse = new Promise<Response>((resolve) => (finishMark = resolve));
      const fetchMail = vi.fn(async (path: string, init?: RequestInit) => {
        if (init?.method === 'POST') return markResponse;
        if (path === '/api/v1/admin/mail/m_1') {
          if (saved && fails) return Response.json({ error: 'unavailable' }, { status: 503 });
          return Response.json({ message: row });
        }
        return Response.json({ mail: [row] });
      });
      vi.stubGlobal('fetch', fetchMail);
      renderMail('/settings/tools/mail/m_1');

      fireEvent.click(await screen.findByRole('button', { name: 'Mark opened' }));
      await screen.findByRole('button', { name: 'Marking opened…' });
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      fireEvent.click(await screen.findByRole('button', { name: /Game invitation/ }));
      expect(await screen.findByText('Not yet')).toBeVisible();

      row = { ...row, openedAt };
      saved = true;
      finishMark(new Response(null, { status: 204 }));

      if (fails) {
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh mail.');
        expect(screen.getByText('Time unavailable')).toBeVisible();
      } else {
        await waitFor(() =>
          expect(screen.getByText('Opened').nextElementSibling?.querySelector('time')).toHaveAttribute(
            'datetime',
            openedAt,
          ),
        );
      }
      expect(screen.queryByRole('button', { name: 'Mark opened' })).not.toBeInTheDocument();
    },
  );

  it('loads the Unopened list after marking a message opened from a direct link', async () => {
    let saved = false;
    const fetchMail = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/api/v1/admin/mail/m_1') return Response.json({ message });
      if (init?.method === 'POST') {
        saved = true;
        return new Response(null, { status: 204 });
      }
      if (path === '/api/v1/admin/mail?unopened=1') {
        return Response.json({ mail: saved ? [] : [message] });
      }
      throw new Error(`Unexpected mail request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchMail);
    renderMail('/settings/tools/mail/m_1?unopened=1');

    const markOpened = await screen.findByRole('button', { name: 'Mark opened' });
    expect(fetchMail).not.toHaveBeenCalledWith('/api/v1/admin/mail?unopened=1', expect.anything());
    fireEvent.click(markOpened);

    expect(await screen.findByText('No unopened mail.')).toBeVisible();
    expect(fetchMail).toHaveBeenCalledWith('/api/v1/admin/mail?unopened=1', expect.anything());
  });

  it.each([false, true])(
    'keeps a successfully opened message out of Unopened after a failed refresh (already failed: %s)',
    async (alreadyFailed) => {
      const anotherMessage = { ...message, id: 'm_3', subject: 'Another invitation' };
      const fetchUnopened = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ mail: [message, anotherMessage] }))
        .mockResolvedValue(Response.json({ error: 'unavailable' }, { status: 503 }));
      vi.stubGlobal('fetch', (path: string, init?: RequestInit) => {
        if (init?.method === 'POST') return Promise.resolve(new Response(null, { status: 204 }));
        if (path === '/api/v1/admin/mail/m_1') return Promise.resolve(Response.json({ message }));
        if (path === '/api/v1/admin/mail?unopened=1') return fetchUnopened();
        throw new Error(`Unexpected mail request: ${path}`);
      });
      const client = renderMail('/settings/tools/mail?unopened=1');

      const row = await screen.findByRole('button', { name: /Game invitation/ });
      if (alreadyFailed) {
        act(() => void client.invalidateQueries({ queryKey: adminKeys.mail() }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh mail.');
      }
      fireEvent.click(row);
      fireEvent.click(await screen.findByRole('button', { name: 'Mark opened' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh mail.');
      expect(screen.getByRole('button', { name: /Another invitation/ })).toBeVisible();
      expect(screen.queryByRole('button', { name: /Game invitation/ })).not.toBeInTheDocument();
    },
  );

  it('shows a successfully opened message as opened in All when the refresh fails', async () => {
    const fetchAll = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ mail: [message] }))
      .mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }));
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return new Response(null, { status: 204 });
      if (path === '/api/v1/admin/mail/m_1') return Response.json({ message });
      if (path === '/api/v1/admin/mail') return fetchAll();
      if (path === '/api/v1/admin/mail?unopened=1') return Response.json({ mail: [message] });
      throw new Error(`Unexpected mail request: ${path}`);
    });
    renderMail();

    fireEvent.click(await screen.findByRole('button', { name: /Game invitation/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark opened' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh mail.');
    const row = screen.getByRole('button', { name: /Game invitation/ });
    expect(within(row).getByRole('img', { name: 'Opened' })).toBeVisible();
  });

  it('opens a message by link after it leaves the current list', async () => {
    const fetchMail = vi.fn(async (path: string) =>
      path === '/api/v1/admin/mail/m_2' ? Response.json({ message: alreadyOpened }) : Response.json({ mail: [] }),
    );
    vi.stubGlobal('fetch', fetchMail);
    renderMail('/settings/tools/mail/m_2?unopened=1');

    expect(await screen.findByRole('heading', { name: 'Sign-in link' })).toBeVisible();
    expect(fetchMail).toHaveBeenCalledWith('/api/v1/admin/mail/m_2', expect.objectContaining({ cache: 'no-store' }));
    expect(screen.queryByRole('button', { name: 'Mark opened' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText('No unopened mail.')).toBeVisible();
  });

  it.each(['Back', 'Mark opened'])(
    'returns through browser history via %s when opened from the outbox',
    async (action) => {
      let row = message;
      vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          row = { ...message, openedAt };
          return new Response(null, { status: 204 });
        }
        if (path === '/api/v1/admin/mail/m_1') return Response.json({ message: row });
        return Response.json({ mail: [row] });
      });
      renderMail('/settings/tools/mail', '/settings/tools');

      fireEvent.click(await screen.findByRole('button', { name: /Game invitation/ }));
      expect(await screen.findByRole('heading', { name: message.subject })).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: action }));
      expect(await screen.findByRole('button', { name: /Game invitation/ })).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: 'Browser Back' }));
      expect(screen.getByRole('heading', { name: 'Admin' })).toBeVisible();
    },
  );

  it.each(['/settings/tools/mail', '/settings/tools/mail?unopened=1'])(
    'keeps browser history unchanged when reselecting the active filter on %s',
    async (path) => {
      vi.stubGlobal('fetch', async () => Response.json({ mail: [] }));
      renderMail(path, '/settings/tools');
      await screen.findByText(/^No (unopened )?mail\.$/u);

      fireEvent.click(screen.getByRole('button', { pressed: true }));
      fireEvent.click(screen.getByRole('button', { name: 'Browser Back' }));

      expect(screen.getByRole('heading', { name: 'Admin' })).toBeVisible();
    },
  );

  it('keeps the focused mail row in place while refreshing the list', async () => {
    let finishRefresh!: (response: Response) => void;
    const refresh = new Promise<Response>((resolve) => (finishRefresh = resolve));
    const fetchAll = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ mail: [message] }))
      .mockReturnValue(refresh);
    vi.stubGlobal('fetch', (path: string) =>
      path === '/api/v1/admin/mail' ? fetchAll() : Promise.resolve(Response.json({ mail: [message] })),
    );
    const client = renderMail();
    const row = await screen.findByRole('button', { name: /Game invitation/ });
    row.focus();

    try {
      act(() => void client.invalidateQueries({ queryKey: adminKeys.mail() }));
      await waitFor(() => expect(fetchAll).toHaveBeenCalledTimes(2));
      expect(row).toBeVisible();
      expect(row).toHaveFocus();
      expect(screen.queryByText('Loading mail…')).not.toBeInTheDocument();
    } finally {
      finishRefresh(Response.json({ mail: [message] }));
    }
  });

  it('keeps the focused mail row visible if refresh fails and lets the reader retry', async () => {
    const fetchAll = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ mail: [message] }))
      .mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ mail: [message, alreadyOpened] }));
    vi.stubGlobal('fetch', (path: string) =>
      path === '/api/v1/admin/mail' ? fetchAll() : Promise.resolve(Response.json({ mail: [message] })),
    );
    const client = renderMail();
    const row = await screen.findByRole('button', { name: /Game invitation/ });
    row.focus();

    act(() => void client.invalidateQueries({ queryKey: adminKeys.mail() }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh mail.');
    expect(row).toBeVisible();
    expect(row).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Sign-in link/ })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    {
      path: '/settings/tools/mail',
      queryKey: adminKeys.mail(),
      data: { mail: [message] },
      status: 403,
      notice: 'Not allowed',
    },
    {
      path: '/settings/tools/mail/m_1',
      queryKey: adminKeys.mailMessage(message.id, 'u1', 's1'),
      data: { message },
      status: 404,
      notice: 'This message is no longer available.',
    },
  ])('hides cached mail when refresh returns $status', async ({ path, queryKey, data, status, notice }) => {
    const fetchCurrent = vi
      .fn()
      .mockResolvedValueOnce(Response.json(data))
      .mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ error: 'no_access' }, { status }))
      .mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }));
    vi.stubGlobal('fetch', (url: string) =>
      url === path.replace('/settings/tools', '/api/v1/admin')
        ? fetchCurrent()
        : Promise.resolve(Response.json({ mail: [] })),
    );
    const client = renderMail(path);
    expect(await screen.findByText(message.subject)).toBeVisible();

    act(() => void client.invalidateQueries({ queryKey }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not refresh mail.');
    expect(screen.getByText(message.subject)).toBeVisible();

    act(() => void client.invalidateQueries({ queryKey }));

    expect(await screen.findByText(notice)).toBeVisible();
    expect(screen.queryByText(message.subject)).not.toBeInTheDocument();

    act(() => void client.invalidateQueries({ queryKey }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load mail.');
    expect(screen.queryByText(message.subject)).not.toBeInTheDocument();
    expect(screen.queryByText(message.text)).not.toBeInTheDocument();
  });

  it.each([false, true])('clears both filters after mail access is denied (unopened: %s)', async (unopened) => {
    const deniedUrl = unopened ? '/api/v1/admin/mail?unopened=1' : '/api/v1/admin/mail';
    const otherUrl = unopened ? '/api/v1/admin/mail' : '/api/v1/admin/mail?unopened=1';
    let accessDenied = false;
    let restored = false;
    vi.stubGlobal('fetch', async (url: string) => {
      if (!accessDenied) return Response.json({ mail: [message] });
      if (url === deniedUrl) return Response.json({ error: 'unauthenticated' }, { status: 401 });
      if (url === otherUrl && restored) return Response.json({ mail: [message] });
      return Response.json({ error: 'unavailable' }, { status: 503 });
    });
    const client = renderMail();
    expect(await screen.findByRole('button', { name: /Game invitation/ })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Unopened 1' })).toBeVisible();

    accessDenied = true;
    const queryKey = adminKeys.mailList(unopened, 'u1', 's1');
    await act(async () => void (await client.invalidateQueries({ queryKey, exact: true })));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Game invitation/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Unopened' })).toBeVisible();
    });

    if (!unopened) fireEvent.click(screen.getByRole('button', { name: 'Unopened' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load mail.');
    expect(screen.queryByRole('button', { name: /Game invitation/ })).not.toBeInTheDocument();

    restored = true;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Game invitation/ })).toBeVisible();
  });

  it('hides mail and clears both filters when a refresh detects a different signed-in account', async () => {
    let accountChanged = false;
    vi.stubGlobal('fetch', async (path: string) => {
      if (!accountChanged) return Response.json({ mail: [message] });
      if (path === '/api/v1/admin/mail') return Response.json({ error: 'admin_account_changed' }, { status: 409 });
      return Response.json({ error: 'unavailable' }, { status: 503 });
    });
    const client = renderMail();
    expect(await screen.findByRole('button', { name: /Game invitation/ })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Unopened 1' })).toBeVisible();

    accountChanged = true;
    const allKey = adminKeys.mailList(false, 'u1', 's1');
    act(() => void client.invalidateQueries({ queryKey: allKey, exact: true }));

    expect(await screen.findByText('Your account changed. Reload this page to continue.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Game invitation/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unopened' })).toBeVisible();
    expect(client.getQueryData(allKey)).toBeUndefined();
    expect(client.getQueryData(adminKeys.mailList(true, 'u1', 's1'))).toBeUndefined();
  });

  it('discards a pending outbox response that started before access was denied', async () => {
    let finishRead!: (response: Response) => void;
    const firstRead = new Promise<Response>((resolve) => (finishRead = resolve));
    const fetchAll = vi
      .fn()
      .mockReturnValueOnce(firstRead)
      .mockResolvedValue(Response.json({ error: 'unavailable' }, { status: 503 }));
    vi.stubGlobal('fetch', (url: string) =>
      url === '/api/v1/admin/mail'
        ? fetchAll()
        : Promise.resolve(Response.json({ error: 'unauthenticated' }, { status: 401 })),
    );
    const client = renderMail();
    await waitFor(() => expect(client.getQueryState(adminKeys.mailList(true, 'u1', 's1'))?.status).toBe('error'));

    await act(async () => finishRead(Response.json({ mail: [message] })));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load mail.');
    expect(screen.queryByRole('button', { name: /Game invitation/ })).not.toBeInTheDocument();
    expect(fetchAll).toHaveBeenCalledTimes(2);
  });

  it('explains that mail is waiting for a connection and loads on reconnect', async () => {
    const fetchMail = vi.fn(async () => Response.json({ mail: [message] }));
    vi.stubGlobal('fetch', fetchMail);
    onlineManager.setOnline(false);

    try {
      renderMail();
      expect(await screen.findByText('Waiting for a connection to load mail…')).toBeVisible();
      expect(fetchMail).not.toHaveBeenCalled();

      act(() => onlineManager.setOnline(true));
      expect(await screen.findByRole('button', { name: /Game invitation/ })).toBeVisible();
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });
});
