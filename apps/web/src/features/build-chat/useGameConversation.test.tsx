import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { notifyState } from '../../lib/notify/slice';
import { buildChatJob } from './test-fixtures';
import { useGameConversation, type GameConversationTurn } from './useGameConversation';

const scope = { gameId: 'game', branchId: 'main', viewerId: 'creator' };

function turn(overrides: Partial<GameConversationTurn> = {}): GameConversationTurn {
  return {
    seq: 42,
    id: 'turn-1',
    requestId: 'message-1',
    message: 'hi',
    sentAt: '2026-12-16T12:00:00.000Z',
    reply: 'Hello.',
    repliedAt: '2026-12-16T12:00:01.000Z',
    proposal: null,
    jobId: null,
    admissionError: null,
    stopJobId: null,
    attachments: [],
    ...overrides,
  };
}

function response(data: unknown, userId = scope.viewerId): Response {
  return Response.json(data, { headers: { 'x-ogm-user-id': userId } });
}

function history(messages: GameConversationTurn[], nextAfter = 0, userId?: string): Response {
  return response({ messages, nextAfter }, userId);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

function mockPreviewUrls() {
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = () => 'blob:local-preview';
      static revokeObjectURL = revoke;
    },
  );
  return revoke;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(['reply', 'failure'] as const)('restores an in-flight turn on reload and polls for its %s', async (outcome) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const pending = turn({ reply: null, repliedAt: null });
  const answered = turn();
  const finished = outcome === 'reply';
  const fetchChat = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response({ messages: [pending], nextAfter: 42, answering: [pending.id] }))
    .mockResolvedValueOnce(response({ messages: [], nextAfter: 42, answering: [pending.id] }))
    .mockResolvedValueOnce(
      response({ messages: finished ? [answered] : [], nextAfter: finished ? 43 : 42, answering: [] }),
    )
    .mockImplementation(async () => response({ messages: [], nextAfter: finished ? 43 : 42, answering: [] }));
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await act(async () => {});
  expect(result.current.turns).toEqual([{ ...pending, delivery: 'sending' }]);

  await act(async () => vi.advanceTimersByTimeAsync(2_000));
  expect(result.current.turns).toEqual([finished ? answered : { ...pending, delivery: 'failed' }]);
  const reads = fetchChat.mock.calls.length;
  expect(String(fetchChat.mock.calls[2]?.[0])).toMatch(/after=42$/u);
  expect(fetchChat.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);

  // Once the reply arrives or fails, leave the idle conversation on the ordinary history cadence.
  await act(async () => vi.advanceTimersByTimeAsync(2_000));
  expect(fetchChat).toHaveBeenCalledTimes(reads);
});

it('polls a saved proposal only while the server is starting its work', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const pending = turn({ proposal: { kind: 'feature', complexity: 2, plan: buildChatJob().plan } });
  const fetchChat = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response({ messages: [pending], nextAfter: 42, answering: [pending.id] }))
    .mockResolvedValueOnce(response({ messages: [], nextAfter: 42, answering: [pending.id] }))
    .mockImplementation(async () => response({ messages: [], nextAfter: 42, answering: [] }));
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await act(async () => {});
  expect(result.current.turns).toEqual([{ ...pending, starting: true }]);

  await act(async () => vi.advanceTimersByTimeAsync(2_000));
  expect(result.current.turns).toEqual([pending]);
  expect(fetchChat).toHaveBeenCalledTimes(3);
  await act(async () => vi.advanceTimersByTimeAsync(2_000));
  expect(fetchChat).toHaveBeenCalledTimes(3);
});

it('retries an unconfirmed image-backed proposal with its stored request and attachment IDs', async () => {
  const image = { id: 'image-1', kind: 'image', mime: 'image/webp', name: 'shot.png', bytes: 3 } as const;
  const proposed = turn({
    proposal: { kind: 'feature', complexity: 2, plan: buildChatJob().plan },
    attachments: [{ ...image, url: 'blob:stored-preview' }],
  });
  const admitted = { ...proposed, ticket: { state: 'working', number: 12, url: null } };
  const start = deferred<Response>();
  const revoke = mockPreviewUrls();
  let uploads = 0;
  const posts: unknown[] = [];
  const fetchChat = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.includes('/uploads?')) {
      uploads += 1;
      return response(image);
    }
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return posts.length === 1 ? response(proposed) : start.promise;
    }
    return history([]);
  });
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await waitFor(() => expect(result.current.loading).toBe(false));

  await act(() => result.current.sendDraft('hi', 'message-1', [new File(['png'], image.name, { type: 'image/png' })]));
  expect(result.current.turns).toEqual([proposed]);
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:local-preview');

  let retry!: Promise<void>;
  act(() => {
    retry = result.current.send(proposed.message, proposed.requestId);
  });
  expect(result.current.turns).toEqual([{ ...proposed, starting: true }]);
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts).toEqual([
    { requestId: 'message-1', message: 'hi', attachments: [image.id] },
    { requestId: 'message-1', message: 'hi', attachments: [image.id] },
  ]);
  expect(uploads).toBe(1);

  await act(async () => {
    start.resolve(response(admitted));
    await retry;
  });
  expect(result.current.turns).toEqual([admitted]);
});

it('echoes a message immediately and retries the original bytes and request id through conversation alone', async () => {
  const firstSend = deferred<Response>();
  const original = ' hi\n';
  const pending = turn({ message: original, reply: null, repliedAt: null });
  const answered = turn({ message: original });
  const fetchChat = vi.fn<typeof fetch>();
  fetchChat
    .mockResolvedValueOnce(history([]))
    .mockReturnValueOnce(firstSend.promise)
    .mockResolvedValueOnce(history([pending], 42))
    .mockResolvedValueOnce(history([], 42))
    .mockResolvedValueOnce(history([], 42))
    .mockResolvedValueOnce(response(answered))
    .mockResolvedValue(history([], 42));
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await waitFor(() => expect(result.current.loading).toBe(false));

  let sending!: Promise<void>;
  act(() => {
    sending = result.current.send(original, 'message-1');
  });
  expect(result.current.turns).toEqual([expect.objectContaining({ message: original, delivery: 'sending' })]);
  await act(async () => {
    firstSend.resolve(Response.json({ error: 'conversation_reply_unavailable' }, { status: 502 }));
    await expect(sending).rejects.toMatchObject({ status: 502 });
  });
  await waitFor(() =>
    expect(result.current.turns).toEqual([expect.objectContaining({ id: 'turn-1', delivery: 'failed' })]),
  );
  await act(() => result.current.send(original, 'message-1'));

  expect(result.current.turns).toEqual([answered]);
  const posts = fetchChat.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(2);
  for (const [url, init] of posts) {
    expect(String(url)).toMatch(/\/api\/v1\/games\/game\/conversation\/messages\?branch=main$/u);
    expect(new Headers(init?.headers).get('x-ogm-expected-user-id')).toBe('creator');
    expect(JSON.parse(String(init?.body))).toEqual({ requestId: 'message-1', message: original });
  }
});

it('reads every history page and resumes with the last change cursor after reconnect', async () => {
  const firstPage = [turn({ seq: 1 })];
  const older = turn({ seq: 2, id: 'turn-2', requestId: 'last', reply: null, repliedAt: null });
  const answered = { ...older, reply: 'After reconnect.' };
  const fetchChat = vi.fn<typeof fetch>();
  fetchChat
    .mockResolvedValueOnce(history(firstPage, 300))
    .mockResolvedValueOnce(history([older], 360))
    .mockResolvedValueOnce(history([], 360))
    .mockResolvedValueOnce(history([answered], 400))
    .mockResolvedValueOnce(history([], 400));
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.turns).toHaveLength(2);
  expect(result.current.turns.at(-1)).toEqual({ ...older, delivery: 'failed' });
  act(() => window.dispatchEvent(new Event('online')));
  await waitFor(() => expect(fetchChat).toHaveBeenCalledTimes(5));
  expect(result.current.turns.at(-1)).toEqual(answered);
  expect(
    fetchChat.mock.calls.map(([url]) => new URL(String(url), window.location.origin).searchParams.get('after')),
  ).toEqual(['0', '300', '360', '360', '400']);
});

it('keeps the posted reply when an older history response arrives later', async () => {
  const oldHistory = deferred<Response>();
  const fetchChat = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(oldHistory.promise)
    .mockResolvedValueOnce(response(turn()))
    .mockResolvedValueOnce(history([], 42));
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));

  await act(() => result.current.send('hi', 'message-1'));
  expect(result.current.turns[0]?.reply).toBe('Hello.');
  await act(async () => {
    oldHistory.resolve(history([turn({ reply: null, repliedAt: null })], 42));
    await oldHistory.promise;
  });
  expect(result.current.turns).toEqual([turn()]);
});

it('isolates account and branch changes, and clears history when current access is revoked', async () => {
  const oldHistory = deferred<Response>();
  const newTurn = turn({ message: 'New account' });
  const fetchChat = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(oldHistory.promise)
    .mockResolvedValueOnce(history([newTurn], 42, 'other'))
    .mockImplementationOnce(async (url) =>
      String(url).includes('new+branch') ? history([], 42, 'other') : history([], 42),
    )
    .mockImplementationOnce(async (url) =>
      String(url).includes('new+branch') ? history([], 42, 'other') : history([], 42),
    )
    .mockResolvedValueOnce(Response.json({ error: 'forbidden' }, { status: 403 }));
  vi.stubGlobal('fetch', fetchChat);
  const { result, rerender } = renderHook(useGameConversation, { initialProps: scope });
  rerender({ gameId: 'game', branchId: 'new branch', viewerId: 'other' });
  expect(result.current.turns).toEqual([]);
  await act(async () => {
    oldHistory.resolve(history([turn()], 42));
    await oldHistory.promise;
  });
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.turns).toEqual([newTurn]);
  expect(new Headers(fetchChat.mock.calls[1]?.[1]?.headers).get('x-ogm-expected-user-id')).toBe('other');
  expect(String(fetchChat.mock.calls[1]?.[0])).toMatch(/\?branch=new\+branch&after=0$/u);
  await act(result.current.reload);
  expect(result.current.historyError).toBe(true);
  expect(result.current.turns).toEqual([]);
  await expect(result.current.send('Keep this draft', 'blocked-id')).rejects.toMatchObject({ status: 403 });
  expect(fetchChat).toHaveBeenCalledTimes(5);
});

it('releases a pending image preview when the conversation changes scope and finishes with the original upload ID', async () => {
  const upload = deferred<Response>();
  const image = { id: 'image-1', kind: 'image', mime: 'image/webp', name: 'shot.png', bytes: 3 } as const;
  const revoke = mockPreviewUrls();
  const fetchChat = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.includes('/uploads?')) return upload.promise;
    if (init?.method === 'POST') return response(turn({ attachments: [{ ...image, url: 'blob:stored-preview' }] }));
    return history([], 0, url.includes('branch=other') ? 'other' : scope.viewerId);
  });
  vi.stubGlobal('fetch', fetchChat);
  const { result, rerender } = renderHook(useGameConversation, { initialProps: scope });
  await waitFor(() => expect(result.current.loading).toBe(false));

  let sending!: Promise<void>;
  act(() => {
    sending = result.current.sendDraft('hi', 'message-1', [new File(['png'], image.name, { type: 'image/png' })]);
  });
  expect(result.current.turns[0]?.attachments[0]?.url).toBe('blob:local-preview');
  rerender({ ...scope, branchId: 'other', viewerId: 'other' });
  expect(result.current.turns).toEqual([]);
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:local-preview');

  await act(async () => {
    upload.resolve(response(image));
    await sending;
  });
  expect(result.current.turns).toEqual([]);
  const post = fetchChat.mock.calls.find(
    ([url, init]) => String(url).includes('/messages?') && init?.method === 'POST',
  );
  expect(String(post?.[0])).toMatch(/\?branch=main$/u);
  expect(new Headers(post?.[1]?.headers).get('x-ogm-expected-user-id')).toBe(scope.viewerId);
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    requestId: 'message-1',
    message: 'hi',
    attachments: [image.id],
  });
});

it('returns the draft if its upload outlives access revocation, even if access has since recovered', async () => {
  const upload = deferred<Response>();
  const image = { id: 'image-1', kind: 'image', mime: 'image/webp', name: 'shot.png', bytes: 3 } as const;
  const revoke = mockPreviewUrls();
  let access = true;
  const fetchChat = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('/uploads?')) return upload.promise;
    if (init?.method === 'POST') throw new Error('A removed local draft must not post');
    return access ? history([]) : Response.json({ error: 'forbidden' }, { status: 403 });
  });
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await waitFor(() => expect(result.current.loading).toBe(false));

  let sending!: Promise<void>;
  act(() => {
    sending = result.current.sendDraft('hi', 'message-1', [new File(['png'], image.name, { type: 'image/png' })]);
  });
  expect(result.current.turns[0]?.attachments[0]?.url).toBe('blob:local-preview');
  access = false;
  await act(result.current.reload);
  expect(result.current.accessDenied).toBe(true);
  expect(result.current.turns).toEqual([]);
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:local-preview');
  access = true;
  await act(result.current.reload);
  expect(result.current.accessDenied).toBe(false);

  await act(async () => {
    upload.resolve(response(image));
    await expect(sending).rejects.toMatchObject({ status: 403 });
  });
  expect(result.current.turns).toEqual([]);
  expect(
    fetchChat.mock.calls.filter(([url, init]) => String(url).includes('/messages?') && init?.method === 'POST'),
  ).toEqual([]);
});

it('retries the stored attachment IDs if a history poll recovers the turn during its re-upload', async () => {
  const retryUpload = deferred<Response>();
  const image = { id: 'image-1', kind: 'image', mime: 'image/webp', name: 'shot.png', bytes: 3 } as const;
  const stored = turn({ reply: null, repliedAt: null, attachments: [{ ...image, url: 'blob:stored-preview' }] });
  const answered = { ...stored, reply: 'Hello.', repliedAt: '2026-12-16T12:00:01.000Z' };
  const revoke = mockPreviewUrls();
  let uploads = 0;
  let recover = false;
  const posts: unknown[] = [];
  const fetchChat = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.includes('/uploads?')) return ++uploads === 1 ? response(image) : retryUpload.promise;
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)));
      return posts.length === 1
        ? Response.json({ error: 'attachment_not_found' }, { status: 422 })
        : response(answered);
    }
    if (recover) return history(url.endsWith('after=0') ? [stored] : [], stored.seq);
    return history([]);
  });
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(() => result.current.sendDraft('hi', 'message-1', [new File(['png'], image.name, { type: 'image/png' })]));
  expect(result.current.turns[0]?.delivery).toBe('failed');

  let retry!: Promise<void>;
  act(() => {
    retry = result.current.send('hi', 'message-1');
  });
  await waitFor(() => expect(uploads).toBe(2));
  recover = true;
  await act(result.current.reload);
  expect(result.current.turns[0]?.attachments).toEqual(stored.attachments);
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:local-preview');
  await act(async () => {
    retryUpload.resolve(response({ ...image, id: 'image-2' }));
    await retry;
  });
  expect(posts).toEqual([
    { requestId: 'message-1', message: 'hi', attachments: [image.id] },
    { requestId: 'message-1', message: 'hi', attachments: [image.id] },
  ]);
  expect(result.current.turns).toEqual([answered]);
});

it('asks the job stop path once for a "stop" message, and again only after a failure other than finished', async () => {
  const stop = turn({ id: 'turn-2', requestId: 'message-2', seq: 43, message: 'never mind', stopJobId: 'job-1' });
  const cancels: string[] = [];
  let cancelStatus = 503;
  const fetchChat = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.includes('/jobs/job-1/cancel') && init?.method === 'POST') {
      cancels.push(url);
      const status = cancelStatus;
      cancelStatus = 409;
      return Response.json({ error: status === 409 ? 'job_merged' : 'daemon_unavailable' }, { status });
    }
    if (url.endsWith('/jobs/job-1')) return response({ id: 'job-1', state: 'running' });
    return history([stop], 43);
  });
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await waitFor(() => expect(cancels).toHaveLength(1));
  // The daemon was down: the next read asks again; once the job reports finished, no read asks a third time.
  await act(() => result.current.reload());
  await waitFor(() => expect(cancels).toHaveLength(2));
  await act(() => result.current.reload());
  await act(() => result.current.reload());
  expect(cancels).toHaveLength(2);
  expect(notifyState().toasts.at(-1)?.text).toBe('Too late to stop: this change is merged and goes into the game.');
});

it('never cancels an old stop whose job finished or that this sign-in cannot read, so opening the chat never redirects', async () => {
  const finished = turn({ id: 'turn-2', requestId: 'message-2', seq: 43, message: 'stop', stopJobId: 'job-done' });
  const unreadable = turn({ id: 'turn-3', requestId: 'message-3', seq: 44, message: 'stop', stopJobId: 'job-old' });
  const cancels: string[] = [];
  const reads: string[] = [];
  const fetchChat = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/cancel') && init?.method === 'POST') {
      cancels.push(url);
      return Response.json({}, { status: 202 });
    }
    if (url.endsWith('/jobs/job-done')) {
      reads.push(url);
      return response({ id: 'job-done', state: 'done' });
    }
    if (url.endsWith('/jobs/job-old')) {
      reads.push(url);
      return Response.json({ error: 'fresh_sign_in_required' }, { status: 401 });
    }
    return history([finished, unreadable], 44);
  });
  vi.stubGlobal('fetch', fetchChat);
  const { result } = renderHook(() => useGameConversation(scope));
  await waitFor(() => expect(reads).toHaveLength(2));
  await act(() => result.current.reload());
  expect(reads).toHaveLength(2);
  expect(cancels).toEqual([]);
  expect(window.location.pathname).not.toBe('/signin');
});
