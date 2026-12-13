import { useEffect, useId, useRef, useState, type RefObject } from 'react';
import {
  captionsReducer,
  Dictation,
  unlockSpeech,
  VoiceClient,
  VoiceClientError,
  type CaptionLine,
  type Captions,
  type ServerFrame,
} from '@ogm/voice-client';
import type { VoiceTarget } from '@ogm/contracts';
import type { ChatAttachment } from '@ogm/contracts/browser';
import type { AiurComposer as ComposerElement, ComposerAttachment, ComposerErrorDetail } from '@aiur/conversation';
import { attachmentType, inlineTextAttachment, uploadChatAttachment, type UploadAttachment } from './attachments';
import { readChatAssets, removeChatAssets, withChatAssetIds, type ChatAsset } from './asset-draft';
import { bindComposerAttachments } from './composer-attachments';
import type { ComposerAssetGame } from './ComposerAssetDrawer';
import { ComposerAssetInput } from './ComposerAssetInput';
import { GlassChatMessage, GlassComposerChrome } from '../../components/glass';
import { ApiError } from '../../lib/api/client';
import { composerLayout } from './composer-layout';
import { bindComposerVoiceControls, handleComposerKey } from './composer-voice-controls';
import { codedError, describeComposerError, reportComposerError } from './composer-errors';
import {
  connectDictation,
  probeVoice,
  voiceProbeFailure,
  voiceReconnectToken,
  type OpenExecutorVoice,
  type VoiceAvailability,
} from './voice';
import type { StreamedChatMessage } from './stream';
import { beginLiveVoice } from '../voice-preferences/live';
import { ReadAloudToggle } from '../voice-preferences/ReadAloudToggle';

type Props = {
  jobId: string;
  voiceTarget?: VoiceTarget;
  postText: (jobId: string, text: string, attachmentIds?: string[]) => Promise<unknown>;
  startJob?: (text: string, assets?: readonly ChatAsset[]) => Promise<string | undefined>;
  onPosted?: (message: StreamedChatMessage) => void;
  onSendingChange?: (sending: boolean) => void;
  reading?: 'inline' | 'stacked';
  dictationTarget?: VoiceTarget;
  wasAdmissionReused?: () => boolean;
  onOptimistic?: (message: StreamedChatMessage) => void;
  onFailed?: (messageId: string) => void;
  uploadAttachment?: UploadAttachment;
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
  maxLength?: number;
  sendDisabled?: boolean;
  autoFocus?: boolean;
  /** The voice conversation's target is on its way: the switch to voice shows now and says so until it lands. */
  voicePending?: boolean;
  openExecutorVoice?: OpenExecutorVoice;
};

interface VoiceTranscript {
  captions: Captions;
  order: string[];
}

type OrderedCaption = CaptionLine & { speaker: 'you' | 'agent' };
const VOICE_TAG =
  /\[(?:(?:warm|curious|excited|sad|angry|sarcastic|surprised|soft|mischievous|annoyed|appalled|thoughtful|nervous|frustrated|calm|flat|playful|cheerful|bright|apologetic|amused|delighted|serious|sincere|hopeful|proud|relieved|impressed|intrigued|interested|enthusiastic|energetic|confident|kind|dramatic|emphatic|eager|patient|quiet|loud|sympathetic|empathetic|tender|joyful|gleeful|wistful|amazed|smug|teasing|determined|hesitant|exasperated|skeptical|pleased|focused|resigned)(?:ally|ly)?(?: tone)?|gentle|gently|happy|happily|friendly|encouraging|reassuring|upbeat|deadpan|satisfied|whispers?|whispering|laughs?(?: softly)?|laughing|chuckles?|chuckling|giggles?|giggling|sighs?|sighing|crying|shouts?|shouting|clears throat|short pause|long pause|pauses?|exhales(?: sharply)?|inhales(?: deeply)?|gasps?|hesitates?|stammers?|smiles?|smiling|grins?|grinning|snorts?)\]/gi;

/** Host adapters for the pinned upstream composer; no provider credentials enter the component. */
export function AiurComposer({
  jobId,
  voiceTarget,
  dictationTarget,
  wasAdmissionReused,
  postText,
  startJob,
  onPosted,
  onSendingChange,
  onOptimistic,
  onFailed,
  uploadAttachment = uploadChatAttachment,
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
  maxLength,
  sendDisabled = false,
  autoFocus = false,
  voicePending = false,
  openExecutorVoice,
}: Props) {
  const ref = useRef<ComposerElement>(null);
  const instance = useId();
  const assetsKey = assetDraftKey ?? instance;
  const voiceRef = useRef<VoiceClient | undefined>(undefined);
  const stopVoiceRef = useRef<(() => Promise<void>) | undefined>(undefined);
  const releaseLiveRef = useRef<(() => void) | undefined>(undefined);
  const microphoneMuted = useRef(false);
  const voiceStarting = useRef(false);
  const cancelDictation = useRef<(() => void) | undefined>(undefined);
  const activeDictation = useRef<Dictation | undefined>(undefined);
  const dictationFailed = useRef(false);
  const voiceAvailability = useRef<VoiceAvailability>({ available: false });
  const pendingAdmission = useRef<{ text: string; jobId: string } | undefined>(undefined);
  const admissionInFlight = useRef(false);
  const pastedText = useRef(new WeakSet<File>());
  const uploadedFiles = useRef(new WeakMap<ComposerAttachment, { target: string; uploaded: ChatAttachment }>());
  const lastAdmittedJob = useRef<string | undefined>(undefined);
  const lastVoiceSession = useRef<string | undefined>(undefined);
  const initialDraftApplied = useRef(false);
  const callbacks = useRef({
    postText,
    startJob,
    onPosted,
    onSendingChange,
    onOptimistic,
    onFailed,
    uploadAttachment,
    wasAdmissionReused,
    openExecutorVoice,
    sendDisabled,
  });
  callbacks.current = {
    postText,
    startJob,
    onPosted,
    onSendingChange,
    onOptimistic,
    onFailed,
    uploadAttachment,
    wasAdmissionReused,
    openExecutorVoice,
    sendDisabled,
  };
  const [error, setError] = useState('');
  const [voiceLive, setVoiceLive] = useState(false);
  /* A call that dropped and could not reconnect keeps its transcript on screen until the next call (#2285). */
  const [voiceDropped, setVoiceDropped] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState<VoiceTranscript>({
    captions: { you: [], builder: [] },
    order: [],
  });
  useEffect(
    () => () => {
      voiceRef.current?.end();
      releaseLiveRef.current?.();
      releaseLiveRef.current = undefined;
      cancelDictation.current?.();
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
    style.textContent = composerLayout(reading, draftOnly);
    element.shadowRoot?.append(style);
    const input = element.shadowRoot?.querySelector('textarea');
    const edited = () => {
      dictationFailed.current = false;
    };
    input?.addEventListener('input', edited);
    const canTalkLive = !draftOnly && Boolean(voiceTarget || voicePending);
    const transcriptionTarget = dictationTarget ?? voiceTarget;
    const dictation =
      transcriptionTarget && Dictation.isSupported()
        ? new Dictation({ connection: () => connectDictation(transcriptionTarget) })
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
      dispose: disposeVoiceControls,
    } = bindComposerVoiceControls(element, {
      canDictate: Boolean(dictation),
      microphoneMuted,
      voiceBusy: () =>
        element.disabled || voiceStarting.current || Boolean(voiceRef.current) || Boolean(input?.readOnly),
      endCall: () => stopVoiceRef.current?.(),
      prepareVoice: () => {
        if (!voiceTarget) return;
        if (voiceTarget.kind === 'executor') unlockSpeech();
        discardPreparedAudio();
        try {
          // Dictation finishes asynchronously. Resume audio before the activating tap returns on Safari.
          preparedAudio.captureContext = prepareContext();
          if (voiceTarget.kind !== 'executor') preparedAudio.playbackContext = prepareContext();
          preparedTimer = window.setTimeout(discardPreparedAudio, 30_000);
        } catch {
          discardPreparedAudio();
        }
      },
      setMuted: (muted, live) => {
        if (live) voiceRef.current?.setMuted(muted);
        else (activeDictation.current ?? dictation)?.setMuted(muted);
        if (muted) drawComposerWave(element, 0);
      },
    });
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
              start: async ({ onPartial, onLevel }) => {
                activeDictation.current = dictation;
                setError('');
                setCaption();
                const replacesDraft = input?.selectionStart === 0 && input.selectionEnd === input.value.length;
                let hadDictationText = false;
                let stopRequested = false;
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
                      setCaption(value.settled, value.interim ?? value.text);
                      // The vendor updates the textarea value without firing an input event.
                      element.dispatchEvent(new Event('input'));
                      return;
                    }
                    // An appended transcript still leaves the unconfirmed words in the draft.
                    if (replacesDraft && value.text.trim()) dictationFailed.current = false;
                    cleanup();
                    resolve(value.text);
                  });
                  const offError = dictation.on('error', (value) => {
                    // The composer tries to send the remaining draft even if stopping dictation failed.
                    dictationFailed.current ||=
                      hadDictationText || stopRequested || value.code === 'dictation_interrupted';
                    cleanup();
                    reject(codedError(value.code, value.message));
                    // Stop without posting so an interrupted transcript can be reviewed.
                    if (element.hasAttribute('data-recording'))
                      element.shadowRoot?.querySelector<HTMLButtonElement>('[part="stop"]')?.click();
                  });
                  cleanup = () => {
                    offTranscript();
                    offError();
                    offLevel();
                    if (activeDictation.current === dictation) activeDictation.current = undefined;
                  };
                });
                offLevel = dictation.on('level', (level) => onLevel(microphoneMuted.current ? 0 : level));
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
                    stopRequested = true;
                    dictation.pressEnd();
                    return result;
                  },
                  cancel: () => cancelDictation.current?.(),
                };
              },
            },
          }
        : {}),
      ...(canTalkLive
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
                  element.disabled ||
                  admissionInFlight.current ||
                  (lastAdmittedJob.current &&
                    voiceTarget.kind === 'edit' &&
                    voiceTarget.job_id !== lastAdmittedJob.current)
                )
                  throw codedError('starting', 'The conversation is starting');
                const executor = voiceTarget.kind === 'executor';
                let available = voiceAvailability.current;
                if (executor && !available.available && available.code === 'api_401') {
                  voiceStarting.current = true;
                  const enableComposer = disableComposer();
                  try {
                    available = await probeVoice(voiceTarget, { reauthenticate: true });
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
                const openingAssets = readChatAssets(assetsKey);
                const openingMessage = withChatAssetIds(initialText, openingAssets);
                if (openingAssets.length) checkTaggedMessageLength(openingMessage.length, 8_000);
                setError('');
                const target = executor ? { ...voiceTarget, session_id: crypto.randomUUID() } : voiceTarget;
                const showVoiceError = (action: 'voice' | 'send', code: string, message: string, guidance?: string) => {
                  const failure = describeComposerError({ action, error: codedError(code, message) });
                  setError(guidance ? `${guidance} ${failure.text}` : failure.text);
                  reportComposerError(action, failure, target.kind);
                };
                const executorSession = executor
                  ? callbacks.current.openExecutorVoice?.({
                      onEnd: () => voiceRef.current?.recoverMicrophone(),
                      onError: (code) =>
                        showVoiceError('voice', `speech_playback_${code}`, 'Executor reply playback failed.'),
                    })
                  : undefined;
                const sessionToken = async () => {
                  try {
                    const point = await executorSession?.point();
                    const value = await probeVoice(target, { executor_point: point, reauthenticate: true });
                    if (!value.available) throw codedError(value.code ?? 'voice_unavailable', 'Voice is unavailable');
                    return value.token;
                  } catch (error) {
                    const failure = describeComposerError({ action: 'voice', error });
                    throw new VoiceClientError(failure.code, failure.message);
                  }
                };
                let sessionReady = false;
                const audio = preparedAudio;
                preparedAudio = {};
                window.clearTimeout(preparedTimer);
                const voice = new VoiceClient({
                  ...audio,
                  url: available.url,
                  token: executor ? sessionToken : available.token,
                  target,
                  reconnectToken: () => {
                    sessionReady = false;
                    return voiceReconnectToken(target);
                  },
                  playAgentAudio: !executor,
                  shouldSendAudio: executor ? () => !globalThis.speechSynthesis?.speaking : undefined,
                  onLevel: (level) => drawComposerWave(element, microphoneMuted.current ? 0 : level),
                });
                microphoneMuted.current = false;
                setVoiceTranscript({ captions: { you: [], builder: [] }, order: [] });
                setVoiceDropped(false);
                let openingPending = Boolean(openingMessage);
                let openingAttempted = false;
                let socketStarted = false;
                let expirationMessage: string | undefined;
                const restoreOpening = () => {
                  if (openingPending && initialText && element.isConnected)
                    element.value = [initialText, element.value.trim()].filter(Boolean).join(' ');
                  openingPending = false;
                };
                const finishOpening = () => {
                  openingPending = false;
                  removeChatAssets(assetsKey, openingAssets);
                };
                const openingOutcomeUnknown = (guidance?: string) => {
                  openingPending = false;
                  showVoiceError('send', 'delivery_unknown', 'The first voice turn was not acknowledged.', guidance);
                };
                voiceStarting.current = true;
                const releaseLive = beginLiveVoice();
                releaseLiveRef.current = releaseLive;
                voiceRef.current = voice;
                const resetVoice = () => {
                  if (voiceRef.current !== voice) return;
                  voiceRef.current = undefined;
                  stopVoiceRef.current = undefined;
                  setVoiceLive(false);
                  element.removeAttribute('data-live-call');
                  syncControls();
                };
                const stopVoice = async () => {
                  voice.end();
                  resetVoice();
                };
                voice.on('ended', (frame) => {
                  setVoiceDropped(frame.reason === 'transport_lost');
                  executorSession?.close();
                  releaseLive();
                  if (releaseLiveRef.current === releaseLive) releaseLiveRef.current = undefined;
                  if (openingPending && openingAttempted) {
                    openingOutcomeUnknown(expirationMessage);
                  } else {
                    restoreOpening();
                  }
                  resetVoice();
                  onEnd();
                });
                voice.on('transcript', (frame) => {
                  // The Executor journal displays delivered turns. Only show the interim words here.
                  setCaption(undefined, frame.kind === 'partial' ? frame.text : '');
                  const finalized = frame.kind === 'final' && !executor ? frame : { ...frame, text: '' };
                  setVoiceTranscript((current) => reduceVoiceTranscript(current, finalized));
                });
                if (executor) {
                  voice.on('delivery', (frame) => {
                    if (frame.status === 'failed') {
                      if (frame.input === 'text' && openingPending && openingAttempted) openingOutcomeUnknown();
                      else showVoiceError('send', 'delivery_unknown', 'The voice turn was not acknowledged.');
                      if (executorSession?.hasPendingPoint()) voice.end();
                    } else {
                      if (frame.input === 'text' && openingPending && openingAttempted) finishOpening();
                      executorSession?.delivered(frame);
                    }
                  });
                } else {
                  voice.on('agent_text', (frame) =>
                    setVoiceTranscript((current) => reduceVoiceTranscript(current, frame)),
                  );
                  voice.on('interrupted', (frame) =>
                    setVoiceTranscript((current) => reduceVoiceTranscript(current, frame)),
                  );
                }
                voice.on('error', (frame) => {
                  if (frame.code === 'session_expired') {
                    expirationMessage = frame.message;
                    setError(frame.message);
                    reportComposerError(
                      'voice',
                      describeComposerError({ action: 'voice', error: codedError(frame.code, frame.message) }),
                      target.kind,
                    );
                    if (executor && voiceRef.current === voice) voice.end();
                  } else if (frame.code === 'mic_lost') {
                    setError(frame.message);
                  } else if (socketStarted) {
                    if (executor && frame.code === 'unsupported_frame' && openingAttempted) {
                      restoreOpening();
                      showVoiceError('send', frame.code, frame.message);
                    } else {
                      showVoiceError('voice', frame.code, frame.message);
                      if (!sessionReady) voice.end();
                    }
                  }
                });
                voice.on('state', (frame) => {
                  const capabilities = (frame as unknown as { capabilities?: { text?: boolean } }).capabilities;
                  if (!executor || capabilities?.text) sessionReady = true;
                  if (!capabilities?.text) return;
                  if (openingPending && !openingAttempted && voiceRef.current === voice) {
                    openingAttempted = true;
                    voice.sendText(openingMessage);
                    if (!executor) finishOpening();
                  }
                });
                const enableComposer = disableComposer();
                try {
                  await voice.startFromGesture();
                } catch (error) {
                  executorSession?.close();
                  releaseLive();
                  if (releaseLiveRef.current === releaseLive) releaseLiveRef.current = undefined;
                  voice.end();
                  resetVoice();
                  throw error;
                } finally {
                  voiceStarting.current = false;
                  enableComposer();
                }
                if (voiceRef.current !== voice) throw codedError('cancelled', 'Voice ended before the call was ready.');
                socketStarted = true;
                stopVoiceRef.current = stopVoice;
                element.setAttribute('data-live-call', '');
                setVoiceLive(true);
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
      // Keep the draft locked until every upload settles so a retry can reuse the successful uploads.
      const uploads = await Promise.allSettled(
        attachments.map(async (attachment) => {
          const file = attachment.file;
          if (!(file instanceof File)) throw new Error('Invalid attachment');
          const type = attachmentType(file);
          if (!type) throw new Error('Unsupported attachment');
          const cached = uploadedFiles.current.get(attachment);
          if (cached?.target === target) return cached.uploaded;
          const uploaded = await uploadAttachment(target, file, type);
          uploadedFiles.current.set(attachment, { target, uploaded });
          return uploaded;
        }),
      );
      const uploaded = uploads.map((result) => {
        if (result.status === 'rejected') throw result.reason;
        return result.value;
      });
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
      const { onSendingChange } = callbacks.current;
      element.setAttribute('aria-busy', 'true');
      try {
        onSendingChange?.(true);
        await postDraft(text, attachments);
      } finally {
        element.removeAttribute('aria-busy');
        enableComposer();
        onSendingChange?.(false);
      }
    };
    const onError = (event: Event) => {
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
      element.removeEventListener('aiur-composer-error', onError);
      disposeVoiceControls();
      discardPreparedAudio();
      element.removeEventListener('click', blockSend, true);
      element.removeEventListener('keydown', draftKey, true);
      disposeAttachments?.();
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
  const captionsById = new Map<string, OrderedCaption>([
    ...voiceTranscript.captions.you.map((line) => [line.id, { ...line, speaker: 'you' }] as const),
    ...voiceTranscript.captions.builder.map((line) => [line.id, { ...line, speaker: 'agent' }] as const),
  ]);
  const orderedCaptions = voiceTranscript.order.flatMap((id) => {
    const caption = captionsById.get(id);
    return caption ? [caption] : [];
  });
  return (
    <>
      <div className="build-chat-composer-stack">
        {(voiceLive || voiceDropped) && (
          <section
            className="build-chat-messages build-chat-voice"
            aria-label="Live voice conversation"
            role="log"
            aria-live="polite"
          >
            {orderedCaptions.map((caption) => (
              <GlassChatMessage
                className={`build-chat-row text ${caption.speaker === 'you' ? 'creator' : 'agent'}`}
                key={caption.id}
                tone={caption.speaker === 'you' ? 'self' : 'agent'}
                aria-label={caption.speaker}
              >
                {caption.speaker === 'agent'
                  ? caption.text
                      .replace(VOICE_TAG, '')
                      .replace(/\s+([.,!?])/g, '$1')
                      .trim()
                  : caption.text}
              </GlassChatMessage>
            ))}
          </section>
        )}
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
        {readAloud && <ReadAloudToggle />}
        {error && <p role="alert">{error}</p>}
      </div>
    </>
  );
}

let optimisticCount = 0;

function checkTaggedMessageLength(length: number, limit: number): void {
  if (length > limit) throw codedError('tagged_message_too_long', `Tagged message exceeds ${limit} characters`);
}

function reduceVoiceTranscript(state: VoiceTranscript, frame: ServerFrame): VoiceTranscript {
  const captions = captionsReducer(state.captions, frame);
  const surviving = new Set([...captions.you, ...captions.builder].map(({ id }) => id));
  const order = state.order.filter((id) => surviving.has(id));
  const existing = new Set(order);
  const added = [...captions.you, ...captions.builder].map(({ id }) => id).filter((id) => !existing.has(id));
  return { captions, order: [...order, ...added] };
}

function drawComposerWave(element: ComposerElement, level: number): void {
  const bars = element.shadowRoot?.querySelectorAll<HTMLElement>('[part="waveform"] i');
  if (!bars) return;
  const phase = performance.now() / 160;
  bars.forEach((bar, index) => {
    const envelope = 0.25 + (Math.sin(index * 0.9 + phase) + 1) * 0.3;
    const height = Math.max(0.1, Math.min(1, level * envelope * 3.2));
    bar.style.transform = `scaleY(${height.toFixed(2)})`;
  });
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
