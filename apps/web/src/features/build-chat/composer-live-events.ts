import type { VoiceTarget } from '@ogm/contracts';
import type { ServerFrame, VoiceClient } from '@ogm/voice-client';
import type { RefObject } from 'react';
import { beginGameVoiceOpening } from './composer-game-voice';
import { codedError, describeComposerError, reportComposerError } from './composer-errors';
import type { openingVoiceTurn } from './composer-live-opening';
import type { GameVoiceSession } from './game-conversation-voice';
import type { OpenExecutorVoice } from './voice';

type Call = {
  voice: VoiceClient;
  target: VoiceTarget;
  opening: ReturnType<typeof openingVoiceTurn>;
  openingMessage: string;
  gameSession?: GameVoiceSession;
  executorSession?: ReturnType<OpenExecutorVoice>;
  sessionState: { ready: boolean };
  showVoiceError(action: 'voice' | 'send', code: string, message: string, guidance?: string): void;
  updateTranscript(frame: ServerFrame): void;
};
type Controls = {
  voiceRef: RefObject<VoiceClient | undefined>;
  setError(message: string): void;
  setCaption(settled?: string, interim?: string): void;
  setVoiceStatus(state: 'speaking' | 'listening'): void;
  resetVoice(): void;
  onEnd(): void;
};

export function bindLiveEvents(
  call: Call,
  { voiceRef, setError, setCaption, setVoiceStatus, resetVoice, onEnd }: Controls,
) {
  const {
    voice,
    target,
    opening,
    openingMessage,
    gameSession,
    executorSession,
    sessionState,
    showVoiceError,
    updateTranscript,
  } = call;
  const executor = target.kind === 'executor';
  const game = target.kind === 'game_conversation';
  const journal = executor || game;
  let socketStarted = false;
  let expirationMessage: string | undefined;
  voice.on('ended', (frame) => {
    if (frame.reason === 'transport_lost') setError('Live voice disconnected. Try again.');
    gameSession?.close();
    executorSession?.close();
    opening.end(expirationMessage);
    resetVoice();
    onEnd();
  });
  voice.on('transcript', (frame) => {
    if (voiceRef.current !== voice || (gameSession && !gameSession.transcript(frame))) return;
    // The composer caption shows the interim words; the transcript keeps each turn.
    setCaption(undefined, frame.kind === 'partial' ? frame.text : '');
    updateTranscript(frame);
  });
  if (executor) {
    voice.on('delivery', (frame) => {
      if (frame.status === 'failed') {
        if (frame.input === 'text' && opening.pending() && opening.attempted()) opening.unknown();
        else showVoiceError('send', 'delivery_unknown', 'The voice turn was not acknowledged.');
        if (executorSession?.hasPendingPoint()) voice.end();
      } else {
        if (frame.input === 'text' && opening.pending() && opening.attempted()) opening.finish();
        executorSession?.delivered(frame);
      }
    });
  } else if (!game) {
    voice.on('agent_text', updateTranscript);
    voice.on('interrupted', updateTranscript);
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
      if (journal && voiceRef.current === voice) voice.end();
    } else if (frame.code === 'mic_lost') {
      setError(frame.message);
    } else if (socketStarted) {
      if (executor && frame.code === 'unsupported_frame' && opening.attempted()) {
        opening.restore();
        showVoiceError('send', frame.code, frame.message);
      } else {
        showVoiceError('voice', frame.code, frame.message);
        if (!sessionState.ready) voice.end();
      }
    }
  });
  voice.on('state', (frame) => {
    if (voiceRef.current !== voice) return;
    if (game && globalThis.speechSynthesis?.speaking) return;
    if (frame.state === 'speaking' || frame.state === 'listening') setVoiceStatus(frame.state);
  });
  voice.on('state', (frame) => {
    const capabilities = frame.capabilities as { text?: boolean } | undefined;
    if (voiceRef.current !== voice) return;
    if (!executor || capabilities?.text) sessionState.ready = true;
    if (gameSession && frame.state === 'listening') {
      beginGameVoiceOpening(gameSession, opening, openingMessage, updateTranscript, () => voiceRef.current === voice);
    } else if (capabilities?.text) {
      opening.begin(() => {
        voice.sendText(openingMessage);
        if (!executor) opening.finish();
      });
    }
  });
  return () => {
    socketStarted = true;
  };
}
