import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { StrictMode, useState } from 'react';
import type { MemberJob } from '@ogm/contracts';

import { readSavedRequest, saveRefusedRequest } from '../energy/saved-request';
import { editorAssetDraftKey, readChatAssets, resetChatAssetDrafts, stageChatAssets } from './asset-draft';
import { buildChatJob } from './test-fixtures';
import { Chat } from './Chat';

const admit = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
const subscribe = vi.hoisted(() => vi.fn<typeof import('./stream').subscribeChat>(() => () => {}));
vi.mock('../scope-chat/admit', async (original) => ({
  ...(await original<typeof import('../scope-chat/admit')>()),
  admitJob: admit,
}));
vi.mock('./attachments', async (original) => ({
  ...(await original<typeof import('./attachments')>()),
  uploadChatAttachment: upload,
}));
vi.mock('./stream', async (original) => ({
  ...(await original<typeof import('./stream')>()),
  subscribeChat: subscribe,
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetChatAssetDrafts();
  admit.mockReset();
  upload.mockReset();
  subscribe.mockReset();
  subscribe.mockReturnValue(() => {});
  vi.unstubAllGlobals();
});

const openingRequest = {
  text: 'Review and integrate the upstream update after obtaining rights approval.',
  summary: 'Integrate upstream update 1111111 → 2222222',
  expectedUserId: 'creator',
};
const openingDraft = {
  gameId: 'g_1',
  branchId: 'main',
  title: 'Imported',
  scopeKey: 'upstream-123',
  idempotencyKey: 'edit:external-update:example',
};

/** Admission files a task, whose own thread then loads beside the chat. */
const answerTask: typeof fetch = async (url) =>
  Response.json(String(url).endsWith('/conversation') ? { messages: [] } : {}, {
    headers: { 'x-ogm-user-id': 'creator' },
  });

it('sends an integration opening in the background and shows the agent reply in the existing chat', async () => {
  admit.mockResolvedValue({ kind: 'accepted', jobId: 'j_1' });
  const fetcher = vi.fn<typeof fetch>(answerTask);
  vi.stubGlobal('fetch', fetcher);
  subscribe.mockImplementation((jobId, _, receive) => {
    const message = { job_id: jobId, at: '2026-12-20T12:00:00Z', kind: 'text' };
    receive({ ...message, id: 'm_1', actor: 'creator', text: openingRequest.summary }, 1, false);
    receive({ ...message, id: 'm_2', actor: 'agent', text: 'I will review the upstream changes.' }, 2, true);
    return () => {};
  });
  function Harness() {
    const [job, setJob] = useState<MemberJob>();
    return (
      <Chat
        job={job}
        openingRequest={job ? undefined : openingRequest}
        draft={openingDraft}
        onBack={() => {}}
        onAdmitted={(id) => setJob(buildChatJob({ id, gameId: openingDraft.gameId }))}
      />
    );
  }
  render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Harness />
        </MemoryRouter>
      </QueryClientProvider>
    </StrictMode>,
  );
  expect(await screen.findByText('I will review the upstream changes.')).toBeVisible();
  expect(screen.getAllByText(openingRequest.summary)).toHaveLength(1);
  expect(screen.queryByText(openingRequest.text)).toBeNull();
  expect(admit).toHaveBeenCalledOnce();
  const [request, send] = admit.mock.calls[0]!;
  expect(request).toMatchObject({
    idempotencyKey: openingDraft.idempotencyKey,
    plan: {
      title: openingRequest.summary,
      summary: openingRequest.summary,
      scope: { included: [openingRequest.text] },
      tickets: [{ acceptanceCriteria: [openingRequest.text] }],
    },
  });
  await send('/jobs', { method: 'POST', json: request });
  const posts = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(new Headers(posts[0]![1]?.headers).get('x-ogm-expected-user-id')).toBe('creator');
  expect(posts[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  expect((document.querySelector('aiur-composer') as ComposerElement).value).toBe('');
});

it('keeps the original integration key for an explicit retry after a lost response', async () => {
  admit.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ kind: 'accepted', jobId: 'j_1' });
  const onAdmitted = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat draft={openingDraft} openingRequest={openingRequest} onBack={() => {}} onAdmitted={onAdmitted} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('The build could not be started. Try again.')).toBeVisible();
  expect(admit).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(onAdmitted).toHaveBeenCalledWith('j_1', openingDraft));
  expect(admit.mock.calls.map(([request]) => request.idempotencyKey)).toEqual([
    openingDraft.idempotencyKey,
    openingDraft.idempotencyKey,
  ]);
  expect(admit.mock.calls[1]![0]).toEqual(admit.mock.calls[0]![0]);
  expect((document.querySelector('aiur-composer') as ComposerElement).value).toBe('');
});

it('preserves a limit-refused opening and lets the creator retry it after closing the sheet', async () => {
  const resetsAt = '2999-01-01T00:00:00.000Z';
  const limitScope = 'edit-g_1-main-upstream-123';
  admit
    .mockResolvedValueOnce({
      kind: 'refused',
      error: 'energy_limit_reached',
      reason: 'weekly_user',
      window: 'week',
      remainingUnits: 0,
      resetsAt,
      offers: ['ask_admin'],
    })
    .mockResolvedValueOnce({ kind: 'accepted', jobId: 'j_1' });
  const onAdmitted = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat draft={openingDraft} openingRequest={openingRequest} onBack={() => {}} onAdmitted={onAdmitted} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const sheet = await screen.findByRole('dialog', { name: 'Out of Minerals' });
  expect(sheet).toHaveTextContent(`“${openingRequest.summary}” is saved`);
  expect(readSavedRequest(limitScope)).toEqual({ text: openingRequest.text, resetsAt });
  fireEvent.keyDown(sheet, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Out of Minerals' })).toBeNull();
  expect(admit).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(onAdmitted).toHaveBeenCalledWith('j_1', openingDraft));
  expect(readSavedRequest(limitScope)).toBeUndefined();
  expect(admit.mock.calls[1]![0]).toEqual(admit.mock.calls[0]![0]);
});

it('queues an allowance-refused opening with its original instruction and idempotency key', async () => {
  admit
    .mockResolvedValueOnce({
      kind: 'refused',
      error: 'allowance_exceeded',
      remainingUnits: 0,
      resetsAt: '2999-01-01T00:00:00.000Z',
      offers: ['queue'],
    })
    .mockResolvedValueOnce({ kind: 'accepted', jobId: 'j_queued' });
  const onAdmitted = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat draft={openingDraft} openingRequest={openingRequest} onBack={() => {}} onAdmitted={onAdmitted} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Queue for the reset' }));
  await waitFor(() => expect(onAdmitted).toHaveBeenCalledWith('j_queued', openingDraft));
  expect(admit.mock.calls[1]![0]).toEqual({ ...admit.mock.calls[0]![0], start: 'at_reset' });
});

it('uses the supplied admission key and isolates editor and integration assets', async () => {
  const editorKey = editorAssetDraftKey('g_1', 'main');
  const integrationKey = JSON.stringify(['edit', 'g_1', 'main', 'upstream-123']);
  const editorAsset = { id: 'editor-asset', name: 'Editor asset' };
  const integrationAsset = { id: 'integration-asset', name: 'Integration asset' };
  stageChatAssets(editorKey, [editorAsset]);
  stageChatAssets(integrationKey, [integrationAsset]);
  admit.mockResolvedValue({ kind: 'accepted', jobId: 'j_1' });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat
          draft={{
            gameId: 'g_1',
            branchId: 'main',
            title: 'Imported',
            initialDraft: 'Integrate',
            scopeKey: 'upstream-123',
            idempotencyKey: 'edit:external-update:example',
          }}
          onBack={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const composer = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  expect(screen.queryByRole('button', { name: 'Remove Editor asset' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Remove Integration asset' })).toBeVisible();
  await act(async () => {
    await composer.send();
  });
  expect(admit.mock.calls[0]![0]).toMatchObject({ idempotencyKey: 'edit:external-update:example' });
  expect(JSON.stringify(admit.mock.calls[0]![0].plan)).toContain('integration-asset');
  expect(JSON.stringify(admit.mock.calls[0]![0].plan)).not.toContain('editor-asset');
  expect(readChatAssets(editorKey)).toEqual([expect.objectContaining(editorAsset)]);
  expect(readChatAssets(integrationKey)).toEqual([]);
});

it('does not prefill or permit sending in a completed integration conversation', async () => {
  const job = buildChatJob({ id: 'j_1', gameId: 'g_1', state: 'done' });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat
          job={job}
          jobId={job.id}
          openingRequest={openingRequest}
          draft={{
            gameId: 'g_1',
            branchId: 'main',
            title: 'Imported',
            initialDraft: 'Integrate',
            scopeKey: 'upstream-123',
          }}
          onBack={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const composer = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  expect(composer.value).toBe('');
  composer.value = 'Another request';
  await act(async () => {
    expect(await composer.send()).toBe(false);
  });
  expect(admit).not.toHaveBeenCalled();
});

it('keeps a failed attachment retry after admission without sending the opening twice', async () => {
  admit.mockResolvedValue({ kind: 'accepted', jobId: 'j_1' });
  upload
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ id: 'a1', name: 'note.txt', kind: 'text', mime: 'text/plain', bytes: 1 });
  const fetcher = vi.fn<typeof fetch>(answerTask);
  vi.stubGlobal('fetch', fetcher);
  function Harness() {
    const [job, setJob] = useState<MemberJob>();
    return (
      <Chat
        job={job}
        jobId={job?.id}
        draft={{
          gameId: 'g_1',
          branchId: 'main',
          title: 'Imported',
          initialDraft: 'Integrate',
          scopeKey: 'upstream-123',
          idempotencyKey: 'edit:external-update:example',
        }}
        onBack={() => {}}
        onAdmitted={() => setJob(buildChatJob({ id: 'j_1', gameId: 'g_1' }))}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Harness />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const composer = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  const file = new File(['x'], 'note.txt', { type: 'text/plain' });
  const attachment = { name: file.name, file };
  await act(async () => {
    await expect(composer.onSend!('Integrate', [attachment])).rejects.toThrow('offline');
  });
  expect(document.querySelector('aiur-composer')).toBe(composer);
  await act(async () => {
    await composer.onSend!('Integrate', [attachment]);
  });
  expect(admit).toHaveBeenCalledOnce();
  const post = fetcher.mock.calls.find(([url]) => String(url).endsWith('/jobs/j_1/chat'));
  expect(post).toBeDefined();
  expect(JSON.parse(String(post![1]?.body))).toEqual({ attachments: ['a1'] });
});

it('keeps an upstream integration draft separate from another saved game edit', async () => {
  saveRefusedRequest('edit-g_1-main', { text: 'An earlier request', resetsAt: '2000-01-01T00:00:00.000Z' });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat
          draft={{
            gameId: 'g_1',
            branchId: 'main',
            title: 'Imported',
            initialDraft: 'Review the upstream update',
            scopeKey: 'upstream-123',
          }}
          onBack={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() =>
    expect((document.querySelector('aiur-composer') as ComposerElement | null)?.value).toBe(
      'Review the upstream update',
    ),
  );
});

it('reports the send attempt even when the admission fails', async () => {
  admit.mockRejectedValue(new Error('offline'));
  const onAttempt = vi.fn();
  const onAdmitted = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat
          draft={{ gameId: 'g_1', branchId: 'main', title: 'Blobs', initialDraft: 'Add a door' }}
          onBack={() => {}}
          onAttempt={onAttempt}
          onAdmitted={onAdmitted}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const composer = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await act(async () => {
    await composer.send();
  });
  expect(admit).toHaveBeenCalledOnce();
  expect(onAttempt).toHaveBeenCalledOnce();
  expect(onAdmitted).not.toHaveBeenCalled();
});
