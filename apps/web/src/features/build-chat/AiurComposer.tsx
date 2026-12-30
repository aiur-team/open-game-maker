import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import { Dictation, unlockSpeech, VoiceClient, type ServerFrame } from '@ogm/voice-client';
import type { VoiceTarget } from '@ogm/contracts';
import type { ChatAttachment } from '@ogm/contracts/browser';
import type { AiurComposer as ComposerElement, ComposerAttachment, ComposerErrorDetail } from '@aiur/conversation';
import { attachmentType, inlineTextAttachment, uploadChatAttachment, type UploadAttachment } from './attachments';
import { optimisticMessage, postConfirmed, uploadDraftAttachments } from './composer-send';
import { readChatAssets, removeChatAssets, withChatAssetIds, type ChatAsset } from './asset-draft';
import { bindComposerAttachments } from './composer-attachments';
import type { ComposerAssetGame } from './ComposerAssetDrawer';
import { ComposerAssetInput } from './ComposerAssetInput';
import { ComposerVoiceTranscript } from './ComposerVoiceTranscript';
import { emptyVoiceTranscript, reduceVoiceTranscript, unpublishedVoiceTurns, voiceTurns } from './voice-transcript';
import { VoiceLive } from './VoiceLive';
import { keepVoiceProbed, useHoldAwake } from './voice-refresh';
import { GlassComposerChrome } from '../../components/glass';
import { ApiError } from '../../lib/api/client';
import { composerGameVoice } from './composer-game-voice';
import { composerDictationStart, watchTypedOver } from './composer-dictation';
import { bindLiveEvents } from './composer-live-events';
import { openingVoiceTurn } from './composer-live-opening';
import { journalVoiceToken } from './composer-live-token';
import type { OpenGameVoice } from './game-conversation-voice';
import { composerLayout } from './composer-layout';
import { bindComposerVoiceControls, handleComposerKey } from './composer-voice-controls';
import { codedError, describeComposerError, reportComposerError } from './composer-errors';
import { drawComposerWave } from './composer-wave';
import {
  connectDictation,
  probeVoice,
  voiceReconnectToken,
  type OpenExecutorVoice,
  type VoiceAvailability,
} from './voice';
import type { StreamedChatMessage } from './stream';
import { stopComposerVoice } from './stop-composer-voice';
import type { ChatConfirmation } from './useChatConfirmation';
type Props = {
  jobId: string;
  voiceTarget?: VoiceTarget;
  startJob?: (text: string, assets?: readonly ChatAsset[]) => Promise<string | undefined>;
  onPosted?: (message: StreamedChatMessage) => void;
  onSendingChange?: (sending: boolean) => void;
  reading?: 'inline' | 'stacked';
  dictationTarget?: VoiceTarget;
  wasAdmissionReused?: () => boolean;
  onOptimistic?: (message: StreamedChatMessage) => void;
  onFailed?: (messageId: string) => void;
  uploadAttachment?: UploadAttachment;
  publishedChat?: readonly StreamedChatMessage[];
  draftRef?: RefObject<ComposerElement | null>;
  draftOnly?: boolean;
  placeholder?: string;
  initialDraft?: string;
  attachmentsEnabled?: boolean;
  assetDraftKey?: string;
  assetGame?: ComposerAssetGame;
  taggedMessageLimit?: number;
  inlineTextAttachments?: boolean;
  maxLength?: number;
  sendDisabled?: boolean;
  autoFocus?: boolean;
  /** The voice conversation's target is on its way: the switch to voice shows now and says so until it lands. */
  voicePending?: boolean;
  isVisible?: boolean;
  openExecutorVoice?: OpenExecutorVoice;
  openGameVoice?: OpenGameVoice;
  /** The chat's sign-in step. Without one, a refused microphone or call opens the sign-in page. */
  confirmation?: ChatConfirmation;
} & (
  | {
      postText: (jobId: string, text: string, attachmentIds?: string[], spoken?: true) => Promise<unknown>;
      submitDraft?: never;
    }
  | {
      submitDraft: (text: string, attachments: ComposerAttachment[], originalText: string) => Promise<void>;
      postText?: never;
    }
);
/** Host adapters for the pinned upstream composer; no provider credentials enter the component. */
export function AiurComposer({
  jobId,
  voiceTarget,
  dictationTarget,
  wasAdmissionReused,
  postText,
  submitDraft,
  startJob,
  onPosted,
  onSendingChange,
  onOptimistic,
  onFailed,
  uploadAttachment = uploadChatAttachment,
  publishedChat,
  reading = 'inline',
  draftRef,
  draftOnly = false,
  placeholder = 'Message',
  initialDraft = '',
  attachmentsEnabled = true,
  assetDraftKey,
  assetGame,
  taggedMessageLimit = 8_000,
  inlineTextAttachments = false,
  maxLength,
  sendDisabled = false,
  autoFocus = false,
  voicePending = false,
  isVisible = true,
  openExecutorVoice,
  openGameVoice,
  confirmation,
}: Props) {
  const ref = useRef<ComposerElement>(null);
  const returnVoiceFocus = useRef(false);
  const showVoiceButton = useRef<HTMLButtonElement>(null);
  const instance = useId();
  const assetsKey = assetDraftKey ?? instance;
  const voiceRef = useRef<VoiceClient | undefined>(undefined);
  const stopVoiceRef = useRef<(() => Promise<void>) | undefined>(undefined);
  const microphoneMuted = useRef(false);
  const toggleComposerMicrophone = useRef<() => void>(undefined);
  const voiceStarting = useRef(false);
  const messagesBeforeVoice = useRef<ReadonlySet<string>>(new Set());
  const cancelDictation = useRef<(() => void) | undefined>(undefined);
  const activeDictation = useRef<Dictation | undefined>(undefined);
  const dictationFailed = useRef(false);
  const spoken = useRef(false);
  const voiceAvailability = useRef<VoiceAvailability>({ available: false });
  const pendingAdmission = useRef<{ text: string; jobId: string } | undefined>(undefined);
  const admissionInFlight = useRef(false);
  const pastedText = useRef(new WeakSet<File>());
  const uploadedFiles = useRef(new WeakMap<ComposerAttachment, { target: string; uploaded: ChatAttachment }>());
  const lastAdmittedJob = useRef<string | undefined>(undefined);
  const lastVoiceSession = useRef<string | undefined>(undefined);
  const lastGameVoiceTarget = useRef<VoiceTarget | undefined>(undefined);
  const initialDraftApplied = useRef(false);
  const latest = {
    postText,
    submitDraft,
    startJob,
    onPosted,
    onSendingChange,
    onOptimistic,
    onFailed,
    uploadAttachment,
    wasAdmissionReused,
    openExecutorVoice,
    openGameVoice,
    confirmation,
    sendDisabled,
    publishedChat,
  };
  const callbacks = useRef(latest);
  callbacks.current = latest;
  const [error, setError] = useState('');
  const [voiceStartedAt, setVoiceStartedAt] = useState<number>();
  const [voiceFullScreen, setVoiceFullScreen] = useState(false);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<'connecting' | 'listening' | 'speaking'>('connecting');
  const [voiceTranscript, setVoiceTranscript] = useState(emptyVoiceTranscript);
  const showVoice = voiceStartedAt !== undefined && voiceFullScreen;
  useHoldAwake(voiceStartedAt !== undefined);
  useEffect(() => {
    if (showVoice || !returnVoiceFocus.current) return;
    returnVoiceFocus.current = false;
    (showVoiceButton.current ?? ref.current?.shadowRoot?.querySelector<HTMLElement>('[part="mic"]'))?.focus();
  }, [showVoice, voiceStartedAt]);
  useEffect(() => () => stopComposerVoice(ref.current, voiceRef.current, cancelDictation.current), [isVisible]);
  useEffect(() => {
    if (sendDisabled && voiceTarget?.kind !== 'executor') voiceRef.current?.end();
    if (lastGameVoiceTarget.current && lastGameVoiceTarget.current !== voiceTarget) voiceRef.current?.end();
    lastGameVoiceTarget.current = voiceTarget?.kind === 'game_conversation' ? voiceTarget : undefined;
    if (voiceTarget?.kind === 'edit' && lastVoiceSession.current !== voiceTarget.session_id) {
      lastVoiceSession.current = voiceTarget.session_id;
      lastAdmittedJob.current = undefined;
    }
    return keepVoiceProbed(voiceTarget, voiceAvailability);
  }, [voiceTarget, sendDisabled]);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (draftRef) draftRef.current = element;
    if (draftOnly) element.value = initialDraft;
    // A saved request (Limit reached, #2255) fills the box once; later re-runs keep whatever the creator typed.
    else if (initialDraft && !initialDraftApplied.current) element.value = initialDraft;
    initialDraftApplied.current = true;
    const style = document.createElement('style');
    style.textContent = composerLayout(reading, draftOnly);
    element.shadowRoot?.append(style);
    const input = element.shadowRoot?.querySelector('textarea');
    const edited = () => {
      dictationFailed.current = false;
    };
    input?.addEventListener('input', edited);
    const disposeTypedOver = watchTypedOver(input, spoken);
    const canTalkLive = !draftOnly && Boolean(voiceTarget || voicePending);
    const transcriptionTarget = dictationTarget ?? voiceTarget;
    const signIn = () => callbacks.current.confirmation?.ask ?? true;
    const dictation =
      transcriptionTarget && Dictation.isSupported()
        ? new Dictation({ connection: () => connectDictation(transcriptionTarget, { reauthenticate: signIn() }) })
        : undefined;
    let preparedAudio: { captureContext?: AudioContext; playbackContext?: AudioContext } = {};
    let preparedTimer: number | undefined;
    const discardPreparedAudio = () => {
      window.clearTimeout(preparedTimer);
      for (const context of Object.values(preparedAudio)) void context.close?.().catch(() => undefined);
      preparedAudio = {};
    };
    const prepareContext = () => {
      const context = new AudioContext();
      void context.resume().catch(() => undefined);
      return context;
    };
    const disableComposer = () => {
      const restoreInput = element.shadowRoot?.activeElement === input;
      element.setAttribute('disabled', '');
      return () => {
        element.removeAttribute('disabled');
        const { activeElement, body } = element.ownerDocument;
        if (restoreInput && element.isConnected && (activeElement === body || activeElement === element))
          element.focus();
      };
    };
    const {
      sync: syncControls,
      setCaption,
      toggleMicrophone,
      dispose: disposeVoiceControls,
    } = bindComposerVoiceControls(element, {
      canDictate: Boolean(dictation),
      microphoneMuted,
      voiceBusy: () =>
        element.disabled || voiceStarting.current || Boolean(voiceRef.current) || Boolean(input?.readOnly),
      endCall: () => stopVoiceRef.current?.(),
      prepareVoice: () => {
        if (!voiceTarget) return;
        const journal = voiceTarget.kind === 'executor' || voiceTarget.kind === 'game_conversation';
        if (journal) unlockSpeech();
        discardPreparedAudio();
        try {
          // Dictation finishes asynchronously. Resume audio before the activating tap returns on Safari.
          preparedAudio.captureContext = prepareContext();
          if (!journal) preparedAudio.playbackContext = prepareContext();
          preparedTimer = window.setTimeout(discardPreparedAudio, 30_000);
        } catch {
          discardPreparedAudio();
        }
      },
      setMuted: (muted, live) => {
        if (live) {
          voiceRef.current?.setMuted(muted);
          setVoiceMuted(muted);
        } else (activeDictation.current ?? dictation)?.setMuted(muted);
        if (muted) drawComposerWave(element, 0);
      },
    });
    toggleComposerMicrophone.current = toggleMicrophone;
    const send = element.shadowRoot?.querySelector('[part="send"]');
    const blockSend = (event: Event) => {
      if (send && callbacks.current.sendDisabled && event.composedPath().includes(send)) event.stopPropagation();
    };
    element.addEventListener('click', blockSend, true);
    const draftKey = (event: KeyboardEvent) => {
      if (
        event.key !== 'Enter' ||
        event.shiftKey ||
        event.isComposing ||
        !input ||
        !event.composedPath().includes(input)
      )
        return;
      if (callbacks.current.sendDisabled) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!draftOnly) return;
      event.preventDefault();
      event.stopPropagation();
      if (input.readOnly) return;
      input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    element.addEventListener('keydown', draftKey, true);
    const disposeAttachments =
      !draftOnly && attachmentsEnabled && input
        ? bindComposerAttachments(element, input, pastedText.current)
        : undefined;
    const prepareLiveCall = (
      voiceTarget: VoiceTarget,
      available: Extract<VoiceAvailability, { available: true }>,
      initialText: string,
    ) => {
      const executor = voiceTarget.kind === 'executor';
      const journal = executor || voiceTarget.kind === 'game_conversation';
      const openingAssets = journal && !executor ? [] : readChatAssets(assetsKey); // The game's chat adds them.
      const openingMessage = withChatAssetIds(initialText, openingAssets);
      if (openingAssets.length) checkTaggedMessageLength(openingMessage.length, 8_000);
      setError('');
      const target = journal ? { ...voiceTarget, session_id: crypto.randomUUID() } : voiceTarget;
      const showVoiceError = (action: 'voice' | 'send', code: string, message: string, guidance?: string) => {
        const failure = describeComposerError({ action, error: codedError(code, message) });
        setError(guidance ? `${guidance} ${failure.text}` : failure.text);
        reportComposerError(action, failure, target.kind);
      };
      const executorSession = executor
        ? callbacks.current.openExecutorVoice?.({
            onEnd: () => voiceRef.current?.recoverMicrophone(),
            onError: (code) => showVoiceError('voice', `speech_playback_${code}`, 'Executor reply playback failed.'),
          })
        : undefined;
      const sessionState = { ready: false };
      const audio = preparedAudio;
      preparedAudio = {};
      window.clearTimeout(preparedTimer);
      const voice = new VoiceClient({
        ...audio,
        url: available.url,
        token: journal
          ? journalVoiceToken(target, signIn, () => executorSession?.point() ?? Promise.resolve(undefined))
          : available.token,
        target,
        reconnectToken: () => {
          sessionState.ready = false;
          return voiceReconnectToken(target);
        },
        playAgentAudio: !journal,
        shouldSendAudio: journal ? () => !globalThis.speechSynthesis?.speaking : undefined,
        onLevel: (level) => drawComposerWave(element, microphoneMuted.current ? 0 : level),
      });
      microphoneMuted.current = false;
      const existingMessageIds = new Set(callbacks.current.publishedChat?.map(({ id }) => id));
      let nextTranscript = emptyVoiceTranscript;
      let started = false;
      setVoiceMuted(false);
      setVoiceStatus('connecting');
      const opening = openingVoiceTurn(
        element,
        initialText,
        openingMessage,
        () => removeChatAssets(assetsKey, openingAssets),
        (guidance) =>
          showVoiceError('send', 'delivery_unknown', 'The first voice turn was not acknowledged.', guidance),
      );
      const updateTranscript = (frame: ServerFrame) => {
        if (voiceRef.current !== voice) return;
        nextTranscript = reduceVoiceTranscript(nextTranscript, frame);
        if (started) setVoiceTranscript(nextTranscript);
      };
      const gameSession = composerGameVoice({
        target,
        open: callbacks.current.openGameVoice,
        voice,
        voiceRef,
        updateTranscript,
        setVoiceStatus,
        showVoiceError,
      });
      return {
        voice,
        target,
        opening,
        openingMessage,
        gameSession,
        executorSession,
        sessionState,
        showVoiceError,
        updateTranscript,
        activateTranscript() {
          started = true;
          messagesBeforeVoice.current = existingMessageIds;
          setVoiceTranscript(nextTranscript);
        },
      };
    };
    element.adapters = {
      ...(attachmentsEnabled && !draftOnly
        ? {
            upload: async (file: File) => {
              if (!attachmentType(file)) throw new Error('Unsupported attachment');
              return { name: file.name, file };
            },
          }
        : {}),
      ...(dictation
        ? {
            dictation: {
              start: composerDictationStart({
                dictation,
                element,
                input,
                activeDictation,
                dictationFailed,
                spoken,
                cancelDictation,
                microphoneMuted,
                setCaption,
                setError,
              }),
            },
          }
        : {}),
      ...(canTalkLive
        ? {
            voice: {
              start: async ({ onEnd, initialText }) => {
                if (!voiceTarget || callbacks.current.sendDisabled) throw codedError('starting', 'Builder is joining');
                if (dictationFailed.current)
                  throw codedError('incomplete_transcript', 'Review the dictation before continuing');
                if (!element.isConnected) throw codedError('cancelled', 'The conversation was closed');
                if (voiceStarting.current || voiceRef.current)
                  throw codedError('starting', 'Voice is already starting');
                if (
                  element.disabled ||
                  admissionInFlight.current ||
                  (lastAdmittedJob.current &&
                    voiceTarget.kind === 'edit' &&
                    voiceTarget.job_id !== lastAdmittedJob.current)
                )
                  throw codedError('starting', 'The conversation is starting');
                const executor = voiceTarget.kind === 'executor';
                let available = voiceAvailability.current;
                if (!available.available && available.code === 'api_401') {
                  voiceStarting.current = true;
                  const enableComposer = disableComposer();
                  try {
                    available = await probeVoice(voiceTarget, { reauthenticate: signIn() });
                    voiceAvailability.current = available;
                  } finally {
                    voiceStarting.current = false;
                    enableComposer();
                  }
                  // A sign-in restored in another tab still needs a new gesture for Safari's microphone and audio.
                  if (available.available) throw codedError('starting', 'Tap again to start voice.');
                }
                if (!available.available)
                  throw codedError(available.code ?? 'voice_unavailable', 'Voice is unavailable');
                const call = prepareLiveCall(voiceTarget, available, initialText);
                const { voice, gameSession, executorSession } = call;
                voiceStarting.current = true;
                voiceRef.current = voice;
                const resetVoice = () => {
                  if (voiceRef.current !== voice) return;
                  voiceRef.current = undefined;
                  stopVoiceRef.current = undefined;
                  if (showVoiceButton.current?.matches(':focus')) returnVoiceFocus.current = true;
                  setVoiceStartedAt(undefined);
                  setVoiceFullScreen(false);
                  element.removeAttribute('data-live-call');
                  syncControls();
                };
                const stopVoice = async () => {
                  gameSession?.close();
                  voice.end();
                  resetVoice();
                };
                const markSocketStarted = bindLiveEvents(call, {
                  voiceRef,
                  setError,
                  setCaption,
                  setVoiceStatus,
                  resetVoice,
                  onEnd,
                });
                const enableComposer = disableComposer();
                try {
                  await voice.startFromGesture();
                } catch (error) {
                  gameSession?.close();
                  executorSession?.close();
                  voice.end();
                  resetVoice();
                  throw error;
                } finally {
                  voiceStarting.current = false;
                  enableComposer();
                }
                if (voiceRef.current !== voice) throw codedError('cancelled', 'Voice ended before the call was ready.');
                markSocketStarted();
                call.activateTranscript();
                // The Executor's call stays in its composer beside the journal; chat calls open Live voice.
                if (!executor) {
                  returnVoiceFocus.current = true;
                  setVoiceStartedAt(Date.now());
                  setVoiceFullScreen(true);
                }
                stopVoiceRef.current = stopVoice;
                element.setAttribute('data-live-call', '');
                syncControls();
                return { stop: stopVoice };
              },
            },
          }
        : {}),
    };
    const postDraft: NonNullable<ComposerElement['onSend']> = async (text, attachments) => {
      if (dictationFailed.current) throw codedError('incomplete_transcript', 'Review the dictation before sending');
      if (!element.isConnected) throw codedError('cancelled', 'The conversation was closed');
      const { submitDraft } = callbacks.current;
      const { startJob, postText, onPosted, onOptimistic, onFailed, uploadAttachment, wasAdmissionReused } =
        callbacks.current;
      const hasPastedText =
        startJob && attachments.some(({ file }) => file instanceof File && pastedText.current.has(file));
      const taggedAssets = readChatAssets(assetsKey);
      const draftInstruction = text.trim() || (hasPastedText ? 'Pasted text attached.' : '');
      const instruction = withChatAssetIds(draftInstruction, taggedAssets, { instructionFirst: true });
      if (startJob && !instruction) throw codedError('instruction_required', 'Write a message to start the build.');
      if (taggedAssets.length) {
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
      if (submitDraft) {
        const originalText = element.value.trim() === text ? element.value : text;
        await submitDraft(
          taggedAssets.length ? withChatAssetIds(text, taggedAssets) : originalText,
          attachments,
          originalText,
        );
        removeChatAssets(assetsKey, taggedAssets);
        setError('');
        return;
      }
      if (!postText) throw codedError('not_sent', 'Message not sent');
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
      const uploaded = await uploadDraftAttachments(target, attachments, uploadAttachment, uploadedFiles.current);
      if (message || uploaded.length) {
        const wasSpoken = spoken.current && Boolean(text.trim());
        const optimistic =
          opening ??
          optimisticMessage(
            target,
            message,
            attachments.map(({ file }) => file as File),
            wasSpoken,
          );
        if (!opening) onOptimistic?.(optimistic);
        try {
          const ids = uploaded.length ? uploaded.map(({ id }) => id) : undefined;
          const posted = await (wasSpoken ? postText(target, message, ids, true) : postText(target, message, ids));
          if (posted && typeof posted === 'object' && 'id' in posted) {
            onFailed?.(optimistic.id);
            onPosted?.(posted as Parameters<NonNullable<Props['onPosted']>>[0]);
          }
        } catch (error) {
          // A refused attachment id cannot be posted again. Keep the cached uploads for transient failures.
          if (
            error instanceof ApiError &&
            error.status === 422 &&
            (error.body as { error?: unknown } | null)?.error === 'attachment_not_found'
          )
            for (const attachment of attachments) uploadedFiles.current.delete(attachment);
          onFailed?.(optimistic.id);
          throw error;
        }
      }
      removeChatAssets(assetsKey, taggedAssets);
      pendingAdmission.current = undefined;
      setError('');
    };
    element.onSend = async (text, attachments) => {
      if (element.disabled || callbacks.current.sendDisabled)
        throw codedError('starting', 'Message is not ready to send');
      // The composer clears the submitted draft and its attachments after onSend resolves.
      const enableComposer = disableComposer();
      const { onSendingChange, submitDraft, confirmation } = callbacks.current;
      try {
        onSendingChange?.(true);
        // A chat that submits its own drafts also confirms them itself.
        await postConfirmed(element, submitDraft ? undefined : confirmation, () => postDraft(text, attachments));
        spoken.current = false;
      } finally {
        enableComposer();
        onSendingChange?.(false);
      }
    };
    const onError = (event: Event) => {
      // The sign-in step above the composer already says what a refused microphone needs.
      if (callbacks.current.confirmation?.isOpen()) return;
      const detail = (event as CustomEvent<ComposerErrorDetail>).detail;
      const failure = describeComposerError(detail);
      setError(failure.text);
      const target = detail.action === 'dictation' ? transcriptionTarget : voiceTarget;
      reportComposerError(detail.action, failure, target?.kind);
    };
    element.addEventListener('aiur-composer-error', onError);
    return () => {
      toggleComposerMicrophone.current = undefined;
      element.removeEventListener('aiur-composer-error', onError);
      disposeVoiceControls();
      discardPreparedAudio();
      element.removeEventListener('click', blockSend, true);
      element.removeEventListener('keydown', draftKey, true);
      disposeAttachments?.();
      input?.removeEventListener('input', edited);
      disposeTypedOver();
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
  useEffect(() => {
    const input = ref.current?.shadowRoot?.querySelector('textarea');
    input?.setAttribute('aria-label', placeholder);
    if (maxLength === undefined) input?.removeAttribute('maxlength');
    else input?.setAttribute('maxlength', String(maxLength));
  }, [maxLength, placeholder]);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  useEffect(() => {
    const button = ref.current?.shadowRoot?.querySelector('[part="send"]');
    if (sendDisabled) button?.setAttribute('aria-disabled', 'true');
    else button?.removeAttribute('aria-disabled');
  }, [sendDisabled]);
  const turns = voiceTurns(voiceTranscript);
  // The Executor journal shows delivered turns, and the composer caption shows the words still being spoken.
  const stackTurns =
    voiceTarget?.kind === 'executor' || voiceTarget?.kind === 'game_conversation'
      ? []
      : turns.filter(({ interim, speaker }) => !interim || speaker !== 'user');
  return (
    <>
      <div className="build-chat-composer-stack">
        <ComposerVoiceTranscript
          turns={
            publishedChat ? unpublishedVoiceTurns(stackTurns, publishedChat, messagesBeforeVoice.current) : stackTurns
          }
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
        <GlassComposerChrome className="build-chat-composer-chrome" onKeyDown={handleComposerKey}>
          <ComposerAssetInput
            composer={ref}
            placeholder={placeholder}
            draftOnly={draftOnly}
            attachmentsEnabled={attachmentsEnabled}
            sendDisabled={sendDisabled}
            draftKey={assetsKey}
            game={assetGame}
          />
        </GlassComposerChrome>
        {error && <p role="alert">{error}</p>}
      </div>
      {showVoice && (
        <VoiceLive
          turns={turns}
          status={voiceStatus}
          startedAt={voiceStartedAt}
          muted={voiceMuted}
          onMute={() => toggleComposerMicrophone.current?.()}
          onEnd={() => void stopVoiceRef.current?.()}
          onChat={() => setVoiceFullScreen(false)}
          playback={() => voiceRef.current?.playbackProgress()}
        />
      )}
    </>
  );
}

function checkTaggedMessageLength(length: number, limit: number): void {
  if (length > limit) throw codedError('tagged_message_too_long', `Tagged message exceeds ${limit} characters`);
}
