import { useEffect, useId, useRef, useState, type ComponentProps, type RefObject } from 'react';
import { Dictation, VoiceClient, type ServerFrame } from '@ogm/voice-client';
import type { VoiceTarget } from '@ogm/contracts';
import { MAX_CHAT_ATTACHMENTS } from '@ogm/contracts/browser';
import type { AiurComposer as ComposerElement, ComposerErrorDetail } from '@aiur/conversation';
import {
  attachmentType,
  inlineTextAttachment,
  isLargeTextPaste,
  uploadChatAttachment,
  type UploadAttachment,
} from './attachments';
import type { Composer } from './Composer';
import { ComposerVoiceTranscript } from './ComposerVoiceTranscript';
import { emptyVoiceTranscript, reduceVoiceTranscript, unpublishedVoiceTurns, voiceTurns } from './voice-transcript';
import { VoiceLive } from './VoiceLive';
import { codedError, describeComposerError, reportComposerError } from './composer-errors';
import { drawComposerWave } from './composer-wave';
import { connectDictation, probeVoice, voiceProbeFailure, voiceReconnectToken, type VoiceAvailability } from './voice';
import type { StreamedChatMessage } from './stream';
import { beginLiveVoice } from '../voice-preferences/live';
import { ReadAloudToggle } from '../voice-preferences/ReadAloudToggle';
import { readChatAssets, removeChatAssets, withChatAssetIds, type ChatAsset } from './asset-draft';
import type { ComposerAssetGame } from './ComposerAssetDrawer';
import { ComposerAssetInput } from './ComposerAssetInput';

type Props = Pick<ComponentProps<typeof Composer>, 'jobId' | 'voiceTarget' | 'postText' | 'onPosted'> & {
  startJob?(text: string, assets?: readonly ChatAsset[]): Promise<string | undefined>;
  reading?: 'inline' | 'stacked';
  dictationTarget?: VoiceTarget;
  wasAdmissionReused?: () => boolean;
  onOptimistic?: (message: StreamedChatMessage) => void;
  onFailed?: (messageId: string) => void;
  uploadAttachment?: UploadAttachment;
  publishedChat?: readonly StreamedChatMessage[];
  /** Conversations whose replies can be read aloud show that action here. */
  readAloud?: boolean;
  draftRef?: RefObject<ComposerElement | null>;
  draftOnly?: boolean;
  placeholder?: string;
  initialDraft?: string;
  attachmentsEnabled?: boolean;
  assetDraftKey?: string;
  assetGame?: ComposerAssetGame;
  taggedMessageLimit?: number;
  inlineTextAttachments?: boolean;
  /** The voice conversation's target is on its way: the switch to voice shows now and says so until it lands. */
  voicePending?: boolean;
};

/** Host adapters for the pinned upstream composer; no provider credentials enter the component. */
export function AiurComposer({
  jobId,
  voiceTarget,
  dictationTarget,
  wasAdmissionReused,
  postText,
  startJob,
  onPosted,
  onOptimistic,
  onFailed,
  uploadAttachment = uploadChatAttachment,
  publishedChat,
  reading = 'inline',
  readAloud = false,
  draftRef,
  draftOnly = false,
  placeholder = 'Message',
  initialDraft = '',
  attachmentsEnabled = true,
  assetDraftKey,
  assetGame,
  taggedMessageLimit = 8_000,
  inlineTextAttachments = false,
  voicePending = false,
}: Props) {
  const ref = useRef<ComposerElement>(null);
  const returnVoiceFocus = useRef(false);
  const showVoiceButton = useRef<HTMLButtonElement>(null);
  const instance = useId();
  const assetsKey = assetDraftKey ?? instance;
  const sending = useRef(false);
  const voiceRef = useRef<VoiceClient | undefined>(undefined);
  const releaseLiveRef = useRef<(() => void) | undefined>(undefined);
  const microphoneMuted = useRef(false);
  const toggleComposerMicrophone = useRef<() => void>(undefined);
  const voiceStarting = useRef(false);
  const messagesBeforeVoice = useRef<ReadonlySet<string>>(new Set());
  const cancelDictation = useRef<(() => void) | undefined>(undefined);
  const activeDictation = useRef<Dictation | undefined>(undefined);
  const dictationFailed = useRef(false);
  const preparedCapture = useRef<AudioContext | undefined>(undefined);
  const preparedTimer = useRef<number | undefined>(undefined);
  const voiceAvailability = useRef<VoiceAvailability>({ available: false });
  const pendingAdmission = useRef<{ text: string; jobId: string } | undefined>(undefined);
  const admissionInFlight = useRef(false);
  const lastAdmittedJob = useRef<string | undefined>(undefined);
  const lastVoiceSession = useRef<string | undefined>(undefined);
  const initialDraftApplied = useRef(false);
  const callbacks = useRef({
    postText,
    startJob,
    onPosted,
    onOptimistic,
    onFailed,
    uploadAttachment,
    wasAdmissionReused,
    publishedChat,
  });
  callbacks.current = {
    postText,
    startJob,
    onPosted,
    onOptimistic,
    onFailed,
    uploadAttachment,
    wasAdmissionReused,
    publishedChat,
  };
  const [error, setError] = useState('');
  const [voiceStartedAt, setVoiceStartedAt] = useState<number>();
  const [voiceFullScreen, setVoiceFullScreen] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<'connecting' | 'listening' | 'speaking'>('connecting');
  const [voiceTranscript, setVoiceTranscript] = useState(emptyVoiceTranscript);
  const showVoice = voiceStartedAt !== undefined && voiceFullScreen;
  useEffect(() => {
    if (showVoice || !returnVoiceFocus.current) return;
    returnVoiceFocus.current = false;
    (showVoiceButton.current ?? ref.current?.shadowRoot?.querySelector<HTMLElement>('[part="mic"]'))?.focus();
  }, [showVoice, voiceStartedAt]);
  useEffect(
    () => () => {
      voiceRef.current?.end();
      releaseLiveRef.current?.();
      releaseLiveRef.current = undefined;
      cancelDictation.current?.();
      window.clearTimeout(preparedTimer.current);
      if (typeof preparedCapture.current?.close === 'function') void preparedCapture.current.close();
      preparedCapture.current = undefined;
    },
    [],
  );
  useEffect(() => {
    let active = true;
    if (voiceTarget?.kind === 'edit' && lastVoiceSession.current !== voiceTarget.session_id) {
      lastVoiceSession.current = voiceTarget.session_id;
      lastAdmittedJob.current = undefined;
    }
    voiceAvailability.current = { available: false, code: 'starting' };
    const refresh = () => {
      if (voiceTarget)
        void probeVoice(voiceTarget)
          .then((value) => {
            if (active) voiceAvailability.current = value;
          })
          .catch((error: unknown) => {
            /* A failed refresh keeps a token that still works. */
            if (active && !voiceAvailability.current.available) voiceAvailability.current = voiceProbeFailure(error);
          });
    };
    refresh();
    const timer = window.setInterval(refresh, 240_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [voiceTarget]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (draftRef) draftRef.current = element;
    if (draftOnly) element.value = initialDraft;
    // A saved request (Limit reached, #2255) fills the box once; later re-runs keep whatever the creator typed.
    else if (initialDraft && !initialDraftApplied.current) element.value = initialDraft;
    initialDraftApplied.current = true;
    const style = document.createElement('style');
    style.textContent =
      reading === 'inline'
        ? `
      .card { display:grid; gap:0; }
      .attachments { flex-basis:100%; }
      .row { display:flex; flex-wrap:nowrap; align-items:center; gap:8px; }
      .spacer { display:none; }
      .attach, .cancel { order:0; }
      textarea { order:1; flex:1 1 0; flex-basis:0; min-width:0; padding-inline:4px; overflow-wrap:break-word; word-break:normal; white-space:pre-wrap; }
      :host([data-recording]) textarea { flex:1 1 0; flex-basis:0; padding-inline:4px; }
      :host([data-recording]) .row, :host([data-voice-live]) .row { display:grid; grid-template-columns:40px minmax(0,1fr) 40px 40px 40px; grid-template-rows:auto auto; align-items:center; gap:8px; }
      :host([data-recording]) textarea, :host([data-voice-live]) textarea { grid-column:1 / -1; grid-row:1; width:100%; min-width:0; max-width:100%; box-sizing:border-box; padding-inline:4px; overflow-wrap:break-word; word-break:normal; white-space:pre-wrap; }
      :host([data-recording]) .cancel, :host([data-voice-live]) .cancel { grid-column:1; grid-row:2; }
      :host([data-recording]) .wave, :host([data-voice-live]) .wave { grid-column:2; grid-row:2; width:100%; min-width:0; flex:none; }
      :host([data-recording]) .voice, :host([data-voice-live]) .voice { grid-column:3; grid-row:2; }
      :host([data-recording]) .mic, :host([data-voice-live]) .mic { grid-column:4; grid-row:2; }
      :host([data-recording]) .send, :host([data-voice-live]) .send { grid-column:5; grid-row:2; }
      .wave i { background:var(--blue-b); }
      .stop { display:none !important; }
      .wave { order:2; }
      :host([data-voice-live]) .wave { display:flex !important; }
      @media (prefers-reduced-motion:no-preference) {
        :host([data-recording]:not([data-mic-muted])) .wave i, :host([data-voice-live]:not([data-mic-muted])) .wave i { transition:transform 80ms linear; }
      }
      @media (prefers-reduced-motion:reduce) {
        :host([data-recording]:not([data-mic-muted])) .wave i, :host([data-voice-live]:not([data-mic-muted])) .wave i { transition:none; }
      }
      .voice { order:3; opacity:0; transform:translateX(6px); transition:opacity 160ms ease, transform 160ms ease; }
      :host([data-recording]) .voice, :host([data-voice-live]) .voice { opacity:1; transform:translateX(0); }
      .mic { order:4; position:relative; }
      :host([data-recording]) .mic, :host([data-voice-live]) .mic { display:inline-grid !important; }
      .mic[data-muted='true']::after { content:''; position:absolute; width:2px; height:25px; border-radius:2px; background:currentColor; transform:rotate(-45deg); }
      .send { order:5; }
      button { border:0; border-radius:999px; box-shadow:none; }
      button[aria-pressed='true'] { animation:none; box-shadow:none; }
      button.send:disabled { opacity:1; }
      :host(:not([data-recording]):not([data-voice-live])) .voice { display:none; }
    `
        : '';
    style.textContent += '\n:host([data-mic-muted]) .wave i { transition:none; }';
    if (draftOnly) style.textContent += '\n.attach, .send, .voice { display:none !important; }';
    element.shadowRoot?.append(style);
    element.classList.add('build-chat-aiur-composer');
    const composerProperties: Record<string, string> = {
      '--aiur-composer-bg': 'var(--glass-fill)',
      '--aiur-composer-fg': 'var(--ink)',
      '--aiur-composer-muted': 'var(--muted)',
      '--aiur-composer-line': 'var(--rule)',
      '--aiur-composer-button-bg': 'var(--paper-2)',
      '--aiur-composer-accent': 'var(--blue-b)',
      '--aiur-composer-on-accent': 'var(--ink)',
      '--aiur-composer-focus': 'var(--blue-b)',
      '--aiur-composer-radius': '28px',
      '--aiur-composer-font': 'Nunito, system-ui, sans-serif',
      '--aiur-composer-shadow': 'var(--pop)',
      '--aiur-composer-button-size': '40px',
    };
    for (const [property, value] of Object.entries(composerProperties)) element.style.setProperty(property, value);
    const cardStyle = document.createElement('style');
    cardStyle.textContent = `
      aiur-composer.build-chat-aiur-composer::part(card) { gap:0; padding:5px; border-top:1px solid var(--glass-edge); border-right:1px solid var(--shadow-color-strong); border-bottom:1px solid var(--glass-edge); border-left:1px solid var(--shadow-color-strong); background:var(--glass-fill); box-shadow:var(--pop); -webkit-backdrop-filter:var(--glass); backdrop-filter:var(--glass); }
      aiur-composer.build-chat-aiur-composer::part(actions) { flex-wrap:nowrap; gap:8px; align-items:center; }
      aiur-composer.build-chat-aiur-composer::part(attach), aiur-composer.build-chat-aiur-composer::part(mic), aiur-composer.build-chat-aiur-composer::part(voice), aiur-composer.build-chat-aiur-composer::part(cancel) { color:var(--ink); border:0; background:var(--paper-2); box-shadow:none; }
      aiur-composer.build-chat-aiur-composer::part(input) { color:var(--ink); }
      aiur-composer.build-chat-aiur-composer::part(input)::placeholder { color:var(--muted); }
      aiur-composer.build-chat-aiur-composer::part(send) { color:var(--ink); background:var(--blue-b); }
      aiur-composer.build-chat-aiur-composer[data-recording]::part(mic), aiur-composer.build-chat-aiur-composer[data-voice-live]::part(mic) { color:var(--ink); background:var(--blue-b); }
      aiur-composer.build-chat-aiur-composer::part(voice)[aria-pressed='true'] { color:var(--ink); background:var(--blue-b); }
    `;
    element.after(cardStyle);
    const input = element.shadowRoot?.querySelector('textarea');
    const edited = () => {
      dictationFailed.current = false;
    };
    input?.addEventListener('input', edited);
    const fileInput = element.shadowRoot?.querySelector<HTMLInputElement>('input[type="file"]');
    const microphone = element.shadowRoot?.querySelector<HTMLButtonElement>('[part="mic"]');
    const twoWay = element.shadowRoot?.querySelector<HTMLButtonElement>('[part="voice"]');
    const discardPrepared = () => {
      window.clearTimeout(preparedTimer.current);
      if (typeof preparedCapture.current?.close === 'function') void preparedCapture.current.close();
      preparedCapture.current = undefined;
    };
    const prepareVoiceCapture = (event: Event) => {
      if (!twoWay || !event.composedPath().includes(twoWay) || !element.hasAttribute('data-recording')) return;
      discardPrepared();
      try {
        preparedCapture.current = new AudioContext();
        void preparedCapture.current.resume().catch(() => {});
        preparedTimer.current = window.setTimeout(discardPrepared, 30_000);
      } catch {
        discardPrepared();
      }
    };
    element.addEventListener('click', prepareVoiceCapture, true);
    const transcriptionTarget = dictationTarget ?? voiceTarget;
    const dictation =
      transcriptionTarget && Dictation.isSupported()
        ? new Dictation({ connection: () => connectDictation(transcriptionTarget) })
        : undefined;
    if (twoWay)
      twoWay.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 7.5h9a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2h-5l-4 3v-4a2 2 0 0 1-2-2V9.5a2 2 0 0 1 2-2Z" fill="var(--blue-b)" stroke="var(--blue-b)" stroke-width="1.5"/><path d="M12 3.5h7.5A2 2 0 0 1 21.5 5.5V11a2 2 0 0 1-2 2H18v4l-4-4h-2a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z" fill="none" stroke="var(--ink)" stroke-width="2"/></svg>`;
    const isVoiceActive = () => element.hasAttribute('data-recording') || element.hasAttribute('data-voice-live');
    const syncMicrophone = () => {
      if (!microphone) return;
      const shouldHide = !isVoiceActive() && !dictation;
      if (microphone.hidden !== shouldHide) microphone.hidden = shouldHide;
      if (isVoiceActive()) {
        microphone.setAttribute('aria-pressed', String(microphoneMuted.current));
        microphone.setAttribute('aria-label', microphoneMuted.current ? 'Unmute microphone' : 'Mute microphone');
        microphone.dataset.muted = String(microphoneMuted.current);
        element.toggleAttribute('data-mic-muted', microphoneMuted.current);
        microphone.style.opacity = microphoneMuted.current ? '0.58' : '1';
      } else {
        microphone.removeAttribute('aria-pressed');
        microphone.setAttribute('aria-label', 'Dictate');
        delete microphone.dataset.muted;
        element.removeAttribute('data-mic-muted');
        microphone.style.opacity = '';
        microphoneMuted.current = false;
      }
    };
    const toggleMicrophone = () => {
      const voice = voiceRef.current;
      if (!voice && !isVoiceActive()) return;
      microphoneMuted.current = !microphoneMuted.current;
      if (voice) {
        voice.setMuted(microphoneMuted.current);
        setVoiceMuted(microphoneMuted.current);
      } else (activeDictation.current ?? dictation)?.setMuted(microphoneMuted.current);
      if (microphoneMuted.current) drawComposerWave(element, 0);
      syncMicrophone();
    };
    toggleComposerMicrophone.current = toggleMicrophone;
    const microphonePointer = (event: Event) => {
      if (!microphone || !isVoiceActive() || !event.composedPath().includes(microphone)) return;
      const pointer = event as PointerEvent;
      if (pointer.button > 0) return;
      pointer.preventDefault();
      pointer.stopPropagation();
      toggleMicrophone();
    };
    const microphoneKeyboard = (event: Event) => {
      if (!microphone || !isVoiceActive() || !event.composedPath().includes(microphone)) return;
      if ((event as MouseEvent).detail !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      toggleMicrophone();
    };
    const stateObserver = new MutationObserver(syncMicrophone);
    stateObserver.observe(element, { attributes: true, attributeFilter: ['data-recording', 'data-voice-live'] });
    if (microphone) stateObserver.observe(microphone, { attributes: true, attributeFilter: ['hidden'] });
    syncMicrophone();
    element.addEventListener('pointerdown', microphonePointer, true);
    element.addEventListener('click', microphoneKeyboard, true);
    const draftKey = (event: KeyboardEvent) => {
      if (!draftOnly || event.key !== 'Enter' || event.shiftKey || event.isComposing || !input) return;
      event.preventDefault();
      event.stopPropagation();
      if (input.readOnly) return;
      input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    element.addEventListener('keydown', draftKey, true);
    const paste = (event: ClipboardEvent) => {
      if (draftOnly || !attachmentsEnabled) return;
      const clipboard = event.clipboardData;
      if (!clipboard || !fileInput) return;
      const pastedFiles = Array.from(clipboard.items)
        .map((item) => (item.kind === 'file' ? item.getAsFile() : null))
        .filter((file): file is File => file !== null);
      const text = clipboard.getData('text/plain');
      const files =
        pastedFiles.length > 0
          ? pastedFiles
          : text && isLargeTextPaste(text)
            ? [new File([text], 'pasted-text.txt', { type: 'text/plain' })]
            : [];
      const room = MAX_CHAT_ATTACHMENTS - element.attachments.length;
      const accepted = files.filter((file) => attachmentType(file)).slice(0, room);
      if (accepted.length === 0) return;
      event.preventDefault();
      const transfer = new DataTransfer();
      accepted.forEach((file) => transfer.items.add(file));
      fileInput.files = transfer.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    };
    input?.addEventListener('paste', paste);
    element.adapters = {
      upload: async (file) => {
        if (!attachmentType(file)) throw new Error('Unsupported attachment');
        return { name: file.name, file };
      },
      ...(dictation
        ? {
            dictation: {
              start: async ({ onPartial, onLevel }) => {
                dictationFailed.current = false;
                activeDictation.current = dictation;
                let hadDictationText = false;
                let resolveCancelled: () => void = () => {};
                let cleanup: () => void = () => {};
                let offLevel = () => {};
                const result = new Promise<string>((resolve, reject) => {
                  resolveCancelled = () => {
                    cleanup();
                    resolve('');
                  };
                  const offTranscript = dictation.on('transcript', (value) => {
                    if (value.kind !== 'final') {
                      hadDictationText = Boolean(value.text.trim());
                      onPartial(value.text);
                      // The vendor updates the textarea value without firing an input event.
                      element.dispatchEvent(new Event('input'));
                      return;
                    }
                    cleanup();
                    resolve(value.text);
                  });
                  const offError = dictation.on('error', (value) => {
                    dictationFailed.current = hadDictationText;
                    cleanup();
                    reject(codedError(value.code, value.message));
                  });
                  cleanup = () => {
                    offTranscript();
                    offError();
                    offLevel();
                    if (activeDictation.current === dictation) activeDictation.current = undefined;
                  };
                });
                offLevel = dictation.on('level', (level) => {
                  if (microphoneMuted.current) {
                    onLevel(0);
                    drawComposerWave(element, 0);
                  } else onLevel(level);
                });
                // The microphone or token can fail before the user releases the button.
                void result.catch(() => {});
                cancelDictation.current = () => {
                  dictation.cancel();
                  cleanup();
                  resolveCancelled();
                };
                dictation.pressStart();
                return {
                  stop: () => {
                    dictation.pressEnd();
                    return result;
                  },
                  cancel: () => cancelDictation.current?.(),
                };
              },
            },
          }
        : {}),
      ...(voiceTarget || voicePending
        ? {
            voice: {
              start: async ({ onEnd, initialText }) => {
                if (!voiceTarget) throw codedError('starting', 'The builder is still joining');
                if (dictationFailed.current)
                  throw codedError('incomplete_transcript', 'Review the dictation before continuing');
                if (!element.isConnected) throw codedError('cancelled', 'The conversation was closed');
                if (voiceStarting.current || voiceRef.current)
                  throw codedError('starting', 'Voice is already starting');
                if (
                  admissionInFlight.current ||
                  (lastAdmittedJob.current &&
                    voiceTarget.kind === 'edit' &&
                    voiceTarget.job_id !== lastAdmittedJob.current)
                )
                  throw codedError('starting', 'The conversation is starting');
                const available = voiceAvailability.current;
                if (!available.available)
                  throw codedError(available.code ?? 'voice_unavailable', 'Voice is unavailable');
                const openingAssets = readChatAssets(assetsKey);
                const openingMessage = withChatAssetIds(initialText, openingAssets);
                if (openingAssets.length) checkTaggedMessageLength(openingMessage.length, 8_000);
                setError('');
                const voice = new VoiceClient({
                  url: available.url,
                  token: available.token,
                  target: voiceTarget,
                  reconnectToken: () => voiceReconnectToken(voiceTarget),
                  onLevel: (level) => drawComposerWave(element, microphoneMuted.current ? 0 : level),
                  captureContext: preparedCapture.current,
                });
                preparedCapture.current = undefined;
                window.clearTimeout(preparedTimer.current);
                microphoneMuted.current = false;
                const existingMessageIds = new Set(callbacks.current.publishedChat?.map(({ id }) => id));
                let nextTranscript = emptyVoiceTranscript;
                let started = false;
                setVoiceMuted(false);
                setVoiceStatus('connecting');
                let openingPending = initialText;
                const restoreOpening = () => {
                  if (openingPending && element.isConnected) {
                    element.value = [openingPending, element.value.trim()].filter(Boolean).join(' ');
                    openingPending = '';
                  }
                };
                voiceStarting.current = true;
                const releaseLive = beginLiveVoice();
                releaseLiveRef.current = releaseLive;
                voiceRef.current = voice;
                voice.on('ended', (frame) => {
                  if (voiceRef.current !== voice) return;
                  if (showVoiceButton.current?.matches(':focus')) returnVoiceFocus.current = true;
                  voiceRef.current = undefined;
                  releaseLive();
                  if (releaseLiveRef.current === releaseLive) releaseLiveRef.current = undefined;
                  restoreOpening();
                  setVoiceStartedAt(undefined);
                  setVoiceFullScreen(false);
                  if (frame.reason === 'transport_lost') setError('Live voice disconnected. Try again.');
                  element.removeAttribute('data-recording');
                  onEnd();
                });
                const updateTranscript = (frame: ServerFrame) => {
                  if (voiceRef.current !== voice) return;
                  nextTranscript = reduceVoiceTranscript(nextTranscript, frame);
                  if (started) setVoiceTranscript(nextTranscript);
                };
                voice.on('transcript', updateTranscript);
                voice.on('agent_text', updateTranscript);
                voice.on('interrupted', updateTranscript);
                voice.on('error', (frame) => {
                  if (frame.code === 'mic_lost') setError(frame.message);
                });
                voice.on('state', (frame) => {
                  if (voiceRef.current !== voice) return;
                  if (frame.state === 'speaking' || frame.state === 'listening') setVoiceStatus(frame.state);
                });
                const offState = voice.on('state', (frame) => {
                  const capabilities = frame.capabilities as { text?: boolean } | undefined;
                  if (!capabilities?.text) return;
                  offState();
                  if ((openingPending || openingAssets.length) && voiceRef.current === voice) {
                    voice.sendText(openingMessage);
                    openingPending = '';
                    removeChatAssets(assetsKey, openingAssets);
                  }
                });
                try {
                  if (input) input.readOnly = true;
                  await voice.startFromGesture();
                  if (voiceRef.current !== voice) throw codedError('cancelled', 'The voice conversation ended');
                  started = true;
                  messagesBeforeVoice.current = existingMessageIds;
                  setVoiceTranscript(nextTranscript);
                  returnVoiceFocus.current = true;
                  setVoiceStartedAt(Date.now());
                  setVoiceFullScreen(true);
                } catch (error) {
                  releaseLive();
                  if (releaseLiveRef.current === releaseLive) releaseLiveRef.current = undefined;
                  voice.end();
                  if (voiceRef.current === voice) voiceRef.current = undefined;
                  throw error;
                } finally {
                  voiceStarting.current = false;
                  if (input) input.readOnly = false;
                }
                return {
                  stop: async () => {
                    restoreOpening();
                    voice.end();
                  },
                };
              },
            },
          }
        : {}),
    };
    const sendDraft: NonNullable<ComposerElement['onSend']> = async (text, attachments) => {
      if (dictationFailed.current) throw codedError('incomplete_transcript', 'Review the dictation before sending');
      if (!element.isConnected) throw codedError('cancelled', 'The conversation was closed');
      const { startJob, postText, onPosted, onOptimistic, onFailed, uploadAttachment, wasAdmissionReused } =
        callbacks.current;
      const taggedAssets = readChatAssets(assetsKey);
      const instruction = withChatAssetIds(text, taggedAssets, { instructionFirst: true });
      if (taggedAssets.length) {
        // An edit may reuse an existing job and post the full instruction to its chat.
        let length = instruction.length;
        checkTaggedMessageLength(length, taggedMessageLimit);
        if (inlineTextAttachments) {
          for (const { file } of attachments) {
            if (!(file instanceof File)) continue;
            const type = attachmentType(file);
            if (!type || type.startsWith('image/')) continue;
            length += 2 + (await inlineTextAttachment(file)).length;
            checkTaggedMessageLength(length, taggedMessageLimit);
          }
          if (!element.isConnected) throw codedError('cancelled', 'The conversation was closed');
        }
      }
      const initial =
        startJob && instruction && attachments.length === 0 ? optimisticMessage(jobId, instruction, []) : undefined;
      const opening = initial ? { ...initial, job_id: `pending:${initial.id}`, awaitingAdmission: true } : undefined;
      if (opening) onOptimistic?.(opening);
      let target: string | undefined = jobId;
      if (startJob) {
        if (pendingAdmission.current?.text === instruction) {
          target = pendingAdmission.current.jobId;
        } else {
          admissionInFlight.current = true;
          try {
            target = await (taggedAssets.length ? startJob(instruction, taggedAssets) : startJob(instruction));
            if (target) lastAdmittedJob.current = target;
          } catch (error) {
            if (opening) onFailed?.(opening.id);
            throw error;
          } finally {
            admissionInFlight.current = false;
          }
        }
      }
      if (!target) {
        if (opening) onFailed?.(opening.id);
        throw codedError('not_sent', 'Message not sent');
      }
      const separateText = !startJob || wasAdmissionReused?.() === true;
      const message = separateText ? withChatAssetIds(text, taggedAssets) : '';
      if (opening) onOptimistic?.({ ...opening, job_id: target, awaitingAdmission: !separateText });
      if (startJob) pendingAdmission.current = { text: instruction, jobId: target };
      const uploaded = await Promise.all(
        attachments.map(async (attachment) => {
          const file = attachment.file;
          if (!(file instanceof File)) throw new Error('Invalid attachment');
          const type = attachmentType(file);
          if (!type) throw new Error('Unsupported attachment');
          return uploadAttachment(target, file, type);
        }),
      );
      if (message || uploaded.length) {
        const optimistic =
          opening ??
          optimisticMessage(
            target,
            message,
            attachments.map(({ file }) => file as File),
          );
        if (!opening) onOptimistic?.(optimistic);
        try {
          const posted = await postText(target, message, uploaded.length ? uploaded.map(({ id }) => id) : undefined);
          if (posted && typeof posted === 'object' && 'id' in posted) {
            onFailed?.(optimistic.id);
            onPosted?.(posted as Parameters<NonNullable<Props['onPosted']>>[0]);
          }
        } catch (error) {
          onFailed?.(optimistic.id);
          throw error;
        }
      }
      if (taggedAssets.length) removeChatAssets(assetsKey, taggedAssets);
      pendingAdmission.current = undefined;
      setError('');
    };
    element.onSend = async (text, attachments) => {
      if (sending.current) throw codedError('not_sent', 'A message is already sending');
      sending.current = true;
      try {
        await sendDraft(text, attachments);
      } finally {
        sending.current = false;
      }
    };
    const onError = (event: Event) => {
      discardPrepared();
      const detail = (event as CustomEvent<ComposerErrorDetail>).detail;
      const failure = describeComposerError(detail);
      setError(failure.text);
      reportComposerError(
        detail.action,
        failure,
        (detail.action === 'dictation' ? transcriptionTarget : voiceTarget)?.kind,
      );
    };
    element.addEventListener('aiur-composer-error', onError);
    return () => {
      toggleComposerMicrophone.current = undefined;
      element.removeEventListener('aiur-composer-error', onError);
      element.removeEventListener('pointerdown', microphonePointer, true);
      element.removeEventListener('click', microphoneKeyboard, true);
      element.removeEventListener('keydown', draftKey, true);
      element.removeEventListener('click', prepareVoiceCapture, true);
      stateObserver.disconnect();
      cardStyle.remove();
      element.classList.remove('build-chat-aiur-composer');
      input?.removeEventListener('paste', paste);
      input?.removeEventListener('input', edited);
      style.remove();
      if (draftRef) draftRef.current = null;
    };
  }, [
    jobId,
    voiceTarget,
    voicePending,
    dictationTarget,
    reading,
    draftRef,
    draftOnly,
    initialDraft,
    attachmentsEnabled,
    assetsKey,
    inlineTextAttachments,
    taggedMessageLimit,
  ]);
  const turns = voiceTurns(voiceTranscript);
  return (
    <>
      <div className="build-chat-composer-stack">
        <ComposerVoiceTranscript
          turns={publishedChat ? unpublishedVoiceTurns(turns, publishedChat, messagesBeforeVoice.current) : turns}
          buttonRef={showVoiceButton}
          covered={showVoice}
          onShowVoice={
            voiceStartedAt === undefined
              ? undefined
              : () => {
                  returnVoiceFocus.current = true;
                  setVoiceFullScreen(true);
                }
          }
        />
        <ComposerAssetInput
          composer={ref}
          sending={sending}
          placeholder={placeholder}
          draftOnly={draftOnly}
          attachmentsEnabled={attachmentsEnabled}
          draftKey={assetsKey}
          game={assetGame}
        />
        {readAloud && <ReadAloudToggle />}
        {error && <p role="alert">{error}</p>}
      </div>
      {showVoice && (
        <VoiceLive
          turns={turns}
          status={voiceStatus}
          startedAt={voiceStartedAt}
          muted={voiceMuted}
          onMute={() => toggleComposerMicrophone.current?.()}
          onEnd={() => voiceRef.current?.end()}
          onChat={() => setVoiceFullScreen(false)}
        />
      )}
    </>
  );
}

let optimisticCount = 0;

function checkTaggedMessageLength(length: number, limit: number): void {
  if (length > limit) throw codedError('tagged_message_too_long', `Tagged message exceeds ${limit} characters`);
}

function optimisticMessage(jobId: string, text: string, files: File[]): StreamedChatMessage {
  const count = (optimisticCount += 1);
  return {
    id: `optimistic-${Date.now()}-${count}`,
    job_id: jobId,
    at: new Date().toISOString(),
    actor: 'creator',
    kind: 'text',
    ...(text ? { text } : {}),
    ...(files.length === 0
      ? {}
      : {
          attachments: files.map((file, index) => {
            const type = attachmentType(file)!;
            return {
              id: `optimistic-${count}-${index}`,
              kind: type.startsWith('image/') ? ('image' as const) : ('text' as const),
              name: file.name,
              mime: type.startsWith('image/') ? ('image/webp' as const) : (type as 'text/plain'),
              bytes: file.size,
            };
          }),
        }),
    optimistic: true,
  };
}
