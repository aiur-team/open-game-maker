import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { EditorContext } from '@ogm/contracts/browser';

import { editorAssetDraftKey } from './asset-draft';
import { GameConversation } from './GameConversation';
import { stubMicrophone, tapMicrophone } from './chat-confirmation.testing';
import { composerControls, enterComposerText } from './composer.testing';
import { offerContext } from './context-draft';
import type { GameConversationTurn } from './useGameConversation';

const email = 'owner@example.test';
const owner = { id: 'creator', email };
const draft = '  Hello there.\n  ';
const auth = vi.hoisted(() => ({
  getSession: vi.fn(),
  signIn: { magicLink: vi.fn(), emailOtp: vi.fn(), passkey: vi.fn() },
}));

vi.mock('../../lib/api/auth', async (original) => ({
  ...(await original<typeof import('../../lib/api/auth')>()),
  authClient: auth,
}));

type Post = { requestId: string; message: string; attachments?: string[]; context?: EditorContext };

function response(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'x-ogm-user-id': owner.id } });
}

function draftInput() {
  return document.querySelector('aiur-composer')!.shadowRoot!.querySelector('textarea');
}

async function openChat(file?: File, requireProofForUpload = false, chip?: string, before = () => {}) {
  const posts: Post[] = [];
  const uploads: File[] = [];
  let turn: GameConversationTurn | undefined;
  let confirmed = false;
  const fetchChat = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin);
    if (url.pathname === '/api/v1/games/g_1/conversation/uploads') {
      uploads.push(init?.body as File);
      if (requireProofForUpload && !confirmed) return response({ error: 'fresh_sign_in_required' }, 401);
      return response({ id: 'a_1', kind: 'image', mime: 'image/webp', name: file?.name, bytes: 10 });
    }
    if (url.pathname !== '/api/v1/games/g_1/conversation/messages') throw new Error(`Unexpected ${url.pathname}`);
    if (init?.method !== 'POST')
      return response({ messages: turn ? [turn] : [], nextAfter: turn?.seq ?? 0, takes: ['context'] });
    expect(new Headers(init.headers).get('x-ogm-expected-user-id')).toBe(owner.id);
    const post = JSON.parse(String(init.body)) as Post;
    posts.push(post);
    if (!confirmed) return response({ error: 'fresh_sign_in_required' }, 401);
    const at = '2026-12-16T21:00:00.000Z';
    turn = {
      ...post,
      seq: 1,
      id: 'turn_1',
      sentAt: at,
      reply: 'Hello, owner!',
      repliedAt: at,
      proposal: null,
      jobId: null,
      admissionError: null,
      stopJobId: null,
      attachments: [],
    };
    return response(turn);
  });
  vi.stubGlobal('fetch', fetchChat);
  auth.signIn.emailOtp.mockImplementation(async () => {
    confirmed = true;
    return { data: { user: owner, confirmed: true }, error: null };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GameConversation gameId="g_1" branchId="main" viewerId={owner.id} title="Forest" />
    </QueryClientProvider>,
  );
  if (file) {
    const composer = document.querySelector<ComposerElement>('aiur-composer')!;
    fireEvent.change(composer.shadowRoot!.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await waitFor(() => expect(composer.attachments).toHaveLength(1));
  }
  if (chip) await screen.findByText(chip);
  before();
  fireEvent.click(enterComposerText(draft));
  return { posts, uploads };
}

async function askForCode() {
  fireEvent.click(await screen.findByRole('button', { name: 'Send sign-in code' }));
  const input = await screen.findByLabelText('Enter code');
  expect(input).toHaveAttribute('autocomplete', 'one-time-code');
  fireEvent.change(input, { target: { value: '123456' } });
  return screen.getByRole('button', { name: 'Confirm and send' });
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.getSession.mockResolvedValue({ data: { user: owner }, error: null });
  auth.signIn.magicLink.mockResolvedValue({ data: { status: true }, error: null });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('confirms in chat, preserves the draft and automatically sends the original request', async () => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  const { posts } = await openChat();
  expect(await screen.findByRole('heading', { name: 'Confirm your sign-in' })).toBeVisible();
  expect(draftInput()).toHaveValue(draft);
  expect(posts).toEqual([{ message: draft, requestId: expect.any(String) }]);
  fireEvent.click(await askForCode());
  expect(await screen.findByText('Hello, owner!')).toBeVisible();
  expect(auth.signIn.magicLink).toHaveBeenCalledWith(expect.objectContaining({ email }));
  expect(auth.signIn.emailOtp).toHaveBeenCalledWith(
    expect.objectContaining({
      email,
      otp: '123456',
      fetchOptions: { headers: { 'x-ogm-expected-user-id': owner.id } },
    }),
  );
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(composerControls().input).toHaveValue('');
  expect(screen.queryByRole('heading', { name: 'Confirm your sign-in' })).toBeNull();
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ogm:fresh-sign-in-required' }));
});

it('keeps the draft without sending it when confirmation is cancelled', async () => {
  const { posts } = await openChat();
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() => {
    expect(composerControls().input).toHaveValue(draft);
    expect(composerControls().send).toBeEnabled();
  });
  expect(posts).toHaveLength(1);
  expect(auth.signIn.emailOtp).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading', { name: 'Confirm your sign-in' })).toBeNull();
});

it('does not send the draft when the confirmation belongs to another user', async () => {
  const { posts } = await openChat();
  auth.signIn.emailOtp.mockResolvedValue({ data: { user: { id: 'different', email } }, error: null });
  fireEvent.click(await askForCode());
  expect(await screen.findByText(/The signed-in account changed/u)).toBeVisible();
  expect(draftInput()).toHaveValue(draft);
  expect(posts).toHaveLength(1);
});

it.each([false, true])(
  'preserves an attached image during confirmation (proof needed for upload: %s)',
  async (requireProofForUpload) => {
    vi.stubGlobal(
      'DataTransfer',
      class {
        files: File[] = [];
        items = { add: (file: File) => this.files.push(file) };
      },
    );
    const originalObjectUrl = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:local-preview');
    try {
      const file = new File(['png'], 'shot.png', { type: 'image/png' });
      const { posts, uploads } = await openChat(file, requireProofForUpload);
      expect(await screen.findByRole('heading', { name: 'Confirm your sign-in' })).toBeVisible();
      const composer = document.querySelector<ComposerElement>('aiur-composer')!;
      await waitFor(() => expect(composer.attachments).toEqual([{ name: file.name, file }]));
      expect(draftInput()).toHaveValue(draft);
      expect(posts).toHaveLength(requireProofForUpload ? 0 : 1);
      fireEvent.click(await askForCode());
      expect(await screen.findByText('Hello, owner!')).toBeVisible();
      expect(uploads).toEqual(requireProofForUpload ? [file, file] : [file]);
      expect(posts).toEqual(requireProofForUpload ? [posts[0]] : [posts[0], posts[0]]);
      expect(posts[0]).toMatchObject({ message: draft, attachments: ['a_1'] });
      expect(composer.attachments).toHaveLength(0);
    } finally {
      URL.createObjectURL = originalObjectUrl;
    }
  },
);

it('asks for a refused microphone in the game chat and sends nothing', async () => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  const requests: string[] = [];
  stubMicrophone();
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), location.origin);
    requests.push(pathname);
    return pathname === '/api/v1/voice/dictation-token'
      ? response({ error: 'fresh_sign_in_required' }, 401)
      : response({ messages: [], nextAfter: 0 });
  });
  const target = { kind: 'edit', game_id: 'g_1', creator_id: owner.id, session_id: 'voice-session' } as const;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <GameConversation gameId="g_1" branchId="main" viewerId={owner.id} title="Forest" dictationTarget={target} />
    </QueryClientProvider>,
  );
  const composer = document.querySelector<ComposerElement>('aiur-composer')!;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  enterComposerText(draft);
  tapMicrophone();
  expect(await screen.findByRole('heading', { name: 'Confirm your sign-in' })).toBeVisible();
  expect(draftInput()).toHaveValue(draft);
  expect(screen.queryByText(/Voice unavailable/u)).toBeNull();
  expect(requests.filter((path) => path === '/api/v1/voice/dictation-token')).toHaveLength(1);
  expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'ogm:fresh-sign-in-required' }));
});

// "This one" is what was selected when Send was pressed, however long the sign-in takes.
it('sends what the editor had selected at the press, after the sign-in too', async () => {
  let close = () => {};
  const select = (id: string) => {
    const context = { v: 1, rev: 1, build: 'b_1', mode: 'edit', panel: `map/${id}` } as const;
    const chips = [{ part: 'selected' as const, label: `Cross ${id}`, state: id }];
    act(() => void (close = offerContext(editorAssetDraftKey('g_1', 'main'), { chips, read: () => context })));
  };
  select('a');
  const { posts } = await openChat(undefined, false, 'Cross a');
  const confirm = await askForCode();
  select('b');
  fireEvent.click(confirm);
  expect(await screen.findByText('Hello, owner!')).toBeVisible();
  expect(posts.map(({ context }) => context?.panel)).toEqual(['map/a', 'map/a']);
  act(() => close());
});

it('has a part that was taken off back in the box once the message went out', async () => {
  const context = { v: 1, rev: 1, build: 'b_1', mode: 'edit' } as const;
  const chips = [{ part: 'selected' as const, label: 'Cross', state: 'a' }];
  let close!: () => void;
  act(() => void (close = offerContext(editorAssetDraftKey('g_1', 'main'), { chips, read: () => context })));
  await openChat(undefined, false, 'Cross', () =>
    fireEvent.click(screen.getByRole('button', { name: 'Remove Cross' })),
  );
  const confirm = await askForCode();
  expect(screen.queryByText('Cross')).toBeNull();
  fireEvent.click(confirm);
  expect(await screen.findByText('Hello, owner!')).toBeVisible();
  expect(screen.getByText('Cross')).toBeVisible();
  act(() => close());
});
