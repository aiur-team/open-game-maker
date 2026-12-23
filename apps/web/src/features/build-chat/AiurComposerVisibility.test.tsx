import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { AiurComposer } from './AiurComposer';
import { Chat } from './Chat';
import { buildChatJob } from './test-fixtures';

const fake = vi.hoisted(() => ({
  cancel: vi.fn(),
  end: vi.fn(),
  start: vi.fn(),
  listeners: new Map<string, (value: unknown) => void>(),
}));
vi.mock('@ogm/voice-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ogm/voice-client')>()),
  Dictation: class {
    static isSupported() {
      return true;
    }
    on(name: string, callback: (value: unknown) => void) {
      fake.listeners.set(name, callback);
      return () => fake.listeners.delete(name);
    }
    pressStart() {}
    pressEnd() {}
    cancel = fake.cancel;
    setMuted() {}
  },
  VoiceClient: class {
    on(name: string, callback: (value: unknown) => void) {
      fake.listeners.set(`voice:${name}`, callback);
      return () => fake.listeners.delete(`voice:${name}`);
    }
    startFromGesture = fake.start;
    end() {
      fake.end();
      fake.listeners.get('voice:ended')?.({ reason: 'user_end' });
    }
    setMuted() {}
    sendText() {}
    playbackProgress() {
      return undefined;
    }
  },
}));
vi.mock('../../lib/api/session', () => ({ useSession: () => ({ data: { user: { id: 'owner' } } }) }));
vi.mock('./stream', async (original) => ({
  ...(await original<typeof import('./stream')>()),
  subscribeChat: () => () => {},
}));
vi.mock('./voice', () => ({
  connectDictation: vi.fn(),
  voiceReconnectToken: vi.fn(),
  voiceProbeFailure: vi.fn(),
  probeVoice: vi.fn().mockResolvedValue({ available: true, url: 'wss://example.test', token: 'token' }),
}));
afterEach(() => {
  cleanup();
  fake.listeners.clear();
  fake.cancel.mockClear();
  vi.unstubAllGlobals();
});

it('ends hidden dictation and lets the same draft start recording again', async () => {
  const target = { kind: 'ticket' as const, game_id: 'game', ticket: '12', creator_id: 'owner' };
  const props = { jobId: '12', dictationTarget: target, postText: vi.fn() };
  const { container, rerender } = render(<AiurComposer {...props} isVisible />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  composer.value = 'Keep this';
  fireEvent.click(mic);
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
  act(() => fake.listeners.get('transcript')?.({ kind: 'partial', text: 'draft words' }));
  rerender(<AiurComposer {...props} isVisible={false} />);
  await waitFor(() => expect(composer).not.toHaveAttribute('data-recording'));
  expect(fake.cancel).toHaveBeenCalled();
  expect(composer.value).toContain('Keep this');
  expect(composer.value).toContain('draft words');
  rerender(<AiurComposer {...props} isVisible />);
  fireEvent.click(mic);
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
});

it('stops a filed job’s microphone when opening Task while preserving its draft', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      if (path.includes('/workflow')) return Response.json({ workflow: null });
      if (path.includes('/conversation')) return Response.json({ messages: [] });
      if (path.includes('/stills')) return Response.json({ stills: [], pending: 0 });
      return Response.json({ title: 'Forest', status: 'working', media: [], timeline: [] });
    }),
  );
  const target = { kind: 'ticket' as const, game_id: 'game', ticket: '57', creator_id: 'owner' };
  const job = buildChatJob();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Chat job={job} dictationTarget={target} onBack={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const composer = document.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  composer.value = 'Unsent';
  fireEvent.click(composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!);
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
  fireEvent.click(screen.getByRole('button', { name: 'Task' }));
  await waitFor(() => expect(composer).not.toHaveAttribute('data-recording'));
  expect(fake.cancel).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Messages' }));
  expect(composer.value).toBe('Unsent');
});

it('ends a connecting live call and does not reopen it after the connection finishes', async () => {
  let finish!: () => void;
  fake.start.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const target = { kind: 'ticket' as const, game_id: 'game', ticket: '12', creator_id: 'owner' };
  const props = { jobId: '12', voiceTarget: target, postText: vi.fn() };
  const { container, rerender } = render(<AiurComposer {...props} isVisible />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  let start!: Promise<unknown>;
  await act(async () => {
    start = composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' });
    await Promise.resolve();
  });
  await waitFor(() => expect(fake.start).toHaveBeenCalled());
  rerender(<AiurComposer {...props} isVisible={false} />);
  expect(fake.end).toHaveBeenCalled();
  await act(async () => {
    finish();
    await expect(start).rejects.toThrow();
  });
  expect(composer).not.toHaveAttribute('data-live-call');
});

it('ends a connecting call when the current job becomes unchecked', async () => {
  let finish!: () => void;
  fake.end.mockClear();
  fake.start.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  const client = new QueryClient();
  const show = (awaitingAdmittedJob: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Chat
          draft={{ gameId: 'game', branchId: 'main', title: 'Forest' }}
          awaitingAdmittedJob={awaitingAdmittedJob}
          onBack={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { container, rerender } = render(show(false));
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  const previousVoice = composer.adapters.voice!;
  let start!: Promise<unknown>;
  await act(async () => {
    start = previousVoice.start({ onEnd: vi.fn(), initialText: '' });
    await Promise.resolve();
  });
  await waitFor(() => expect(fake.start).toHaveBeenCalled());
  rerender(show(true));
  expect(fake.end).toHaveBeenCalled();
  await act(async () => {
    finish();
    await expect(start).rejects.toThrow();
  });
  await expect(previousVoice.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow('Builder is joining');
});

it('keeps an Executor voice call active while a text send is pending', async () => {
  fake.end.mockClear();
  fake.start.mockResolvedValue(undefined);
  const target = { kind: 'executor' as const, game_id: 'core' as const, creator_id: 'owner' };
  const props = { jobId: 'executor-thread', voiceTarget: target, postText: vi.fn() };
  const { container, rerender } = render(<AiurComposer {...props} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(async () => {
    await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' });
  });
  await waitFor(() => expect(composer).toHaveAttribute('data-live-call'));

  rerender(<AiurComposer {...props} sendDisabled />);
  expect(fake.end).not.toHaveBeenCalled();
  expect(composer).toHaveAttribute('data-live-call');
});

it('keeps a dictation going when the job check finishes', async () => {
  fake.cancel.mockClear();
  const client = new QueryClient();
  const target = { kind: 'edit' as const, game_id: 'game', creator_id: 'owner', session_id: 'voice' };
  const show = (awaitingAdmittedJob: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <Chat
          draft={{ gameId: 'game', branchId: 'main', title: 'Forest' }}
          dictationTarget={target}
          awaitingAdmittedJob={awaitingAdmittedJob}
          onBack={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { container, rerender } = render(show(true));
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  fireEvent.click(composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!);
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
  rerender(show(false));
  expect(fake.cancel).not.toHaveBeenCalled();
  expect(composer).toHaveAttribute('data-recording');
});
