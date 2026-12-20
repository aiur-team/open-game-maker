import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { MemberJob } from '@ogm/contracts';

import { saveRefusedRequest } from '../energy/saved-request';
import { editorAssetDraftKey, readChatAssets, resetChatAssetDrafts, stageChatAssets } from './asset-draft';
import { buildChatJob } from './test-fixtures';
import { Chat } from './Chat';

const admit = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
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
  subscribeChat: () => () => {},
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'creator' } } }) }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetChatAssetDrafts();
  admit.mockReset();
  upload.mockReset();
  vi.unstubAllGlobals();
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
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({}, { headers: { 'x-ogm-user-id': 'creator' } }));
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
