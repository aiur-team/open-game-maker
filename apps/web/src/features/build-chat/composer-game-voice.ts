import type { VoiceTarget } from '@ogm/contracts';
import type { ServerFrame, VoiceClient } from '@ogm/voice-client';
import type { RefObject } from 'react';
import type { OpenGameVoice, GameVoiceSession } from './game-conversation-voice';
import { codedError } from './composer-errors';
import type { openingVoiceTurn } from './composer-live-opening';

type Options = {
  target: VoiceTarget;
  open?: OpenGameVoice;
  voice: VoiceClient;
  voiceRef: RefObject<VoiceClient | undefined>;
  updateTranscript(frame: ServerFrame): void;
  setVoiceStatus(state: 'speaking' | 'listening'): void;
  showVoiceError(action: 'voice' | 'send', code: string, message: string): void;
};

export function composerGameVoice({
  target,
  open,
  voice,
  voiceRef,
  updateTranscript,
  setVoiceStatus,
  showVoiceError,
}: Options) {
  if (target.kind !== 'game_conversation') return;
  if (!open) throw codedError('voice_unavailable', 'Private voice is unavailable');
  const current = () => voiceRef.current === voice;
  const returnToListening = () => {
    if (!current()) return;
    voice.recoverMicrophone();
    setVoiceStatus('listening');
  };
  return open(target.session_id, {
    onReply: (id, text) =>
      updateTranscript({ v: 1, type: 'agent_text', turn_id: id, text, final: true, written: true }),
    onSpeaking: () => {
      if (current()) setVoiceStatus('speaking');
    },
    onEnd: returnToListening,
    onError: (code, message) => {
      if (!current()) return;
      showVoiceError(code === 'delivery_unknown' ? 'send' : 'voice', code, message);
      returnToListening();
    },
    onAccessLost: () => {
      if (current()) voice.end();
    },
  });
}

export function beginGameVoiceOpening(
  session: GameVoiceSession,
  opening: ReturnType<typeof openingVoiceTurn>,
  message: string,
  updateTranscript: (frame: ServerFrame) => void,
  current: () => boolean,
) {
  opening.begin(() => {
    updateTranscript({ v: 1, type: 'transcript', kind: 'final', text: message });
    void session.opening(message).then(
      () => {
        if (current()) opening.finish();
      },
      () => {
        if (current()) opening.unknown();
      },
    );
  });
}
