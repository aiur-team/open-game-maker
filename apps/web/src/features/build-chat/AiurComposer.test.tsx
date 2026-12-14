import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { GlassComposerCost } from '../../components/glass';
import * as apiClient from '../../lib/api/client';
import { AiurComposer } from './AiurComposer';
import { resetChatAssetDrafts, stageChatAssets } from './asset-draft';
import { useEditComposerEstimate } from './useEditComposerEstimate';

const fake = vi.hoisted(() => ({
  listeners: new Map<string, (value: unknown) => void>(),
  end: vi.fn(),
  sendText: vi.fn(),
  start: vi.fn().mockResolvedValue(undefined),
  dictationMuted: vi.fn(),
  dictationEnd: vi.fn(),
  dictations: [] as Array<{ setMuted: ReturnType<typeof vi.fn> }>,
  voiceMuted: vi.fn(),
  voiceLevel: undefined as ((level: number) => void) | undefined,
  captureContext: undefined as AudioContext | undefined,
  defaultUpload: vi.fn(),
}));
vi.mock('./attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./attachments')>()),
  uploadChatAttachment: fake.defaultUpload,
}));
vi.mock('@ogm/voice-client', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ogm/voice-client')>();
  return {
    ...original,
    Dictation: class {
      constructor() {
        fake.dictations.push(this);
      }
      static isSupported() {
        return true;
      }
      on(name: string, callback: (value: unknown) => void) {
        fake.listeners.set(name, callback);
        return () => fake.listeners.delete(name);
      }
      pressStart() {}
      pressEnd = fake.dictationEnd;
      setMuted = vi.fn((muted: boolean) => fake.dictationMuted(muted));
      cancel() {}
    },
    VoiceClient: class {
      constructor(options: { onLevel?: (level: number) => void; captureContext?: AudioContext }) {
        fake.voiceLevel = options.onLevel;
        fake.captureContext = options.captureContext;
      }
      on(name: string, callback: (value: unknown) => void) {
        fake.listeners.set(`voice:${name}`, callback);
        return () => fake.listeners.delete(`voice:${name}`);
      }
      startFromGesture = fake.start;
      end = fake.end;
      sendText = fake.sendText;
      setMuted = fake.voiceMuted;
    },
  };
});
vi.mock('./voice', () => ({
  connectDictation: vi.fn(),
  voiceProbeFailure: (error: unknown) => ({ available: false, code: String(error) }),
  probeVoice: vi.fn().mockResolvedValue({ available: true, url: 'wss://example.test', token: 'token' }),
}));
vi.mock('../../components/asset-browser/AssetBrowser', () => ({
  AssetBrowser: ({
    game,
    surface,
    onAttach,
  }: {
    game?: { id: string };
    surface: string;
    onAttach(items: { id: string; name: string }[]): void;
  }) => (
    <button
      onClick={() =>
        onAttach([
          { id: 't1:ssi/pine@1.0', name: 'Pine' },
          { id: 't1:ssi/birch@1.0', name: 'Birch' },
        ])
      }
    >
      {`Tag assets in ${surface} for ${game?.id}`}
    </button>
  ),
}));

const voiceTarget = {
  kind: 'edit' as const,
  game_id: 'game',
  creator_id: 'creator',
  session_id: '29000000-0000-4000-8000-000000000001',
};

it('keeps a short microphone tap recording when event delivery is delayed', async () => {
  fake.dictationEnd.mockClear();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  const down = new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 });
  const up = new MouseEvent('pointerup');
  Object.defineProperty(down, 'timeStamp', { value: 100 });
  Object.defineProperty(up, 'timeStamp', { value: 103 });
  let now = 1000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    mic.dispatchEvent(down);
    now = 1520;
    window.dispatchEvent(up);
  } finally {
    clock.mockRestore();
  }
  await waitFor(() => expect(composer.hasAttribute('data-recording')).toBe(true));
  expect(fake.dictationEnd).not.toHaveBeenCalled();
});

it('disables the muted waveform transition in the stacked layout', async () => {
  const { container } = render(
    <AiurComposer jobId="draft" reading="stacked" voiceTarget={voiceTarget} postText={vi.fn()} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  mic.click();
  await waitFor(() => expect(composer.hasAttribute('data-recording')).toBe(true));
  mic.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }));
  expect(composer.hasAttribute('data-mic-muted')).toBe(true);
  expect(
    [...composer.shadowRoot!.querySelectorAll('style')].some((style) =>
      style.textContent?.includes(':host([data-mic-muted]) .wave i { transition:none; }'),
    ),
  ).toBe(true);
});

it('sends a draft through the host job adapter', async () => {
  const startJob = vi.fn().mockResolvedValue('job-1');
  const postText = vi.fn();
  const onOptimistic = vi.fn();
  const { container } = render(
    <AiurComposer jobId="draft" startJob={startJob} postText={postText} onOptimistic={onOptimistic} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Make it brighter';
  await composer.send();
  expect(startJob).toHaveBeenCalledWith('Make it brighter');
  expect(postText).not.toHaveBeenCalled();
  expect(onOptimistic.mock.calls[0][0].job_id).toMatch(/^pending:/);
  expect(onOptimistic.mock.calls.at(-1)![0]).toMatchObject({ job_id: 'job-1', awaitingAdmission: true });
  expect(onOptimistic.mock.calls[0][0].id).toBe(onOptimistic.mock.calls.at(-1)![0].id);
});

it('preserves failed asset tags and sends only their IDs to the agent', async () => {
  const assetDraftKey = 'asset-test';
  const postText = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(undefined);
  const uploadAttachment = vi.fn();
  const pine = { id: 't1:ssi/pine@1.0', name: 'Pine', image: '/thumbnail/pine' };
  const birch = { id: 't1:ssi/birch@1.0', name: 'Birch', image: '/thumbnail/birch' };
  stageChatAssets(assetDraftKey, [pine, birch, birch]);
  try {
    const { container } = render(
      <AiurComposer
        jobId="draft"
        assetDraftKey={assetDraftKey}
        postText={postText}
        uploadAttachment={uploadAttachment}
      />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    expect(screen.getAllByRole('button', { name: 'Remove Birch' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Pine' }));
    composer.value = 'Add this beside the house';
    await act(async () => expect(await composer.send()).toBe(false));
    expect(screen.getByRole('button', { name: 'Remove Birch' })).toBeInTheDocument();
    await act(async () => expect(await composer.send()).toBe(true));
    expect(screen.queryByRole('button', { name: 'Remove Birch' })).toBeNull();
    expect(postText).toHaveBeenLastCalledWith(
      'draft',
      'Asset IDs: ["t1:ssi/birch@1.0"]\n\nAdd this beside the house',
      undefined,
    );
    expect(uploadAttachment).not.toHaveBeenCalled();
  } finally {
    resetChatAssetDrafts();
  }
});

it('keeps an oversized tagged edit in the composer before admitting a job', async () => {
  const assetDraftKey = 'long-edit';
  const asset = { id: 't1:ssi/pine@1.0', name: 'Pine' };
  const startJob = vi.fn().mockResolvedValue('job-1');
  const postText = vi.fn().mockResolvedValue(undefined);
  const onOptimistic = vi.fn();
  stageChatAssets(assetDraftKey, [asset]);
  try {
    const { container } = render(
      <AiurComposer
        jobId="draft"
        assetDraftKey={assetDraftKey}
        startJob={startJob}
        postText={postText}
        onOptimistic={onOptimistic}
      />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    const references = `\n\nAsset IDs: ${JSON.stringify([asset.id])}`;
    const fitting = 'a'.repeat(8_000 - references.length);
    const oversized = `${fitting}a`;
    composer.value = oversized;

    await act(async () => expect(await composer.send()).toBe(false));
    expect(screen.getByRole('alert')).toHaveTextContent('Shorten the message, remove tags');
    expect(screen.getByRole('button', { name: 'Remove Pine' })).toBeVisible();
    expect(composer.value).toBe(oversized);
    expect(startJob).not.toHaveBeenCalled();
    expect(postText).not.toHaveBeenCalled();
    expect(onOptimistic).not.toHaveBeenCalled();

    composer.value = fitting;
    await act(async () => expect(await composer.send()).toBe(true));
    expect(startJob).toHaveBeenCalledWith(fitting + references, [expect.objectContaining(asset)]);
    expect(screen.queryByRole('button', { name: 'Remove Pine' })).toBeNull();
  } finally {
    resetChatAssetDrafts();
  }
});

it('counts inline text attachments before uploading or sending a tagged ticket message', async () => {
  const assetDraftKey = 'long-ticket';
  const postText = vi.fn().mockResolvedValue(undefined);
  const uploadAttachment = vi.fn();
  const lines = 'a'.repeat(10_000);
  const file = Object.assign(new File([lines], 'note.txt', { type: 'text/plain' }), { text: async () => lines });
  stageChatAssets(assetDraftKey, [{ id: 't1:ssi/pine@1.0', name: 'Pine' }]);
  try {
    const { container } = render(
      <AiurComposer
        jobId="ticket"
        assetDraftKey={assetDraftKey}
        taggedMessageLimit={10_000}
        inlineTextAttachments
        postText={postText}
        uploadAttachment={uploadAttachment}
      />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    await expect(composer.onSend!('Keep this draft', [{ name: file.name, file }])).rejects.toMatchObject({
      code: 'tagged_message_too_long',
    });
    expect(uploadAttachment).not.toHaveBeenCalled();
    expect(postText).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove Pine' })).toBeVisible();
  } finally {
    resetChatAssetDrafts();
  }
});

it('preserves the oversized tagged opening when switching from dictation to live voice', async () => {
  fake.start.mockClear();
  fake.sendText.mockClear();
  const assetDraftKey = 'long-voice';
  const words = 'a'.repeat(8_000);
  stageChatAssets(assetDraftKey, [{ id: 't1:ssi/pine@1.0', name: 'Pine' }]);
  try {
    const { container } = render(
      <AiurComposer jobId="draft" assetDraftKey={assetDraftKey} voiceTarget={voiceTarget} postText={vi.fn()} />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!.click();
    await waitFor(() => expect(fake.listeners.has('transcript')).toBe(true));
    composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="voice"]')!.click();
    fake.listeners.get('transcript')!({ kind: 'final', text: words });

    expect(await screen.findByRole('alert')).toHaveTextContent('Message too long with tagged assets');
    expect(composer.value).toBe(words);
    expect(screen.getByRole('button', { name: 'Remove Pine' })).toBeVisible();
    expect(fake.start).not.toHaveBeenCalled();
    expect(fake.sendText).not.toHaveBeenCalled();
  } finally {
    resetChatAssetDrafts();
  }
});

it('opens the game drawer from the composer and can send checked assets without typed text', async () => {
  const postText = vi.fn().mockResolvedValue(undefined);
  const { container } = render(
    <AiurComposer
      jobId="draft"
      assetGame={{ id: 'forest', name: 'Forest' }}
      attachmentsEnabled={false}
      postText={postText}
    />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  fireEvent.click(composer.shadowRoot!.querySelector('[aria-label="Add assets"]')!);
  expect(screen.getByRole('dialog', { name: 'Add assets' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Attach files' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: 'Tag assets in drawer for forest' }));
  expect(screen.queryByRole('dialog', { name: 'Add assets' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Remove Pine' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove Birch' })).toBeInTheDocument();
  fireEvent.keyDown(composer.shadowRoot!.querySelector('textarea')!, { key: 'Enter', composed: true });
  await waitFor(() =>
    expect(postText).toHaveBeenCalledWith('draft', 'Asset IDs: ["t1:ssi/pine@1.0","t1:ssi/birch@1.0"]', undefined),
  );
  expect(screen.queryByRole('button', { name: 'Remove Pine' })).toBeNull();
});

it('shows the first draft message while admission is pending and removes it on failure', async () => {
  let rejectAdmission: (error: Error) => void = () => {};
  const startJob = vi.fn(
    () =>
      new Promise<string>((_resolve, reject) => {
        rejectAdmission = reject;
      }),
  );
  const onOptimistic = vi.fn();
  const onFailed = vi.fn();
  const { container } = render(
    <AiurComposer
      jobId="draft"
      startJob={startJob}
      postText={vi.fn()}
      onOptimistic={onOptimistic}
      onFailed={onFailed}
    />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Hello';
  const sending = composer.send();
  await waitFor(() => expect(startJob).toHaveBeenCalledOnce());
  expect(onOptimistic).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello', optimistic: true }));
  rejectAdmission(new Error('offline'));
  expect(await sending).toBe(false);
  expect(onFailed).toHaveBeenCalledWith(onOptimistic.mock.calls[0][0].id);
});

it('posts a text instruction separately when admission reused an existing voice job', async () => {
  const startJob = vi.fn().mockResolvedValue('job-1');
  const postText = vi.fn().mockResolvedValue(undefined);
  const { container } = render(
    <AiurComposer jobId="draft" startJob={startJob} postText={postText} wasAdmissionReused={() => true} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Add a bridge';
  await composer.send();
  expect(postText).toHaveBeenCalledWith('job-1', 'Add a bridge', undefined);
});

it('uses a custom attachment uploader instead of the default uploader', async () => {
  fake.defaultUpload.mockReset();
  const file = new File(['hello'], 'note.txt', { type: 'text/plain' });
  const uploaded = {
    id: 'attachment-1',
    kind: 'text' as const,
    name: file.name,
    mime: 'text/plain' as const,
    bytes: 5,
  };
  const uploadAttachment = vi.fn().mockResolvedValue(uploaded);
  const postText = vi.fn().mockResolvedValue(undefined);
  const onOptimistic = vi.fn();
  const { container, rerender } = render(
    <AiurComposer jobId="job-1" postText={postText} uploadAttachment={uploadAttachment} onOptimistic={onOptimistic} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await composer.onSend!('', [{ name: file.name, file }]);
  expect(uploadAttachment).toHaveBeenCalledWith('job-1', file, 'text/plain');
  expect(fake.defaultUpload).not.toHaveBeenCalled();
  expect(postText).toHaveBeenCalledWith('job-1', '', ['attachment-1']);
  expect(onOptimistic.mock.calls[0][0].attachments).toEqual([
    { id: expect.stringMatching(/^optimistic-/), kind: 'text', name: 'note.txt', mime: 'text/plain', bytes: 5 },
  ]);
  fake.defaultUpload.mockResolvedValue({
    id: 'attachment-2',
    kind: 'text',
    name: file.name,
    mime: 'text/plain',
    bytes: 5,
  });
  rerender(<AiurComposer jobId="job-1" postText={postText} onOptimistic={onOptimistic} />);
  await composer.onSend!('', [{ name: file.name, file }]);
  expect(fake.defaultUpload).toHaveBeenCalledWith('job-1', file, 'text/plain');
  expect(postText).toHaveBeenCalledWith('job-1', '', ['attachment-2']);
});

it('emits an optimistic message before the post resolves', async () => {
  let resolvePost: (value: undefined) => void = () => {};
  const postText = vi.fn(
    () =>
      new Promise<undefined>((resolve) => {
        resolvePost = resolve;
      }),
  );
  const onOptimistic = vi.fn();
  const { container } = render(<AiurComposer jobId="job-1" postText={postText} onOptimistic={onOptimistic} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Make it brighter';
  const sending = composer.send();
  await waitFor(() => expect(postText).toHaveBeenCalledWith('job-1', 'Make it brighter', undefined));
  expect(onOptimistic).toHaveBeenCalledOnce();
  expect(onOptimistic.mock.calls[0][0]).toMatchObject({
    job_id: 'job-1',
    actor: 'creator',
    text: 'Make it brighter',
    optimistic: true,
  });
  resolvePost(undefined);
  await sending;
});

it('reports the optimistic message id when posting rejects', async () => {
  const postText = vi.fn().mockRejectedValue(new Error('post failed'));
  const onOptimistic = vi.fn();
  const onFailed = vi.fn();
  const { container } = render(
    <AiurComposer jobId="job-1" postText={postText} onOptimistic={onOptimistic} onFailed={onFailed} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Make it brighter';
  const sent = await composer.send();
  expect(sent).toBe(false);
  expect(onFailed).toHaveBeenCalledWith(onOptimistic.mock.calls[0][0].id);
  expect(composer.value).toBe('Make it brighter');
});

it('reports microphone errors that arrive before dictation stops', async () => {
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const onPartial = vi.fn();
  const session = await composer.adapters.dictation!.start({ onPartial, onLevel: vi.fn() });
  fake.listeners.get('transcript')!({ kind: 'partial', text: 'Make it' });
  expect(onPartial).toHaveBeenCalledWith('Make it');
  fake.listeners.get('error')!({ message: 'Microphone denied' });
  await expect(session.stop()).rejects.toThrow('Microphone denied');
});

it('keeps an unconfirmed dictation from being sent or passed to voice until edited', async () => {
  const postText = vi.fn().mockResolvedValue(undefined);
  const { container } = render(<AiurComposer jobId="job-1" voiceTarget={voiceTarget} postText={postText} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const session = await composer.adapters.dictation!.start({ onPartial: vi.fn(), onLevel: vi.fn() });
  fake.listeners.get('transcript')!({ kind: 'partial', text: 'partial words' });
  fake.listeners.get('error')!({ code: 'incomplete_transcript', message: 'Final words missing' });
  await expect(session.stop()).rejects.toThrow('Final words missing');
  await expect(composer.onSend!('partial words', [])).rejects.toThrow('Review the dictation');
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'partial words' })).rejects.toThrow(
    'Review the dictation',
  );
  expect(postText).not.toHaveBeenCalled();
  composer.shadowRoot!.querySelector('textarea')!.dispatchEvent(new Event('input', { bubbles: true }));
  await composer.onSend!('corrected words', []);
  expect(postText).toHaveBeenCalledWith('job-1', 'corrected words', undefined);
});

it('keeps an unconfirmed dictation blocked when the job connects', async () => {
  const postText = vi.fn();
  const { container, rerender } = render(
    <AiurComposer jobId="draft:pending" dictationTarget={voiceTarget} voicePending postText={postText} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const session = await composer.adapters.dictation!.start({ onPartial: vi.fn(), onLevel: vi.fn() });
  fake.listeners.get('transcript')!({ kind: 'partial', text: 'partial words' });
  fake.listeners.get('error')!({ code: 'incomplete_transcript', message: 'Final words missing' });
  await expect(session.stop()).rejects.toThrow('Final words missing');

  rerender(<AiurComposer jobId="job-1" dictationTarget={voiceTarget} voiceTarget={voiceTarget} postText={postText} />);
  await expect(composer.onSend!('partial words', [])).rejects.toThrow('Review the dictation');
  expect(postText).not.toHaveBeenCalled();
});

it('mutes the active dictation when the job connects during recording', async () => {
  fake.dictations.length = 0;
  const postText = vi.fn();
  const { container, rerender } = render(
    <AiurComposer jobId="draft:pending" dictationTarget={voiceTarget} voicePending postText={postText} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  mic.click();
  await waitFor(() => expect(composer.hasAttribute('data-recording')).toBe(true));
  const active = fake.dictations.at(-1)!;

  rerender(<AiurComposer jobId="job-1" dictationTarget={voiceTarget} voiceTarget={voiceTarget} postText={postText} />);
  expect(fake.dictations.at(-1)).not.toBe(active);
  mic.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }));
  expect(active.setMuted).toHaveBeenCalledWith(true);
  expect(fake.dictations.at(-1)!.setMuted).not.toHaveBeenCalled();
});

it('allows a voice attempt after microphone denial without a transcript', async () => {
  const { container } = render(<AiurComposer jobId="job-1" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const session = await composer.adapters.dictation!.start({ onPartial: vi.fn(), onLevel: vi.fn() });
  fake.listeners.get('error')!({ code: 'mic_denied', message: 'Microphone denied' });
  await expect(session.stop()).rejects.toThrow('Microphone denied');
  await waitFor(async () =>
    expect(await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).toBeDefined(),
  );
});

it('does not start a voice conversation when the dictation being switched failed', async () => {
  fake.start.mockClear();
  const { container } = render(<AiurComposer jobId="job-1" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!.click();
  await waitFor(() => expect(fake.listeners.has('error')).toBe(true));
  fake.listeners.get('error')!({ code: 'socket_error', message: 'Connection failed' });
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.voice')!.click();
  await waitFor(() => expect(composer.hasAttribute('data-recording')).toBe(false));
  expect(fake.start).not.toHaveBeenCalled();
});

it('carries opening text into voice and keeps the session when the job refreshes', async () => {
  fake.end.mockClear();
  fake.sendText.mockClear();
  const postText = vi.fn();
  const { container, rerender } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={postText} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  await waitFor(async () =>
    expect(await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Make it brighter' })).toBeDefined(),
  );
  fake.listeners.get('voice:state')!({ capabilities: { text: true } });
  await waitFor(() => expect(fake.sendText).toHaveBeenCalledWith('Make it brighter'));
  rerender(<AiurComposer jobId="job-1" voiceTarget={voiceTarget} postText={postText} />);
  expect(fake.end).not.toHaveBeenCalled();
});

it('sends the dictated opening when switching to voice and keeps the end control visible', async () => {
  fake.end.mockClear();
  fake.sendText.mockClear();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!.click();
  await waitFor(() => expect(fake.listeners.get('transcript')).toBeDefined());
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.voice')!.click();
  fake.listeners.get('transcript')!({ kind: 'final', text: 'Make it brighter' });
  await waitFor(() => expect(composer.hasAttribute('data-voice-live')).toBe(true));
  fake.listeners.get('voice:state')!({ capabilities: { text: true } });
  expect(fake.sendText).toHaveBeenCalledWith('Make it brighter');
  expect(composer.shadowRoot!.textContent).toContain(':host(:not([data-recording]):not([data-voice-live]))');
  const voiceButton = composer.shadowRoot!.querySelector<HTMLButtonElement>('.voice')!;
  expect(voiceButton.hidden).toBe(false);
  voiceButton.click();
  await waitFor(() => expect(fake.end).toHaveBeenCalled());
});

it('unlocks capture on the voice tap before waiting for the final transcript', async () => {
  const resume = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn().mockResolvedValue(undefined);
  const context = { resume, close };
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return context;
      }
    },
  );
  try {
    const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
    composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!.click();
    await waitFor(() => expect(fake.listeners.has('transcript')).toBe(true));
    composer.shadowRoot!.querySelector<HTMLButtonElement>('.voice')!.click();
    expect(resume).toHaveBeenCalledOnce();
    fake.listeners.get('transcript')!({ kind: 'final', text: 'Hello' });
    await waitFor(() => expect(fake.captureContext).toBe(context));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps the unlocked capture context when the job refreshes during settlement', async () => {
  const context = { resume: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined) };
  vi.stubGlobal(
    'AudioContext',
    class {
      constructor() {
        return context;
      }
    },
  );
  try {
    const { container, rerender } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
    composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!.click();
    await waitFor(() => expect(fake.listeners.has('transcript')).toBe(true));
    composer.shadowRoot!.querySelector<HTMLButtonElement>('.voice')!.click();
    rerender(<AiurComposer jobId="job-1" voiceTarget={voiceTarget} postText={vi.fn()} />);
    expect(context.close).not.toHaveBeenCalled();
    fake.listeners.get('transcript')!({ kind: 'final', text: 'Hello' });
    await waitFor(() => expect(fake.captureContext).toBe(context));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps a new user caption after an intervening agent reply', async () => {
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await waitFor(async () =>
    expect(await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).toBeDefined(),
  );
  fake.listeners.get('voice:transcript')!({ type: 'transcript', kind: 'partial', text: 'old' });
  fake.listeners.get('voice:transcript')!({ type: 'transcript', kind: 'final', text: '' });
  fake.listeners.get('voice:agent_text')!({ type: 'agent_text', turn_id: 'one', text: 'Hello', final: true });
  fake.listeners.get('voice:transcript')!({ type: 'transcript', kind: 'final', text: 'New words' });
  await waitFor(() =>
    expect(
      Array.from(container.querySelectorAll('.build-chat-voice .build-chat-row')).map((line) => line.textContent),
    ).toEqual(['Hello', 'New words']),
  );
});

it('shows a microphone-disconnected error during conversation', async () => {
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await waitFor(async () =>
    expect(await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).toBeDefined(),
  );
  fake.listeners.get('voice:error')!({ code: 'mic_lost', message: 'Microphone disconnected. Try again.' });
  await waitFor(() =>
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Microphone disconnected'),
  );
});

it('keeps the microphone as a mute control and shows both live voice transcripts', async () => {
  fake.dictationMuted.mockClear();
  fake.voiceMuted.mockClear();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  const twoWay = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="voice"]')!;
  expect(twoWay.innerHTML).toContain('fill="var(--blue-b)"');
  mic.click();
  await waitFor(() => expect(composer.hasAttribute('data-recording')).toBe(true));
  await waitFor(() => expect(mic.getAttribute('aria-label')).toBe('Mute microphone'));
  const waveform = composer.shadowRoot!.querySelector<HTMLElement>('[part="waveform"]')!;
  fake.listeners.get('level')!(0.6);
  expect(waveform.hidden).toBe(false);
  expect(waveform.querySelector('i')?.style.transform).not.toBe('scaleY(0.1)');
  expect(mic.hidden).toBe(false);
  expect(mic.style.opacity).toBe('1');

  mic.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }));
  expect(fake.dictationMuted).toHaveBeenCalledWith(true);
  expect(mic.getAttribute('aria-label')).toBe('Unmute microphone');
  expect(mic.style.opacity).toBe('0.58');
  fake.listeners.get('level')!(0.6);
  expect(Array.from(waveform.querySelectorAll('i')).every((bar) => bar.style.transform === 'scaleY(0.10)')).toBe(true);

  composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="voice"]')!.click();
  fake.listeners.get('transcript')!({ kind: 'final', text: 'Start run' });
  await waitFor(() => expect(composer.hasAttribute('data-voice-live')).toBe(true));
  await waitFor(() => expect(mic.getAttribute('aria-label')).toBe('Mute microphone'));
  expect(mic.hidden).toBe(false);
  fake.voiceLevel?.(0.8);
  expect(waveform.querySelector('i')?.style.transform).not.toBe('scaleY(0.1)');

  mic.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }));
  expect(fake.voiceMuted).toHaveBeenCalledWith(true);
  fake.voiceLevel?.(0.8);
  expect(Array.from(waveform.querySelectorAll('i')).every((bar) => bar.style.transform === 'scaleY(0.10)')).toBe(true);
  fake.listeners.get('voice:transcript')!({ type: 'transcript', kind: 'final', text: 'Start run' });
  fake.listeners.get('voice:agent_text')!({
    type: 'agent_text',
    turn_id: 'turn-1',
    text: '[cheerful] [warm] Run [bridge] started [exhales] [enthusiastically] [resigned tone] [hesitates].',
    final: true,
  });
  await waitFor(() => expect(container.querySelector('[aria-label="Live voice conversation"]')).not.toBeNull());
  expect(container).toHaveTextContent('Start run');
  expect(container).toHaveTextContent('Run [bridge] started.');
  expect(container).toHaveTextContent('[bridge]');
  expect(container).not.toHaveTextContent('[warm]');
  expect(container).not.toHaveTextContent('[cheerful]');
  const transcript = container.querySelector('[aria-label="Live voice conversation"]')!;
  const lines = Array.from(transcript.querySelectorAll('.build-chat-row'));
  expect(lines.map((line) => line.classList.contains('creator'))).toEqual([true, false]);
  expect(lines.map((line) => line.classList.contains('agent'))).toEqual([false, true]);
});

it.each(['dictation', 'live voice'])('quotes an edit before sending during %s', async (mode) => {
  const estimateApi = vi.spyOn(apiClient, 'api').mockResolvedValue({
    sizeClass: 'medium',
    confidence: 'low',
    fits: false,
    rangeUnits: [15, 40],
    allowance: { rangePercent: [8, 12], remainingPercent: 8, overBalance: true },
  });
  const startJob = vi.fn().mockResolvedValue('job-1');
  function Draft() {
    const draftRef = useRef<ComposerElement>(null);
    const estimate = useEditComposerEstimate(draftRef, 'game');
    return (
      <>
        <GlassComposerCost {...estimate} />
        <AiurComposer
          jobId="draft"
          draftRef={draftRef}
          voiceTarget={voiceTarget}
          startJob={startJob}
          postText={vi.fn()}
        />
      </>
    );
  }
  try {
    const { container } = render(<Draft />);
    const composer = container.querySelector<ComposerElement>('aiur-composer')!;
    const shadow = composer.shadowRoot!;
    const mic = shadow.querySelector<HTMLButtonElement>('[part="mic"]')!;
    const send = shadow.querySelector<HTMLButtonElement>('[part="send"]')!;
    const text = 'Make the sky purple';
    fireEvent.click(mic);
    await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
    expect(estimateApi).not.toHaveBeenCalled();

    if (mode === 'live voice') {
      fireEvent.click(shadow.querySelector('[part="voice"]')!);
      act(() => fake.listeners.get('transcript')!({ kind: 'final', text: '' }));
      await waitFor(() => expect(composer).toHaveAttribute('data-voice-live'));
      fireEvent.input(shadow.querySelector('textarea')!, { target: { value: text } });
    } else {
      act(() => fake.listeners.get('transcript')!({ kind: 'partial', text }));
    }

    await waitFor(() => {
      expect(estimateApi).toHaveBeenCalledWith('/budget/estimate', expect.anything());
      expect(container.querySelector('.glass-composer-cost-pills')).toHaveTextContent('8% left~12%');
      expect(container.querySelector('.glass-composer-cost-status')).toHaveTextContent('Estimated 12%, 8% left');
    });
    expect(startJob).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(send);
      if (mode === 'dictation') fake.listeners.get('transcript')!({ kind: 'final', text });
    });
    expect(startJob).toHaveBeenCalledWith(text);
  } finally {
    estimateApi.mockRestore();
  }
});

it.each(['Enter', 'Space'])('starts dictation on idle microphone %s and mutes on the next activation', async (code) => {
  fake.dictationMuted.mockClear();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  mic.focus();
  const activate = () => {
    mic.dispatchEvent(
      new KeyboardEvent('keydown', { key: code === 'Space' ? ' ' : 'Enter', code, bubbles: true, composed: true }),
    );
    mic.dispatchEvent(new MouseEvent('click', { detail: 0, bubbles: true, composed: true }));
  };

  activate();
  await waitFor(() => expect(composer.hasAttribute('data-recording')).toBe(true));
  expect(fake.dictationMuted).not.toHaveBeenCalled();

  activate();
  expect(fake.dictationMuted).toHaveBeenCalledWith(true);
});

it.each(['transport_lost', 'user_end'])('keeps captions after %s and a failed restart', async (reason) => {
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' });
  fake.listeners.get('voice:transcript')!({ type: 'transcript', kind: 'final', text: 'Make the sky purple' });
  await waitFor(() => expect(container).toHaveTextContent('Make the sky purple'));

  act(() => fake.listeners.get('voice:ended')!({ type: 'ended', reason }));
  fake.start.mockRejectedValueOnce(new Error('Microphone denied'));
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow(
    'Microphone denied',
  );
  expect(container.querySelector('[aria-label="Live voice conversation"]')).toHaveTextContent('Make the sky purple');
});

it('returns focus to the microphone when a call drops while Show live voice is focused', async () => {
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(() => composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' }));

  fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
  expect(screen.getByRole('button', { name: 'Show live voice' })).toHaveFocus();

  act(() => fake.listeners.get('voice:ended')!({ type: 'ended', reason: 'transport_lost' }));

  expect(composer.shadowRoot!.activeElement).toBe(composer.shadowRoot!.querySelector('[part="mic"]'));
});

it('restores unsent opening words when voice ends before text is available', async () => {
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Make it brighter' });
  composer.value = 'and add stars';
  fake.listeners.get('voice:ended')!({});
  expect(composer.value).toBe('Make it brighter and add stars');
});

it('does not start voice after the composer closes during dictation', async () => {
  fake.start.mockClear();
  const { container, unmount } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!.click();
  await waitFor(() => expect(fake.listeners.get('transcript')).toBeDefined());
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.voice')!.click();
  unmount();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fake.start).not.toHaveBeenCalled();
});

it('does not send a pending dictation after the composer closes', async () => {
  const postText = vi.fn();
  const { container, unmount } = render(<AiurComposer jobId="job-1" voiceTarget={voiceTarget} postText={postText} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  composer.value = 'Do this';
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!.click();
  await waitFor(() => expect(fake.listeners.get('transcript')).toBeDefined());
  const sending = composer.send();
  unmount();
  await sending;
  expect(postText).not.toHaveBeenCalled();
});

it('unsubscribes dictation listeners on cancellation', async () => {
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const session = await composer.adapters.dictation!.start({ onPartial: vi.fn(), onLevel: vi.fn() });
  session.cancel?.();
  expect(fake.listeners.has('transcript')).toBe(false);
  expect(fake.listeners.has('error')).toBe(false);
});

it('does not start another voice job while text admission is still pending', async () => {
  let finish: (id: string) => void = () => {};
  const startJob = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const { container } = render(
    <AiurComposer jobId="draft" voiceTarget={voiceTarget} startJob={startJob} postText={vi.fn()} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  composer.value = 'Make a bridge';
  const sending = composer.send();
  await waitFor(() => expect(startJob).toHaveBeenCalled());
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow(
    'conversation is starting',
  );
  finish('job-1');
  await sending;
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow(
    'conversation is starting',
  );
});

it('rejects a second voice start and allows a new start after a remote end', async () => {
  let finish: () => void = () => {};
  fake.start.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await waitFor(() => expect(fake.start).toBeDefined());
  const first = composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' });
  const input = composer.shadowRoot!.querySelector<HTMLTextAreaElement>('textarea')!;
  expect(input.readOnly).toBe(true);
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow('already starting');
  finish();
  await first;
  expect(input.readOnly).toBe(false);
  fake.listeners.get('voice:ended')!({});
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).resolves.toBeDefined();
});

function reports(fetch: ReturnType<typeof vi.fn>) {
  return fetch.mock.calls
    .filter(([url]) => url === '/api/v1/voice/client-error')
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

it('shows a blocked microphone with the cause and reports it', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { container, findByRole } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!;
  mic.click();
  await waitFor(() => expect(fake.listeners.get('error')).toBeDefined());
  fake.listeners.get('error')!({ code: 'mic_denied', message: 'Microphone permission denied.' });
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.stop')!.click();
  expect((await findByRole('alert')).textContent).toMatch(/^Microphone blocked\..*\(dictation: mic_denied\)$/);
  await waitFor(() =>
    expect(reports(fetch)).toEqual([
      { action: 'dictation', code: 'mic_denied', message: 'Microphone permission denied.', target_kind: 'edit' },
    ]),
  );
  vi.unstubAllGlobals();
});

it('names a voice start that has no token and reports it', async () => {
  const { probeVoice } = await import('./voice');
  vi.mocked(probeVoice).mockRejectedValueOnce('api_403');
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { container, findByRole } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await waitFor(() =>
    expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow('unavailable'),
  );
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.mic')!.click();
  await waitFor(() => expect(fake.listeners.get('error')).toBeDefined());
  composer.shadowRoot!.querySelector<HTMLButtonElement>('.voice')!.click();
  fake.listeners.get('transcript')!({ kind: 'final', text: '' });
  expect((await findByRole('alert')).textContent).toBe('Voice unavailable. (voice: api_403)');
  await waitFor(() =>
    expect(reports(fetch)).toEqual([
      { action: 'voice', code: 'api_403', message: 'Voice is unavailable', target_kind: 'edit' },
    ]),
  );
  vi.unstubAllGlobals();
});

it('says a message was not sent when admission fails', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { container, findByRole } = render(
    <AiurComposer jobId="draft" startJob={vi.fn().mockResolvedValue(undefined)} postText={vi.fn()} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Add a bridge';
  await composer.send();
  expect((await findByRole('alert')).textContent).toBe('Message not sent. (send: not_sent)');
  await waitFor(() =>
    expect(reports(fetch)).toEqual([{ action: 'send', code: 'not_sent', message: 'Message not sent' }]),
  );
  vi.unstubAllGlobals();
});
