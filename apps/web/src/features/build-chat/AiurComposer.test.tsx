import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { expect, it, vi } from 'vitest';
import type { AiurComposer as ComposerElement } from '@aiur/conversation';
import { MAX_CHAT_ATTACHMENTS } from '@ogm/contracts/browser';
import type { VoiceClientOptions } from '@ogm/voice-client';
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
  voiceOptions: undefined as VoiceClientOptions | undefined,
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
      constructor(options: VoiceClientOptions) {
        for (const name of fake.listeners.keys()) {
          if (name.startsWith('voice:')) fake.listeners.delete(name);
        }
        fake.voiceLevel = options.onLevel;
        fake.voiceOptions = options;
      }
      on(name: string, callback: (value: unknown) => void) {
        fake.listeners.set(`voice:${name}`, callback);
        return () => fake.listeners.delete(`voice:${name}`);
      }
      startFromGesture = fake.start;
      end = fake.end;
      sendText = fake.sendText;
      setMuted = fake.voiceMuted;
      playbackProgress = () => undefined;
    },
  };
});
vi.mock('./voice', () => ({
  connectDictation: vi.fn(),
  voiceReconnectToken: vi.fn().mockResolvedValue('renewed token'),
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
const executorTarget = { kind: 'executor' as const, game_id: 'core' as const, creator_id: 'creator' };

function micButton(composer: ComposerElement) {
  return composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
}

function composerButton(composer: ComposerElement, part: string) {
  return composer.shadowRoot!.querySelector<HTMLButtonElement>(`[part="${part}"]`)!;
}

async function switchToLive(composer: ComposerElement, text = '') {
  if (!composer.hasAttribute('data-recording')) fireEvent.click(micButton(composer));
  const voice = composerButton(composer, 'voice');
  await waitFor(() => expect(voice).toHaveAttribute('aria-label', 'Talk live'));
  expect(voice.hidden).toBe(false);
  fireEvent.click(voice);
  act(() => fake.listeners.get('transcript')!({ kind: 'final', text }));
}

it('keeps a short microphone tap recording when event delivery is delayed', async () => {
  fake.dictationEnd.mockClear();
  const { container } = render(<AiurComposer jobId="draft" dictationTarget={voiceTarget} postText={vi.fn()} />);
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
  const add = composerButton(composer, 'attach');
  await waitFor(() => expect(add).not.toHaveAttribute('hidden'));
  fireEvent.click(add);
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

it('starts a draft build from a large text paste', async () => {
  const startJob = vi.fn().mockResolvedValue('job-1');
  const postText = vi.fn().mockResolvedValue(undefined);
  const uploadAttachment = vi.fn().mockResolvedValue({ id: 'paste-1' });
  const { container } = render(
    <AiurComposer jobId="draft" startJob={startJob} postText={postText} uploadAttachment={uploadAttachment} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  const input = composer.shadowRoot!.querySelector('textarea')!;
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  Object.defineProperty(picker, 'files', { writable: true, value: [] });
  vi.stubGlobal(
    'DataTransfer',
    class {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    },
  );
  try {
    fireEvent.paste(input, { clipboardData: { items: [], getData: () => 'a'.repeat(1_501) } });
    await waitFor(() => expect(composer.attachments).toHaveLength(1));
  } finally {
    vi.unstubAllGlobals();
  }

  await act(async () => expect(await composer.send()).toBe(true));
  expect(startJob).toHaveBeenCalledWith('Pasted text attached.');
  expect(uploadAttachment).toHaveBeenCalledWith(
    'job-1',
    expect.objectContaining({ name: 'pasted-text.txt' }),
    'text/plain',
  );
  expect(postText).toHaveBeenCalledWith('job-1', '', ['paste-1']);
});

it('requires an instruction before starting a draft build with a picked file', async () => {
  const startJob = vi.fn().mockResolvedValue('job-1');
  const postText = vi.fn();
  const { container } = render(<AiurComposer jobId="draft" startJob={startJob} postText={postText} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  const files = [new File(['picked file'], 'pasted-text.txt', { type: 'text/plain' })];
  fireEvent.change(picker, { target: { files } });
  await waitFor(() => expect(composer.attachments).toHaveLength(1));

  await act(async () => expect(await composer.send()).toBe(false));
  expect(screen.getByRole('alert')).toHaveTextContent('Write a message to start the build.');
  expect(startJob).not.toHaveBeenCalled();
  expect(postText).not.toHaveBeenCalled();
  expect(composer.attachments).toHaveLength(1);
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

it('limits the file picker and reuses uploaded attachments after a failed send', async () => {
  vi.stubGlobal(
    'DataTransfer',
    class {
      files: File[] = [];
      items = { add: (file: File) => this.files.push(file) };
    },
  );
  try {
    const files = Array.from(
      { length: MAX_CHAT_ATTACHMENTS + 1 },
      (_, index) => new File(['note'], `note-${index}.txt`, { type: 'text/plain' }),
    );
    const uploadAttachment = vi.fn(async (_job, file: File) => ({
      id: file.name,
      kind: 'text' as const,
      name: file.name,
      mime: 'text/plain' as const,
      bytes: file.size,
    }));
    const postText = vi.fn().mockRejectedValueOnce(new Error('Send failed')).mockResolvedValue(undefined);
    const { container } = render(
      <AiurComposer jobId="job-1" postText={postText} uploadAttachment={uploadAttachment} />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
    fireEvent.change(picker, { target: { files } });
    await waitFor(() => expect(composer.attachments).toHaveLength(MAX_CHAT_ATTACHMENTS));

    await act(async () => expect(await composer.send()).toBe(false));
    await act(async () => expect(await composer.send()).toBe(true));
    const ids = files.slice(0, MAX_CHAT_ATTACHMENTS).map(({ name }) => name);
    expect(postText.mock.calls).toEqual([
      ['job-1', '', ids],
      ['job-1', '', ids],
    ]);
    expect(uploadAttachment).toHaveBeenCalledTimes(MAX_CHAT_ATTACHMENTS);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('waits for the remaining attachment uploads before allowing a retry', async () => {
  const slow = new File(['slow'], 'slow.txt', { type: 'text/plain' });
  const flaky = new File(['flaky'], 'flaky.txt', { type: 'text/plain' });
  let finishSlowUpload!: () => void;
  const slowUpload = new Promise<void>((resolve) => {
    finishSlowUpload = resolve;
  });
  let failedOnce = false;
  const uploadAttachment = vi.fn(async (_job, file: File) => {
    if (file === slow) await slowUpload;
    if (file === flaky && !failedOnce) {
      failedOnce = true;
      throw new Error('Upload failed');
    }
    return { id: file.name, kind: 'text' as const, name: file.name, mime: 'text/plain' as const, bytes: file.size };
  });
  const postText = vi.fn().mockResolvedValue(undefined);
  const { container } = render(<AiurComposer jobId="job-1" postText={postText} uploadAttachment={uploadAttachment} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  fireEvent.change(picker, { target: { files: [slow, flaky] } });
  await waitFor(() => expect(composer.attachments).toHaveLength(2));

  await act(async () => fireEvent.click(composerButton(composer, 'send')));
  expect(failedOnce).toBe(true);
  expect(composer).toHaveAttribute('aria-busy', 'true');

  await act(async () => finishSlowUpload());
  expect(composer).not.toHaveAttribute('aria-busy');
  expect(postText).not.toHaveBeenCalled();
  await act(async () => expect(await composer.send()).toBe(true));
  expect(uploadAttachment.mock.calls.map(([, file]) => file.name)).toEqual(['slow.txt', 'flaky.txt', 'flaky.txt']);
  expect(postText).toHaveBeenCalledExactlyOnceWith('job-1', '', ['slow.txt', 'flaky.txt']);
});

it('uploads the file again after a post refuses its attachment id', async () => {
  const file = new File(['note'], 'note.txt', { type: 'text/plain' });
  const uploadAttachment = vi.fn().mockResolvedValueOnce({ id: 'refused' }).mockResolvedValueOnce({ id: 'fresh' });
  const postText = vi
    .fn()
    .mockRejectedValueOnce(new apiClient.ApiError(422, { error: 'attachment_not_found' }))
    .mockResolvedValue(undefined);
  const { container } = render(<AiurComposer jobId="job-1" postText={postText} uploadAttachment={uploadAttachment} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  fireEvent.change(picker, { target: { files: [file] } });
  await waitFor(() => expect(composer.attachments).toHaveLength(1));

  await act(async () => expect(await composer.send()).toBe(false));
  await act(async () => expect(await composer.send()).toBe(true));
  expect(postText.mock.calls).toEqual([
    ['job-1', '', ['refused']],
    ['job-1', '', ['fresh']],
  ]);
  expect(uploadAttachment).toHaveBeenCalledTimes(2);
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

it('keeps a typed draft when dictation fails during send before any transcript arrives', async () => {
  const postText = vi.fn();
  const { container } = render(
    <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={postText} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  const input = composer.shadowRoot!.querySelector('textarea')!;
  fireEvent.input(input, { target: { value: 'Make this button' } });
  await act(async () => void fireEvent.click(micButton(composer)));

  await act(async () => {
    const sending = composer.send();
    fake.listeners.get('error')!({ code: 'socket_error', message: 'Dictation connection closed' });
    expect(await sending).toBe(false);
  });
  expect(postText).not.toHaveBeenCalled();
  expect(composer.value).toBe('Make this button');
  expect(screen.getByRole('alert')).toHaveTextContent('Review the dictation before continuing.');
  fireEvent.input(input, { target: { value: 'Make this button larger' } });
  await act(async () => void (await composer.send()));
  expect(postText).toHaveBeenCalledExactlyOnceWith('executor-thread', 'Make this button larger', undefined);
});

it.each([true, false])('allows complete re-dictation when it replaces the interrupted draft: %s', async (replace) => {
  const postText = vi.fn();
  const { container } = render(
    <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={postText} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  const input = composer.shadowRoot!.querySelector('textarea')!;
  fireEvent.click(micButton(composer));
  await act(async () => {
    fake.listeners.get('transcript')!({ kind: 'partial', text: 'Unconfirmed words' });
    fake.listeners.get('error')!({ code: 'incomplete_transcript', message: 'Final words missing' });
  });
  expect(composer.value).toBe('Unconfirmed words');
  input.setSelectionRange(replace ? 0 : input.value.length, input.value.length);

  await act(async () => void fireEvent.click(micButton(composer)));
  await act(async () => {
    const sending = composer.send();
    fake.listeners.get('transcript')!({ kind: 'final', text: 'Replace the button' });
    expect(await sending).toBe(replace);
  });

  if (replace) expect(postText).toHaveBeenCalledExactlyOnceWith('executor-thread', 'Replace the button', undefined);
  else expect(postText).not.toHaveBeenCalled();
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

it('sends a settled dictation before starting a live call', async () => {
  fake.end.mockClear();
  fake.sendText.mockClear();
  const postText = vi.fn();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={postText} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  fireEvent.click(micButton(composer));
  await waitFor(() => expect(fake.listeners.get('transcript')).toBeDefined());
  fireEvent.click(composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="stop"]')!);
  await waitFor(() => expect(micButton(composer).hidden).toBe(false));
  fireEvent.click(micButton(composer));
  act(() => fake.listeners.get('transcript')!({ kind: 'final', text: 'Make it brighter' }));
  await waitFor(() => expect(composer.value).toBe('Make it brighter'));
  await act(async () => expect(await composer.send()).toBe(true));
  expect(postText).toHaveBeenCalledWith('draft', 'Make it brighter', undefined);
  expect(composer.value).toBe('');
  await switchToLive(composer);
  await waitFor(() => expect(composer.hasAttribute('data-live-call')).toBe(true));
  act(() => fake.listeners.get('voice:state')!({ capabilities: { text: true } }));
  expect(fake.sendText).not.toHaveBeenCalled();
  const end = composerButton(composer, 'cancel');
  expect(end).toHaveAttribute('aria-label', 'Close voice');
  expect(end.hidden).toBe(false);
  fireEvent.click(end);
  await waitFor(() => expect(fake.end).toHaveBeenCalled());
});

it('dictates on the mic tap and carries the transcript into live voice', async () => {
  fake.start.mockClear();
  fake.sendText.mockClear();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  const voice = composerButton(composer, 'voice');
  await waitFor(() => expect(micButton(composer)).toHaveAttribute('aria-label', 'Voice'));
  expect(voice.hidden).toBe(true);

  fireEvent.click(micButton(composer));
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
  expect(fake.start).not.toHaveBeenCalled();
  act(() =>
    fake.listeners.get('transcript')!({
      kind: 'partial',
      text: 'Make it brighter',
      settled: 'Make it',
      interim: 'brighter',
    }),
  );
  const caption = composer.shadowRoot!.querySelector('[part="voice-caption"]')!;
  expect(caption).toHaveTextContent('Make it brighter');
  expect(caption.querySelector('.voice-caption-interim')).toHaveTextContent('brighter');

  await switchToLive(composer, 'Make it brighter');
  await waitFor(() => expect(voice).toHaveAttribute('aria-pressed', 'true'));
  act(() => fake.listeners.get('voice:state')!({ capabilities: { text: true } }));
  expect(fake.sendText).toHaveBeenCalledExactlyOnceWith('Make it brighter');

  fake.end.mockImplementationOnce(() => fake.listeners.get('voice:ended')?.({ reason: 'user_end' }));
  fireEvent.click(voice);
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
  expect(voice).toHaveAttribute('aria-pressed', 'false');
});

it('keeps a pending Executor message from losing a new draft or attachment', async () => {
  let finishPost!: () => void;
  const postText = vi.fn(() => new Promise<void>((resolve) => (finishPost = resolve)));
  const { container } = render(
    <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={postText} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  composer.value = 'Adjust the button.';
  const sending = composer.send();
  await waitFor(() => expect(postText).toHaveBeenCalledOnce());

  const input = composer.shadowRoot!.querySelector('textarea')!;
  const attach = composerButton(composer, 'attach');
  expect(input).toBeDisabled();
  expect(attach).toBeDisabled();
  expect(micButton(composer)).toBeDisabled();
  const picker = composer.shadowRoot!.querySelector('input[type="file"]')!;
  fireEvent.change(picker, { target: { files: [new File(['next'], 'next.txt', { type: 'text/plain' })] } });
  expect(composer.attachments).toEqual([]);

  finishPost();
  expect(await sending).toBe(true);
  expect(input).toBeEnabled();
  expect(attach).toBeEnabled();
  fireEvent.click(micButton(composer));
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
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

it('starts Executor voice with a stable session target and shows interim speech until it reaches the thread', async () => {
  const { probeVoice } = await import('./voice');
  fake.sendText.mockClear();
  const point = {
    context: {
      screen: '/all',
      element: { component: 'GlassButton', viewport: '390x844@3x', build: 'example' },
    },
    attachment: { upload_id: 'up_1', kind: 'screenshot' as const, mime_type: 'image/png' as const },
  };
  const delivered = vi.fn();
  const close = vi.fn();
  const { container } = render(
    <AiurComposer
      jobId="executor-thread"
      voiceTarget={executorTarget}
      postText={vi.fn()}
      openExecutorVoice={() => ({ point: async () => point, hasPendingPoint: () => false, delivered, close })}
    />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(async () => {
    await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Adjust the button.' });
  });
  const options = fake.voiceOptions!;
  expect(options.target).toEqual({ ...executorTarget, session_id: expect.stringMatching(/^[a-f0-9-]{36}$/) });
  expect(options.playAgentAudio).toBe(false);
  expect(typeof options.token === 'function' && (await options.token())).toBe('token');
  expect(probeVoice).toHaveBeenLastCalledWith(options.target, { executor_point: point, reauthenticate: true });
  expect(fake.listeners.has('voice:agent_text')).toBe(false);
  const receipt = { type: 'delivery', draft_id: 'turn-1', status: 'queued', request_id: 4, input: 'text' };
  const listening = { state: 'listening', capabilities: { text: true } };
  act(() => fake.listeners.get('voice:state')!(listening));
  await options.reconnectToken!();
  const interim = { type: 'transcript', kind: 'partial', text: 'Adjust the button.', turn_id: 'turn-1' };
  act(() => fake.listeners.get('voice:transcript')!(interim));
  const caption = composer.shadowRoot!.querySelector('[part="voice-caption"]');
  expect(caption).toHaveTextContent(interim.text);
  act(() => {
    fake.listeners.get('voice:transcript')!({ ...interim, kind: 'final' });
    fake.listeners.get('voice:state')!(listening);
    fake.listeners.get('voice:delivery')!(receipt);
  });
  expect(fake.sendText).toHaveBeenCalledExactlyOnceWith('Adjust the button.');
  expect(delivered).toHaveBeenCalledExactlyOnceWith(receipt);
  expect(caption).not.toHaveTextContent(interim.text);
  act(() => fake.listeners.get('voice:ended')!({ reason: 'user_end' }));
  expect(close).toHaveBeenCalledOnce();
  expect(composer.value).toBe('');
});

it.each([false, true])(
  'reauthenticates after an unauthorized Executor probe (session refreshed: %s)',
  async (refreshed) => {
    const { probeVoice } = await import('./voice');
    const probe = vi.mocked(probeVoice).mockResolvedValueOnce({ available: false, code: 'api_401' });
    let finishProbe!: () => void;
    probe.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finishProbe = () => {
            if (refreshed) resolve({ available: true, token: 'new', url: 'wss://example.test', expiresAt: '' });
            else reject(new apiClient.ApiError(401, { error: 'fresh_sign_in_required' }));
          };
        }),
    );
    fake.start.mockClear();
    const { container, findByRole } = render(
      <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={vi.fn()} />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    await act(async () => expect(composer.adapters.voice).toBeDefined());
    await switchToLive(composer, 'Adjust the button.');
    await waitFor(() => expect(probe).toHaveBeenLastCalledWith(executorTarget, { reauthenticate: true }));
    const input = composer.shadowRoot!.querySelector('textarea')!;
    expect(input).toBeDisabled();
    expect(composerButton(composer, 'attach')).toBeDisabled();
    expect(composerButton(composer, 'send')).toBeDisabled();
    await act(async () => finishProbe());
    expect(await findByRole('alert')).toHaveTextContent(refreshed ? '(voice: starting)' : '(voice: api_401)');
    expect(input).not.toBeDisabled();
    expect(composer.value).toBe('Adjust the button.');
    expect(fake.start).not.toHaveBeenCalled();
    if (refreshed) {
      await switchToLive(composer);
      await waitFor(() => expect(fake.start).toHaveBeenCalledOnce());
    }
  },
);

it('ends a failed pointed Executor call without automatically restoring an attempted message', async () => {
  fake.end.mockClear();
  const { container, findByRole } = render(
    <AiurComposer
      jobId="executor-thread"
      voiceTarget={executorTarget}
      postText={vi.fn()}
      openExecutorVoice={() => ({
        point: async () => undefined,
        hasPendingPoint: () => true,
        delivered: vi.fn(),
        close: vi.fn(),
      })}
    />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(async () => {
    await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Adjust the button.' });
  });
  act(() => {
    fake.listeners.get('voice:state')!({ state: 'listening', capabilities: { text: true } });
    fake.listeners.get('voice:delivery')!({ type: 'delivery', status: 'failed', input: 'text' });
  });
  expect(fake.end).toHaveBeenCalledOnce();
  expect(composer.value).toBe('');
  expect(await findByRole('alert')).toHaveTextContent(
    'The voice message may have arrived. Check the thread before resending. (send: delivery_unknown)',
  );
});

it('reports an Executor socket startup rejection and keeps words that were never sent', async () => {
  fake.end.mockClear();
  const close = vi.fn();
  const { container, findByRole } = render(
    <AiurComposer
      jobId="executor-thread"
      voiceTarget={executorTarget}
      postText={vi.fn()}
      openExecutorVoice={() => ({
        point: async () => undefined,
        hasPendingPoint: () => true,
        delivered: vi.fn(),
        close,
      })}
    />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(async () => {
    await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Adjust the button.' });
  });
  act(() => {
    fake.listeners.get('voice:error')!({ code: 'internal', message: 'Internal transport error.' });
    fake.listeners.get('voice:ended')!({ reason: 'user_end' });
  });
  expect(fake.end).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(composer.value).toBe('Adjust the button.');
  expect(await findByRole('alert')).toHaveTextContent('Voice could not start. (voice: internal)');
});

it.each([false, true])('reports a build voice socket error with an admitted session (%s)', async (ready) => {
  fake.end.mockClear();
  const { container } = render(
    <AiurComposer
      jobId="job-1"
      voiceTarget={{ ...voiceTarget, kind: 'build', job_id: 'job-1', ticket: '42' }}
      postText={vi.fn()}
    />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(async () => {
    await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Make it brighter.' });
  });
  if (!ready) fake.end.mockImplementationOnce(() => fake.listeners.get('voice:ended')?.({ reason: 'user_end' }));

  act(() => {
    if (ready) fake.listeners.get('voice:state')!({ state: 'listening' });
    fake.listeners.get('voice:error')!({ code: 'internal', message: 'Internal transport error.' });
  });

  expect(screen.getByRole('alert')).toHaveTextContent('(voice: internal)');
  expect(fake.end).toHaveBeenCalledTimes(ready ? 0 : 1);
  if (!ready) expect(composer.value).toBe('Make it brighter.');
});

it('ends Executor voice when a replacement socket rejects the session', async () => {
  fake.end.mockClear();
  const { container, findByRole } = render(
    <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={vi.fn()} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(async () => {
    await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' });
  });
  act(() => fake.listeners.get('voice:state')!({ state: 'listening', capabilities: { text: true } }));

  await expect(fake.voiceOptions!.reconnectToken!()).resolves.toBe('renewed token');
  act(() => fake.listeners.get('voice:error')!({ code: 'internal', message: 'Internal transport error.' }));

  expect(fake.end).toHaveBeenCalledOnce();
  expect(await findByRole('alert')).toHaveTextContent('Voice could not start. (voice: internal)');
});

it('keeps tagged assets in the draft until the Executor acknowledges the opening voice turn', async () => {
  const assetDraftKey = 'executor-voice-assets';
  const asset = { id: 't1:ssi/pine@1.0', name: 'Pine' };
  fake.sendText.mockClear();
  stageChatAssets(assetDraftKey, [asset]);
  try {
    const { container } = render(
      <AiurComposer
        jobId="executor-thread"
        assetDraftKey={assetDraftKey}
        voiceTarget={executorTarget}
        postText={vi.fn()}
      />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.adapters.voice).toBeDefined());
    await act(async () => {
      await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Use this tree.' });
    });
    act(() => fake.listeners.get('voice:state')!({ capabilities: { text: true } }));
    expect(fake.sendText).toHaveBeenCalledExactlyOnceWith('Asset IDs: ["t1:ssi/pine@1.0"]\n\nUse this tree.');
    expect(screen.getByRole('button', { name: 'Remove Pine' })).toBeInTheDocument();

    act(() => fake.listeners.get('voice:delivery')!({ status: 'delivered', input: 'text' }));
    expect(screen.queryByRole('button', { name: 'Remove Pine' })).toBeNull();
  } finally {
    resetChatAssetDrafts();
  }
});

it.each(['', 'Adjust the button.'])('ends an expired Executor call with restart guidance (%j)', async (initialText) => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  fake.end.mockClear();
  const close = vi.fn();
  const { container, findByRole } = render(
    <AiurComposer
      jobId="executor-thread"
      voiceTarget={executorTarget}
      postText={vi.fn()}
      openExecutorVoice={() => ({
        point: async () => undefined,
        hasPendingPoint: () => false,
        delivered: vi.fn(),
        close,
      })}
    />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await act(async () => {
    await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText });
  });
  act(() => fake.listeners.get('voice:state')!({ state: 'listening', capabilities: { text: true } }));
  fake.end.mockImplementationOnce(() => fake.listeners.get('voice:ended')?.({ reason: 'user_end' }));
  act(() => {
    fake.listeners.get('voice:error')!({
      code: 'session_expired',
      message: 'The voice session expired. Start another call.',
    });
  });

  expect(fake.end).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(composer).not.toHaveAttribute('data-live-call');
  expect(composer.value).toBe('');
  const alert = await findByRole('alert');
  expect(alert).toHaveTextContent('The voice session expired. Start another call.');
  expect(reports(fetch)).toContainEqual({
    action: 'voice',
    code: 'session_expired',
    message: 'The voice session expired. Start another call.',
    target_kind: 'executor',
  });
  if (initialText)
    expect(alert).toHaveTextContent('The voice message may have arrived. Check the thread before resending.');
});

it.each([
  { rejected: false, alert: 'The voice message may have arrived.', draft: '' },
  { rejected: true, alert: 'Message not sent.', draft: 'Adjust the button.' },
])(
  'only restores the opening after a definitive response (rejected: $rejected)',
  async ({ rejected, alert, draft }) => {
    const { container, findByRole } = render(
      <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={vi.fn()} />,
    );
    const composer = container.querySelector('aiur-composer') as ComposerElement;
    await waitFor(() => expect(composer.adapters.voice).toBeDefined());
    await act(async () => {
      await composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: 'Adjust the button.' });
    });
    act(() => {
      fake.listeners.get('voice:state')!({ state: 'listening', capabilities: { text: true } });
      if (rejected) fake.listeners.get('voice:error')!({ code: 'unsupported_frame', message: 'Text is unavailable.' });
      fake.listeners.get('voice:ended')!({ reason: 'user_end' });
    });
    expect(composer.value).toBe(draft);
    expect(await findByRole('alert')).toHaveTextContent(alert);
  },
);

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

it('shows the dictation waveform and keeps the microphone as a mute control during live voice', async () => {
  fake.voiceMuted.mockClear();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  fireEvent.click(micButton(composer));
  await waitFor(() => expect(composer.hasAttribute('data-recording')).toBe(true));
  const waveform = composer.shadowRoot!.querySelector<HTMLElement>('[part="waveform"]')!;
  fake.listeners.get('level')!(0.6);
  expect(waveform.hidden).toBe(false);
  expect(waveform.querySelector<HTMLElement>('i:last-child')?.style.transform).toBe('scaleY(0.60)');
  expect(mic.hidden).toBe(false);

  fireEvent.click(composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="stop"]')!);
  act(() => fake.listeners.get('transcript')!({ kind: 'final', text: 'Start run' }));
  await waitFor(() => expect(composer.value).toBe('Start run'));
  composer.value = '';
  await switchToLive(composer);
  await waitFor(() => expect(composer.hasAttribute('data-live-call')).toBe(true));
  await waitFor(() => expect(mic.getAttribute('aria-label')).toBe('Mute microphone'));
  expect(mic.hidden).toBe(false);
  fake.voiceLevel?.(0.8);
  expect(waveform.querySelector('i')?.style.transform).not.toBe('scaleY(0.1)');

  mic.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, composed: true, button: 0 }));
  expect(fake.voiceMuted).toHaveBeenCalledWith(true);
  expect(mic.getAttribute('aria-label')).toBe('Unmute microphone');
  expect(composer).toHaveAttribute('data-mic-muted');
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
    await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
    const text = 'Make the sky purple';
    fireEvent.click(micButton(composer));
    await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
    expect(estimateApi).not.toHaveBeenCalled();

    if (mode === 'live voice') {
      await switchToLive(composer);
      await waitFor(() => expect(composer).toHaveAttribute('data-voice-live'));
      fireEvent.input(composer.shadowRoot!.querySelector('textarea')!, { target: { value: text } });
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
      fireEvent.click(composerButton(composer, 'send'));
      if (mode === 'dictation') fake.listeners.get('transcript')!({ kind: 'final', text });
    });
    expect(startJob).toHaveBeenCalledWith(text);
  } finally {
    estimateApi.mockRestore();
  }
});

it.each(['Enter', 'Space'])('starts dictation with idle microphone %s and mutes during a live call', async (code) => {
  fake.voiceMuted.mockClear();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  const mic = composer.shadowRoot!.querySelector<HTMLButtonElement>('[part="mic"]')!;
  mic.focus();
  const activate = () => {
    mic.dispatchEvent(
      new KeyboardEvent('keydown', { key: code === 'Space' ? ' ' : 'Enter', code, bubbles: true, composed: true }),
    );
    fireEvent.click(mic, { detail: 0 });
  };

  activate();
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
  await switchToLive(composer);
  await waitFor(() => expect(composer.hasAttribute('data-live-call')).toBe(true));
  expect(fake.voiceMuted).not.toHaveBeenCalled();

  activate();
  expect(fake.voiceMuted).toHaveBeenCalledWith(true);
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

it('cancels dictation with Escape without posting the transcript', async () => {
  const postText = vi.fn();
  const { container } = render(<AiurComposer jobId="draft" voiceTarget={voiceTarget} postText={postText} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  fireEvent.click(micButton(composer));
  await waitFor(() => expect(composer).toHaveAttribute('data-recording'));
  act(() => fake.listeners.get('transcript')!({ kind: 'partial', text: 'Unsaved words' }));
  fireEvent.keyDown(composerButton(composer, 'cancel'), { key: 'Escape' });
  await waitFor(() => expect(composer).not.toHaveAttribute('data-recording'));
  expect(composer.value).toBe('');
  expect(postText).not.toHaveBeenCalled();
});

it('does not send a pending dictation after the composer closes', async () => {
  const postText = vi.fn();
  const { container, unmount } = render(<AiurComposer jobId="job-1" voiceTarget={voiceTarget} postText={postText} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  composer.value = 'Do this';
  fireEvent.click(micButton(composer));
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
  expect(input).toBeDisabled();
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow('already starting');
  finish();
  await first;
  expect(input).not.toBeDisabled();
  fake.listeners.get('voice:ended')!({});
  await expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).resolves.toBeDefined();
});

it('keeps the draft and restores the mic when a call ends during startup', async () => {
  let finish: () => void = () => {};
  fake.start.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const { container } = render(
    <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={vi.fn()} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await switchToLive(composer, 'Adjust the button.');
  await waitFor(() => expect(composer.shadowRoot!.querySelector('textarea')).toBeDisabled());

  await act(async () => {
    fake.listeners.get('voice:ended')!({ reason: 'user_end' });
    finish();
  });

  expect(composer).not.toHaveAttribute('data-voice-live');
  expect(composer).not.toHaveAttribute('data-live-call');
  expect(composer.value).toBe('Adjust the button.');
  fireEvent.click(micButton(composer));
  expect(composer).toHaveAttribute('data-recording');
});

function reports(fetch: ReturnType<typeof vi.fn>) {
  return fetch.mock.calls
    .filter(([url]) => url === '/api/v1/voice/client-error')
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

it.each([voiceTarget, executorTarget])('shows a blocked microphone for $kind and reports it', async (target) => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { container, findByRole } = render(<AiurComposer jobId="draft" voiceTarget={target} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.dictation).toBeDefined());
  fireEvent.click(micButton(composer));
  await waitFor(() => expect(fake.listeners.get('error')).toBeDefined());
  fake.listeners.get('error')!({ code: 'mic_denied', message: 'Microphone permission denied.' });
  expect((await findByRole('alert')).textContent).toMatch(/^Microphone blocked\..*\(dictation: mic_denied\)$/);
  await waitFor(() =>
    expect(reports(fetch)).toEqual([
      { action: 'dictation', code: 'mic_denied', message: 'Microphone permission denied.', target_kind: target.kind },
    ]),
  );
  vi.unstubAllGlobals();
});

it.each([
  { target: voiceTarget, code: 'api_403' },
  { target: executorTarget, code: 'api_503' },
])('names an unavailable $target.kind voice token', async ({ target, code }) => {
  const { probeVoice } = await import('./voice');
  vi.mocked(probeVoice).mockRejectedValueOnce(code);
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { container, findByRole } = render(<AiurComposer jobId="draft" voiceTarget={target} postText={vi.fn()} />);
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.adapters.voice).toBeDefined());
  await waitFor(() =>
    expect(composer.adapters.voice!.start({ onEnd: vi.fn(), initialText: '' })).rejects.toThrow('unavailable'),
  );
  await switchToLive(composer);
  expect((await findByRole('alert')).textContent).toBe(`Voice unavailable. (voice: ${code})`);
  await waitFor(() =>
    expect(reports(fetch)).toEqual([
      { action: 'voice', code, message: 'Voice is unavailable', target_kind: target.kind },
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

it('reports a failed Executor send with its cause', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const error = Object.assign(new Error('Core daemon unavailable'), { code: 'api_503' });
  const { container, findByRole } = render(
    <AiurComposer jobId="executor-thread" voiceTarget={executorTarget} postText={vi.fn().mockRejectedValue(error)} />,
  );
  const composer = container.querySelector('aiur-composer') as ComposerElement;
  await waitFor(() => expect(composer.onSend).toBeTypeOf('function'));
  composer.value = 'Hello';
  await composer.send();
  expect((await findByRole('alert')).textContent).toBe('Message not sent. (send: api_503)');
  await waitFor(() =>
    expect(reports(fetch)).toContainEqual({
      action: 'send',
      code: 'api_503',
      message: 'Core daemon unavailable',
      target_kind: 'executor',
    }),
  );
  vi.unstubAllGlobals();
});
