import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoStandingSoundControl } from '../build-chat/expect-no-sound-control';
import type { CreatorCommand } from '@ogm/contracts/browser';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { VoiceClient } from '@ogm/voice-client';

import { executorAssetDraftKey, resetChatAssetDrafts, stageChatAssets } from '../build-chat/asset-draft';
import * as speechQueue from '../voice-preferences/speech-queue';
import { ExecutorThread } from './ExecutorThread';
import {
  pull,
  threadMessages,
  useNewestThreadText,
  useThreadStore,
  useUnreadReplies,
  type ThreadMessage,
} from './thread';

// aiur's thread is mocked behind the app's own API (`/api/v1/me/executor/thread/*`) until aiur-team/aiur#8034 ships.
const OWNER = 'u_owner';
const calls: Array<{ url: string; method: string; body: unknown }> = [];
let pages: unknown[] = [];

function reply(pos: number, text: string, attachments: ThreadMessage['attachments'] = []): ThreadMessage {
  return { id: `pos_${pos}`, pos, request_id: null, role: 'executor', text, attachments, delivery: null };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  calls.length = 0;
  pages = [];
  localStorage.clear();
  useThreadStore.setState({
    owner: undefined,
    journal: [],
    queued: [],
    local: [],
    after: 0,
    loaded: false,
    open: true,
    pointed: undefined,
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body });
      if (method === 'POST' && url.endsWith('/messages'))
        return json(
          {
            message: {
              id: 'req_5',
              pos: null,
              request_id: 5,
              role: 'operator',
              text: 'x',
              attachments: [],
              delivery: 'queued',
            },
          },
          202,
        );
      if (method === 'POST' && url.endsWith('/uploads')) return json({ upload_id: 'up_1' }, 201);
      if (method === 'POST' && url.endsWith('/voice/token'))
        return json({ token: 'test-token', url: 'wss://voice.example.test' });
      return json(pages.shift() ?? { messages: [], next_after: 0, queued: [] });
    }),
  );
});

afterEach(() => {
  cleanup();
  resetChatAssetDrafts();
  vi.unstubAllGlobals();
});
describe('executor thread', () => {
  it('sends the original point and crop even after the current game changes', async () => {
    const crop = new Blob(['image'], { type: 'image/webp' });
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL() {
          return 'blob:crop';
        }
        static revokeObjectURL() {}
      },
    );
    useThreadStore.setState({
      owner: OWNER,
      pointed: {
        component: 'GlassButton',
        label: 'New game',
        route: '/all',
        viewport: '390x844@3x',
        build: 'abc123',
        crop,
      },
    });
    render(
      <ExecutorThread
        creatorId={OWNER}
        title="Executor"
        context={{ game_id: 'g_1', screen: '/g/g_1' }}
        commands={[]}
        onOpenCommand={vi.fn()}
      />,
    );
    expect(screen.getByText('GlassButton')).toBeTruthy();
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    expectNoStandingSoundControl();
    await composer.onSend!('Make this bigger', []);
    const sent = calls.find((call) => call.url.endsWith('/messages') && call.method === 'POST');
    expect(sent?.body).toMatchObject({
      text: 'Make this bigger',
      context: {
        screen: '/all',
        element: { component: 'GlassButton', label: 'New game', viewport: '390x844@3x', build: 'abc123' },
      },
      attachments: [{ upload_id: 'up_1', kind: 'screenshot', mime_type: 'image/webp' }],
    });
    expect(sent?.body).not.toHaveProperty('context.game_id');
    expect(useThreadStore.getState().pointed).toBeUndefined();
  });
  it('keeps the point and send locked while uploading even if the dialog reopens', async () => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL() {
          return 'blob:crop';
        }
        static revokeObjectURL() {}
      },
    );
    const defaultFetch = globalThis.fetch;
    let finishUpload!: (response: Response) => void;
    const upload = new Promise<Response>((resolve) => {
      finishUpload = resolve;
    });
    const uploadStarted = vi.fn();
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/uploads')) {
        uploadStarted();
        return upload;
      }
      return defaultFetch(input, init);
    });
    useThreadStore.setState({
      owner: OWNER,
      pointed: {
        component: 'GlassButton',
        route: '/all',
        viewport: '390x844@3x',
        build: 'abc123',
        crop: new Blob(['image'], { type: 'image/png' }),
      },
    });
    render(<ExecutorThread creatorId={OWNER} title="Executor" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    composer.value = 'Make this bigger';
    let sent!: Promise<boolean>;
    act(() => {
      sent = composer.send();
    });
    try {
      await waitFor(() => expect(uploadStarted).toHaveBeenCalledOnce());
      expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled();
      act(() => useThreadStore.getState().setOpen(false));
      act(() => useThreadStore.getState().setOpen(true));
      const reopened = document.querySelector('aiur-composer') as ComposerElement;
      expect(reopened).not.toBe(composer);
      await expect(reopened.onSend!('Another comment', [])).rejects.toMatchObject({ code: 'starting' });
      expect(uploadStarted).toHaveBeenCalledOnce();
    } finally {
      await act(async () => {
        finishUpload(json({ upload_id: 'up_1' }, 201));
        expect(await sent).toBe(true);
      });
    }
    expect(useThreadStore.getState().pointed).toBeUndefined();
  });

  it('keeps the selected crop when the other attachments fill the thread limit', async () => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL() {
          return 'blob:crop';
        }
        static revokeObjectURL() {}
      },
    );
    const pointed = {
      component: 'GlassButton',
      route: '/all',
      viewport: '390x844@3x',
      build: 'abc123',
      crop: new Blob(['image'], { type: 'image/png' }),
    };
    useThreadStore.setState({ owner: OWNER, pointed });
    render(<ExecutorThread creatorId={OWNER} title="Executor" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    const extraImages = Array.from({ length: 6 }, (_, index) => {
      const file = new File(['image'], `shot-${index}.png`, { type: 'image/png' });
      return { name: file.name, file };
    });
    await expect(composer.onSend!('Make this bigger', extraImages)).rejects.toMatchObject({
      code: 'executor_attachments_full',
    });
    expect(useThreadStore.getState().pointed).toBe(pointed);
    expect(calls.filter((call) => call.url.endsWith('/messages') && call.method === 'POST')).toHaveLength(0);

    await composer.onSend!('Make this bigger', extraImages.slice(1));
    expect(calls.find((call) => call.url.endsWith('/messages') && call.method === 'POST')?.body).toMatchObject({
      attachments: [
        ...extraImages.slice(1).map(() => expect.objectContaining({ kind: 'image' })),
        { upload_id: 'up_1', kind: 'screenshot', mime_type: 'image/png' },
      ],
    });
  });

  it('marks the first history load complete only after all pages arrive', async () => {
    pages = [
      { messages: Array.from({ length: 100 }, (_, index) => reply(index + 1, 'History')), next_after: 100, queued: [] },
      { messages: [reply(101, 'More history')], next_after: 101, queued: [] },
    ];
    const observed: boolean[] = [];
    const unsubscribe = useThreadStore.subscribe((state) => observed.push(state.loaded));
    await pull(OWNER);
    unsubscribe();
    expect(observed.slice(-2)).toEqual([false, true]);
    expect(useThreadStore.getState().journal).toHaveLength(101);
  });

  it('reads the reply to a typed attachment and explains playback failures without ending the call', async () => {
    const start = vi.spyOn(VoiceClient.prototype, 'startFromGesture').mockResolvedValue(undefined);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const speak = vi.spyOn(speechQueue, 'enqueueSpeech').mockImplementation(() => {});
    const defaultFetch = globalThis.fetch;
    let finishUpload!: (response: Response) => void;
    const upload = new Promise<Response>((resolve) => (finishUpload = resolve));
    const uploadStarted = vi.fn();
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/uploads')) {
        uploadStarted();
        return upload;
      }
      return defaultFetch(input, init);
    });
    try {
      useThreadStore.setState({ owner: OWNER, journal: [reply(1, 'Already seen')], after: 1, loaded: true });
      render(<ExecutorThread creatorId={OWNER} title="Executor" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
      await waitFor(() => expect(calls.some((call) => call.url.endsWith('/voice/token'))).toBe(true));
      const composer = document.querySelector('aiur-composer') as ComposerElement;
      await act(async () => {
        await composer.adapters.voice!.start({ initialText: '', onEnd: vi.fn() });
      });
      await waitFor(() => expect(composer).toHaveAttribute('data-live-call'));

      pages = [
        {
          messages: [
            reply(2, 'Earlier reply'),
            { ...reply(3, 'Keep this image'), role: 'operator', request_id: 5 },
            reply(4, 'Image kept'),
          ],
          queued: [],
          next_after: 4,
        },
      ];
      const file = new File(['image'], 'example.png', { type: 'image/png' });
      let sending!: ReturnType<NonNullable<ComposerElement['onSend']>>;
      act(() => {
        sending = composer.onSend!('Keep this image', [{ name: file.name, file }]);
      });
      try {
        await waitFor(() => expect(uploadStarted).toHaveBeenCalledOnce());
        expect(composer).toHaveAttribute('data-live-call');
      } finally {
        await act(async () => {
          finishUpload(json({ upload_id: 'up_1' }, 201));
          await sending;
        });
      }
      const journal = within(screen.getByRole('log', { name: '' }));
      expect(journal.getByText('Image kept')).toBeVisible();
      expect(screen.getAllByText('Image kept')).toHaveLength(1);
      expect(speak).toHaveBeenCalledExactlyOnceWith(expect.any(Symbol), 'Image kept', {
        onEnd: expect.any(Function),
        onError: expect.any(Function),
      });
      act(() => speak.mock.calls[0]![2]!.onError?.('voice-unavailable'));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Could not play the Executor reply. Read it in the conversation. (voice: speech_playback_voice-unavailable)',
      );
      expect(composer).toHaveAttribute('data-live-call');
      expect(journal.getByText('Image kept')).toBeVisible();
      expect(calls.find((call) => call.url.endsWith('/messages') && call.method === 'POST')?.body).toMatchObject({
        attachments: [{ upload_id: 'up_1', kind: 'image', mime_type: 'image/png' }],
      });
    } finally {
      speak.mockRestore();
      hidden.mockRestore();
      start.mockRestore();
    }
  });

  it('shows a reply’s pictures, clip and sound inline', async () => {
    pages = [
      {
        messages: [
          reply(3, 'Versus CPU now ends on a results screen.', [
            { id: 'a1', kind: 'image', mime: 'image/png', url: '/api/v1/me/executor/thread/attachments/a1' },
            { id: 'a2', kind: 'video', mime: 'video/mp4', url: '/api/v1/me/executor/thread/attachments/a2' },
            { id: 'a3', kind: 'audio', mime: 'audio/mpeg', url: '/api/v1/me/executor/thread/attachments/a3' },
          ]),
        ],
        next_after: 3,
        queued: [],
      },
    ];
    await pull(OWNER);
    render(<ExecutorThread creatorId={OWNER} title="Blobs" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    expect(screen.getByText('Versus CPU now ends on a results screen.')).toBeTruthy();
    expect(document.querySelector('img')?.getAttribute('src')).toBe('/api/v1/me/executor/thread/attachments/a1');
    expect(document.querySelector('video')?.getAttribute('src')).toBe('/api/v1/me/executor/thread/attachments/a2');
    expect(document.querySelector('audio')?.getAttribute('src')).toBe('/api/v1/me/executor/thread/attachments/a3');
  });

  // Ask (#854): the game and screen go with every message without the creator typing them.
  it('sends the ask with where the creator is and shows it at once', async () => {
    render(
      <ExecutorThread
        creatorId={OWNER}
        title="Blobs"
        context={{ game_id: 'g_1', screen: '/g/g_1?mode=play' }}
        commands={[]}
        onOpenCommand={vi.fn()}
      />,
    );
    expect(screen.getByRole('dialog', { name: 'Blobs' })).toHaveClass(
      'ogm-glass-sheet',
      'conversation-dialog',
      'executor-thread',
    );
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('ogm-glass-orb');
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    composer.value = 'Make Endless the big button';
    await composer.send();
    await waitFor(() =>
      expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/thread/messages'))).toBe(true),
    );
    const sent = calls.find((call) => call.method === 'POST' && call.url.endsWith('/thread/messages'))!;
    expect(sent.url).toBe('/api/v1/me/executor/thread/messages');
    expect(sent.body).toMatchObject({
      text: 'Make Endless the big button',
      context: { game_id: 'g_1', screen: '/g/g_1?mode=play' },
    });
    expect(screen.getByText('Make Endless the big button')).toBeTruthy();
  });

  // A send whose reply was lost may already be queued in aiur: the retry must be the same message, not a second one.
  it.each(['network error', 'unknown delivery'])('keeps a pointed draft and retries after %s', async (failure) => {
    const pointed = { component: 'GlassButton', route: '/all', viewport: '390x844@3x', build: 'abc123' };
    useThreadStore.setState({ owner: OWNER, pointed });
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    let failed = false;
    fetchMock.mockImplementation(async (input, init) => {
      if (!failed && init?.method === 'POST' && String(input).endsWith('/thread/messages')) {
        failed = true;
        calls.push({ url: String(input), method: 'POST', body: JSON.parse(String(init.body)) });
        if (failure === 'unknown delivery') return json({ message: { delivery: 'outcome_unknown' } }, 202);
        return json({ error: 'core_daemon_unavailable' }, 502);
      }
      return original(input, init);
    });
    render(<ExecutorThread creatorId={OWNER} title="Blobs" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
    composer.value = 'Ship it';
    await act(async () => expect(await composer.send()).toBe(false));
    expect(composer.value).toBe('Ship it');
    expect(useThreadStore.getState().pointed).toBe(pointed);
    if (failure === 'unknown delivery')
      expect(await screen.findByText(/message may have arrived.*executor_delivery_unknown/)).toBeVisible();
    await act(async () => expect(await composer.send()).toBe(true));
    /* The composer also reports the failed send to /voice/client-error; count only thread posts. */
    const posts = () => calls.filter((call) => call.method === 'POST' && call.url.endsWith('/thread/messages'));
    await waitFor(() => expect(posts()).toHaveLength(2));
    const [first, second] = posts() as Array<{
      body: { client_request_id: string };
    }>;
    expect(second!.body.client_request_id).toBe(first!.body.client_request_id);
    expect(useThreadStore.getState().pointed).toBeUndefined();
  });

  it('uploads a screenshot to the thread and sends it as an attachment', async () => {
    render(<ExecutorThread creatorId={OWNER} title="Blobs" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.adapters.upload).toBeTypeOf('function'));
    const file = new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' });
    const attachment = await composer.adapters.upload!(file);
    composer.value = 'This button';
    await composer.onSend!('This button', [attachment]);
    await waitFor(() =>
      expect(calls.some((call) => call.url.endsWith('/messages') && call.method === 'POST')).toBe(true),
    );
    expect(calls.find((call) => call.url.endsWith('/uploads'))).toBeTruthy();
    expect(calls.find((call) => call.url.endsWith('/messages') && call.method === 'POST')!.body).toMatchObject({
      attachments: [{ upload_id: 'up_1', kind: 'image', mime_type: 'image/png' }],
    });
  });

  it('routes uploads through the thread upload callback', async () => {
    render(<ExecutorThread creatorId={OWNER} title="Blobs" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.adapters.upload).toBeTypeOf('function'));
    const file = new File(['note text'], 'notes.txt', { type: 'text/plain' });
    Object.defineProperty(file, 'text', { value: async () => 'note text' });
    const attachment = await composer.adapters.upload!(file);
    composer.value = 'Please read';
    await composer.onSend!('Please read', [attachment]);
    await waitFor(() =>
      expect(calls.some((call) => call.url.endsWith('/messages') && call.method === 'POST')).toBe(true),
    );
    expect(calls.some((call) => call.url.endsWith('/uploads') && call.method === 'POST')).toBe(false);
    expect(calls.find((call) => call.url.endsWith('/messages') && call.method === 'POST')!.body).toMatchObject({
      text: 'Please read\n\nnotes.txt:\nnote text',
    });
  });

  it('preserves an exact-limit tagged message when a pasted attachment follows it', async () => {
    const asset = { id: 't1:ssi/pine@1.0', name: 'Pine' };
    stageChatAssets(executorAssetDraftKey, [asset]);
    const references = `Asset IDs: ${JSON.stringify([asset.id])}\n\n`;
    const text = 'a'.repeat(15_000 - references.length);
    render(<ExecutorThread creatorId={OWNER} title="Blobs" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    const composer = document.querySelector('aiur-composer') as ComposerElement;
    const file = Object.assign(new File(['note'], 'note.txt', { type: 'text/plain' }), { text: async () => 'note' });
    await act(async () => composer.onSend!(text, [{ name: file.name, file }]));
    expect(calls.find((call) => call.url.endsWith('/messages') && call.method === 'POST')?.body).toMatchObject({
      text: references + text,
    });
  });

  // Review (#843): a Command waiting on the creator sits in the thread and opens the review deck.
  it('opens the review deck from a Command in the thread', () => {
    const command = {
      decision_id: 'd_1',
      title: 'Which menu?',
      options: [
        { id: 'a', label: 'A' },
        { id: 'b', label: 'B' },
      ],
    } as unknown as CreatorCommand;
    const onOpenCommand = vi.fn();
    render(
      <ExecutorThread
        creatorId={OWNER}
        title="Blobs"
        context={{}}
        commands={[command]}
        onOpenCommand={onOpenCommand}
      />,
    );
    expect(screen.getByRole('button', { name: 'B' })).toHaveClass('ogm-choice-picture');
    fireEvent.click(screen.getByRole('button', { name: 'B' }));
    expect(onOpenCommand).toHaveBeenCalledWith(command);
  });

  it('hides harness turns while retaining confirmed operator and executor messages', async () => {
    const example = '<task-notification>my example</task-notification>';
    useThreadStore.setState({
      owner: OWNER,
      local: [{ id: 'local', request_id: 5, role: 'operator', text: example, attachments: [], local: 'sent' }],
    });
    pages = [
      {
        messages: [],
        next_after: 0,
        queued: [{ id: 'queued', request_id: 5, role: 'operator', text: example, attachments: [], delivery: 'queued' }],
      },
      {
        messages: [
          {
            id: 'task',
            pos: 1,
            role: 'operator',
            text: '<task-notification><output-file>/tmp/private</output-file></task-notification>',
            attachments: [],
          },
          {
            id: 'reminder',
            pos: 2,
            role: 'operator',
            text: '<system-reminder>private</system-reminder>',
            attachments: [],
          },
          { id: 'command', pos: 3, role: 'operator', text: '<command-name>private</command-name>', attachments: [] },
          { id: 'system', pos: 4, role: 'system', text: 'private', attachments: [] },
          { id: 'journal', pos: 5, role: 'operator', text: example, attachments: [] },
          {
            id: 'tagged',
            pos: 6,
            role: 'operator',
            text: '<command-name>example</command-name>\n\n[Sent from Open Game Maker: screen /play]',
            attachments: [],
          },
          { id: 'person', pos: 7, role: 'operator', text: 'Make it blue', attachments: [] },
          reply(8, 'Done'),
        ],
        next_after: 8,
        queued: [],
      },
    ];
    await pull(OWNER);
    await pull(OWNER);
    render(<ExecutorThread creatorId={OWNER} title="Blobs" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    expect(screen.queryByText(/private/u)).toBeNull();
    for (const text of [example, '<command-name>example</command-name>', 'Make it blue'])
      expect(screen.getByText(text).closest('.ogm-glass-message')).toHaveClass('ogm-message-self');
    expect(screen.getByText('Done').closest('.ogm-glass-message')).toHaveClass('ogm-message-agent');
  });

  it('hides the context note from the creator’s own messages', () => {
    const journal: ThreadMessage[] = [
      {
        id: 'pos_1',
        pos: 1,
        request_id: 5,
        role: 'operator',
        text: 'Make it blue\n\n[Sent from Open Game Maker: game Blobs (blobs), screen /g/g_1]',
        attachments: [],
        delivery: 'delivered',
      },
    ];
    const queued: ThreadMessage[] = [
      { id: 'req_5', request_id: 5, role: 'operator', text: 'Make it blue', attachments: [], delivery: 'queued' },
    ];
    // Delivered once: the queued copy of a message the journal already lists is not shown twice.
    expect(threadMessages({ journal, queued, local: [] })).toHaveLength(1);
    useThreadStore.setState({ journal, queued });
    render(<ExecutorThread creatorId={OWNER} title="Blobs" context={{}} commands={[]} onOpenCommand={vi.fn()} />);
    expect(screen.getByText('Make it blue')).toBeTruthy();
    expect(screen.queryByText(/Sent from Open Game Maker/u)).toBeNull();
  });
});

describe('unread replies', () => {
  // Notify (#878): a reply raises a count only; the history a device first loads is not news.
  it('counts replies after the first load until the thread is opened', async () => {
    useThreadStore.setState({ open: false });
    pages = [{ messages: [reply(1, 'old')], next_after: 1, queued: [] }];
    await pull(OWNER);
    const { result, rerender } = renderHook(() => useUnreadReplies(OWNER));
    expect(result.current).toBe(0);
    pages = [{ messages: [reply(2, 'new')], next_after: 2, queued: [] }];
    await act(() => pull(OWNER));
    rerender();
    expect(result.current).toBe(1);
    act(() => useThreadStore.setState({ open: true }));
    act(() => useThreadStore.setState({ open: false }));
    rerender();
    expect(result.current).toBe(0);
  });
});

// #2197: the Tasks page's folded bar shows the newest message as the thread shows it: the creator's own words without
// the where-sent note, and nothing for an empty thread.
it('gives the newest thread message as shown for the folded Executor bar', () => {
  const { result, rerender } = renderHook(() => useNewestThreadText(OWNER));
  expect(result.current).toBeUndefined();
  act(() =>
    useThreadStore.setState({
      owner: OWNER,
      journal: [
        reply(1, 'Five agents working.'),
        {
          id: 'pos_2',
          pos: 2,
          request_id: 9,
          role: 'operator',
          text: 'Put the boss first\n\n[Sent from Open Game Maker: /games]',
          attachments: [],
          delivery: 'delivered',
        },
      ],
    }),
  );
  rerender();
  expect(result.current).toBe('Put the boss first');
  // Another account signed in on this device never sees this thread's text.
  const other = renderHook(() => useNewestThreadText('u_other'));
  expect(other.result.current).toBeUndefined();
});
